import test from 'node:test';
import assert from 'node:assert/strict';
import { BILINGUAL_LEXICON, SIMULATOR_LESSONS, WORD_GLOSSARY_EN_TO_IT } from './bilingualData';
import {
  buildBackupPayload,
  createCustomLexiconEntry,
  parseAndValidateBackupJson,
  upsertLearnedEntry,
  validateCustomEntry,
} from './customDictionary';
import { evaluateAnswer, solveChallenge, solveCustomPrompt } from './solverEngine';
import {
  createExtensionZipBytes,
  getExtensionSourceFiles,
  resolveDefaultAiEndpoint,
  sanitizeApiOrigin,
} from './extensionGenerator';
import { generateExtensionIconPng } from './zipBuilder';

test('expanded EN-IT lexicon and glossary cover broad daily vocabulary', () => {
  assert.ok(BILINGUAL_LEXICON.length >= 60);
  assert.ok(Object.keys(WORD_GLOSSARY_EN_TO_IT).length >= 140);
});

test('solves all 7 lesson scenarios for EN -> IT including unknown AI fallback flag', () => {
  const lessons = SIMULATOR_LESSONS['en-it'];
  assert.equal(lessons.length, 7);

  // 1. translate_text -> must show Copy button
  const translate = solveChallenge(lessons[0]);
  assert.equal(translate.primaryAnswer, 'Io bevo acqua e mangio una mela');
  assert.equal(translate.showCopyButton, true);
  assert.equal(translate.needsAiFallback, false);

  // 2. word_bank
  const wordBank = solveChallenge(lessons[1]);
  assert.deepEqual(wordBank.wordOrder, ['Il', 'ragazzo', 'legge', 'un', 'libro']);
  assert.equal(wordBank.showCopyButton, false);

  // 3. multiple_choice
  const mc = solveChallenge(lessons[2]);
  assert.equal(mc.choiceIndex, 1);
  assert.equal(mc.primaryAnswer, "Scusi, dov'è la stazione?");

  // 4. match_pairs
  const pairs = solveChallenge(lessons[3]);
  assert.equal(pairs.matchedPairs?.length, 4);
  assert.deepEqual(pairs.matchedPairs?.[0], { left: 'water', right: 'acqua' });

  // 5. fill_blank
  const fill = solveChallenge(lessons[4]);
  assert.equal(fill.primaryAnswer, 'mangiamo');
  assert.equal(fill.showCopyButton, true);

  // 6. listening_text
  const listen = solveChallenge(lessons[5]);
  assert.equal(listen.primaryAnswer, 'Buongiorno, come stai?');
  assert.equal(listen.showCopyButton, true);

  // 7. unknown_or_custom -> flagged for AI fallback when not in local/custom dictionary
  const unknown = solveChallenge(lessons[6]);
  assert.equal(unknown.showCopyButton, true);
  assert.equal(unknown.needsAiFallback, true);
  assert.equal(unknown.confidence, 'composed');
});

test('solves all 7 lesson scenarios for IT -> EN accurately', () => {
  const lessons = SIMULATOR_LESSONS['it-en'];
  assert.equal(lessons.length, 7);

  assert.equal(solveChallenge(lessons[0]).primaryAnswer, 'She speaks Italian and English');
  assert.deepEqual(solveChallenge(lessons[1]).wordOrder, ['The', 'train', 'leaves', 'at', 'eight']);
  assert.equal(solveChallenge(lessons[2]).choiceIndex, 1);
  assert.equal(solveChallenge(lessons[3]).matchedPairs?.length, 4);
  assert.equal(solveChallenge(lessons[4]).primaryAnswer, 'studies');
  assert.equal(solveChallenge(lessons[5]).primaryAnswer, 'Good morning, how are you?');
  assert.equal(solveChallenge(lessons[6]).needsAiFallback, true);
});

test('custom user dictionary takes top priority and clears AI fallback flag', () => {
  assert.equal(validateCustomEntry({ en: '', it: 'Ciao' }).valid, false);
  assert.equal(validateCustomEntry({ en: 'Good night', it: 'Buonanotte' }).valid, true);

  const customEntry = createCustomLexiconEntry({
    en: 'Yesterday we visited a quiet museum near the river before dinner',
    it: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
  });

  const unknownLesson = SIMULATOR_LESSONS['en-it'][6];
  const solvedWithCustom = solveChallenge(unknownLesson, [customEntry]);
  assert.equal(solvedWithCustom.confidence, 'custom');
  assert.equal(solvedWithCustom.needsAiFallback, false);
  assert.equal(
    solvedWithCustom.primaryAnswer,
    'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena'
  );
});

test('evaluates user answers and solves custom prompts in both directions', () => {
  const translateLesson = SIMULATOR_LESSONS['en-it'][0];
  assert.equal(
    evaluateAnswer(translateLesson, { text: 'bevo acqua e mangio una mela' }).isCorrect,
    true
  );

  const customEntry = createCustomLexiconEntry({
    en: 'Sweet dreams',
    it: "Sogni d'oro",
  });
  const customHit = solveCustomPrompt('Sweet dreams', 'en-it', [customEntry]);
  assert.equal(customHit?.primaryAnswer, "Sogni d'oro");
  assert.equal(customHit?.confidence, 'custom');
});

test('sanitizes extension Fallback AI server origins strictly', () => {
  assert.equal(sanitizeApiOrigin('https://juniors-hints.run.app/path'), 'https://juniors-hints.run.app');
  assert.equal(sanitizeApiOrigin('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(sanitizeApiOrigin('http://insecure.example.com'), '');
  assert.equal(sanitizeApiOrigin('javascript:alert(1)'), '');
  assert.equal(
    resolveDefaultAiEndpoint('https://juniors-hints.run.app'),
    'https://juniors-hints.run.app/api/solve'
  );
});

test('Auto-Learn stores AI translations offline with deduplication and respects custom > learned priority', () => {
  const unknownLesson = SIMULATOR_LESSONS['en-it'][6];
  let learned = upsertLearnedEntry([], {
    en: unknownLesson.prompt,
    it: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
    grammarNote: 'Dipelajari otomatis dari Fallback AI.',
  });
  // Upserting the same pair again should deduplicate
  learned = upsertLearnedEntry(learned, {
    en: unknownLesson.prompt.toUpperCase(),
    it: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
  });
  assert.equal(learned.length, 1);

  const solvedFromLearned = solveChallenge(unknownLesson, [], learned);
  assert.equal(solvedFromLearned.confidence, 'learned');
  assert.equal(solvedFromLearned.needsAiFallback, false);
  assert.equal(
    solvedFromLearned.primaryAnswer,
    'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena'
  );

  // Custom entry still wins over Auto-Learn
  const customOverride = createCustomLexiconEntry({
    en: unknownLesson.prompt,
    it: 'Versi kustom saya',
  });
  const solvedWithBoth = solveChallenge(unknownLesson, [customOverride], learned);
  assert.equal(solvedWithBoth.confidence, 'custom');
  assert.equal(solvedWithBoth.primaryAnswer, 'Versi kustom saya');
});

test('backup payload exports and validates JSON safely while rejecting unsafe URLs and malformed input', () => {
  const custom = [createCustomLexiconEntry({ en: 'Good night', it: 'Buonanotte' })];
  const learned = upsertLearnedEntry([], { en: 'Treatment', it: 'Trattamento' });

  const payload = buildBackupPayload({
    preferences: {
      autoSuggest: true,
      showGrammar: false,
      compactMode: true,
      aiFallback: true,
      autoLearn: true,
      direction: 'it-en',
      apiEndpoint: 'https://juniors-hints.run.app/api/solve',
    },
    customEntries: custom,
    learnedEntries: learned,
  });

  const roundtrip = parseAndValidateBackupJson(JSON.stringify(payload));
  assert.equal(roundtrip.valid, true);
  assert.equal(roundtrip.preferences?.direction, 'it-en');
  assert.equal(roundtrip.preferences?.autoLearn, true);
  assert.equal(
    roundtrip.preferences?.apiEndpoint,
    'https://juniors-hints.run.app/api/solve'
  );
  assert.equal(roundtrip.customEntries?.length, 1);
  assert.equal(roundtrip.learnedEntries?.length, 1);
  assert.equal(roundtrip.learnedEntries?.[0].it, 'Trattamento');

  // Unsafe endpoint should be silently stripped, not accepted
  const withUnsafeUrl = parseAndValidateBackupJson(
    JSON.stringify({
      preferences: { apiEndpoint: 'javascript:alert(1)', autoLearn: false },
      customEntries: [{ en: 'Hello', it: 'Ciao', grammarNote: 'Catatan' }],
    })
  );
  assert.equal(withUnsafeUrl.valid, true);
  assert.equal(withUnsafeUrl.preferences?.apiEndpoint, undefined);
  assert.equal(withUnsafeUrl.preferences?.autoLearn, false);
  assert.equal(withUnsafeUrl.customEntries?.[0].grammarNote, 'Catatan');

  assert.equal(parseAndValidateBackupJson('not json').valid, false);
  assert.equal(parseAndValidateBackupJson('{}').valid, false);
});

test('generates valid v1.3.0 Manifest V3 extension with Auto-Learn, JSON backup, options page, and Pengaturan links', () => {
  const testOrigin = 'https://juniors-hints.run.app';
  const files = getExtensionSourceFiles(testOrigin);
  const manifestFile = files.find((f) => f.path === 'manifest.json');
  const backgroundFile = files.find((f) => f.path === 'background.js');
  const contentFile = files.find((f) => f.path === 'content.js');
  const popupHtmlFile = files.find((f) => f.path === 'popup.html');
  const popupJsFile = files.find((f) => f.path === 'popup.js');
  const popupCssFile = files.find((f) => f.path === 'popup.css');
  const optionsHtmlFile = files.find((f) => f.path === 'options.html');
  const optionsJsFile = files.find((f) => f.path === 'options.js');
  assert.ok(manifestFile);
  assert.ok(backgroundFile);
  assert.ok(contentFile);
  assert.ok(popupHtmlFile);
  assert.ok(popupJsFile);
  assert.ok(popupCssFile);
  assert.ok(optionsHtmlFile);
  assert.ok(optionsJsFile);

  const parsed = JSON.parse(manifestFile.content);
  assert.equal(parsed.manifest_version, 3);
  assert.equal(parsed.version, '1.3.0');
  assert.equal(parsed.name, "Junior's Hints — Study Helper for Duolingo");
  assert.equal(parsed.background?.service_worker, 'background.js');
  assert.equal(parsed.options_ui?.page, 'options.html');
  assert.equal(parsed.options_ui?.open_in_tab, true);
  assert.deepEqual(parsed.host_permissions, [
    'https://*.duolingo.com/*',
    'https://api.mymemory.translated.net/*',
    'https://juniors-hints.run.app/*',
  ]);
  assert.ok(parsed.description.includes("Don't tell Duo"));

  assert.ok(backgroundFile.content.includes('https://juniors-hints.run.app/api/solve'));
  assert.ok(backgroundFile.content.includes("redirect: 'manual'"));
  assert.ok(backgroundFile.content.includes('queryPublicTranslationFallback'));
  assert.ok(backgroundFile.content.includes("message.type === 'OPEN_OPTIONS'"));
  assert.ok(backgroundFile.content.includes("message.type !== 'AI_SOLVE'"));
  assert.ok(contentFile.content.includes('juniors-hints-shadow-host'));
  assert.ok(contentFile.content.includes('aiFallback: true'));
  assert.ok(contentFile.content.includes('autoLearn: true'));
  assert.ok(contentFile.content.includes('chrome.storage.local'));
  assert.ok(contentFile.content.includes('pd-open-options'));
  assert.ok(contentFile.content.includes('aiCache'));
  assert.ok(contentFile.content.includes('#0369a1'));
  assert.ok(popupHtmlFile.content.includes('id="open-options"'));
  assert.ok(popupHtmlFile.content.includes('id="toggle-autolearn"'));
  assert.ok(popupJsFile.content.includes('juniors-hints-backup.json'));
  assert.ok(popupJsFile.content.includes('openOptionsPage'));
  assert.ok(optionsHtmlFile.content.includes('Pengaturan Junior'));
  assert.ok(optionsJsFile.content.includes('juniors-hints-backup.json'));
  assert.ok(popupCssFile.content.includes('#ea580c'));

  const png = generateExtensionIconPng(16);
  assert.deepEqual(Array.from(png.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);

  const zip = createExtensionZipBytes(testOrigin);
  assert.deepEqual(Array.from(zip.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
  assert.ok(zip.length > 5000);
});
