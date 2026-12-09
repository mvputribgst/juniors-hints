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
  const hostPermissions = [
    'https://*.duolingo.com/*',
    'https://api.mymemory.translated.net/*',
  ];
  if (apiOrigin) {
    hostPermissions.push(`${apiOrigin}/*`);
  }

  return JSON.stringify(
    {
      manifest_version: 3,
      name: "Junior's Hints — Study Helper for Duolingo",
      version: '1.5.0',
      description:
        "Don't tell Duo. Membantu belajar bahasa Italia ↔ Inggris di Duolingo dengan deteksi bahasa otomatis, pencocokan opsi pilihan ganda dua arah, Kamus Kustom, Auto-Learn multi-sinonim, Fallback AI, & cadangan JSON.",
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
      options_ui: {
        page: 'options.html',
        open_in_tab: true,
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
  return `// Junior's Hints MV3 Background Service Worker v1.5.0 (Don't tell Duo)
// 1) Mencoba server Gemini Fallback AI (/api/solve) tanpa memicu error redirect CORS.
// 2) Jika server preview belum dipublikasikan/butuh login, otomatis beralih ke cadangan terjemahan daring EN <-> IT
//    lengkap dengan pencocokan arti balik (reverse lookup) untuk soal Pilihan Ganda.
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

function normalizeText(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .replace(/[’‘\`]/g, "'")
    .replace(/[.,!?;:"()]/g, '')
    .replace(/\\s+/g, ' ');
}

function cleanChoiceText(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/^[1-9]\\s*\\n+\\s*/, '')
    .replace(/^[1-9]\\s*[.)]\\s+/, '')
    .replace(/^[1-9](?=[A-Za-zÀ-ÿ])/, '')
    .replace(/\\s+/g, ' ')
    .trim();
}

const MATCH_STOPWORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'is', 'are',
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'di', 'da', 'su', 'per',
]);

function contentTokens(str) {
  return normalizeText(str)
    .split(/\\s+/)
    .filter((t) => t.length > 0 && !MATCH_STOPWORDS.has(t));
}

function scoreTranslationMatch(candidate, target) {
  const nc = normalizeText(candidate);
  const nt = normalizeText(target);
  if (!nc || !nt) return 0;
  if (nc === nt) return 100;

  const cTokens = contentTokens(candidate);
  const tTokens = contentTokens(target);
  if (cTokens.length === 0 || tTokens.length === 0) return 0;

  if (cTokens.length === 1 && tTokens.length === 1) {
    return cTokens[0] === tTokens[0] ? 95 : 0;
  }

  const tSet = new Set(tTokens);
  let overlap = 0;
  for (const tok of cTokens) {
    if (tSet.has(tok)) overlap += 1;
  }
  if (overlap === 0) return 0;

  const precision = overlap / cTokens.length;
  const recall = overlap / tTokens.length;
  const f1 = (2 * precision * recall) / (precision + recall);
  return Math.round(f1 * 80);
}

function pickBestChoice(candidates, choices) {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const cleanCandidates = (Array.isArray(candidates) ? candidates : [])
    .map((c) => String(c || '').trim())
    .filter(Boolean);
  if (cleanCandidates.length === 0) return null;

  let best = null;
  for (let i = 0; i < choices.length; i++) {
    const choiceText = cleanChoiceText(choices[i]);
    if (!choiceText) continue;
    for (const cand of cleanCandidates) {
      const score = scoreTranslationMatch(cand, choiceText);
      if (score >= 60 && (!best || score > best.score)) {
        best = { index: i, text: choiceText, score };
      }
    }
  }
  return best;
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

async function fetchMyMemoryCandidates(text, langpair, signal) {
  const clean = String(text || '').trim().slice(0, 400);
  if (!clean) return [];
  const url =
    'https://api.mymemory.translated.net/get?q=' +
    encodeURIComponent(clean) +
    '&langpair=' +
    encodeURIComponent(langpair);

  try {
    const resp = await fetch(url, { signal });
    if (!resp.ok) return [];
    const json = await resp.json();
    const out = [];
    const mainText =
      json && json.responseData && typeof json.responseData.translatedText === 'string'
        ? json.responseData.translatedText.trim()
        : '';
    if (mainText) out.push(mainText);
    if (Array.isArray(json.matches)) {
      for (const m of json.matches.slice(0, 10)) {
        if (m && typeof m.translation === 'string' && m.translation.trim()) {
          out.push(m.translation.trim());
        }
      }
    }
    return Array.from(new Set(out));
  } catch {
    return [];
  }
}

async function queryPublicTranslationFallback(payload) {
  const prompt = String(payload.prompt || '').trim().slice(0, 400);
  if (!prompt) return null;

  const langpair = payload.direction === 'it-en' ? 'it|en' : 'en|it';
  const reversePair = payload.direction === 'it-en' ? 'en|it' : 'it|en';
  const cleanChoices = Array.isArray(payload.choices)
    ? payload.choices.map(cleanChoiceText).filter(Boolean).slice(0, 8)
    : [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 11000);

  try {
    const forwardCandidates = await fetchMyMemoryCandidates(prompt, langpair, controller.signal);
    const mainText = forwardCandidates[0] || '';

    let matchedChoice = pickBestChoice(forwardCandidates, cleanChoices);
    let matchedViaReverse = false;

    // Jika Pilihan Ganda belum cocok 1 arah (mis. treatment -> trattamento, tapi opsinya "cura"),
    // terjemahkan balik setiap opsi secara paralel untuk mencari sinonim yang tepat!
    if (!matchedChoice && cleanChoices.length > 0) {
      const reverseLists = await Promise.all(
        cleanChoices.slice(0, 6).map((choice) =>
          fetchMyMemoryCandidates(choice, reversePair, controller.signal)
        )
      );
      let bestReverse = null;
      for (let i = 0; i < reverseLists.length; i++) {
        const revCandidates = reverseLists[i] || [];
        for (const rev of revCandidates) {
          const score = scoreTranslationMatch(rev, prompt);
          if (score >= 55 && (!bestReverse || score > bestReverse.score)) {
            bestReverse = { index: i, text: cleanChoices[i], score, rev };
          }
        }
      }
      if (bestReverse) {
        matchedChoice = bestReverse;
        matchedViaReverse = true;
      }
    }

    if (!mainText && !matchedChoice) return null;

    const primaryAnswer = matchedChoice ? matchedChoice.text : mainText;
    const alternatives = Array.from(
      new Set(
        forwardCandidates.filter((c) => normalizeText(c) !== normalizeText(primaryAnswer))
      )
    ).slice(0, 2);

    const hasChoices = cleanChoices.length > 0;
    const choiceMatched = Boolean(matchedChoice);

    let grammarNote =
      'Terjemahan otomatis via cadangan daring EN <-> IT. Untuk catatan tata bahasa AI penuh, deploy aplikasi ke URL publik.';
    if (matchedChoice && matchedViaReverse) {
      grammarNote =
        'Cocok dengan Opsi ' +
        (matchedChoice.index + 1) +
        ' melalui pencocokan arti balik dari pilihan layar.';
    } else if (matchedChoice) {
      grammarNote =
        'Cocok dengan Opsi ' +
        (matchedChoice.index + 1) +
        ' (cadangan terjemahan daring EN <-> IT).';
    } else if (hasChoices) {
      grammarNote =
        'Arti umum "' +
        mainText +
        '" tidak persis ada di pilihan layar. Periksa sinonim terdekat dari opsi yang tersedia.';
    }

    return {
      ok: true,
      data: {
        primaryAnswer,
        alternatives,
        grammarNote,
        choiceIndex: matchedChoice ? matchedChoice.index : undefined,
        choiceMatched: hasChoices ? choiceMatched : true,
        source: matchedViaReverse ? 'Terjemahan Daring (Arti Balik)' : 'Terjemahan Daring',
      },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function queryGeminiServer(endpoint, payload) {
  if (!isValidEndpointUrl(endpoint)) return null;

  const cleanChoices = Array.isArray(payload.choices)
    ? payload.choices.map(cleanChoiceText).filter(Boolean).slice(0, 8)
    : [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      redirect: 'manual',
      signal: controller.signal,
      body: JSON.stringify({
        prompt: payload.prompt,
        direction: payload.direction,
        challengeType: payload.challengeType || 'translate_text',
        choices: cleanChoices.length > 0 ? cleanChoices : undefined,
        wordBank: Array.isArray(payload.wordBank) ? payload.wordBank.slice(0, 24) : undefined,
      }),
    });

    // Hindari error CORS saat URL preview AI Studio mengarahkan ke halaman login (302)
    if (resp.type === 'opaqueredirect' || (resp.status >= 300 && resp.status < 400)) {
      return null;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !contentType.includes('application/json')) {
      return null;
    }

    const json = await resp.json();
    if (!json || typeof json.primaryAnswer !== 'string' || !json.primaryAnswer.trim()) {
      return null;
    }

    let primaryAnswer = json.primaryAnswer.trim();
    let choiceIndex = typeof json.choiceIndex === 'number' ? json.choiceIndex : undefined;
    let choiceMatched = true;

    if (cleanChoices.length > 0) {
      const snapped = pickBestChoice([primaryAnswer, ...(Array.isArray(json.alternatives) ? json.alternatives : [])], cleanChoices);
      if (snapped) {
        choiceIndex = snapped.index;
        primaryAnswer = snapped.text;
        choiceMatched = true;
      } else if (typeof choiceIndex === 'number' && choiceIndex >= 0 && choiceIndex < cleanChoices.length) {
        primaryAnswer = cleanChoices[choiceIndex];
        choiceMatched = true;
      } else {
        choiceIndex = undefined;
        choiceMatched = false;
      }
    }

    return {
      ok: true,
      data: {
        primaryAnswer,
        alternatives: Array.isArray(json.alternatives) ? json.alternatives.slice(0, 2) : [],
        grammarNote:
          typeof json.grammarNote === 'string' && json.grammarNote.trim()
            ? json.grammarNote.trim()
            : 'Diselesaikan otomatis oleh Fallback AI.',
        choiceIndex,
        choiceMatched,
        wordOrder: Array.isArray(json.wordOrder) ? json.wordOrder : undefined,
        source: 'Fallback AI',
      },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleAiSolve(payload, overrideEndpoint) {
  const endpoint = await resolveEndpoint(overrideEndpoint);

  // 1. Prioritas pertama: Server Gemini AI (/api/solve)
  const geminiResult = await queryGeminiServer(endpoint, payload);
  if (geminiResult) {
    return geminiResult;
  }

  // 2. Cadangan otomatis tanpa login/API key jika server preview butuh auth atau offline
  const publicResult = await queryPublicTranslationFallback(payload);
  if (publicResult) {
    return publicResult;
  }

  return {
    ok: false,
    error: 'Tidak dapat menghubungi layanan Fallback AI maupun cadangan daring. Kamus lokal & Kamus Kustom tetap aktif.',
  };
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false;
    if (message.type === 'OPEN_OPTIONS') {
      if (chrome.runtime.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
      sendResponse({ ok: true });
      return false;
    }
    if (message.type !== 'AI_SOLVE' || !message.payload) {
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

  function stripAccents(str) {
    return String(str || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
  }

  function cleanChoiceText(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    return trimmed
      .replace(/^[1-9]\\s*\\n+\\s*/, '')
      .replace(/^[1-9]\\s*[.)]\\s+/, '')
      .replace(/^[1-9](?=[A-Za-zÀ-ÿ])/, '')
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function looseEqual(a, b) {
    const na = stripAccents(normalize(a));
    const nb = stripAccents(normalize(b));
    return Boolean(na && nb && na === nb);
  }

  function collectAllInList(norm, direction, list, defaultNote) {
    const hits = [];
    if (!Array.isArray(list)) return hits;
    for (const item of list) {
      if (direction === 'en-it') {
        const candidates = [item.en, ...(item.altEn || [])];
        if (candidates.some((x) => normalize(x) === norm)) {
          hits.push({
            answers: [item.it, ...(item.altIt || [])].filter(Boolean),
            note: item.note || defaultNote,
          });
        }
      } else {
        const candidates = [item.it, ...(item.altIt || [])];
        if (candidates.some((x) => normalize(x) === norm)) {
          hits.push({
            answers: [item.en, ...(item.altEn || [])].filter(Boolean),
            note: item.note || defaultNote,
          });
        }
      }
    }
    return hits;
  }

  function lookupAll(prompt, direction, customEntries, learnedEntries) {
    const norm = normalize(prompt);
    if (!norm) return null;

    const groups = [
      { source: 'Kamus Kustom', hits: collectAllInList(norm, direction, customEntries, 'Entri kamus kustom Anda.') },
      { source: 'Auto-Learn', hits: collectAllInList(norm, direction, learnedEntries, 'Dipelajari otomatis dari Fallback AI (tersimpan offline).') },
      { source: 'Kamus Bawaan', hits: collectAllInList(norm, direction, LEXICON, '') },
    ];

    const answers = [];
    const seen = new Set();
    let topSource = null;
    let topNote = '';

    for (const g of groups) {
      if (g.hits.length === 0) continue;
      if (!topSource) {
        topSource = g.source;
        topNote = g.hits[0].note;
      }
      for (const h of g.hits) {
        for (const a of h.answers) {
          const key = stripAccents(normalize(a));
          if (!key || seen.has(key)) continue;
          seen.add(key);
          answers.push(a);
        }
      }
    }

    if (!topSource || answers.length === 0) return null;
    return {
      answer: answers[0],
      allAnswers: answers,
      note: topNote,
      exact: true,
      source: topSource,
    };
  }

  function lookup(prompt, direction, customEntries, learnedEntries) {
    const norm = normalize(prompt);
    if (!norm) return null;

    const exactHit = lookupAll(prompt, direction, customEntries, learnedEntries);
    if (exactHit) return exactHit;

    // Fallback glosarium kata per kata
    const glossary = Object.assign(
      {},
      direction === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN
    );
    if (Array.isArray(learnedEntries)) {
      for (const item of learnedEntries) {
        const k = normalize(direction === 'en-it' ? item.en : item.it);
        const v = String(direction === 'en-it' ? item.it : item.en || '').trim();
        if (k && !k.includes(' ') && v) glossary[k] = v;
      }
    }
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
      allAnswers: [mapped.join(' ')],
      note: 'Kalimat belum ada di kamus frasa. Periksa kembali atau aktifkan Fallback AI.',
      exact: false,
      source: 'Glosarium Lokal',
    };
  }

  function matchChoiceLocally(prompt, direction, choices, customEntries, learnedEntries) {
    if (!Array.isArray(choices) || choices.length === 0) return null;
    const cleanedChoices = choices.map(cleanChoiceText);

    // 1. Cek semua kandidat terjemahan langsung (termasuk multi-sinonim Auto-Learn & Kamus Kustom)
    const forward = lookupAll(prompt, direction, customEntries, learnedEntries);
    const forwardCandidates = forward ? [...forward.allAnswers] : [];
    const directGlossary = direction === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;
    const directG = directGlossary[normalize(prompt)];
    if (directG) forwardCandidates.push(directG);

    for (let i = 0; i < cleanedChoices.length; i++) {
      const ch = cleanedChoices[i];
      if (!ch) continue;
      if (forwardCandidates.some((cand) => looseEqual(cand, ch))) {
        return {
          index: i,
          text: ch,
          source: forward ? forward.source : 'Glosarium Lokal',
          note: forward ? forward.note : '',
        };
      }
    }

    // 2. Reverse lookup lokal: terjemahkan balik tiap opsi ke bahasa soal
    const reverseDir = direction === 'en-it' ? 'it-en' : 'en-it';
    const reverseGlossary = reverseDir === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;
    for (let i = 0; i < cleanedChoices.length; i++) {
      const ch = cleanedChoices[i];
      if (!ch) continue;
      const revHit = lookupAll(ch, reverseDir, customEntries, learnedEntries);
      const revList = revHit ? [...revHit.allAnswers] : [];
      const revG = reverseGlossary[normalize(ch)];
      if (revG) revList.push(revG);
      if (revList.some((rev) => looseEqual(rev, prompt))) {
        return {
          index: i,
          text: ch,
          source: revHit ? revHit.source : 'Kamus Lokal (Arti Balik)',
          note: 'Cocok lewat pencocokan arti balik kamus lokal.',
        };
      }
    }

    return null;
  }

  function matchWordBankLocally(prompt, direction, wordBank, customEntries, learnedEntries) {
    if (!Array.isArray(wordBank) || wordBank.length === 0) return null;
    const hit = lookupAll(prompt, direction, customEntries, learnedEntries);
    if (!hit) return null;

    for (const candidate of hit.allAnswers) {
      const tokens = candidate.replace(/[.,!?;:]/g, '').split(/\\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      const pool = [...wordBank];
      const ordered = [];
      let allFound = true;
      for (const tok of tokens) {
        const idx = pool.findIndex((t) => looseEqual(t, tok));
        if (idx === -1) {
          allFound = false;
          break;
        }
        ordered.push(pool[idx]);
        pool.splice(idx, 1);
      }
      if (allFound) {
        return {
          answer: ordered.join(' '),
          source: hit.source,
          note: hit.note,
          fullyMatched: true,
        };
      }
    }
    return null;
  }

  const EN_STOP = new Set([
    'the','a','an','is','are','am','was','were','be','been','have','has','had','do','does','did',
    'will','would','should','could','can','i','you','he','she','it','we','they','me','him','her','us','them',
    'my','your','his','our','their','this','that','these','those','and','or','but','with','without','for','from','to','of','at','on','in','into','about','near','before','after',
    'what','where','when','who','why','how','which','not','yes','no','please','thank','thanks','sorry','excuse',
    'good','morning','evening','night','very','much','many','some','any','like','want','need','know','think','go','going','went','come','eat','drink','speak','read','write','work','study','live','visit','visited',
    'water','apple','bread','coffee','milk','book','boy','girl','man','woman','train','station','tomorrow','today','yesterday','dinner','quiet','river'
  ]);
  const IT_STOP = new Set([
    'il','lo','la','i','gli','le','un','uno','una','sono','sei','e','è','siamo','siete','ero','era','erano',
    'ho','hai','ha','abbiamo','avete','hanno','io','tu','lui','lei','noi','voi','loro','mi','ti','ci','vi','si',
    'mio','mia','miei','mie','tuo','tua','suo','sua','nostro','nostra','vostro','questo','questa','questi','queste','quello','quella',
    'o','ma','con','senza','per','da','di','del','della','dello','dei','degli','delle','al','alla','allo','ai','agli','alle','nel','nella','nello','nei','negli','nelle',
    'sul','sulla','sullo','su','tra','fra','vicino','prima','dopo','che','chi','dove','quando','come','perche','perché','quale','quanti','quanto',
    'non','si','sì','grazie','prego','scusi','scusa','buongiorno','buonasera','buonanotte','ciao','arrivederci','molto','tutto','tutti',
    'vorrei','voglio','posso','devo','mangio','mangiamo','bevo','beviamo','parlo','parla','legge','leggo','scrivo','lavoro','studio','studia','vivo','parte',
    'acqua','mela','pane','caffe','caffè','latte','libro','ragazzo','ragazza','uomo','donna','stazione','treno','domani','oggi','ieri','cena','fiume','fresco','italiano','inglese'
  ]);

  function normalizeLangTag(tag) {
    if (typeof tag !== 'string') return null;
    const c = tag.trim().toLowerCase();
    if (c === 'it' || c.startsWith('it-')) return 'it';
    if (c === 'en' || c.startsWith('en-')) return 'en';
    return null;
  }

  function scoreLanguage(text) {
    const raw = String(text || '').trim();
    if (!raw) return { en: 0, it: 0 };
    let en = 0;
    let it = 0;
    const lower = raw.toLowerCase().replace(/[’‘\`]/g, "'");
    const itAcc = lower.match(/[àèéìòù]/g);
    if (itAcc) it += itAcc.length * 3;
    const itElision = lower.match(/\\b(?:l|un|dell|all|nell|sull|d|c|dov|anch|quest)'[a-zàèéìòù]/g);
    if (itElision) it += itElision.length * 3;
    const enContr = lower.match(/\\b(?:don't|doesn't|didn't|isn't|aren't|wasn't|weren't|can't|won't|wouldn't|shouldn't|couldn't|i'm|i've|i'll|i'd|you're|you've|you'll|we're|they're|he's|she's|it's|that's|what's|where's|who's|there's|let's)\\b/g);
    if (enContr) en += enContr.length * 3;

    const tokens = lower.replace(/[^a-zàèéìòù'\\s]/g, ' ').split(/\\s+/).filter(Boolean);
    for (const token of tokens) {
      const clean = token.replace(/^'+|'+$/g, '');
      if (!clean) continue;
      const isEnStop = clean.length > 1 && EN_STOP.has(clean);
      const isItStop = clean.length > 1 && IT_STOP.has(clean);
      if (isEnStop && !isItStop) en += 2.2;
      else if (isItStop && !isEnStop) it += 2.2;
      else if (clean === 'i' || clean === 'a') en += 0.6;
      else if (clean === 'è') it += 3;
      else if (clean === 'e' || clean === 'o') it += 0.6;

      const inEn = Object.prototype.hasOwnProperty.call(GLOSSARY_EN_IT, clean);
      const inIt = Object.prototype.hasOwnProperty.call(GLOSSARY_IT_EN, clean);
      if (inEn && !inIt) en += 1.6;
      else if (inIt && !inEn) it += 1.6;

      if (/(?:zione|zioni|mente|iamo|iscono|ando|endo|cchi|gli|gn)/.test(clean)) it += 1.3;
      if (/(?:th|wh|sh|igh|ing$|tion$|ness$|ment$)/.test(clean) || /[wkyj]/.test(clean)) en += 1.1;
    }
    return { en, it };
  }

  function detectDirection(opts) {
    const input = opts || {};
    const fallback = input.fallbackDirection === 'it-en' ? 'it-en' : 'en-it';

    const inputLang = normalizeLangTag(input.inputLangAttr);
    if (inputLang === 'it') return { direction: 'en-it', reason: 'lang-attr' };
    if (inputLang === 'en') return { direction: 'it-en', reason: 'lang-attr' };

    const promptLang = normalizeLangTag(input.promptLangAttr);
    if (promptLang === 'it') return { direction: 'it-en', reason: 'lang-attr' };
    if (promptLang === 'en') return { direction: 'en-it', reason: 'lang-attr' };

    const instr = String(input.instruction || '').toLowerCase();
    if (/\\b(in italian|to italian|into italian|in italiano|ke bahasa italia|bahasa italia)\\b/.test(instr)) {
      return { direction: 'en-it', reason: 'instruction' };
    }
    if (/\\b(in english|to english|into english|in inglese|ke bahasa inggris|bahasa inggris)\\b/.test(instr)) {
      return { direction: 'it-en', reason: 'instruction' };
    }

    const norm = normalize(input.prompt);
    if (norm) {
      const lists = [
        ...(Array.isArray(input.customEntries) ? input.customEntries : []),
        ...(Array.isArray(input.learnedEntries) ? input.learnedEntries : []),
        ...LEXICON,
      ];
      let matchedEn = false;
      let matchedIt = false;
      for (const item of lists) {
        const enList = [item.en, ...(item.altEn || [])];
        const itList = [item.it, ...(item.altIt || [])];
        if (enList.some((x) => normalize(x) === norm)) matchedEn = true;
        if (itList.some((x) => normalize(x) === norm)) matchedIt = true;
        if (matchedEn && matchedIt) break;
      }
      if (matchedEn && !matchedIt) return { direction: 'en-it', reason: 'dictionary' };
      if (matchedIt && !matchedEn) return { direction: 'it-en', reason: 'dictionary' };
    }

    const promptScore = scoreLanguage(input.prompt);
    if (Math.abs(promptScore.en - promptScore.it) >= 1.5) {
      return { direction: promptScore.it > promptScore.en ? 'it-en' : 'en-it', reason: 'heuristic' };
    }

    const targetSample = [
      ...(Array.isArray(input.choices) ? input.choices : []),
      ...(Array.isArray(input.wordBank) ? input.wordBank : []),
    ].join(' ');
    if (targetSample.trim()) {
      const targetScore = scoreLanguage(targetSample);
      if (Math.abs(targetScore.en - targetScore.it) >= 1.5) {
        return { direction: targetScore.it > targetScore.en ? 'en-it' : 'it-en', reason: 'choices' };
      }
    }

    if (promptScore.it > promptScore.en) return { direction: 'it-en', reason: 'heuristic' };
    if (promptScore.en > promptScore.it) return { direction: 'en-it', reason: 'heuristic' };
    return { direction: fallback, reason: 'fallback' };
  }

  return {
    LEXICON,
    normalize,
    cleanChoiceText,
    lookup,
    lookupAll,
    matchChoiceLocally,
    matchWordBankLocally,
    detectDirection,
  };
})();
`;
}

function buildContentJs(defaultApiEndpoint: string): string {
  return `// Junior's Hints Content Script v1.5.0 (Don't tell Duo)
(() => {
  const HOST_ID = 'juniors-hints-shadow-host';
  const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
  const MAX_LEARNED_ENTRIES = 5000;
  let state = {
    enabled: true,
    direction: 'auto',
    lastDetectedDirection: 'en-it',
    showGrammar: true,
    aiFallback: true,
    autoLearn: true,
    apiEndpoint: DEFAULT_API_ENDPOINT,
    customEntries: [],
    learnedEntries: [],
    lastSignature: '',
  };

  function normalizePairKey(en, it) {
    return (
      String(en || '').trim().toLowerCase().replace(/\\s+/g, ' ') +
      '||' +
      String(it || '').trim().toLowerCase().replace(/\\s+/g, ' ')
    );
  }

  function persistLearnedEntry(promptText, answer, note, resolvedDirection) {
    if (!state.autoLearn) return false;
    const cleanPrompt = String(promptText || '').trim().slice(0, 300);
    const cleanAnswer = String(answer || '').trim().slice(0, 300);
    if (!cleanPrompt || !cleanAnswer) return false;

    const dir = resolvedDirection === 'it-en' ? 'it-en' : 'en-it';
    const en = dir === 'en-it' ? cleanPrompt : cleanAnswer;
    const it = dir === 'en-it' ? cleanAnswer : cleanPrompt;
    const key = normalizePairKey(en, it);
    const cleanNote =
      String(note || '').trim().slice(0, 400) ||
      'Dipelajari otomatis dari Fallback AI (tersimpan offline).';

    const filtered = state.learnedEntries.filter(
      (item) => normalizePairKey(item.en, item.it) !== key
    );
    state.learnedEntries = [{ en, it, note: cleanNote }, ...filtered].slice(
      0,
      MAX_LEARNED_ENTRIES
    );

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ learnedEntries: state.learnedEntries });
    }
    return true;
  }

  function loadSettings(cb) {
    const hasSync = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;
    const hasLocal = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
    let pending = (hasSync ? 1 : 0) + (hasLocal ? 1 : 0);
    if (pending === 0) {
      cb();
      return;
    }
    const done = () => {
      pending -= 1;
      if (pending <= 0) cb();
    };

    if (hasSync) {
      chrome.storage.sync.get(
        {
          enabled: true,
          direction: 'auto',
          showGrammar: true,
          aiFallback: true,
          autoLearn: true,
          apiEndpoint: DEFAULT_API_ENDPOINT,
          customEntries: [],
        },
        (res) => {
          state.enabled = Boolean(res.enabled);
          state.direction =
            res.direction === 'en-it' || res.direction === 'it-en' || res.direction === 'auto'
              ? res.direction
              : 'auto';
          state.showGrammar = Boolean(res.showGrammar);
          state.aiFallback = Boolean(res.aiFallback);
          state.autoLearn = res.autoLearn !== false;
          state.apiEndpoint =
            typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
              ? res.apiEndpoint.trim()
              : DEFAULT_API_ENDPOINT;
          state.customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
          done();
        }
      );
    }

    if (hasLocal) {
      chrome.storage.local.get({ learnedEntries: [] }, (res) => {
        state.learnedEntries = Array.isArray(res.learnedEntries) ? res.learnedEntries : [];
        done();
      });
    }
  }

  function resolveEffectiveDirection(params) {
    if (state.direction === 'en-it' || state.direction === 'it-en') {
      return state.direction;
    }
    const detected = window.JuniorsHintsDict.detectDirection({
      prompt: params.prompt || '',
      instruction: params.instruction || '',
      promptLangAttr: params.promptLangAttr || '',
      inputLangAttr: params.inputLangAttr || '',
      choices: params.choices || [],
      wordBank: params.wordBank || [],
      customEntries: state.customEntries,
      learnedEntries: state.learnedEntries,
      fallbackDirection: state.lastDetectedDirection,
    });
    state.lastDetectedDirection = detected.direction;
    return detected.direction;
  }

  function detectChallenge() {
    const root =
      document.querySelector('[data-test*="challenge"]') ||
      document.querySelector('main');
    if (!root) return null;

    const testAttr = (root.getAttribute('data-test') || '').toLowerCase();
    const headerEl = root.querySelector('h1, [data-test="challenge-header"]');
    const instructionText = headerEl ? headerEl.textContent.trim() : '';
    const textInput = root.querySelector(
      'textarea[data-test="challenge-translate-input"], textarea, input[type="text"]'
    );
    const isTextInput = Boolean(textInput);
    const inputLangAttr = textInput ? textInput.getAttribute('lang') || '' : '';

    // Pembacaan prompt diperluas untuk soal standar, cerita, dialog, dan jenis latihan baru
    const promptEl =
      root.querySelector('[data-test="hint-sentence"]') ||
      root.querySelector('[data-test="challenge-translate-prompt"]') ||
      root.querySelector('[data-test="challenge-speak-prompt"]') ||
      root.querySelector('[data-test="challenge-dialogue-prompt"]') ||
      root.querySelector('h1 + div span[dir="ltr"]') ||
      root.querySelector('[dir="ltr"]');

    const promptText = promptEl ? promptEl.textContent.trim() : '';
    const promptLangNode = promptEl ? promptEl.closest('[lang]') : null;
    const promptLangAttr = promptLangNode ? promptLangNode.getAttribute('lang') || '' : '';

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
      const resolvedDirection = resolveEffectiveDirection({
        prompt: left.join(' '),
        instruction: instructionText,
        choices: right,
      });
      const pairs = left.map((w) => {
        const res = window.JuniorsHintsDict.lookup(
          w,
          resolvedDirection,
          state.customEntries,
          state.learnedEntries
        );
        const match =
          right.find((r) => res && window.JuniorsHintsDict.normalize(r) === window.JuniorsHintsDict.normalize(res.answer)) ||
          (res ? res.answer : '?');
        return w + ' -> ' + match;
      });
      return {
        type,
        typeLabel,
        promptText: 'Cocokkan pasangan kata',
        resolvedDirection,
        isTextInput: false,
        answer: pairs.join(' · '),
        note: 'Cocokkan setiap kata kolom kiri dengan pasangannya di kolom kanan.',
        exact: true,
      };
    }

    if (!promptText) return null;

    function extractChoiceText(el) {
      if (!el) return '';
      const judgeText = el.querySelector('[data-test="challenge-judge-text"]');
      if (judgeText && judgeText.textContent.trim()) {
        return window.JuniorsHintsDict.cleanChoiceText(judgeText.textContent);
      }
      const clone = el.cloneNode(true);
      clone
        .querySelectorAll('[data-test="challenge-choice-number"], kbd')
        .forEach((n) => n.remove());
      clone.querySelectorAll('span, div').forEach((n) => {
        if (n.children.length === 0 && /^[1-9]$/.test(n.textContent.trim())) {
          n.remove();
        }
      });
      return window.JuniorsHintsDict.cleanChoiceText(clone.textContent);
    }

    const choices = Array.from(root.querySelectorAll('[data-test="challenge-choice"]'))
      .map(extractChoiceText)
      .filter(Boolean)
      .slice(0, 8);
    const wordBank = Array.from(root.querySelectorAll('[data-test="challenge-tap-token"]'))
      .map((el) => el.textContent.trim())
      .filter(Boolean)
      .slice(0, 24);

    const resolvedDirection = resolveEffectiveDirection({
      prompt: promptText,
      instruction: instructionText,
      promptLangAttr,
      inputLangAttr,
      choices,
      wordBank,
    });

    if (type === 'speaking_hint') {
      return {
        type,
        typeLabel,
        promptText,
        resolvedDirection,
        isTextInput: false,
        answer: promptText,
        note: 'Ucapkan kalimat di atas dengan lantang sesuai pelafalan bahasa target.',
        exact: true,
      };
    }

    // Validasi ketat Pilihan Ganda: jawaban lokal/Auto-Learn HANYA valid jika ada di daftar pilihan layar
    if (type === 'multiple_choice' && choices.length > 0) {
      const localChoice = window.JuniorsHintsDict.matchChoiceLocally(
        promptText,
        resolvedDirection,
        choices,
        state.customEntries,
        state.learnedEntries
      );
      if (localChoice) {
        return {
          type,
          typeLabel,
          promptText,
          resolvedDirection,
          isTextInput: false,
          answer: localChoice.text,
          choiceIndex: localChoice.index,
          note:
            'Cocok dengan Opsi ' +
            (localChoice.index + 1) +
            (localChoice.note ? ' — ' + localChoice.note : '.'),
          exact: true,
          source: localChoice.source || 'Kamus Lokal',
          choices,
          wordBank,
        };
      }

      const referenceLookup = window.JuniorsHintsDict.lookup(
        promptText,
        resolvedDirection,
        state.customEntries,
        state.learnedEntries
      );
      return {
        type,
        typeLabel,
        promptText,
        resolvedDirection,
        isTextInput: false,
        answer: referenceLookup ? referenceLookup.answer : '',
        choiceIndex: undefined,
        note: 'Jawaban kamus lokal belum persis ada di pilihan layar — mencocokkan arti tiap opsi...',
        exact: false,
        source: 'Mencocokkan Opsi',
        choices,
        wordBank,
      };
    }

    // Validasi Susun Kata: pastikan kata-kata jawaban tersedia di bank kata
    if (type === 'word_bank' && wordBank.length > 0) {
      const wbMatch = window.JuniorsHintsDict.matchWordBankLocally(
        promptText,
        resolvedDirection,
        wordBank,
        state.customEntries,
        state.learnedEntries
      );
      if (wbMatch) {
        return {
          type,
          typeLabel,
          promptText,
          resolvedDirection,
          isTextInput: false,
          answer: wbMatch.answer,
          note: wbMatch.note,
          exact: true,
          source: wbMatch.source || 'Kamus Lokal',
          choices,
          wordBank,
        };
      }
    }

    const solved = window.JuniorsHintsDict.lookup(
      promptText,
      resolvedDirection,
      state.customEntries,
      state.learnedEntries
    );
    if (!solved) return null;

    return {
      type,
      typeLabel,
      promptText,
      resolvedDirection,
      isTextInput,
      answer: solved.answer,
      note: solved.note,
      exact: type === 'word_bank' && wordBank.length > 0 ? false : solved.exact,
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
            direction: data.resolvedDirection || 'en-it',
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
    const activeDir = data.resolvedDirection || (state.direction === 'it-en' ? 'it-en' : 'en-it');
    const dirCore = activeDir === 'en-it' ? 'Inggris -> Italia' : 'Italia -> Inggris';
    const dirLabel = state.direction === 'auto' ? 'Otomatis (' + dirCore + ')' : dirCore;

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
        .head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 8px; }
        .brand { font-size: 13px; font-weight: 700; color: #0369a1; }
        .head-right { display: flex; align-items: center; gap: 8px; }
        .btn-settings {
          flex: 0 0 auto;
          background: transparent;
          border: none;
          padding: 2px 4px;
          font-size: 11px;
          font-weight: 600;
          color: #0369a1;
          cursor: pointer;
          text-decoration: underline;
          text-underline-offset: 2px;
        }
        .btn-settings:hover { color: #ea580c; }
        .meta { font-size: 11px; color: #64748b; margin-bottom: 6px; display: block; }
        .answer {
          font-size: 15px; font-weight: 700; color: #0f172a;
          background: #f0f9ff; border: 1px solid #bae6fd;
          border-radius: 10px; padding: 10px 12px; margin: 8px 0 10px; line-height: 1.45;
        }
        .answer-hint {
          background: #fff7ed; border-color: #fed7aa; color: #9a3412; font-size: 13px;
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
          <div class="head-right">
            <button type="button" class="btn-settings" id="pd-open-options">Pengaturan</button>
          </div>
        </div>
        <span class="meta" id="pd-meta"></span>
        <div class="answer" id="pd-answer"></div>
        <p class="note" id="pd-note"></p>
        <div class="actions" id="pd-actions"></div>
      </div>
    \`;

    const openOptionsBtn = shadow.getElementById('pd-open-options');
    if (openOptionsBtn) {
      openOptionsBtn.addEventListener('click', () => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
        }
      });
    }

    // Gunakan textContent untuk semua nilai dinamis agar aman dari injeksi HTML
    const sourceSuffix = data.source ? ' · ' + data.source : '';
    shadow.getElementById('pd-meta').textContent = data.typeLabel + ' · ' + dirLabel + sourceSuffix;
    const answerEl = shadow.getElementById('pd-answer');
    const isMcWithChoices =
      data.type === 'multiple_choice' && Array.isArray(data.choices) && data.choices.length > 0;
    if (isMcWithChoices && typeof data.choiceIndex === 'number') {
      answerEl.textContent = 'Opsi ' + (data.choiceIndex + 1) + ' · ' + data.answer;
    } else if (isMcWithChoices) {
      answerEl.className = 'answer answer-hint';
      answerEl.textContent = data.answer
        ? 'Arti umum: ' + data.answer + ' (tidak ada di opsi)'
        : 'Mencocokkan opsi di layar...';
    } else {
      answerEl.textContent = data.answer;
    }
    const noteEl = shadow.getElementById('pd-note');
    if (opts.loadingAi) {
      noteEl.textContent = isMcWithChoices
        ? 'Mencocokkan setiap pilihan layar dengan soal...'
        : 'Kalimat baru terdeteksi — sedang meminta Fallback AI...';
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

    if (!data.exact && !opts.loadingAi) {
      const aiBtn = document.createElement('button');
      aiBtn.type = 'button';
      aiBtn.className = 'btn-ai';
      aiBtn.textContent = 'Tanya AI';
      aiBtn.addEventListener('click', () => triggerAiSolve(data, state.lastSignature, true));
      actions.appendChild(aiBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-close';
    closeBtn.textContent = 'Tutup';
    closeBtn.addEventListener('click', () => removeOverlay());
    actions.appendChild(closeBtn);
  }

  const aiCache = new Map();
  let scanTimer = null;

  function makeCacheKey(detected) {
    return (
      (detected.resolvedDirection || 'en-it') +
      '|' +
      detected.promptText +
      '|' +
      (Array.isArray(detected.choices) ? detected.choices.join(';') : '')
    );
  }

  async function triggerAiSolve(detected, sig, forceRefresh) {
    const cacheKey = makeCacheKey(detected);
    if (!forceRefresh && aiCache.has(cacheKey)) {
      const cached = aiCache.get(cacheKey);
      if (state.lastSignature === sig) {
        renderPopup({ ...detected, ...cached });
      }
      return;
    }

    renderPopup(detected, { loadingAi: true });
    const resp = await queryAiFallback(detected);
    if (state.lastSignature !== sig) return;

    if (resp && resp.ok && resp.data) {
      const hasChoices =
        detected.type === 'multiple_choice' &&
        Array.isArray(detected.choices) &&
        detected.choices.length > 0;
      const matchedChoiceIndex =
        typeof resp.data.choiceIndex === 'number' ? resp.data.choiceIndex : undefined;
      const canSaveAutoLearn =
        state.autoLearn &&
        detected.type !== 'match_pairs' &&
        detected.type !== 'speaking_hint' &&
        (!hasChoices || typeof matchedChoiceIndex === 'number');

      let savedAutoLearn = false;
      if (canSaveAutoLearn) {
        savedAutoLearn = persistLearnedEntry(
          detected.promptText,
          resp.data.primaryAnswer,
          resp.data.grammarNote,
          detected.resolvedDirection
        );
      }
      const baseSource = resp.data.source || 'Fallback AI';
      const resolved = {
        answer: resp.data.primaryAnswer,
        choiceIndex: matchedChoiceIndex,
        note: resp.data.grammarNote,
        exact: hasChoices ? typeof matchedChoiceIndex === 'number' : true,
        source: savedAutoLearn ? baseSource + ' · Auto-Learn' : baseSource,
      };
      aiCache.set(cacheKey, resolved);
      renderPopup({
        ...detected,
        ...resolved,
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
          detected.resolvedDirection,
          Array.isArray(detected.choices) ? detected.choices : [],
          state.direction,
          state.showGrammar,
          state.aiFallback,
          state.autoLearn,
          state.apiEndpoint,
          state.customEntries.length,
          state.learnedEntries.length,
        ])
      : '';
    if (sig === state.lastSignature) return;
    state.lastSignature = sig;
    renderPopup(detected);

    if (detected && !detected.exact && state.aiFallback) {
      await triggerAiSolve(detected, sig, false);
    }
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanAndRender();
    }, 260);
  }

  const observer = new MutationObserver((mutations) => {
    const isOwnOverlayOnly = mutations.every(
      (m) => m.target && m.target.id === HOST_ID
    );
    if (isOwnOverlayOnly) return;
    scheduleScan();
  });

  loadSettings(() => {
    scanAndRender();
    observer.observe(document.body, { childList: true, subtree: true });
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(() => {
      state.lastSignature = '';
      loadSettings(scheduleScan);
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
        <div class="header-top">
          <h1>Junior's Hints</h1>
          <a href="options.html" id="open-options" class="settings-link" target="_blank" rel="noopener">Pengaturan ↗</a>
        </div>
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
        <label class="row">
          <span>Auto-Learn Permanen (simpan hasil AI)</span>
          <input type="checkbox" id="toggle-autolearn" checked />
        </label>
      </section>

      <section class="panel">
        <span class="label">Arah Bahasa (Otomatis Direkomendasikan)</span>
        <div class="segmented segmented-3" role="group" aria-label="Arah kursus bahasa">
          <button type="button" id="dir-auto" class="seg-btn active">Otomatis</button>
          <button type="button" id="dir-en-it" class="seg-btn">EN → IT</button>
          <button type="button" id="dir-it-en" class="seg-btn">IT → EN</button>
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
        <div class="panel-head">
          <span class="label">Cadangan Data (Ekspor / Impor)</span>
          <button type="button" id="learned-clear" class="link-btn hidden">Bersihkan Auto-Learn</button>
        </div>
        <p id="learned-count" class="hint"></p>
        <div class="btn-row">
          <button type="button" id="backup-export" class="btn-primary">Ekspor JSON</button>
          <button type="button" id="backup-import-btn" class="btn-secondary">Impor JSON</button>
        </div>
        <input id="backup-import-file" type="file" accept=".json,application/json" class="hidden" />
        <p id="backup-msg" class="hint"></p>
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
.header-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.header h1 { margin: 0; font-size: 17px; font-weight: 700; color: #0369a1; }
.settings-link {
  font-size: 12px;
  font-weight: 600;
  color: #0369a1;
  text-decoration: none;
  padding: 4px 8px;
  border-radius: 6px;
  background: #e0f2fe;
  white-space: nowrap;
}
.settings-link:hover { background: #bae6fd; color: #075985; }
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
  gap: 5px;
  background: #f0f9ff;
  border: 1px solid #e0f2fe;
  padding: 4px;
  border-radius: 8px;
}
.segmented-3 { grid-template-columns: 1fr 1fr 1fr; }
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
.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.link-btn {
  background: transparent;
  border: none;
  padding: 0;
  font-size: 11px;
  font-weight: 600;
  color: #c2410c;
  cursor: pointer;
}
.link-btn:hover { text-decoration: underline; }
.hidden { display: none; }
`;
}

function buildPopupJs(defaultApiEndpoint: string): string {
  return `const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
const MAX_BACKUP_BYTES = 2000000;
const MAX_CUSTOM_ENTRIES = 2000;
const MAX_LEARNED_ENTRIES = 5000;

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

function normalizePairKey(en, it) {
  return (
    String(en || '').trim().toLowerCase().replace(/\\s+/g, ' ') +
    '||' +
    String(it || '').trim().toLowerCase().replace(/\\s+/g, ' ')
  );
}

function sanitizeImportedList(rawList, defaultNote, limit) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const en = typeof item.en === 'string' ? item.en.trim().slice(0, 300) : '';
    const it = typeof item.it === 'string' ? item.it.trim().slice(0, 300) : '';
    if (!en || !it) continue;
    const key = normalizePairKey(en, it);
    if (seen.has(key)) continue;
    seen.add(key);
    const note =
      typeof item.note === 'string' && item.note.trim()
        ? item.note.trim().slice(0, 400)
        : typeof item.grammarNote === 'string' && item.grammarNote.trim()
        ? item.grammarNote.trim().slice(0, 400)
        : defaultNote;
    out.push({ en, it, note });
    if (out.length >= limit) break;
  }
  return out;
}

function mergePairLists(existing, incoming, limit) {
  const seen = new Set();
  const out = [];
  for (const item of [...incoming, ...existing]) {
    if (!item || typeof item.en !== 'string' || typeof item.it !== 'string') continue;
    const key = normalizePairKey(item.en, item.it);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

document.addEventListener('DOMContentLoaded', () => {
  const openOptionsLink = document.getElementById('open-options');
  const toggleEnabled = document.getElementById('toggle-enabled');
  const toggleGrammar = document.getElementById('toggle-grammar');
  const toggleAi = document.getElementById('toggle-ai');
  const toggleAutoLearn = document.getElementById('toggle-autolearn');

  if (openOptionsLink) {
    openOptionsLink.addEventListener('click', (e) => {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.openOptionsPage) {
        e.preventDefault();
        chrome.runtime.openOptionsPage();
      }
    });
  }
  const dirAuto = document.getElementById('dir-auto');
  const dirEnIt = document.getElementById('dir-en-it');
  const dirItEn = document.getElementById('dir-it-en');
  const customEn = document.getElementById('custom-en');
  const customIt = document.getElementById('custom-it');
  const customSave = document.getElementById('custom-save');
  const customCount = document.getElementById('custom-count');
  const learnedCount = document.getElementById('learned-count');
  const learnedClear = document.getElementById('learned-clear');
  const backupExport = document.getElementById('backup-export');
  const backupImportBtn = document.getElementById('backup-import-btn');
  const backupImportFile = document.getElementById('backup-import-file');
  const backupMsg = document.getElementById('backup-msg');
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

  let currentDirection = 'auto';
  let customEntries = [];
  let learnedEntries = [];
  let currentEndpoint = DEFAULT_API_ENDPOINT;

  function renderCounts() {
    customCount.textContent = customEntries.length + ' entri tersimpan di kamus kustom.';
    learnedCount.textContent =
      learnedEntries.length + ' frasa tersimpan otomatis (Auto-Learn offline).';
    learnedClear.classList.toggle('hidden', learnedEntries.length === 0);
  }

  function updateDirectionUI(dir) {
    currentDirection =
      dir === 'en-it' || dir === 'it-en' || dir === 'auto' ? dir : 'auto';
    if (dirAuto) dirAuto.classList.toggle('active', currentDirection === 'auto');
    dirEnIt.classList.toggle('active', currentDirection === 'en-it');
    dirItEn.classList.toggle('active', currentDirection === 'it-en');
    runQuickLookup();
  }

  function resolvePromptDirection(promptText) {
    if (currentDirection === 'en-it' || currentDirection === 'it-en') {
      return currentDirection;
    }
    return window.JuniorsHintsDict.detectDirection({
      prompt: promptText,
      customEntries,
      learnedEntries,
    }).direction;
  }

  function saveSync(patch) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set(patch);
    }
  }

  function saveLocal(patch) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set(patch);
    }
  }

  function runQuickLookup() {
    const val = quickInput.value.trim();
    if (!val) {
      quickResult.classList.add('hidden');
      return;
    }
    const effectiveDir = resolvePromptDirection(val);
    const res = window.JuniorsHintsDict.lookup(
      val,
      effectiveDir,
      customEntries,
      learnedEntries
    );
    if (res) {
      const dirTag =
        currentDirection === 'auto'
          ? 'Otomatis: ' + (effectiveDir === 'en-it' ? 'EN → IT' : 'IT → EN') + ' · '
          : '';
      quickAnswer.textContent = res.answer;
      quickNote.textContent =
        dirTag + (res.source ? '[' + res.source + '] ' : '') + (res.note || '');
      quickResult.classList.remove('hidden');
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(
      {
        enabled: true,
        direction: 'auto',
        showGrammar: true,
        aiFallback: true,
        autoLearn: true,
        apiEndpoint: DEFAULT_API_ENDPOINT,
        customEntries: [],
      },
      (res) => {
        toggleEnabled.checked = Boolean(res.enabled);
        toggleGrammar.checked = Boolean(res.showGrammar);
        toggleAi.checked = Boolean(res.aiFallback);
        toggleAutoLearn.checked = res.autoLearn !== false;
        currentEndpoint =
          typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
            ? res.apiEndpoint.trim()
            : DEFAULT_API_ENDPOINT;
        aiEndpointInput.value = currentEndpoint;
        customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
        renderCounts();
        updateDirectionUI(res.direction);
      }
    );
  } else {
    aiEndpointInput.value = DEFAULT_API_ENDPOINT;
    renderCounts();
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ learnedEntries: [] }, (res) => {
      learnedEntries = Array.isArray(res.learnedEntries) ? res.learnedEntries : [];
      renderCounts();
      runQuickLookup();
    });
  }

  toggleEnabled.addEventListener('change', () => saveSync({ enabled: toggleEnabled.checked }));
  toggleGrammar.addEventListener('change', () => saveSync({ showGrammar: toggleGrammar.checked }));
  toggleAi.addEventListener('change', () => saveSync({ aiFallback: toggleAi.checked }));
  toggleAutoLearn.addEventListener('change', () => saveSync({ autoLearn: toggleAutoLearn.checked }));
  if (dirAuto) {
    dirAuto.addEventListener('click', () => {
      updateDirectionUI('auto');
      saveSync({ direction: 'auto' });
    });
  }
  dirEnIt.addEventListener('click', () => {
    updateDirectionUI('en-it');
    saveSync({ direction: 'en-it' });
  });
  dirItEn.addEventListener('click', () => {
    updateDirectionUI('it-en');
    saveSync({ direction: 'it-en' });
  });

  customSave.addEventListener('click', () => {
    const en = customEn.value.trim().slice(0, 300);
    const it = customIt.value.trim().slice(0, 300);
    if (!en || !it) return;
    customEntries = mergePairLists(
      customEntries,
      [{ en, it, note: 'Entri kamus kustom Anda.' }],
      MAX_CUSTOM_ENTRIES
    );
    saveSync({ customEntries });
    customEn.value = '';
    customIt.value = '';
    renderCounts();
    runQuickLookup();
  });

  learnedClear.addEventListener('click', () => {
    learnedEntries = [];
    saveLocal({ learnedEntries: [] });
    renderCounts();
    backupMsg.textContent = 'Riwayat Auto-Learn telah dibersihkan.';
  });

  backupExport.addEventListener('click', () => {
    const payload = {
      app: "Junior's Hints",
      version: '1.3.0',
      exportedAt: new Date().toISOString(),
      preferences: {
        autoSuggest: toggleEnabled.checked,
        showGrammar: toggleGrammar.checked,
        compactMode: false,
        aiFallback: toggleAi.checked,
        autoLearn: toggleAutoLearn.checked,
        direction: currentDirection,
        ...(isValidEndpointUrl(currentEndpoint) ? { apiEndpoint: currentEndpoint } : {}),
      },
      customEntries: customEntries.slice(0, MAX_CUSTOM_ENTRIES),
      learnedEntries: learnedEntries.slice(0, MAX_LEARNED_ENTRIES),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'juniors-hints-backup.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    backupMsg.textContent =
      'Cadangan juniors-hints-backup.json diekspor (' +
      customEntries.length +
      ' kustom, ' +
      learnedEntries.length +
      ' auto-learn).';
  });

  backupImportBtn.addEventListener('click', () => {
    backupImportFile.value = '';
    backupImportFile.click();
  });

  backupImportFile.addEventListener('change', async () => {
    const file = backupImportFile.files && backupImportFile.files[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      backupMsg.textContent = 'Ukuran file melebihi batas 2 MB.';
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        backupMsg.textContent = 'Format file cadangan tidak valid.';
        return;
      }
      const hasSection =
        'preferences' in parsed ||
        'customEntries' in parsed ||
        'learnedEntries' in parsed;
      if (!hasSection) {
        backupMsg.textContent = 'File JSON bukan cadangan Junior\\'s Hints.';
        return;
      }

      const syncPatch = {};
      if (parsed.preferences && typeof parsed.preferences === 'object') {
        const p = parsed.preferences;
        if (typeof p.autoSuggest === 'boolean') {
          toggleEnabled.checked = p.autoSuggest;
          syncPatch.enabled = p.autoSuggest;
        } else if (typeof p.enabled === 'boolean') {
          toggleEnabled.checked = p.enabled;
          syncPatch.enabled = p.enabled;
        }
        if (typeof p.showGrammar === 'boolean') {
          toggleGrammar.checked = p.showGrammar;
          syncPatch.showGrammar = p.showGrammar;
        }
        if (typeof p.aiFallback === 'boolean') {
          toggleAi.checked = p.aiFallback;
          syncPatch.aiFallback = p.aiFallback;
        }
        if (typeof p.autoLearn === 'boolean') {
          toggleAutoLearn.checked = p.autoLearn;
          syncPatch.autoLearn = p.autoLearn;
        }
        if (p.direction === 'auto' || p.direction === 'en-it' || p.direction === 'it-en') {
          updateDirectionUI(p.direction);
          syncPatch.direction = p.direction;
        }
        if (isValidEndpointUrl(p.apiEndpoint)) {
          currentEndpoint = p.apiEndpoint.trim();
          aiEndpointInput.value = currentEndpoint;
          syncPatch.apiEndpoint = currentEndpoint;
        }
      }

      const importedCustom = sanitizeImportedList(
        parsed.customEntries,
        'Entri kamus kustom Anda.',
        MAX_CUSTOM_ENTRIES
      );
      const importedLearned = sanitizeImportedList(
        parsed.learnedEntries,
        'Dipelajari otomatis dari Fallback AI (tersimpan offline).',
        MAX_LEARNED_ENTRIES
      );

      customEntries = mergePairLists(customEntries, importedCustom, MAX_CUSTOM_ENTRIES);
      learnedEntries = mergePairLists(learnedEntries, importedLearned, MAX_LEARNED_ENTRIES);
      syncPatch.customEntries = customEntries;

      saveSync(syncPatch);
      saveLocal({ learnedEntries });
      renderCounts();
      runQuickLookup();
      backupMsg.textContent =
        'Berhasil memulihkan ' +
        importedCustom.length +
        ' kustom & ' +
        importedLearned.length +
        ' auto-learn.';
    } catch {
      backupMsg.textContent = 'Gagal membaca file JSON cadangan.';
    }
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
    const effectiveDir = resolvePromptDirection(val);
    quickAi.textContent = 'Memuat...';
    quickAi.disabled = true;
    chrome.runtime.sendMessage(
      {
        type: 'AI_SOLVE',
        apiEndpoint: currentEndpoint,
        payload: {
          prompt: val,
          direction: effectiveDir,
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
          if (toggleAutoLearn.checked) {
            const en = effectiveDir === 'en-it' ? val : resp.data.primaryAnswer;
            const it = effectiveDir === 'en-it' ? resp.data.primaryAnswer : val;
            learnedEntries = mergePairLists(
              learnedEntries,
              [
                {
                  en: String(en).trim().slice(0, 300),
                  it: String(it).trim().slice(0, 300),
                  note:
                    String(resp.data.grammarNote || '').trim().slice(0, 400) ||
                    'Dipelajari otomatis dari Fallback AI.',
                },
              ],
              MAX_LEARNED_ENTRIES
            );
            saveLocal({ learnedEntries });
            renderCounts();
          }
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
    saveSync({ apiEndpoint: candidate });
    aiEndpointMsg.textContent = 'URL server Fallback AI tersimpan.';
  });

  aiEndpointReset.addEventListener('click', () => {
    currentEndpoint = DEFAULT_API_ENDPOINT;
    aiEndpointInput.value = DEFAULT_API_ENDPOINT;
    saveSync({ apiEndpoint: DEFAULT_API_ENDPOINT });
    aiEndpointMsg.textContent = 'Dikembalikan ke URL server bawaan.';
  });
});
`;
}

function buildOptionsHtml(): string {
  return `<!doctype html>
<html lang="id">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Pengaturan — Junior's Hints</title>
    <link rel="stylesheet" href="options.css" />
  </head>
  <body>
    <main class="page">
      <header class="hero">
        <div>
          <h1>Pengaturan Junior's Hints</h1>
          <p class="tagline">Don't tell Duo · Study Helper for Duolingo (EN ↔ IT)</p>
        </div>
        <div class="hero-actions">
          <button type="button" id="opt-export" class="btn-primary">Ekspor JSON</button>
          <button type="button" id="opt-import-btn" class="btn-secondary">Impor JSON</button>
          <input id="opt-import-file" type="file" accept=".json,application/json" class="hidden" />
        </div>
      </header>
      <p id="opt-status" class="status" role="status" aria-live="polite"></p>

      <div class="grid">
        <section class="card">
          <h2>Preferensi Ekstensi</h2>
          <label class="row">
            <span>Saran Otomatis di Lesson Duolingo</span>
            <input type="checkbox" id="opt-enabled" checked />
          </label>
          <label class="row">
            <span>Tampilkan Catatan Tata Bahasa</span>
            <input type="checkbox" id="opt-grammar" checked />
          </label>
          <label class="row">
            <span>Mode Fallback AI (saat kalimat belum ada di kamus)</span>
            <input type="checkbox" id="opt-ai" checked />
          </label>
          <label class="row">
            <span>Auto-Learn Permanen (simpan hasil AI ke penyimpanan offline)</span>
            <input type="checkbox" id="opt-autolearn" checked />
          </label>

          <div class="field">
            <span class="label">Arah Bahasa</span>
            <div class="segmented segmented-3" role="group" aria-label="Arah kursus bahasa">
              <button type="button" id="opt-dir-auto" class="seg-btn active">Otomatis</button>
              <button type="button" id="opt-dir-en-it" class="seg-btn">EN → IT</button>
              <button type="button" id="opt-dir-it-en" class="seg-btn">IT → EN</button>
            </div>
          </div>

          <div class="field">
            <label class="label" for="opt-endpoint">URL Server Fallback AI (/api/solve)</label>
            <input id="opt-endpoint" type="url" placeholder="https://.../api/solve" />
            <div class="btn-row">
              <button type="button" id="opt-endpoint-save" class="btn-primary">Simpan URL</button>
              <button type="button" id="opt-endpoint-reset" class="btn-secondary">Reset Bawaan</button>
            </div>
          </div>
        </section>

        <section class="card">
          <h2>Tambah ke Kamus Kustom</h2>
          <div class="field">
            <label class="label" for="opt-custom-en">Bahasa Inggris</label>
            <input id="opt-custom-en" type="text" placeholder="Contoh: Good night, sleep well" />
          </div>
          <div class="field">
            <label class="label" for="opt-custom-it">Bahasa Italia</label>
            <input id="opt-custom-it" type="text" placeholder="Contoh: Buonanotte, dormi bene" />
          </div>
          <div class="field">
            <label class="label" for="opt-custom-note">Catatan Tata Bahasa (opsional)</label>
            <input id="opt-custom-note" type="text" placeholder="Catatan singkat…" />
          </div>
          <button type="button" id="opt-custom-add" class="btn-primary">Simpan ke Kamus Kustom</button>
          <p class="hint">
            Tip cadangan: Chrome menghapus data ekstensi jika diuninstall. Simpan file
            <strong>juniors-hints-backup.json</strong> di folder pilihan Anda agar preferensi,
            Kamus Kustom, dan hasil Auto-Learn mudah dipulihkan kapan saja.
          </p>
        </section>
      </div>

      <section class="card">
        <div class="card-head">
          <h2>Kamus Kustom (<span id="opt-custom-total">0</span>)</h2>
        </div>
        <ul id="opt-custom-list" class="entry-list"></ul>
      </section>

      <section class="card">
        <div class="card-head">
          <h2>Kamus Auto-Learn Offline (<span id="opt-learned-total">0</span>)</h2>
          <button type="button" id="opt-learned-clear" class="link-btn hidden">Bersihkan Semua</button>
        </div>
        <ul id="opt-learned-list" class="entry-list"></ul>
      </section>
    </main>
    <script src="options.js"></script>
  </body>
</html>
`;
}

function buildOptionsCss(): string {
  return `* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
  background: #f8fafc;
  color: #0f172a;
}
.page { max-width: 920px; margin: 0 auto; padding: 28px 20px 48px; display: flex; flex-direction: column; gap: 18px; }
.hero {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  padding-bottom: 14px;
  border-bottom: 1px solid #e2e8f0;
}
.hero h1 { margin: 0; font-size: 22px; color: #0369a1; }
.tagline { margin: 4px 0 0; font-size: 13px; font-weight: 600; color: #ea580c; }
.hero-actions { display: flex; gap: 8px; }
.status { margin: 0; font-size: 13px; font-weight: 600; color: #0369a1; min-height: 18px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.card {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.card h2 { margin: 0; font-size: 15px; color: #0f172a; }
.card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 13px; cursor: pointer; }
.row input[type="checkbox"] { accent-color: #0369a1; width: 16px; height: 16px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.label { font-size: 12px; font-weight: 600; color: #475569; }
.hint { margin: 0; font-size: 12px; color: #64748b; line-height: 1.5; }
input[type="text"], input[type="url"] {
  width: 100%;
  padding: 9px 11px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-size: 13px;
}
.segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  background: #f0f9ff;
  border: 1px solid #e0f2fe;
  padding: 4px;
  border-radius: 8px;
}
.segmented-3 { grid-template-columns: 1fr 1fr 1fr; }
.seg-btn {
  border: none;
  background: transparent;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 6px;
  color: #475569;
  cursor: pointer;
}
.seg-btn.active { background: #ffffff; color: #0369a1; box-shadow: 0 1px 2px rgba(2, 106, 167, 0.12); }
.btn-row { display: flex; gap: 8px; }
.btn-primary {
  background: #0369a1;
  color: #ffffff;
  border: none;
  border-radius: 8px;
  padding: 9px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.btn-primary:hover { background: #075985; }
.btn-secondary {
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
  border-radius: 8px;
  padding: 9px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.btn-secondary:hover { background: #ffedd5; }
.link-btn {
  background: transparent;
  border: none;
  color: #c2410c;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.link-btn:hover { text-decoration: underline; }
.entry-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.entry-item {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
}
.entry-main { font-size: 13px; font-weight: 600; color: #0f172a; }
.entry-it { color: #0369a1; }
.entry-note { font-size: 12px; color: #64748b; margin-top: 3px; }
.entry-del {
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
  border-radius: 6px;
  padding: 5px 9px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}
.entry-del:hover { color: #dc2626; border-color: #fecaca; background: #fef2f2; }
.empty { font-size: 12px; color: #64748b; padding: 6px 0; }
.hidden { display: none; }
`;
}

function buildOptionsJs(defaultApiEndpoint: string): string {
  return `const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
const MAX_BACKUP_BYTES = 2000000;
const MAX_CUSTOM_ENTRIES = 2000;
const MAX_LEARNED_ENTRIES = 5000;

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

function normalizePairKey(en, it) {
  return (
    String(en || '').trim().toLowerCase().replace(/\\s+/g, ' ') +
    '||' +
    String(it || '').trim().toLowerCase().replace(/\\s+/g, ' ')
  );
}

function sanitizeImportedList(rawList, defaultNote, limit) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const en = typeof item.en === 'string' ? item.en.trim().slice(0, 300) : '';
    const it = typeof item.it === 'string' ? item.it.trim().slice(0, 300) : '';
    if (!en || !it) continue;
    const key = normalizePairKey(en, it);
    if (seen.has(key)) continue;
    seen.add(key);
    const note =
      typeof item.note === 'string' && item.note.trim()
        ? item.note.trim().slice(0, 400)
        : typeof item.grammarNote === 'string' && item.grammarNote.trim()
        ? item.grammarNote.trim().slice(0, 400)
        : defaultNote;
    out.push({ en, it, note });
    if (out.length >= limit) break;
  }
  return out;
}

function mergePairLists(existing, incoming, limit) {
  const seen = new Set();
  const out = [];
  for (const item of [...incoming, ...existing]) {
    if (!item || typeof item.en !== 'string' || typeof item.it !== 'string') continue;
    const key = normalizePairKey(item.en, item.it);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

document.addEventListener('DOMContentLoaded', () => {
  const optEnabled = document.getElementById('opt-enabled');
  const optGrammar = document.getElementById('opt-grammar');
  const optAi = document.getElementById('opt-ai');
  const optAutoLearn = document.getElementById('opt-autolearn');
  const optDirAuto = document.getElementById('opt-dir-auto');
  const optDirEnIt = document.getElementById('opt-dir-en-it');
  const optDirItEn = document.getElementById('opt-dir-it-en');
  const optEndpoint = document.getElementById('opt-endpoint');
  const optEndpointSave = document.getElementById('opt-endpoint-save');
  const optEndpointReset = document.getElementById('opt-endpoint-reset');
  const optCustomEn = document.getElementById('opt-custom-en');
  const optCustomIt = document.getElementById('opt-custom-it');
  const optCustomNote = document.getElementById('opt-custom-note');
  const optCustomAdd = document.getElementById('opt-custom-add');
  const optCustomTotal = document.getElementById('opt-custom-total');
  const optCustomList = document.getElementById('opt-custom-list');
  const optLearnedTotal = document.getElementById('opt-learned-total');
  const optLearnedList = document.getElementById('opt-learned-list');
  const optLearnedClear = document.getElementById('opt-learned-clear');
  const optExport = document.getElementById('opt-export');
  const optImportBtn = document.getElementById('opt-import-btn');
  const optImportFile = document.getElementById('opt-import-file');
  const optStatus = document.getElementById('opt-status');

  let direction = 'auto';
  let currentEndpoint = DEFAULT_API_ENDPOINT;
  let customEntries = [];
  let learnedEntries = [];

  function setStatus(msg) {
    optStatus.textContent = msg;
  }

  function saveSync(patch) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set(patch);
    }
  }

  function saveLocal(patch) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set(patch);
    }
  }

  function renderDirection(dir) {
    direction = dir === 'en-it' || dir === 'it-en' || dir === 'auto' ? dir : 'auto';
    if (optDirAuto) optDirAuto.classList.toggle('active', direction === 'auto');
    optDirEnIt.classList.toggle('active', direction === 'en-it');
    optDirItEn.classList.toggle('active', direction === 'it-en');
  }

  function renderEntryList(container, entries, emptyText, onRemove) {
    container.textContent = '';
    if (!entries.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = emptyText;
      container.appendChild(li);
      return;
    }

    entries.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'entry-item';

      const body = document.createElement('div');
      const main = document.createElement('div');
      main.className = 'entry-main';
      const enSpan = document.createElement('span');
      enSpan.textContent = item.en;
      const sep = document.createElement('span');
      sep.textContent = '  ↔  ';
      const itSpan = document.createElement('span');
      itSpan.className = 'entry-it';
      itSpan.textContent = item.it;
      main.appendChild(enSpan);
      main.appendChild(sep);
      main.appendChild(itSpan);
      body.appendChild(main);

      if (item.note) {
        const noteEl = document.createElement('div');
        noteEl.className = 'entry-note';
        noteEl.textContent = item.note;
        body.appendChild(noteEl);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'entry-del';
      delBtn.textContent = 'Hapus';
      delBtn.addEventListener('click', () => onRemove(index));

      li.appendChild(body);
      li.appendChild(delBtn);
      container.appendChild(li);
    });
  }

  function renderAllLists() {
    optCustomTotal.textContent = String(customEntries.length);
    optLearnedTotal.textContent = String(learnedEntries.length);
    optLearnedClear.classList.toggle('hidden', learnedEntries.length === 0);

    renderEntryList(
      optCustomList,
      customEntries,
      'Belum ada entri Kamus Kustom. Tambahkan lewat formulir di atas.',
      (idx) => {
        customEntries = customEntries.filter((_, i) => i !== idx);
        saveSync({ customEntries });
        renderAllLists();
        setStatus('Entri dihapus dari Kamus Kustom.');
      }
    );

    renderEntryList(
      optLearnedList,
      learnedEntries,
      'Belum ada frasa Auto-Learn. Hasil Fallback AI di Duolingo akan tersimpan otomatis di sini.',
      (idx) => {
        learnedEntries = learnedEntries.filter((_, i) => i !== idx);
        saveLocal({ learnedEntries });
        renderAllLists();
        setStatus('Entri dihapus dari Kamus Auto-Learn.');
      }
    );
  }

  function loadAll() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.get(
        {
          enabled: true,
          direction: 'auto',
          showGrammar: true,
          aiFallback: true,
          autoLearn: true,
          apiEndpoint: DEFAULT_API_ENDPOINT,
          customEntries: [],
        },
        (res) => {
          optEnabled.checked = Boolean(res.enabled);
          optGrammar.checked = Boolean(res.showGrammar);
          optAi.checked = Boolean(res.aiFallback);
          optAutoLearn.checked = res.autoLearn !== false;
          currentEndpoint =
            typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
              ? res.apiEndpoint.trim()
              : DEFAULT_API_ENDPOINT;
          optEndpoint.value = currentEndpoint;
          customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
          renderDirection(res.direction);
          renderAllLists();
        }
      );
    } else {
      optEndpoint.value = DEFAULT_API_ENDPOINT;
      renderAllLists();
    }

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get({ learnedEntries: [] }, (res) => {
        learnedEntries = Array.isArray(res.learnedEntries) ? res.learnedEntries : [];
        renderAllLists();
      });
    }
  }

  optEnabled.addEventListener('change', () => {
    saveSync({ enabled: optEnabled.checked });
    setStatus('Preferensi disimpan.');
  });
  optGrammar.addEventListener('change', () => {
    saveSync({ showGrammar: optGrammar.checked });
    setStatus('Preferensi disimpan.');
  });
  optAi.addEventListener('change', () => {
    saveSync({ aiFallback: optAi.checked });
    setStatus('Preferensi disimpan.');
  });
  optAutoLearn.addEventListener('change', () => {
    saveSync({ autoLearn: optAutoLearn.checked });
    setStatus('Preferensi Auto-Learn disimpan.');
  });

  if (optDirAuto) {
    optDirAuto.addEventListener('click', () => {
      renderDirection('auto');
      saveSync({ direction: 'auto' });
      setStatus('Deteksi bahasa otomatis EN ↔ IT diaktifkan.');
    });
  }
  optDirEnIt.addEventListener('click', () => {
    renderDirection('en-it');
    saveSync({ direction: 'en-it' });
    setStatus('Arah bahasa dikunci ke Inggris → Italia.');
  });
  optDirItEn.addEventListener('click', () => {
    renderDirection('it-en');
    saveSync({ direction: 'it-en' });
    setStatus('Arah bahasa dikunci ke Italia → Inggris.');
  });

  optEndpointSave.addEventListener('click', () => {
    const candidate = optEndpoint.value.trim();
    if (!isValidEndpointUrl(candidate)) {
      setStatus('URL harus diawali https:// (atau http://localhost).');
      return;
    }
    currentEndpoint = candidate;
    saveSync({ apiEndpoint: candidate });
    setStatus('URL server Fallback AI tersimpan.');
  });

  optEndpointReset.addEventListener('click', () => {
    currentEndpoint = DEFAULT_API_ENDPOINT;
    optEndpoint.value = DEFAULT_API_ENDPOINT;
    saveSync({ apiEndpoint: DEFAULT_API_ENDPOINT });
    setStatus('URL server dikembalikan ke bawaan.');
  });

  optCustomAdd.addEventListener('click', () => {
    const en = optCustomEn.value.trim().slice(0, 300);
    const it = optCustomIt.value.trim().slice(0, 300);
    const note = optCustomNote.value.trim().slice(0, 400) || 'Entri kamus kustom Anda.';
    if (!en || !it) {
      setStatus('Isi teks bahasa Inggris dan bahasa Italia terlebih dahulu.');
      return;
    }
    customEntries = mergePairLists(customEntries, [{ en, it, note }], MAX_CUSTOM_ENTRIES);
    saveSync({ customEntries });
    optCustomEn.value = '';
    optCustomIt.value = '';
    optCustomNote.value = '';
    renderAllLists();
    setStatus('Tersimpan ke Kamus Kustom.');
  });

  optLearnedClear.addEventListener('click', () => {
    learnedEntries = [];
    saveLocal({ learnedEntries: [] });
    renderAllLists();
    setStatus('Semua entri Auto-Learn dibersihkan.');
  });

  optExport.addEventListener('click', () => {
    const payload = {
      app: "Junior's Hints",
      version: '1.3.0',
      exportedAt: new Date().toISOString(),
      preferences: {
        autoSuggest: optEnabled.checked,
        showGrammar: optGrammar.checked,
        compactMode: false,
        aiFallback: optAi.checked,
        autoLearn: optAutoLearn.checked,
        direction,
        ...(isValidEndpointUrl(currentEndpoint) ? { apiEndpoint: currentEndpoint } : {}),
      },
      customEntries: customEntries.slice(0, MAX_CUSTOM_ENTRIES),
      learnedEntries: learnedEntries.slice(0, MAX_LEARNED_ENTRIES),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'juniors-hints-backup.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Cadangan juniors-hints-backup.json berhasil diekspor.');
  });

  optImportBtn.addEventListener('click', () => {
    optImportFile.value = '';
    optImportFile.click();
  });

  optImportFile.addEventListener('change', async () => {
    const file = optImportFile.files && optImportFile.files[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      setStatus('Ukuran file melebihi batas 2 MB.');
      return;
    }
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setStatus('Format file cadangan tidak valid.');
        return;
      }
      const hasSection =
        'preferences' in parsed || 'customEntries' in parsed || 'learnedEntries' in parsed;
      if (!hasSection) {
        setStatus('File JSON bukan cadangan Junior\\'s Hints.');
        return;
      }
      const syncPatch = {};
      if (parsed.preferences && typeof parsed.preferences === 'object') {
        const p = parsed.preferences;
        if (typeof p.autoSuggest === 'boolean') {
          optEnabled.checked = p.autoSuggest;
          syncPatch.enabled = p.autoSuggest;
        } else if (typeof p.enabled === 'boolean') {
          optEnabled.checked = p.enabled;
          syncPatch.enabled = p.enabled;
        }
        if (typeof p.showGrammar === 'boolean') {
          optGrammar.checked = p.showGrammar;
          syncPatch.showGrammar = p.showGrammar;
        }
        if (typeof p.aiFallback === 'boolean') {
          optAi.checked = p.aiFallback;
          syncPatch.aiFallback = p.aiFallback;
        }
        if (typeof p.autoLearn === 'boolean') {
          optAutoLearn.checked = p.autoLearn;
          syncPatch.autoLearn = p.autoLearn;
        }
        if (p.direction === 'auto' || p.direction === 'en-it' || p.direction === 'it-en') {
          renderDirection(p.direction);
          syncPatch.direction = p.direction;
        }
        if (isValidEndpointUrl(p.apiEndpoint)) {
          currentEndpoint = p.apiEndpoint.trim();
          optEndpoint.value = currentEndpoint;
          syncPatch.apiEndpoint = currentEndpoint;
        }
      }
      const importedCustom = sanitizeImportedList(
        parsed.customEntries,
        'Entri kamus kustom Anda.',
        MAX_CUSTOM_ENTRIES
      );
      const importedLearned = sanitizeImportedList(
        parsed.learnedEntries,
        'Dipelajari otomatis dari Fallback AI (tersimpan offline).',
        MAX_LEARNED_ENTRIES
      );
      customEntries = mergePairLists(customEntries, importedCustom, MAX_CUSTOM_ENTRIES);
      learnedEntries = mergePairLists(learnedEntries, importedLearned, MAX_LEARNED_ENTRIES);
      syncPatch.customEntries = customEntries;
      saveSync(syncPatch);
      saveLocal({ learnedEntries });
      renderAllLists();
      setStatus(
        'Pulih: ' +
          importedCustom.length +
          ' kustom & ' +
          importedLearned.length +
          ' auto-learn.'
      );
    } catch {
      setStatus('Gagal membaca file JSON cadangan.');
    }
  });

  loadAll();
});
`;
}

function buildReadmeTxt(defaultApiEndpoint: string): string {
  return `Junior's Hints — Study Helper for Duolingo (v1.5.0)
Tagline: Don't tell Duo
==================================================================

Fitur Utama:
- Deteksi Bahasa Otomatis (Otomatis EN ↔ IT): otomatis mendeteksi arah Inggris → Italia atau Italia → Inggris pada setiap soal Duolingo meski bahasa sering bertukar dalam satu lesson (tersedia juga kunci manual EN → IT / IT → EN).
- Pencocokan Ketat Pilihan Ganda & Arti Balik: otomatis membersihkan angka shortcut tombol opsi Duolingo, memvalidasi jawaban terhadap opsi yang tersedia di layar, dan menerjemahkan balik setiap pilihan secara paralel bila terjemahan 1 arah menghasilkan sinonim berbeda.
- Kamus frasa & glosarium EN <-> IT yang diperluas (berjalan 100% lokal).
- Kamus Kustom pengguna langsung di popup toolbar maupun halaman Pengaturan (chrome.storage.sync).
- Auto-Learn Permanen Multi-Sinonim: setiap hasil Fallback AI / Terjemahan Daring yang terverifikasi otomatis disimpan ke chrome.storage.local (tanpa menimpa sinonim lain) sehingga pemakaian berikutnya langsung instan offline.
- Cadangan Ekspor & Impor JSON (juniors-hints-backup.json): simpan preferensi, Kamus Kustom, dan hasil Auto-Learn ke folder pilihan Anda agar tetap aman saat ekstensi diuninstall/diinstall ulang.
- Halaman Pengaturan Ekstensi penuh (options.html) yang dapat dibuka langsung dari link "Pengaturan" di popup toolbar maupun popup halaman Duolingo.
- Deteksi jenis lesson luas (isian teks, susun kata, pilihan ganda, pasangkan kata, lengkapi kalimat, mendengar, bicara, dialog).
- Tombol Salin Jawaban otomatis untuk setiap soal isian teks.
- Mode Fallback AI aktif secara default melalui background service worker (${defaultApiEndpoint || 'dapat diatur di popup/pengaturan'}).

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
      summary: 'Konfigurasi Manifest V3 v1.5.0 dengan deteksi bahasa otomatis, pencocokan opsi ketat, halaman Pengaturan, & Auto-Learn',
      content: buildManifestJson(apiOrigin),
    },
    {
      path: 'background.js',
      language: 'javascript',
      summary: 'Service worker MV3 untuk Fallback AI (/api/solve), pencocokan opsi arti balik EN ↔ IT, & buka halaman Pengaturan',
      content: buildBackgroundJs(defaultApiEndpoint),
    },
    {
      path: 'content.js',
      language: 'javascript',
      summary: 'Detektor DOM Duolingo dengan pembacaan opsi bersih, validasi pilihan ganda ketat, Auto-Learn, & link Pengaturan',
      content: buildContentJs(defaultApiEndpoint),
    },
    {
      path: 'dictionary.js',
      language: 'javascript',
      summary: 'Kamus frasa multi-sinonim, detektor bahasa otomatis EN ↔ IT, & pencocokan opsi/bank kata lokal',
      content: buildDictionaryJs(),
    },
    {
      path: 'popup.html',
      language: 'html',
      summary: 'Antarmuka popup toolbar dengan mode Otomatis EN ↔ IT, link Pengaturan, Auto-Learn, & Ekspor/Impor JSON',
      content: buildPopupHtml(),
    },
    {
      path: 'popup.js',
      language: 'javascript',
      summary: 'Sinkronisasi chrome.storage.sync/local, deteksi otomatis uji kalimat, Auto-Learn, & Ekspor/Impor JSON',
      content: buildPopupJs(defaultApiEndpoint),
    },
    {
      path: 'popup.css',
      language: 'css',
      summary: 'Gaya visual antarmuka popup toolbar bertema Junior (biru & aksen oranye)',
      content: buildPopupCss(),
    },
    {
      path: 'options.html',
      language: 'html',
      summary: 'Halaman Pengaturan Ekstensi lengkap untuk preferensi, mode Otomatis, Kamus Kustom, Auto-Learn, & JSON',
      content: buildOptionsHtml(),
    },
    {
      path: 'options.js',
      language: 'javascript',
      summary: 'Logika pengelolaan preferensi, daftar Kamus Kustom & Auto-Learn, serta cadangan JSON di tab Pengaturan',
      content: buildOptionsJs(defaultApiEndpoint),
    },
    {
      path: 'options.css',
      language: 'css',
      summary: 'Gaya visual halaman Pengaturan Ekstensi bertema Junior',
      content: buildOptionsCss(),
    },
    {
      path: 'README.txt',
      language: 'text',
      summary: 'Panduan pemasangan Load Unpacked & fitur pencocokan opsi v1.5.0 di Chrome & Brave',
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
