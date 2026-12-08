import {
  BILINGUAL_LEXICON,
  WORD_GLOSSARY_EN_TO_IT,
  WORD_GLOSSARY_IT_TO_EN,
} from './bilingualData';
import { buildZip, generateExtensionIconPng, ZipEntryInput } from './zipBuilder';

export interface ExtensionSourceFile {
  path: string;
  language: 'json' | 'javascript' | 'html' | 'css' | 'text';
  summary: string;
  content: string;
}

export function sanitizeApiOrigin(rawOrigin?: string): string {
  const candidate =
    typeof rawOrigin === 'string' && rawOrigin.trim()
      ? rawOrigin.trim()
      : typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';

  if (!candidate) return '';

  try {
    const parsed = new URL(candidate);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function resolveDefaultAiEndpoint(explicitOrigin?: string): string {
  const origin = sanitizeApiOrigin(explicitOrigin);
  return origin ? `${origin}/api/solve` : '';
}

function buildManifestJson(apiOrigin: string): string {
  const hostPermissions = ['https://*.duolingo.com/*'];
  if (apiOrigin) {
    hostPermissions.push(`${apiOrigin}/*`);
  }

  return JSON.stringify(
    {
      manifest_version: 3,
      name: "Junior's Hints — Study Helper for Duolingo",
      version: '1.2.0',
      description:
        "Don't tell Duo. Membantu belajar bahasa Italia dari Inggris dan bahasa Inggris dari Italia di Duolingo dengan kamus lokal, kamus kustom, Fallback AI aktif otomatis, dan tombol salin.",
      permissions: ['storage', 'activeTab', 'clipboardWrite'],
      host_permissions: hostPermissions,
      background: {
        service_worker: 'background.js',
      },
      action: {
        default_popup: 'popup.html',
        default_title: "Junior's Hints — Don't tell Duo",
        default_icon: {
          '16': 'icons/icon16.png',
          '48': 'icons/icon48.png',
          '128': 'icons/icon128.png',
        },
      },
      icons: {
        '16': 'icons/icon16.png',
        '48': 'icons/icon48.png',
        '128': 'icons/icon128.png',
      },
      content_scripts: [
        {
          matches: ['https://*.duolingo.com/*'],
          js: ['dictionary.js', 'content.js'],
          run_at: 'document_idle',
        },
      ],
    },
    null,
    2
  );
}

function buildBackgroundJs(defaultApiEndpoint: string): string {
  return `// Junior's Hints MV3 Background Service Worker (Don't tell Duo)
// Menangani permintaan Fallback AI dari content script dan popup agar bebas dari batasan CSP halaman Duolingo.
const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};

function isValidEndpointUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    return isHttps || isLocalHttp;
  } catch {
    return false;
  }
}

async function resolveEndpoint(overrideEndpoint) {
  if (isValidEndpointUrl(overrideEndpoint)) {
    return overrideEndpoint.trim();
  }
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    const stored = await chrome.storage.sync.get({ apiEndpoint: DEFAULT_API_ENDPOINT });
    if (isValidEndpointUrl(stored.apiEndpoint)) {
      return stored.apiEndpoint.trim();
    }
  }
  return DEFAULT_API_ENDPOINT;
}

async function handleAiSolve(payload, overrideEndpoint) {
  const endpoint = await resolveEndpoint(overrideEndpoint);
  if (!isValidEndpointUrl(endpoint)) {
    return {
      ok: false,
      error: 'URL server Fallback AI belum diatur. Buka popup Junior\\'s Hints untuk mengaturnya.',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        prompt: payload.prompt,
        direction: payload.direction,
        challengeType: payload.challengeType || 'translate_text',
        choices: Array.isArray(payload.choices) ? payload.choices.slice(0, 8) : undefined,
        wordBank: Array.isArray(payload.wordBank) ? payload.wordBank.slice(0, 24) : undefined,
      }),
    });

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error: 'Server Fallback AI memerlukan akses publik/login. Pastikan URL server dapat diakses.',
      };
    }

    const json = await resp.json();
    if (!resp.ok) {
      return {
        ok: false,
        error:
          (json && typeof json.error === 'string' && json.error) ||
          'Server Fallback AI mengembalikan kesalahan sementara.',
      };
    }

    if (!json || typeof json.primaryAnswer !== 'string' || !json.primaryAnswer.trim()) {
      return {
        ok: false,
        error: 'Respons Fallback AI tidak berisi jawaban yang valid.',
      };
    }

    return {
      ok: true,
      data: {
        primaryAnswer: json.primaryAnswer.trim(),
        alternatives: Array.isArray(json.alternatives) ? json.alternatives.slice(0, 2) : [],
        grammarNote:
          typeof json.grammarNote === 'string' && json.grammarNote.trim()
            ? json.grammarNote.trim()
            : 'Diselesaikan otomatis oleh Fallback AI.',
        choiceIndex: typeof json.choiceIndex === 'number' ? json.choiceIndex : undefined,
        wordOrder: Array.isArray(json.wordOrder) ? json.wordOrder : undefined,
      },
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, error: 'Permintaan Fallback AI melewati batas waktu.' };
    }
    return {
      ok: false,
      error: 'Tidak dapat menghubungi server Fallback AI. Kamus lokal & Kamus Kustom tetap aktif.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'AI_SOLVE' || !message.payload) {
      return false;
    }
    handleAiSolve(message.payload, message.apiEndpoint).then(sendResponse);
    return true;
  });
}
`;
}

function buildDictionaryJs(): string {
  const entries = BILINGUAL_LEXICON.map((item) => ({
    en: item.en,
    it: item.it,
    altEn: item.alternativesEn ?? [],
    altIt: item.alternativesIt ?? [],
    note: item.grammarNote,
    cat: item.category,
  }));

  return `// Kamus EN <-> IT Diperluas + Dukungan Kamus Kustom Junior's Hints
window.JuniorsHintsDict = (() => {
  const LEXICON = ${JSON.stringify(entries, null, 2)};
  const GLOSSARY_EN_IT = ${JSON.stringify(WORD_GLOSSARY_EN_TO_IT)};
  const GLOSSARY_IT_EN = ${JSON.stringify(WORD_GLOSSARY_IT_TO_EN)};

  function normalize(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .replace(/[’‘\`]/g, "'")
      .replace(/[.,!?;:"()]/g, '')
      .replace(/\\s+/g, ' ');
  }

  function searchList(norm, direction, list) {
    for (const item of list) {
      if (direction === 'en-it') {
        const candidates = [item.en, ...(item.altEn || [])];
        if (candidates.some((x) => normalize(x) === norm)) {
          return { answer: item.it, note: item.note || 'Entri kamus kustom Anda.' };
        }
      } else {
        const candidates = [item.it, ...(item.altIt || [])];
        if (candidates.some((x) => normalize(x) === norm)) {
          return { answer: item.en, note: item.note || 'Entri kamus kustom Anda.' };
        }
      }
    }
    return null;
  }

  function lookup(prompt, direction, customEntries) {
    const norm = normalize(prompt);
    if (!norm) return null;

    // 1. Prioritas utama: Kamus Kustom Pengguna
    if (Array.isArray(customEntries) && customEntries.length > 0) {
      const customHit = searchList(norm, direction, customEntries);
      if (customHit) {
        return { ...customHit, exact: true, source: 'Kamus Kustom' };
      }
    }

    // 2. Kamus Frasa Bawaan yang Diperluas
    const builtinHit = searchList(norm, direction, LEXICON);
    if (builtinHit) {
      return { ...builtinHit, exact: true, source: 'Kamus Bawaan' };
    }

    // 3. Fallback glosarium kata per kata
    const glossary = Object.assign(
      {},
      direction === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN
    );
    if (Array.isArray(customEntries)) {
      for (const item of customEntries) {
        const k = normalize(direction === 'en-it' ? item.en : item.it);
        const v = String(direction === 'en-it' ? item.it : item.en || '').trim();
        if (k && !k.includes(' ') && v) glossary[k] = v;
      }
    }

    const words = prompt.trim().split(/\\s+/);
    const mapped = words.map((w, idx) => {
      const clean = w.replace(/[.,!?;:]/g, '').toLowerCase();
      const hit = glossary[clean] || clean;
      return idx === 0 ? hit.charAt(0).toUpperCase() + hit.slice(1) : hit;
    });

    return {
      answer: mapped.join(' '),
      note: 'Kalimat belum ada di kamus frasa. Periksa kembali atau aktifkan Fallback AI.',
      exact: false,
      source: 'Glosarium Lokal',
    };
  }

  return { LEXICON, normalize, lookup };
})();
`;
}

function buildContentJs(defaultApiEndpoint: string): string {
  return `// Junior's Hints Content Script v1.2 (Don't tell Duo)
(() => {
  const HOST_ID = 'juniors-hints-shadow-host';
  const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
  let state = {
    enabled: true,
    direction: 'en-it',
    showGrammar: true,
    aiFallback: true,
    apiEndpoint: DEFAULT_API_ENDPOINT,
    customEntries: [],
    lastSignature: '',
  };

  function loadSettings(cb) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.get(
        {
          enabled: true,
          direction: 'en-it',
          showGrammar: true,
          aiFallback: true,
          apiEndpoint: DEFAULT_API_ENDPOINT,
          customEntries: [],
        },
        (res) => {
          state.enabled = Boolean(res.enabled);
          state.direction = res.direction === 'it-en' ? 'it-en' : 'en-it';
          state.showGrammar = Boolean(res.showGrammar);
          state.aiFallback = Boolean(res.aiFallback);
          state.apiEndpoint =
            typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
              ? res.apiEndpoint.trim()
              : DEFAULT_API_ENDPOINT;
          state.customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
          cb();
        }
      );
    } else {
      cb();
    }
  }

  function detectChallenge() {
    const root =
      document.querySelector('[data-test*="challenge"]') ||
      document.querySelector('main');
    if (!root) return null;

    const testAttr = (root.getAttribute('data-test') || '').toLowerCase();
    const textInput = root.querySelector(
      'textarea[data-test="challenge-translate-input"], textarea, input[type="text"]'
    );
    const isTextInput = Boolean(textInput);

    // Pembacaan prompt diperluas untuk soal standar, cerita, dialog, dan jenis latihan baru
    const promptEl =
      root.querySelector('[data-test="hint-sentence"]') ||
      root.querySelector('[data-test="challenge-translate-prompt"]') ||
      root.querySelector('[data-test="challenge-speak-prompt"]') ||
      root.querySelector('[data-test="challenge-dialogue-prompt"]') ||
      root.querySelector('h1 + div span[dir="ltr"]') ||
      root.querySelector('[dir="ltr"]');

    const promptText = promptEl ? promptEl.textContent.trim() : '';

    let type = 'translate_text';
    let typeLabel = 'Isian Teks';

    if (testAttr.includes('match')) {
      type = 'match_pairs';
      typeLabel = 'Pasangkan Kata';
    } else if (testAttr.includes('listen')) {
      type = 'listening_text';
      typeLabel = 'Latihan Mendengar';
    } else if (testAttr.includes('speak')) {
      type = 'speaking_hint';
      typeLabel = 'Latihan Bicara';
    } else if (
      testAttr.includes('assist') ||
      testAttr.includes('dialogue') ||
      testAttr.includes('readcomprehension') ||
      root.querySelector('[data-test="challenge-choice"]')
    ) {
      type = 'multiple_choice';
      typeLabel = 'Pilihan Ganda';
    } else if (!isTextInput && root.querySelector('[data-test="challenge-tap-token"]')) {
      type = 'word_bank';
      typeLabel = 'Susun Kata';
    } else if (testAttr.includes('complete') || testAttr.includes('gapfill')) {
      type = 'fill_blank';
      typeLabel = 'Lengkapi Kalimat';
    } else if (!isTextInput) {
      type = 'unknown_or_custom';
      typeLabel = 'Latihan Umum';
    }

    if (type === 'match_pairs') {
      const tokens = Array.from(
        root.querySelectorAll('[data-test*="challenge-tap-token"], button[data-test*="token"]')
      )
        .map((el) => el.textContent.trim())
        .filter(Boolean);
      const half = Math.floor(tokens.length / 2);
      const left = tokens.slice(0, half);
      const right = tokens.slice(half);
      const pairs = left.map((w) => {
        const res = window.JuniorsHintsDict.lookup(w, state.direction, state.customEntries);
        const match =
          right.find((r) => res && window.JuniorsHintsDict.normalize(r) === window.JuniorsHintsDict.normalize(res.answer)) ||
          (res ? res.answer : '?');
        return w + ' -> ' + match;
      });
      return {
        type,
        typeLabel,
        promptText: 'Cocokkan pasangan kata',
        isTextInput: false,
        answer: pairs.join(' · '),
        note: 'Cocokkan setiap kata kolom kiri dengan pasangannya di kolom kanan.',
        exact: true,
      };
    }

    if (!promptText) return null;

    if (type === 'speaking_hint') {
      return {
        type,
        typeLabel,
        promptText,
        isTextInput: false,
        answer: promptText,
        note: 'Ucapkan kalimat di atas dengan lantang sesuai pelafalan bahasa target.',
        exact: true,
      };
    }

    const choices = Array.from(root.querySelectorAll('[data-test="challenge-choice"]'))
      .map((el) => el.textContent.trim())
      .filter(Boolean)
      .slice(0, 8);
    const wordBank = Array.from(root.querySelectorAll('[data-test="challenge-tap-token"]'))
      .map((el) => el.textContent.trim())
      .filter(Boolean)
      .slice(0, 24);

    const solved = window.JuniorsHintsDict.lookup(promptText, state.direction, state.customEntries);
    if (!solved) return null;

    return {
      type,
      typeLabel,
      promptText,
      isTextInput,
      answer: solved.answer,
      note: solved.note,
      exact: solved.exact,
      source: solved.source || 'Kamus Lokal',
      choices,
      wordBank,
    };
  }

  function ensureOverlay() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.style.position = 'fixed';
      host.style.right = '20px';
      host.style.bottom = '20px';
      host.style.zIndex = '2147483647';
      document.body.appendChild(host);
      host.attachShadow({ mode: 'open' });
    }
    return host.shadowRoot;
  }

  function removeOverlay() {
    const host = document.getElementById(HOST_ID);
    if (host) host.remove();
  }

  function queryAiFallback(data) {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve({ ok: false, error: 'Layanan background ekstensi tidak tersedia.' });
        return;
      }
      chrome.runtime.sendMessage(
        {
          type: 'AI_SOLVE',
          apiEndpoint: state.apiEndpoint,
          payload: {
            prompt: data.promptText,
            direction: state.direction,
            challengeType: data.type,
            choices: data.choices,
            wordBank: data.wordBank,
          },
        },
        (resp) => {
          if (chrome.runtime.lastError || !resp) {
            resolve({
              ok: false,
              error: 'Gagal menghubungi service worker Fallback AI.',
            });
            return;
          }
          resolve(resp);
        }
      );
    });
  }

  function renderPopup(data, options) {
    const opts = options || {};
    if (!state.enabled || !data) {
      removeOverlay();
      return;
    }

    const shadow = ensureOverlay();
    const dirLabel = state.direction === 'en-it' ? 'Inggris -> Italia' : 'Italia -> Inggris';

    shadow.innerHTML = \`
      <style>
        .card {
          width: 352px;
          font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
          background: #ffffff;
          color: #0f172a;
          border: 1px solid #7dd3fc;
          border-radius: 14px;
          box-shadow: 0 14px 36px rgba(2, 106, 167, 0.15);
          padding: 16px;
        }
        .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 8px; }
        .brand { font-size: 13px; font-weight: 700; color: #0369a1; }
        .meta { font-size: 11px; color: #64748b; }
        .answer {
          font-size: 15px; font-weight: 700; color: #0f172a;
          background: #f0f9ff; border: 1px solid #bae6fd;
          border-radius: 10px; padding: 10px 12px; margin: 8px 0 10px; line-height: 1.45;
        }
        .note { font-size: 12px; color: #475569; line-height: 1.5; margin: 0 0 12px; }
        .note-err { color: #c2410c; }
        .actions { display: flex; gap: 8px; flex-wrap: wrap; }
        button {
          flex: 1; border: none; border-radius: 8px; padding: 9px 12px;
          font-size: 12px; font-weight: 600; cursor: pointer;
        }
        .btn-copy { background: #0369a1; color: #ffffff; }
        .btn-copy:hover { background: #075985; }
        .btn-ai { background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa; }
        .btn-ai:hover { background: #ffedd5; }
        .btn-close { flex: 0 0 auto; background: #f1f5f9; color: #334155; }
      </style>
      <div class="card" role="dialog" aria-label="Saran Jawaban Junior's Hints">
        <div class="head">
          <span class="brand">Junior's Hints</span>
          <span class="meta" id="pd-meta"></span>
        </div>
        <div class="answer" id="pd-answer"></div>
        <p class="note" id="pd-note"></p>
        <div class="actions" id="pd-actions"></div>
      </div>
    \`;

    // Gunakan textContent untuk semua nilai dinamis agar aman dari injeksi HTML
    const sourceSuffix = data.source ? ' · ' + data.source : '';
    shadow.getElementById('pd-meta').textContent = data.typeLabel + ' · ' + dirLabel + sourceSuffix;
    shadow.getElementById('pd-answer').textContent = data.answer;
    const noteEl = shadow.getElementById('pd-note');
    if (opts.loadingAi) {
      noteEl.textContent = 'Kalimat baru terdeteksi — sedang meminta Fallback AI...';
    } else if (opts.aiError) {
      noteEl.className = 'note note-err';
      noteEl.textContent = opts.aiError;
    } else if (state.showGrammar && data.note) {
      noteEl.textContent = data.note;
    } else {
      noteEl.remove();
    }

    const actions = shadow.getElementById('pd-actions');
    if (data.isTextInput) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-copy';
      copyBtn.textContent = 'Salin Jawaban';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(data.answer);
          copyBtn.textContent = 'Tersalin!';
          setTimeout(() => { copyBtn.textContent = 'Salin Jawaban'; }, 1800);
        } catch {
          copyBtn.textContent = 'Gagal menyalin';
        }
      });
      actions.appendChild(copyBtn);
    }

    if (!data.exact && !opts.loadingAi && state.apiEndpoint) {
      const aiBtn = document.createElement('button');
      aiBtn.type = 'button';
      aiBtn.className = 'btn-ai';
      aiBtn.textContent = 'Tanya AI';
      aiBtn.addEventListener('click', () => triggerAiSolve(data, state.lastSignature));
      actions.appendChild(aiBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-close';
    closeBtn.textContent = 'Tutup';
    closeBtn.addEventListener('click', () => removeOverlay());
    actions.appendChild(closeBtn);
  }

  async function triggerAiSolve(detected, sig) {
    renderPopup(detected, { loadingAi: true });
    const resp = await queryAiFallback(detected);
    if (state.lastSignature !== sig) return;

    if (resp && resp.ok && resp.data) {
      renderPopup({
        ...detected,
        answer: resp.data.primaryAnswer,
        note: resp.data.grammarNote,
        exact: true,
        source: 'Fallback AI',
      });
    } else {
      renderPopup(detected, {
        aiError:
          (resp && resp.error) ||
          'Fallback AI tidak merespons. Jawaban sementara memakai glosarium lokal.',
      });
    }
  }

  async function scanAndRender() {
    if (!state.enabled) {
      removeOverlay();
      return;
    }
    const detected = detectChallenge();
    const sig = detected
      ? JSON.stringify([
          detected.type,
          detected.promptText,
          state.direction,
          state.showGrammar,
          state.aiFallback,
          state.apiEndpoint,
          state.customEntries.length,
        ])
      : '';
    if (sig === state.lastSignature) return;
    state.lastSignature = sig;
    renderPopup(detected);

    if (detected && !detected.exact && state.aiFallback && state.apiEndpoint) {
      await triggerAiSolve(detected, sig);
    }
  }

  const observer = new MutationObserver(() => {
    scanAndRender();
  });

  loadSettings(() => {
    scanAndRender();
    observer.observe(document.body, { childList: true, subtree: true });
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(() => {
      state.lastSignature = '';
      loadSettings(scanAndRender);
    });
  }
})();
`;
}

function buildPopupHtml(): string {
  return `<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Junior's Hints</title>
    <link rel="stylesheet" href="popup.css" />
  </head>
  <body>
    <main class="shell">
      <header class="header">
        <h1>Junior's Hints</h1>
        <p class="subtitle">Don't tell Duo · EN ↔ IT</p>
      </header>

      <section class="panel">
        <label class="row">
          <span>Saran Otomatis di Lesson</span>
          <input type="checkbox" id="toggle-enabled" checked />
        </label>
        <label class="row">
          <span>Tampilkan Catatan Tata Bahasa</span>
          <input type="checkbox" id="toggle-grammar" checked />
        </label>
        <label class="row">
          <span>Mode Fallback AI (soal baru)</span>
          <input type="checkbox" id="toggle-ai" checked />
        </label>
      </section>

      <section class="panel">
        <span class="label">Arah Kursus</span>
        <div class="segmented" role="group" aria-label="Arah kursus bahasa">
          <button type="button" id="dir-en-it" class="seg-btn active">Inggris → Italia</button>
          <button type="button" id="dir-it-en" class="seg-btn">Italia → Inggris</button>
        </div>
      </section>

      <section class="panel">
        <span class="label">Tambah ke Kamus Kustom</span>
        <input id="custom-en" type="text" placeholder="Bahasa Inggris (mis. Good night)" />
        <input id="custom-it" type="text" placeholder="Bahasa Italia (mis. Buonanotte)" />
        <button type="button" id="custom-save" class="btn-primary">Simpan ke Kamus</button>
        <p id="custom-count" class="hint"></p>
      </section>

      <section class="panel">
        <label class="label" for="quick-input">Uji Kalimat Cepat</label>
        <input
          id="quick-input"
          type="text"
          placeholder="Contoh: Good morning, how are you?"
        />
        <div id="quick-result" class="result hidden">
          <div id="quick-answer" class="result-text"></div>
          <p id="quick-note" class="hint"></p>
          <div class="btn-row">
            <button type="button" id="quick-copy" class="btn-primary">Salin Jawaban</button>
            <button type="button" id="quick-ai" class="btn-secondary">Tanya AI</button>
          </div>
        </div>
      </section>

      <details class="panel">
        <summary class="label summary-toggle">Pengaturan Server Fallback AI</summary>
        <input
          id="ai-endpoint"
          type="url"
          placeholder="https://.../api/solve"
          aria-label="Alamat server Fallback AI"
        />
        <div class="btn-row">
          <button type="button" id="ai-endpoint-save" class="btn-primary">Simpan URL</button>
          <button type="button" id="ai-endpoint-reset" class="btn-secondary">Reset</button>
        </div>
        <p id="ai-endpoint-msg" class="hint"></p>
      </details>
    </main>
    <script src="dictionary.js"></script>
    <script src="popup.js"></script>
  </body>
</html>
`;
}

function buildPopupCss(): string {
  return `* { box-sizing: border-box; }
body {
  margin: 0;
  width: 344px;
  font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
  background: #f8fafc;
  color: #0f172a;
}
.shell { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.header h1 { margin: 0; font-size: 17px; font-weight: 700; color: #0369a1; }
.subtitle { margin: 2px 0 0; font-size: 12px; font-weight: 600; color: #ea580c; }
.panel {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 11px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.summary-toggle { cursor: pointer; user-select: none; }
details.panel[open] .summary-toggle { margin-bottom: 4px; }
.row { display: flex; justify-content: space-between; align-items: center; font-size: 13px; cursor: pointer; }
.row input[type="checkbox"] { accent-color: #0369a1; }
.label { font-size: 12px; font-weight: 600; color: #475569; }
.hint { margin: 0; font-size: 11px; color: #64748b; line-height: 1.4; }
.segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  background: #f0f9ff;
  border: 1px solid #e0f2fe;
  padding: 4px;
  border-radius: 8px;
}
.seg-btn {
  border: none;
  background: transparent;
  padding: 7px 8px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 6px;
  color: #475569;
  cursor: pointer;
}
.seg-btn.active {
  background: #ffffff;
  color: #0369a1;
  box-shadow: 0 1px 2px rgba(2, 106, 167, 0.12);
}
input[type="text"], input[type="url"] {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-size: 12px;
}
.result {
  background: #f0f9ff;
  border: 1px solid #bae6fd;
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.result.hidden { display: none; }
.result-text { font-size: 14px; font-weight: 600; }
.btn-row { display: flex; gap: 6px; }
.btn-primary {
  flex: 1;
  background: #0369a1;
  color: #ffffff;
  border: none;
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.btn-primary:hover { background: #075985; }
.btn-secondary {
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.btn-secondary:hover { background: #ffedd5; }
`;
}

function buildPopupJs(defaultApiEndpoint: string): string {
  return `const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};

function isValidEndpointUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    return isHttps || isLocalHttp;
  } catch {
    return false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const toggleEnabled = document.getElementById('toggle-enabled');
  const toggleGrammar = document.getElementById('toggle-grammar');
  const toggleAi = document.getElementById('toggle-ai');
  const dirEnIt = document.getElementById('dir-en-it');
  const dirItEn = document.getElementById('dir-it-en');
  const customEn = document.getElementById('custom-en');
  const customIt = document.getElementById('custom-it');
  const customSave = document.getElementById('custom-save');
  const customCount = document.getElementById('custom-count');
  const quickInput = document.getElementById('quick-input');
  const quickResult = document.getElementById('quick-result');
  const quickAnswer = document.getElementById('quick-answer');
  const quickNote = document.getElementById('quick-note');
  const quickCopy = document.getElementById('quick-copy');
  const quickAi = document.getElementById('quick-ai');
  const aiEndpointInput = document.getElementById('ai-endpoint');
  const aiEndpointSave = document.getElementById('ai-endpoint-save');
  const aiEndpointReset = document.getElementById('ai-endpoint-reset');
  const aiEndpointMsg = document.getElementById('ai-endpoint-msg');

  let currentDirection = 'en-it';
  let customEntries = [];
  let currentEndpoint = DEFAULT_API_ENDPOINT;

  function renderCustomCount() {
    customCount.textContent = customEntries.length + ' entri tersimpan di kamus kustom.';
  }

  function updateDirectionUI(dir) {
    currentDirection = dir;
    dirEnIt.classList.toggle('active', dir === 'en-it');
    dirItEn.classList.toggle('active', dir === 'it-en');
    runQuickLookup();
  }

  function save(patch) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set(patch);
    }
  }

  function runQuickLookup() {
    const val = quickInput.value.trim();
    if (!val) {
      quickResult.classList.add('hidden');
      return;
    }
    const res = window.JuniorsHintsDict.lookup(val, currentDirection, customEntries);
    if (res) {
      quickAnswer.textContent = res.answer;
      quickNote.textContent = res.note || '';
      quickResult.classList.remove('hidden');
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(
      {
        enabled: true,
        direction: 'en-it',
        showGrammar: true,
        aiFallback: true,
        apiEndpoint: DEFAULT_API_ENDPOINT,
        customEntries: [],
      },
      (res) => {
        toggleEnabled.checked = Boolean(res.enabled);
        toggleGrammar.checked = Boolean(res.showGrammar);
        toggleAi.checked = Boolean(res.aiFallback);
        currentEndpoint =
          typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
            ? res.apiEndpoint.trim()
            : DEFAULT_API_ENDPOINT;
        aiEndpointInput.value = currentEndpoint;
        customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
        renderCustomCount();
        updateDirectionUI(res.direction === 'it-en' ? 'it-en' : 'en-it');
      }
    );
  } else {
    aiEndpointInput.value = DEFAULT_API_ENDPOINT;
    renderCustomCount();
  }

  toggleEnabled.addEventListener('change', () => save({ enabled: toggleEnabled.checked }));
  toggleGrammar.addEventListener('change', () => save({ showGrammar: toggleGrammar.checked }));
  toggleAi.addEventListener('change', () => save({ aiFallback: toggleAi.checked }));
  dirEnIt.addEventListener('click', () => {
    updateDirectionUI('en-it');
    save({ direction: 'en-it' });
  });
  dirItEn.addEventListener('click', () => {
    updateDirectionUI('it-en');
    save({ direction: 'it-en' });
  });

  customSave.addEventListener('click', () => {
    const en = customEn.value.trim();
    const it = customIt.value.trim();
    if (!en || !it) return;
    customEntries = [{ en, it, note: 'Entri kamus kustom Anda.' }, ...customEntries];
    save({ customEntries });
    customEn.value = '';
    customIt.value = '';
    renderCustomCount();
    runQuickLookup();
  });

  quickInput.addEventListener('input', runQuickLookup);
  quickCopy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(quickAnswer.textContent);
    quickCopy.textContent = 'Tersalin!';
    setTimeout(() => { quickCopy.textContent = 'Salin Jawaban'; }, 1600);
  });

  quickAi.addEventListener('click', () => {
    const val = quickInput.value.trim();
    if (!val || typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }
    quickAi.textContent = 'Memuat...';
    quickAi.disabled = true;
    chrome.runtime.sendMessage(
      {
        type: 'AI_SOLVE',
        apiEndpoint: currentEndpoint,
        payload: {
          prompt: val,
          direction: currentDirection,
          challengeType: 'translate_text',
        },
      },
      (resp) => {
        quickAi.textContent = 'Tanya AI';
        quickAi.disabled = false;
        if (resp && resp.ok && resp.data) {
          quickAnswer.textContent = resp.data.primaryAnswer;
          quickNote.textContent = resp.data.grammarNote || 'Diselesaikan oleh Fallback AI.';
          quickResult.classList.remove('hidden');
        } else {
          quickNote.textContent =
            (resp && resp.error) || 'Gagal menghubungi Fallback AI.';
        }
      }
    );
  });

  aiEndpointSave.addEventListener('click', () => {
    const candidate = aiEndpointInput.value.trim();
    if (!isValidEndpointUrl(candidate)) {
      aiEndpointMsg.textContent = 'URL harus diawali https:// (atau http://localhost).';
      return;
    }
    currentEndpoint = candidate;
    save({ apiEndpoint: candidate });
    aiEndpointMsg.textContent = 'URL server Fallback AI tersimpan.';
  });

  aiEndpointReset.addEventListener('click', () => {
    currentEndpoint = DEFAULT_API_ENDPOINT;
    aiEndpointInput.value = DEFAULT_API_ENDPOINT;
    save({ apiEndpoint: DEFAULT_API_ENDPOINT });
    aiEndpointMsg.textContent = 'Dikembalikan ke URL server bawaan.';
  });
});
`;
}

function buildReadmeTxt(defaultApiEndpoint: string): string {
  return `Junior's Hints — Study Helper for Duolingo (v1.2)
Tagline: Don't tell Duo
==================================================================

Fitur Utama:
- Kamus frasa & glosarium EN <-> IT yang diperluas (berjalan 100% lokal).
- Kamus Kustom pengguna langsung di popup toolbar (tersimpan di chrome.storage.sync).
- Deteksi jenis lesson luas (isian teks, susun kata, pilihan ganda, pasangkan kata, lengkapi kalimat, mendengar, bicara, dialog).
- Tombol Salin Jawaban otomatis untuk setiap soal isian teks.
- Mode Fallback AI aktif secara default melalui background service worker (${defaultApiEndpoint || 'dapat diatur di popup'}).

Cara Memasang di Google Chrome atau Brave Browser:
1. Ekstrak file ZIP ini ke sebuah folder di komputer Anda.
2. Buka chrome://extensions (Chrome) atau brave://extensions (Brave).
3. Aktifkan "Mode pengembang" (Developer mode) di sudut kanan atas.
4. Klik "Muat yang belum dibuka" (Load unpacked) lalu pilih folder hasil ekstrak.
5. Buka https://www.duolingo.com dan mulai lesson EN <-> IT.
`;
}

export function getExtensionSourceFiles(explicitApiOrigin?: string): ExtensionSourceFile[] {
  const apiOrigin = sanitizeApiOrigin(explicitApiOrigin);
  const defaultApiEndpoint = resolveDefaultAiEndpoint(apiOrigin);

  return [
    {
      path: 'manifest.json',
      language: 'json',
      summary: 'Konfigurasi Manifest V3 v1.2 dengan service worker & izin server Fallback AI',
      content: buildManifestJson(apiOrigin),
    },
    {
      path: 'background.js',
      language: 'javascript',
      summary: 'Service worker MV3 yang meneruskan permintaan Fallback AI ke /api/solve secara aman',
      content: buildBackgroundJs(defaultApiEndpoint),
    },
    {
      path: 'content.js',
      language: 'javascript',
      summary: 'Detektor DOM Duolingo diperluas, prioritas Kamus Kustom, Fallback AI otomatis, & popup Shadow DOM dengan tombol Salin',
      content: buildContentJs(defaultApiEndpoint),
    },
    {
      path: 'dictionary.js',
      language: 'javascript',
      summary: 'Kamus frasa & glosarium EN ↔ IT diperluas + pencocokan Kamus Kustom',
      content: buildDictionaryJs(),
    },
    {
      path: 'popup.html',
      language: 'html',
      summary: 'Antarmuka popup toolbar dengan Kamus Kustom, Fallback AI aktif, & pengaturan URL server',
      content: buildPopupHtml(),
    },
    {
      path: 'popup.js',
      language: 'javascript',
      summary: 'Logika sinkronisasi chrome.storage.sync, tombol Tanya AI, & validasi URL server',
      content: buildPopupJs(defaultApiEndpoint),
    },
    {
      path: 'popup.css',
      language: 'css',
      summary: 'Gaya visual antarmuka popup toolbar',
      content: buildPopupCss(),
    },
    {
      path: 'README.txt',
      language: 'text',
      summary: 'Panduan singkat pemasangan Load Unpacked di Chrome & Brave',
      content: buildReadmeTxt(defaultApiEndpoint),
    },
  ];
}

export function createExtensionZipBytes(explicitApiOrigin?: string): Uint8Array {
  const sourceFiles = getExtensionSourceFiles(explicitApiOrigin);
  const entries: ZipEntryInput[] = sourceFiles.map((f) => ({
    name: `juniors-hints-extension/${f.path}`,
    content: f.content,
  }));

  entries.push(
    { name: 'juniors-hints-extension/icons/icon16.png', content: generateExtensionIconPng(16) },
    { name: 'juniors-hints-extension/icons/icon48.png', content: generateExtensionIconPng(48) },
    { name: 'juniors-hints-extension/icons/icon128.png', content: generateExtensionIconPng(128) }
  );

  return buildZip(entries);
}
