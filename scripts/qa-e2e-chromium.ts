import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getExtensionSourceFiles } from '../src/core/extensionGenerator';

const SESSION_NAME = 'qa_e2e_juniors';
const TMP_DIR = path.join(os.tmpdir(), 'jh_qa_e2e');
const EXT_ORIGIN = 'https://ext-portal.juniors-hints.test';
const KEEP_SCREENSHOTS = process.argv.includes('--keep-screenshots');

function runPlaywrightCli(args: string[], label: string): string {
  const res = spawnSync('playwright-cli', [`-s=${SESSION_NAME}`, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.status !== 0) {
    throw new Error(`[${label}] playwright-cli exited with code ${res.status}:\n${combined}`);
  }
  return combined;
}

function closeSessionQuietly() {
  try {
    spawnSync('playwright-cli', [`-s=${SESSION_NAME}`, 'close'], {
      cwd: process.cwd(),
      stdio: 'ignore',
      timeout: 10_000,
    });
  } catch {
    // ignore cleanup failures
  }
  try {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    // ignore cleanup failures
  }
}

function prepareFixtures() {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });
  if (KEEP_SCREENSHOTS) {
    fs.mkdirSync(path.resolve(process.cwd(), '.playwright-cli'), { recursive: true });
  }

  const files = getExtensionSourceFiles('http://localhost:3000');
  const wanted = new Set([
    'dictionary.js',
    'content.js',
    'feedback-modal.html',
    'feedback-modal.css',
    'feedback-modal.js',
  ]);
  for (const f of files) {
    if (wanted.has(f.path)) {
      fs.writeFileSync(path.join(TMP_DIR, f.path), f.content, 'utf8');
    }
  }

  // 1. Hostile Duolingo Translate Page for Isolated Correction & Bug Report Iframe E2E
  fs.writeFileSync(
    path.join(TMP_DIR, 's1-correction.html'),
    `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Duolingo — Translate (QA E2E)</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; padding: 36px; background: #fff; color: #3c3c3c; }
    .shell { max-width: 620px; margin: 0 auto; }
    textarea { width: 100%; min-height: 96px; padding: 12px; font-size: 16px; border: 2px solid #e5e5e5; border-radius: 12px; }
  </style>
</head>
<body>
  <div id="root">
    <div class="shell" data-test="challenge challenge-translate">
      <h1 data-test="challenge-header">Write this in Italian</h1>
      <span data-test="hint-sentence" dir="ltr">A unique moment</span>
      <textarea data-test="challenge-translate-input" id="duo-ta"></textarea>
    </div>
  </div>
  <script>
    (function () {
      // Simulate Duolingo's hostile capture-phase keyboard shortcut interceptors
      window.__hostileKeyIntercepts = 0;
      const duoTa = document.getElementById('duo-ta');
      window.addEventListener('keydown', (e) => {
        window.__hostileKeyIntercepts++;
        if (document.activeElement !== duoTa) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
      document.addEventListener('keypress', (e) => {
        if (document.activeElement !== duoTa) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);

      const syncStore = { enabled: true, direction: 'auto', showGrammar: true, aiFallback: true, autoLearn: true, popupPosition: 'bottom-right', popupCollapsed: false, theme: 'light' };
      const localStore = { feedbackLogs: [], learnedEntries: [], customEntries: [], dislikedAnswers: {} };
      window.__localStore = localStore;
      window.chrome = {
        runtime: {
          lastError: null,
          getURL: (p) => '${EXT_ORIGIN}/' + p,
          sendMessage: (msg, cb) => {
            if (!cb) return;
            if (msg && msg.type === 'AI_SOLVE') {
              cb({ ok: true, data: { primaryAnswer: 'un attimo speciale', grammarNote: 'Terjemahan AI.', source: 'Gemini AI' } });
              return;
            }
            cb({ ok: true });
          }
        },
        storage: {
          sync: { get: (_k, cb) => cb({ ...syncStore }), set: (o, cb) => { Object.assign(syncStore, o); cb && cb(); } },
          local: { get: (_k, cb) => cb({ ...localStore }), set: (o, cb) => { Object.assign(localStore, o); cb && cb(); } },
          onChanged: { addListener: () => {} }
        }
      };
    })();
  </script>
</body>
</html>`,
    'utf8'
  );

  // 2. Match Pairs 2-Column CSS Grid with CSS-Class-Only Keyboard Selection (No aria-pressed!)
  fs.writeFileSync(
    path.join(TMP_DIR, 's2-match-pairs.html'),
    `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <title>Duolingo — Seleziona le coppie (QA E2E)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #fff; color: #3c3c3c; margin: 0; padding: 36px; }
    .shell { max-width: 640px; margin: 0 auto; }
    .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
    .col { display: flex; flex-direction: column; gap: 12px; }
    .tile {
      display: flex; align-items: center; gap: 12px; padding: 14px 16px;
      border: 2px solid #e5e5e5; border-bottom-width: 4px; border-radius: 14px;
      background: #fff; font-size: 17px; font-weight: 600; cursor: pointer;
    }
    .tile.selected { background: #ddf4ff; border-color: #84d8ff; color: #1899d6; }
    .tile:disabled { background: #f7f7f7; border-color: #e5e5e5; color: #c7c7c7; opacity: 0.65; }
  </style>
</head>
<body>
  <div id="root">
    <div class="shell" data-test="challenge challenge-match">
      <h1 data-test="challenge-header">Seleziona le coppie</h1>
      <div class="cols">
        <div class="col col-left">
          <button type="button" data-test="ripetere-challenge-tap-token" class="tile"><span>1</span><span data-test="challenge-tap-token-text">ripetere</span></button>
          <button type="button" data-test="clinica-challenge-tap-token" class="tile"><span>2</span><span data-test="challenge-tap-token-text">clinica</span></button>
          <button type="button" data-test="puzzle-challenge-tap-token" class="tile"><span>3</span><span data-test="challenge-tap-token-text">puzzle</span></button>
          <button type="button" data-test="causare-challenge-tap-token" class="tile"><span>4</span><span data-test="challenge-tap-token-text">causare</span></button>
          <button type="button" data-test="hobby-challenge-tap-token" class="tile"><span>5</span><span data-test="challenge-tap-token-text">hobby</span></button>
        </div>
        <div class="col col-right">
          <button type="button" data-test="clinic-challenge-tap-token" class="tile"><span>6</span><span data-test="challenge-tap-token-text">clinic</span></button>
          <button type="button" data-test="repeat-challenge-tap-token" class="tile"><span>7</span><span data-test="challenge-tap-token-text">repeat</span></button>
          <button type="button" data-test="hobby-r-challenge-tap-token" class="tile"><span>8</span><span data-test="challenge-tap-token-text">hobby</span></button>
          <button type="button" data-test="cause-challenge-tap-token" class="tile"><span>9</span><span data-test="challenge-tap-token-text">cause</span></button>
          <button type="button" data-test="puzzle-r-challenge-tap-token" class="tile"><span>0</span><span data-test="challenge-tap-token-text">puzzle</span></button>
        </div>
      </div>
    </div>
  </div>
  <script>
    (function () {
      const validPairs = { ripetere: 'repeat', clinica: 'clinic', puzzle: 'puzzle', causare: 'cause', hobby: 'hobby' };
      const leftBtns = Array.from(document.querySelectorAll('.col-left button'));
      const rightBtns = Array.from(document.querySelectorAll('.col-right button'));
      const digitMap = new Map();
      ['1','2','3','4','5'].forEach((d, i) => digitMap.set(d, leftBtns[i]));
      ['6','7','8','9','0'].forEach((d, i) => digitMap.set(d, rightBtns[i]));
      let selL = null, selR = null;
      window.__matchStats = { deselectCount: 0, matchedCount: 0 };
      const lbl = (b) => (b.querySelector('[data-test=challenge-tap-token-text]')?.textContent || '').trim().toLowerCase();
      function activate(btn) {
        if (!btn || btn.disabled) return;
        const isL = leftBtns.includes(btn);
        if (isL) {
          if (selL === btn) { btn.classList.remove('selected'); selL = null; window.__matchStats.deselectCount++; return; }
          if (selL) selL.classList.remove('selected');
          selL = btn; btn.classList.add('selected');
        } else {
          if (selR === btn) { btn.classList.remove('selected'); selR = null; window.__matchStats.deselectCount++; return; }
          if (selR) selR.classList.remove('selected');
          selR = btn; btn.classList.add('selected');
        }
        if (selL && selR) {
          if (validPairs[lbl(selL)] === lbl(selR)) {
            selL.classList.remove('selected'); selR.classList.remove('selected');
            selL.disabled = true; selR.disabled = true;
            window.__matchStats.matchedCount++;
          } else {
            selL.classList.remove('selected'); selR.classList.remove('selected');
          }
          selL = null; selR = null;
        }
      }
      [...leftBtns, ...rightBtns].forEach((b) => b.addEventListener('click', () => activate(b)));
      window.addEventListener('keydown', (e) => { const b = digitMap.get(e.key); if (b) activate(b); });

      const syncStore = { enabled: true, direction: 'auto', showGrammar: true, aiFallback: true, autoLearn: true, popupPosition: 'bottom-right', popupCollapsed: false, theme: 'light' };
      const localStore = { feedbackLogs: [], learnedEntries: [], customEntries: [], dislikedAnswers: {} };
      window.__localStore = localStore;
      window.chrome = {
        runtime: {
          lastError: null,
          getURL: (p) => '${EXT_ORIGIN}/' + p,
          sendMessage: (msg, cb) => {
            if (!cb) return;
            if (msg && msg.type === 'AI_SOLVE') {
              cb({
                ok: true,
                data: {
                  primaryAnswer: 'ripetere -> repeat\\nclinica -> clinic\\npuzzle -> puzzle\\ncausare -> cause\\nhobby -> hobby',
                  matchedPairs: [
                    { left: 'ripetere', right: 'repeat' },
                    { left: 'clinica', right: 'clinic' },
                    { left: 'puzzle', right: 'puzzle' },
                    { left: 'causare', right: 'cause' },
                    { left: 'hobby', right: 'hobby' }
                  ],
                  grammarNote: 'Pasangan kata.',
                  source: 'Gemini AI'
                }
              });
              return;
            }
            cb({ ok: true });
          }
        },
        storage: {
          sync: { get: (_k, cb) => cb({ ...syncStore }), set: (o, cb) => { Object.assign(syncStore, o); cb && cb(); } },
          local: { get: (_k, cb) => cb({ ...localStore }), set: (o, cb) => { Object.assign(localStore, o); cb && cb(); } },
          onChanged: { addListener: () => {} }
        }
      };
    })();
  </script>
</body>
</html>`,
    'utf8'
  );

  // 3. Word Bank Capitalization & Distractor Protection
  fs.writeFileSync(
    path.join(TMP_DIR, 's3-word-bank.html'),
    `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Duolingo — Word Bank (QA E2E)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #fff; color: #3c3c3c; margin: 0; padding: 36px; }
    .bank { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 24px; }
    .tok { padding: 10px 14px; border: 2px solid #e5e5e5; border-radius: 12px; background: #fff; font-size: 16px; cursor: pointer; }
    .tok:disabled { opacity: 0.4; }
  </style>
</head>
<body>
  <div id="root">
    <div data-test="challenge challenge-translate">
      <h1 data-test="challenge-header">Write this in English</h1>
      <span data-test="hint-sentence" dir="ltr">Diceva che ha finito.</span>
      <div data-test="word-bank" class="bank">
        <button type="button" data-test="begin-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">begin</span></button>
        <button type="button" data-test="children-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">children</span></button>
        <button type="button" data-test="he-low-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">he</span></button>
        <button type="button" data-test="tonight-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">tonight</span></button>
        <button type="button" data-test="finished-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">finished</span></button>
        <button type="button" data-test="said-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">said</span></button>
        <button type="button" data-test="had-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">had</span></button>
        <button type="button" data-test="He-cap-challenge-tap-token" class="tok"><span data-test="challenge-tap-token-text">He</span></button>
      </div>
    </div>
  </div>
  <script>
    (function () {
      window.__clickedWords = [];
      document.querySelectorAll('[data-test="word-bank"] button').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          const txt = btn.querySelector('[data-test="challenge-tap-token-text"]').textContent.trim();
          window.__clickedWords.push(txt);
          btn.disabled = true;
        });
      });
      const syncStore = { enabled: true, direction: 'auto', showGrammar: true, aiFallback: true, autoLearn: true, popupPosition: 'bottom-right', popupCollapsed: false, theme: 'light' };
      const localStore = { feedbackLogs: [], learnedEntries: [{ en: 'He said he had finished.', it: 'Diceva che ha finito.' }], customEntries: [], dislikedAnswers: {} };
      window.chrome = {
        runtime: {
          lastError: null,
          getURL: (p) => '${EXT_ORIGIN}/' + p,
          sendMessage: (_msg, cb) => { cb && cb({ ok: true }); }
        },
        storage: {
          sync: { get: (_k, cb) => cb({ ...syncStore }), set: (o, cb) => { Object.assign(syncStore, o); cb && cb(); } },
          local: { get: (_k, cb) => cb({ ...localStore }), set: (o, cb) => { Object.assign(localStore, o); cb && cb(); } },
          onChanged: { addListener: () => {} }
        }
      };
    })();
  </script>
</body>
</html>`,
    'utf8'
  );

  // 4. Fill-in-the-Blank Missing Span Extraction (#518)
  fs.writeFileSync(
    path.join(TMP_DIR, 's4-fill-blank.html'),
    `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Duolingo — Fill Blank (QA E2E)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #fff; color: #3c3c3c; margin: 0; padding: 36px; }
    input { padding: 8px 12px; font-size: 16px; border: 2px solid #e5e5e5; border-radius: 10px; }
  </style>
</head>
<body>
  <div id="root">
    <div data-test="challenge challenge-completeReverseTranslation">
      <h1 data-test="challenge-header">Type the missing words</h1>
      <span data-test="hint-sentence" dir="ltr">I use my chair as best I can.</span>
      <div class="cloze-row">
        <span>Io uso la mia sedia </span>
        <input id="blank-input" type="text" data-test="challenge-text-input" />
        <span> che posso.</span>
      </div>
    </div>
  </div>
  <script>
    (function () {
      window.__inputEvents = 0;
      const inp = document.getElementById('blank-input');
      inp.addEventListener('input', () => { window.__inputEvents++; });
      const syncStore = { enabled: true, direction: 'auto', showGrammar: true, aiFallback: true, autoLearn: true, popupPosition: 'bottom-right', popupCollapsed: false, theme: 'light' };
      const localStore = { feedbackLogs: [], learnedEntries: [], customEntries: [], dislikedAnswers: {} };
      window.chrome = {
        runtime: {
          lastError: null,
          getURL: (p) => '${EXT_ORIGIN}/' + p,
          sendMessage: (msg, cb) => {
            if (!cb) return;
            if (msg && msg.type === 'AI_SOLVE') {
              cb({
                ok: true,
                data: {
                  primaryAnswer: 'come meglio',
                  grammarNote: 'Isi bagian rumpang saja.',
                  source: 'Gemini AI'
                }
              });
              return;
            }
            cb({ ok: true });
          }
        },
        storage: {
          sync: { get: (_k, cb) => cb({ ...syncStore }), set: (o, cb) => { Object.assign(syncStore, o); cb && cb(); } },
          local: { get: (_k, cb) => cb({ ...localStore }), set: (o, cb) => { Object.assign(localStore, o); cb && cb(); } },
          onChanged: { addListener: () => {} }
        }
      };
    })();
  </script>
</body>
</html>`,
    'utf8'
  );

  // 5. Story Mode Full Lifecycle (Standby -> Interactive -> Answered Hold -> Continue Release)
  fs.writeFileSync(
    path.join(TMP_DIR, 's5-story-mode.html'),
    `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <title>Duolingo — Story Mode (QA E2E)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #fff; color: #3c3c3c; margin: 0; padding: 36px; }
    .line { margin-bottom: 14px; font-size: 17px; }
    button { padding: 8px 14px; margin-right: 8px; border: 2px solid #e5e5e5; border-radius: 10px; background: #fff; }
  </style>
</head>
<body>
  <div id="root">
    <div class="line" data-test="stories-element"><span>Vikram: È una festa fantastica!</span></div>
    <div class="line" data-test="stories-element"><span>Lin: Dove sono tutti?</span></div>
    <button id="duo-cont" data-test="stories-player-continue">Continue</button>
  </div>
  <script>
    (function () {
      window.__aiCallCount = 0;
      const syncStore = { enabled: true, direction: 'auto', showGrammar: true, aiFallback: true, autoLearn: true, popupPosition: 'bottom-right', popupCollapsed: false, theme: 'light' };
      const localStore = { feedbackLogs: [], learnedEntries: [], customEntries: [], dislikedAnswers: {} };
      window.chrome = {
        runtime: {
          lastError: null,
          getURL: (p) => '${EXT_ORIGIN}/' + p,
          sendMessage: (msg, cb) => {
            if (!cb) return;
            if (msg && msg.type === 'AI_SOLVE') {
              window.__aiCallCount++;
              cb({
                ok: true,
                data: {
                  primaryAnswer: 'Nessuno',
                  grammarNote: 'Nessuno significa zero persone.',
                  source: 'Gemini AI'
                }
              });
              return;
            }
            cb({ ok: true });
          }
        },
        storage: {
          sync: { get: (_k, cb) => cb({ ...syncStore }), set: (o, cb) => { Object.assign(syncStore, o); cb && cb(); } },
          local: { get: (_k, cb) => cb({ ...localStore }), set: (o, cb) => { Object.assign(localStore, o); cb && cb(); } },
          onChanged: { addListener: () => {} }
        }
      };
    })();
  </script>
</body>
</html>`,
    'utf8'
  );
}

function buildScenarioRunnerCode(): string {
  const tmpDirJson = JSON.stringify(TMP_DIR);
  const extOriginJson = JSON.stringify(EXT_ORIGIN);
  const keepShotJson = JSON.stringify(KEEP_SCREENSHOTS);

  return `async (page) => {
    const TMP = ${tmpDirJson};
    const EXT_ORIGIN = ${extOriginJson};
    const KEEP_SHOTS = ${keepShotJson};
    const results = [];

    async function setupExtensionRoutes(htmlFile) {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.route('https://www.duolingo.com/lesson', async (route) => {
        await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', path: TMP + '/' + htmlFile });
      });
      await page.route(EXT_ORIGIN + '/feedback-modal.html*', async (route) => {
        await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', path: TMP + '/feedback-modal.html' });
      });
      await page.route(EXT_ORIGIN + '/feedback-modal.css*', async (route) => {
        await route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', path: TMP + '/feedback-modal.css' });
      });
      await page.route(EXT_ORIGIN + '/feedback-modal.js*', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', path: TMP + '/feedback-modal.js' });
      });
    }

    async function loadScenario(htmlFile) {
      const errors = [];
      const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text()); };
      const onPageError = (e) => { errors.push(String(e)); };
      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      await setupExtensionRoutes(htmlFile);
      await page.goto('https://www.duolingo.com/lesson', { waitUntil: 'domcontentloaded' });
      await page.addScriptTag({ path: TMP + '/dictionary.js' });
      await page.addScriptTag({ path: TMP + '/content.js' });
      await page.waitForFunction(() => {
        const host = document.getElementById('juniors-hints-shadow-host');
        return Boolean(host && host.shadowRoot && host.shadowRoot.getElementById('pd-meta'));
      }, null, { timeout: 8000 });

      return {
        errors,
        cleanupListeners: () => {
          page.off('console', onConsole);
          page.off('pageerror', onPageError);
        }
      };
    }

    // =========================================================================
    // SCENARIO 1: Isolated Cross-Origin Correction & Bug Report Iframe
    // =========================================================================
    {
      const { errors, cleanupListeners } = await loadScenario('s1-correction.html');
      try {
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          return Boolean(sr && sr.getElementById('pd-open-correct'));
        }, null, { timeout: 8000 });
        await page.evaluate(() => {
          const sr = document.getElementById('juniors-hints-shadow-host').shadowRoot;
          sr.getElementById('pd-open-correct').click();
        });
        const frame = page.frameLocator('#juniors-hints-feedback-frame');
        const correctInput = frame.locator('#fm-correct-input');
        await correctInput.waitFor({ state: 'visible', timeout: 6000 });
        await correctInput.click();
        await correctInput.pressSequentially('Un momento ', { delay: 12 });

        // Simulate Duolingo advancing to next exercise mid-typing!
        await page.evaluate(() => {
          const root = document.getElementById('root');
          root.innerHTML = '<div data-test="challenge challenge-translate"><h1 data-test="challenge-header">Write this in Italian</h1><span data-test="hint-sentence" dir="ltr">She feels terrible.</span><textarea data-test="challenge-translate-input"></textarea></div>';
        });
        await page.waitForTimeout(260);
        await correctInput.pressSequentially('unico', { delay: 12 });

        const typedVal = await correctInput.inputValue();
        if (typedVal !== 'Un momento unico') {
          throw new Error('Isolated correction typing corrupted: got "' + typedVal + '"');
        }
        await frame.locator('#fm-correct-save').click();
        await page.waitForFunction(() => window.__localStore.feedbackLogs.length >= 1, null, { timeout: 5000 });
        await page.waitForFunction(() => !document.getElementById('juniors-hints-feedback-portal'), null, { timeout: 4000 });
        const learnedBeforeBug = await page.evaluate(() => window.__localStore.learnedEntries.length);

        // Now open Bug Report tab and verify userNote does NOT pollute Auto-Learn
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          return Boolean(sr && sr.getElementById('pd-open-bug-modal'));
        }, null, { timeout: 6000 });
        await page.evaluate(() => {
          const sr = document.getElementById('juniors-hints-shadow-host').shadowRoot;
          sr.getElementById('pd-open-bug-modal').click();
        });
        const bugInput = frame.locator('#fm-bug-input');
        await bugInput.waitFor({ state: 'visible', timeout: 6000 });
        await bugInput.click();
        await bugInput.pressSequentially('Laporan bug E2E Chromium', { delay: 10 });
        await frame.locator('#fm-bug-save').click();
        await page.waitForFunction(() => window.__localStore.feedbackLogs.length >= 2, null, { timeout: 5000 });

        const state1 = await page.evaluate(() => ({
          corrLog: window.__localStore.feedbackLogs.find((r) => r.userCorrectAnswer),
          bugLog: window.__localStore.feedbackLogs.find((r) => r.userNote),
          learnedCount: window.__localStore.learnedEntries.length
        }));
        if (!state1.corrLog || state1.corrLog.userCorrectAnswer !== 'Un momento unico') {
          throw new Error('Saved correction mismatch: ' + JSON.stringify(state1.corrLog));
        }
        if (state1.corrLog.promptText !== 'A unique moment') {
          throw new Error('Frozen snapshot lost original promptText: ' + state1.corrLog.promptText);
        }
        if (!state1.bugLog || state1.bugLog.userNote !== 'Laporan bug E2E Chromium') {
          throw new Error('Saved bug report mismatch: ' + JSON.stringify(state1.bugLog));
        }
        if (state1.bugLog.userCorrectAnswer) {
          throw new Error('Bug report leaked into userCorrectAnswer');
        }
        if (state1.learnedCount !== learnedBeforeBug) {
          throw new Error('Bug report polluted Auto-Learn! Before=' + learnedBeforeBug + ', after=' + state1.learnedCount);
        }
        if (errors.length > 0) throw new Error('Console errors: ' + errors.join(' | '));
        results.push({ scenario: '1. Isolated Correction & Bug Report Iframe', ok: true });
      } finally {
        cleanupListeners();
      }
    }

    // =========================================================================
    // SCENARIO 2: Match Pairs Auto-Click (2-Col CSS Grid, No aria-pressed)
    // =========================================================================
    {
      const { errors, cleanupListeners } = await loadScenario('s2-match-pairs.html');
      try {
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          return Boolean(sr && sr.getElementById('pd-insert-answer'));
        }, null, { timeout: 8000 });
        await page.evaluate(() => {
          document.getElementById('juniors-hints-shadow-host').shadowRoot.getElementById('pd-insert-answer').click();
        });
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          const btn = sr && sr.getElementById('pd-insert-answer');
          const disabled = Array.from(document.querySelectorAll('button[data-test*=challenge-tap-token]')).filter((b) => b.disabled).length;
          return disabled === 10 && btn && btn.textContent.includes('5 pasangan dipilih');
        }, null, { timeout: 10000 });

        if (KEEP_SHOTS) {
          await page.waitForTimeout(160);
          await page.screenshot({ path: '.playwright-cli/qa-e2e-match-pairs.png' });
        }

        await page.evaluate(() => {
          document.getElementById('juniors-hints-shadow-host').shadowRoot.getElementById('pd-like').click();
        });
        const state2 = await page.evaluate(() => ({
          disabledTiles: Array.from(document.querySelectorAll('button[data-test*=challenge-tap-token]')).filter((b) => b.disabled).length,
          matchStats: window.__matchStats,
          insertDebug: window.__localStore.feedbackLogs[0]?.domSnapshot?.insertDebug || ''
        }));
        if (state2.disabledTiles !== 10 || state2.matchStats.deselectCount !== 0) {
          throw new Error('Match pairs failed: ' + JSON.stringify(state2));
        }
        if (!state2.insertDebug.includes('L5/R5') || !state2.insertDebug.includes('m=K10/C0/P0/F0')) {
          throw new Error('Unexpected insertDebug: ' + state2.insertDebug);
        }
        if (errors.length > 0) throw new Error('Console errors: ' + errors.join(' | '));
        results.push({ scenario: '2. Match Pairs Auto-Click & insertDebug', ok: true });
      } finally {
        cleanupListeners();
      }
    }

    // =========================================================================
    // SCENARIO 3: Word Bank Capitalization & Exact Tile Sequence
    // =========================================================================
    {
      const { errors, cleanupListeners } = await loadScenario('s3-word-bank.html');
      try {
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          return Boolean(sr && sr.getElementById('pd-insert-answer'));
        }, null, { timeout: 8000 });
        await page.evaluate(() => {
          document.getElementById('juniors-hints-shadow-host').shadowRoot.getElementById('pd-insert-answer').click();
        });
        await page.waitForFunction(() => Array.isArray(window.__clickedWords) && window.__clickedWords.length === 5, null, { timeout: 8000 });
        const clicked = await page.evaluate(() => window.__clickedWords);
        const expected = ['He', 'said', 'he', 'had', 'finished'];
        if (JSON.stringify(clicked) !== JSON.stringify(expected)) {
          throw new Error('Word bank sequence mismatch: got ' + JSON.stringify(clicked) + ', expected ' + JSON.stringify(expected));
        }
        if (errors.length > 0) throw new Error('Console errors: ' + errors.join(' | '));
        results.push({ scenario: '3. Word Bank Capitalization & Sequence', ok: true });
      } finally {
        cleanupListeners();
      }
    }

    // =========================================================================
    // SCENARIO 4: Fill-in-the-Blank Missing Span Only (#518)
    // =========================================================================
    {
      const { errors, cleanupListeners } = await loadScenario('s4-fill-blank.html');
      try {
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          return Boolean(sr && sr.getElementById('pd-insert-answer'));
        }, null, { timeout: 8000 });
        await page.evaluate(() => {
          document.getElementById('juniors-hints-shadow-host').shadowRoot.getElementById('pd-insert-answer').click();
        });
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          const btn = sr && sr.getElementById('pd-insert-answer');
          const txt = (btn && btn.textContent) || '';
          return txt.includes('Terketik');
        }, null, { timeout: 8000 });
        const state4 = await page.evaluate(() => ({
          value: document.getElementById('blank-input').value,
          inputEvents: window.__inputEvents,
          suggested: document.getElementById('juniors-hints-shadow-host')?.shadowRoot?.getElementById('pd-answer')?.textContent || ''
        }));
        if (state4.value !== 'meglio' || state4.inputEvents < 6) {
          throw new Error('Fill blank insertion failed: ' + JSON.stringify(state4));
        }
        if (errors.length > 0) throw new Error('Console errors: ' + errors.join(' | '));
        results.push({ scenario: '4. Fill-in-the-Blank Missing Span Only', ok: true });
      } finally {
        cleanupListeners();
      }
    }

    // =========================================================================
    // SCENARIO 5: Story Mode Standby -> Interactive -> Hold -> Continue Release
    // =========================================================================
    {
      const { errors, cleanupListeners } = await loadScenario('s5-story-mode.html');
      try {
        // Phase A: Passive dialogue -> Mode Story · Siaga & ZERO AI calls
        await page.waitForFunction(() => {
          const meta = document.getElementById('juniors-hints-shadow-host')?.shadowRoot?.getElementById('pd-meta')?.textContent || '';
          return meta.includes('Mode Story') && meta.includes('Siaga');
        }, null, { timeout: 8000 });
        const aiDuringStandby = await page.evaluate(() => window.__aiCallCount);
        if (aiDuringStandby !== 0) {
          throw new Error('Story passive standby fired ' + aiDuringStandby + ' unexpected AI call(s)');
        }

        // Phase B: Append active Story tap-word question -> leaves standby & calls AI
        await page.evaluate(() => {
          const root = document.getElementById('root');
          const cont = document.getElementById('duo-cont');
          cont.disabled = true;
          const q = document.createElement('div');
          q.setAttribute('data-test', 'stories-element');
          q.innerHTML = '<span>Tocca la parola che significa "zero persone".</span><div><button type="button" data-test="stories-token">mezzo</button><button type="button" data-test="stories-token">Nessuno</button><button type="button" data-test="stories-token">cornetto</button></div>';
          root.insertBefore(q, cont);
        });
        await page.waitForFunction(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          const meta = sr?.getElementById('pd-meta')?.textContent || '';
          const ans = sr?.getElementById('pd-answer')?.textContent || '';
          return !meta.includes('Siaga') && ans.includes('Nessuno');
        }, null, { timeout: 8000 });

        // Phase C: User answers question (tokens disabled, Continue enabled, element count unchanged at 3) -> MUST HOLD card!
        await page.evaluate(() => {
          document.querySelectorAll('[data-test="stories-token"]').forEach((b) => { b.disabled = true; });
          document.getElementById('duo-cont').disabled = false;
        });
        await page.waitForTimeout(550);
        const heldState = await page.evaluate(() => {
          const sr = document.getElementById('juniors-hints-shadow-host')?.shadowRoot;
          return {
            meta: sr?.getElementById('pd-meta')?.textContent || '',
            hasDislike: Boolean(sr?.getElementById('pd-dislike'))
          };
        });
        if (heldState.meta.includes('Siaga') || !heldState.hasDislike) {
          throw new Error('Story card failed to hold answered question before Continue: ' + JSON.stringify(heldState));
        }

        // Phase D: User clicks Continue -> element #4 appended -> releases cleanly back to Mode Story · Siaga!
        await page.evaluate(() => {
          const root = document.getElementById('root');
          const cont = document.getElementById('duo-cont');
          const line = document.createElement('div');
          line.setAttribute('data-test', 'stories-element');
          line.innerHTML = '<span>Lin: Davvero nessuno è venuto.</span>';
          root.insertBefore(line, cont);
        });
        await page.waitForFunction(() => {
          const meta = document.getElementById('juniors-hints-shadow-host')?.shadowRoot?.getElementById('pd-meta')?.textContent || '';
          return meta.includes('Mode Story') && meta.includes('Siaga');
        }, null, { timeout: 8000 });

        if (errors.length > 0) throw new Error('Console errors: ' + errors.join(' | '));
        results.push({ scenario: '5. Story Mode Standby / Hold / Release', ok: true });
      } finally {
        cleanupListeners();
      }
    }

    return { passed: results.length, total: 5, results };
  }`;
}

function main() {
  const startedAt = Date.now();
  process.on('SIGINT', () => {
    closeSessionQuietly();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    closeSessionQuietly();
    process.exit(143);
  });

  try {
    prepareFixtures();
    runPlaywrightCli(['open', '--browser=chromium', 'about:blank'], 'open');
    runPlaywrightCli(['resize', '1280', '800'], 'resize');
    const output = runPlaywrightCli(['run-code', buildScenarioRunnerCode()], 'e2e-suite');

    const resultMarker = output.indexOf('### Result');
    const summaryBlock = resultMarker >= 0 ? output.slice(resultMarker, resultMarker + 700) : output.slice(-500);
    if (!output.includes('"passed":5') && !output.includes('"passed": 5')) {
      throw new Error(`E2E suite did not confirm 5/5 passed:\n${summaryBlock}`);
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`QA E2E Chromium: 5/5 skenario kritis LULUS (${elapsedSec} dtk, 0 galat konsol).`);
  } finally {
    closeSessionQuietly();
  }
}

main();
