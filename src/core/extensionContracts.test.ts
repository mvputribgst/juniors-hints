import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  createExtensionZipBytes,
  getExtensionSourceFiles,
  resolveDefaultAiEndpoint,
  sanitizeApiOrigin,
} from './extensionGenerator';
import { APP_VERSION, parseSemver } from './version';
import {
  sanitizeCompactAutoLearnEntry,
  sanitizeCompactLogRecord,
  validateLogUploadBatch,
} from './logSyncPayload';
import { alignWordBankToTiles, extractMissingBlankParts } from './solverEngine';
import { classifyStoryInstruction, shouldTreatTokensAsArrange } from './storyHelpers';

const TEST_ORIGIN = 'https://juniors-hints.qa.test';
const GENERATED_FILES = getExtensionSourceFiles(TEST_ORIGIN);
const FILE_MAP = new Map(GENERATED_FILES.map((f) => [f.path, f]));

function loadBackgroundSandbox() {
  const bg = FILE_MAP.get('background.js');
  assert.ok(bg, 'background.js must be generated');

  const syncStore: Record<string, unknown> = {
    apiEndpoint: resolveDefaultAiEndpoint(TEST_ORIGIN),
    autoUploadLogs: true,
  };
  const localStore: Record<string, unknown> = {
    feedbackLogs: [],
    syncedLogHashes: {},
    learnedEntries: [],
    syncedLearnedHashes: {},
  };

  const sandbox: Record<string, any> = {
    console,
    URL,
    URLSearchParams,
    Uint8Array,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Date,
    JSON,
    Map,
    Set,
    RegExp,
    Promise,
    Error,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true }),
    }),
    chrome: {
      runtime: {
        lastError: null,
        getManifest: () => ({ version: APP_VERSION }),
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
        onMessage: { addListener: () => {} },
      },
      alarms: {
        create: () => {},
        onAlarm: { addListener: () => {} },
      },
      tabs: {
        captureVisibleTab: (_w: unknown, _o: unknown, cb: (url: string) => void) => cb(''),
      },
      storage: {
        sync: {
          get: async (defaults: Record<string, unknown>) => ({ ...defaults, ...syncStore }),
          set: async (patch: Record<string, unknown>) => {
            Object.assign(syncStore, patch);
          },
        },
        local: {
          get: async (defaults: Record<string, unknown>) => ({ ...defaults, ...localStore }),
          set: async (patch: Record<string, unknown>) => {
            Object.assign(localStore, patch);
          },
        },
        onChanged: { addListener: () => {} },
      },
    },
  };
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(bg.content, ctx, { filename: 'background.js' });
  return { ctx, syncStore, localStore };
}

test('CONTRACT 1: All generated extension files exist, parse cleanly as valid JS/JSON, and build a valid ZIP archive', () => {
  const requiredPaths = [
    'manifest.json',
    'background.js',
    'dictionary.js',
    'content.js',
    'popup.html',
    'popup.css',
    'popup.js',
    'options.html',
    'options.css',
    'options.js',
    'feedback-modal.html',
    'feedback-modal.css',
    'feedback-modal.js',
    'README.txt',
  ];

  for (const relPath of requiredPaths) {
    const entry = FILE_MAP.get(relPath);
    assert.ok(entry && entry.content.length > 0, `Missing or empty generated extension file: ${relPath}`);
  }

  // Manifest JSON & SemVer consistency
  const manifest = JSON.parse(FILE_MAP.get('manifest.json')!.content);
  assert.equal(manifest.manifest_version, 3, 'Manifest must target MV3');
  assert.equal(manifest.version, APP_VERSION, 'Manifest version must stay synchronized with APP_VERSION');
  assert.ok(parseSemver(manifest.version), 'Manifest version must be valid SemVer');
  assert.ok(
    Array.isArray(manifest.web_accessible_resources) &&
      manifest.web_accessible_resources.some((entry: any) =>
        Array.isArray(entry.resources) && entry.resources.includes('feedback-modal.html')
      ),
    'Manifest must expose feedback-modal.html as a web_accessible_resource'
  );

  // Every generated JS file must pass syntax compilation
  for (const file of GENERATED_FILES) {
    if (file.language === 'javascript') {
      assert.doesNotThrow(
        () => new Function(file.content),
        `Generated JavaScript file ${file.path} has a syntax error`
      );
    }
  }

  // ZIP bytes must start with valid PK\x03\x04 local file header
  const zip = createExtensionZipBytes(TEST_ORIGIN);
  assert.ok(zip.byteLength > 20_000, `ZIP bundle unexpectedly small (${zip.byteLength} bytes)`);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
});

test('CONTRACT 2: background.js executes cleanly in VM and round-trips compact logs & Auto-Learn through server payload sanitizers', () => {
  const { ctx } = loadBackgroundSandbox();

  // 1. summarizeDomSnapshotForUpload preserves userNote, storySkeleton, and insertDebug up to 1200 chars
  const domSummary = ctx.summarizeDomSnapshotForUpload(
    {
      challengeTestAttr: 'challenge challenge-match',
      headerText: 'Seleziona le coppie',
      urlPath: '/lesson',
      inputKinds: ['text-tokens:10'],
      insertDebug: 'fill[match,root=challenge_challenge-match,pairs=5,toks=10(L5/R5),tap=5,chg=5,dis=5,m=K10/C0/P0/F0]',
    },
    'Tombol pasangan kata sudah cocok'
  );
  assert.ok(typeof domSummary === 'string');
  assert.ok(domSummary.includes('userNote="Tombol pasangan kata sudah cocok"'));
  assert.ok(domSummary.includes('fill[match,root=challenge_challenge-match'));
  assert.ok(domSummary.includes('m=K10/C0/P0/F0'));
  assert.ok(domSummary.length <= 1200);

  // 2. buildCompactLogForUpload strips binary screenshots & round-trips through server sanitizeCompactLogRecord
  const compact = ctx.buildCompactLogForUpload({
    id: 'fb-qa-contract-1',
    timestamp: '2026-12-31T10:00:00.000Z',
    extensionVersion: APP_VERSION,
    vote: 'dislike',
    captureMode: 'passive_expanded',
    popupCollapsed: false,
    passiveOutcome: 'eval_mismatch',
    learnedToDictionary: false,
    attemptNumber: 2,
    gaveUp: false,
    challengeType: 'match_pairs',
    directionMode: 'auto',
    resolvedDirection: 'it-en',
    promptText: 'ripetere / clinica / puzzle',
    suggestedAnswer: 'ripetere -> repeat',
    duolingoOfficialAnswer: 'ripetere -> repeat',
    userCorrectAnswer: 'ripetere -> repeat',
    userNote: 'Testing round-trip',
    screenshotDataUrl: 'data:image/jpeg;base64,HUGE_SECRET_PIXELS',
    screenshotMeta: { width: 1280, height: 800 },
    domSnapshot: {
      challengeTestAttr: 'challenge challenge-match',
      insertDebug: 'fill[match,dis=5,m=K10/C0/P0/F0]',
    },
  });

  assert.ok(compact, 'buildCompactLogForUpload must produce a compact record');
  assert.equal('screenshotDataUrl' in compact, false, 'Screenshots must NEVER be uploaded');
  assert.equal('screenshotMeta' in compact, false, 'Screenshot metadata must NEVER be uploaded');

  const serverAccepted = sanitizeCompactLogRecord(compact);
  assert.ok(serverAccepted, 'Server sanitizeCompactLogRecord must accept background.js compact record');
  assert.equal(serverAccepted.clientLogId, 'fb-qa-contract-1');
  assert.equal(serverAccepted.extensionVersion, APP_VERSION);
  assert.equal(serverAccepted.vote, 'down');
  assert.equal(serverAccepted.captureMode, 'passive_visible');
  assert.equal(serverAccepted.passiveOutcome, 'eval_mismatch');
  assert.equal(serverAccepted.userCorrectAnswer, 'ripetere -> repeat');
  assert.ok(serverAccepted.domSummary?.includes('userNote="Testing round-trip"'));
  assert.ok(serverAccepted.domSummary?.includes('fill[match,dis=5,m=K10/C0/P0/F0]'));

  // 3. Signature changes deterministically when user updates correction or debug info
  const sig1 = ctx.computeCompactSyncSignature(compact);
  const sig2 = ctx.computeCompactSyncSignature({ ...compact, userCorrectAnswer: 'ripetere -> repeat now' });
  assert.notEqual(sig1, sig2, 'Sync signature must change when userCorrectAnswer changes');

  // 4. Auto-Learn compaction round-trip
  const learnedCompact = ctx.buildCompactLearnedForUpload({
    en: "Let's exercise!",
    it: 'Facciamo esercizio!',
    note: 'Verified',
    learnedAt: '2026-12-31T10:05:00.000Z',
  });
  assert.ok(learnedCompact);
  const serverLearned = sanitizeCompactAutoLearnEntry(learnedCompact);
  assert.ok(serverLearned);
  assert.equal(serverLearned.en, "Let's exercise!");
  assert.equal(serverLearned.it, 'Facciamo esercizio!');

  // 5. Full upload batch sanitizer accepts combined logs + learned entries
  const batch = validateLogUploadBatch({
    deviceId: 'dev-qa-0001',
    uploaderVersion: APP_VERSION,
    logs: [compact],
    learnedEntries: [learnedCompact],
  });
  assert.equal(batch.ok, true);
  if (batch.ok) {
    assert.equal(batch.data.logs.length, 1);
    assert.equal(batch.data.learnedEntries.length, 1);
  }
});

test('CONTRACT 3: dictionary.js maintains behavioral parity with core solverEngine & storyHelpers', () => {
  const dictFile = FILE_MAP.get('dictionary.js');
  assert.ok(dictFile);
  const dictCtx: Record<string, any> = { window: {} };
  dictCtx.window = dictCtx;
  vm.runInNewContext(dictFile.content, dictCtx, { filename: 'dictionary.js' });
  const dict = dictCtx.JuniorsHintsDict;
  assert.ok(dict, 'window.JuniorsHintsDict must be attached');

  // Parity A: fill_blank extraction
  const coreBlank = extractMissingBlankParts(
    'Uso la sedia come meglio posso.',
    'Io uso la mia sedia ___ che posso.'
  );
  const dictBlank = dict.extractMissingBlankParts(
    'Uso la sedia come meglio posso.',
    'Io uso la mia sedia ___ che posso.'
  );
  assert.deepEqual(Array.from(dictBlank?.missingParts || []), coreBlank?.missingParts);
  assert.equal(dictBlank?.copyText, coreBlank?.copyText);

  // Parity B: Story instruction classification (including #638 "Complete the next phrase")
  const storySamples = [
    'Complete the next phrase',
    'Completa la prossima frase',
    'Tap the word that means "zero people"',
    'Tocca le coppie',
    'Put the words in order',
  ];
  for (const sample of storySamples) {
    assert.equal(
      dict.classifyStoryInstruction(sample).kind,
      classifyStoryInstruction(sample).kind,
      `Story classification parity drift detected for "${sample}"`
    );
  }

  // Parity C: shouldTreatTokensAsArrange
  const arrangeCase = {
    instruction: 'Complete the next phrase',
    tokenTexts: ['drive', 'engine', 'bake', 'river', 'party'],
    hasBlankTemplate: true,
    blankFixedWordCount: 3,
  };
  assert.equal(
    dict.shouldTreatTokensAsArrange(arrangeCase),
    shouldTreatTokensAsArrange(arrangeCase),
    'shouldTreatTokensAsArrange parity drift between dictionary.js and storyHelpers.ts'
  );

  // Parity D: Word-bank capitalization alignment
  const tiles = ['begin', 'children', 'he', 'tonight', 'finished', 'said', 'had', 'He'];
  const coreWordBank = alignWordBankToTiles('He said he had finished', tiles, 'Diceva che ha finito.');
  const dictWordBank = dict.matchWordBankLocally(
    'Diceva che ha finito.',
    'it-en',
    tiles,
    [],
    [{ en: 'He said he had finished.', it: 'Diceva che ha finito.' }]
  );
  assert.equal(dictWordBank?.answer, coreWordBank.wordOrder.join(' '));
});

test('CONTRACT 4: Server & extension safety invariants stay intact', () => {
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('GEMINI_SOLVE_MODELS'), 'server.ts must keep GEMINI_SOLVE_MODELS configuration');
  assert.ok(serverSrc.includes("'/api/solve'"), 'server.ts must expose /api/solve');
  assert.ok(serverSrc.includes("'/api/logs/upload'"), 'server.ts must expose /api/logs/upload');
  assert.ok(serverSrc.includes("'/api/logs/ping'"), 'server.ts must expose /api/logs/ping');

  // Ensure sanitizeApiOrigin rejects unsafe schemes
  assert.equal(sanitizeApiOrigin('javascript:alert(1)'), '');
  assert.equal(sanitizeApiOrigin('https://example.com/path'), 'https://example.com');

  // Ensure insertAnswerIntoDuolingo NEVER touches player-next / Check / Continue buttons
  const contentJs = FILE_MAP.get('content.js')!.content;
  const insertStart = contentJs.indexOf('async function insertAnswerIntoDuolingo(');
  const insertEnd = contentJs.indexOf('function removeOverlay()', insertStart);
  assert.ok(insertStart !== -1 && insertEnd > insertStart);
  const insertBody = contentJs.slice(insertStart, insertEnd);
  assert.equal(
    insertBody.includes('player-next'),
    false,
    'SAFETY INVARIANT: insertAnswerIntoDuolingo must NEVER reference player-next!'
  );
});
