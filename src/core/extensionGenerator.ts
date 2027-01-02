import {
  BILINGUAL_LEXICON,
  WORD_GLOSSARY_EN_TO_IT,
  WORD_GLOSSARY_IT_TO_EN,
} from './bilingualData';
import { buildZip, generateExtensionIconPng, ZipEntryInput } from './zipBuilder';
import { APP_VERSION } from './version';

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

export const PUBLISHED_AI_ORIGIN = 'https://juniors-hints.ai.studio';

function isAuthGatedPreviewOrigin(origin: string): boolean {
  return /^https:\/\/ais-(dev|pre)-[^/]+\.run\.app$/i.test(origin);
}

export function resolveDefaultAiEndpoint(explicitOrigin?: string): string {
  const origin = sanitizeApiOrigin(explicitOrigin);
  if (!origin || isAuthGatedPreviewOrigin(origin)) {
    return `${PUBLISHED_AI_ORIGIN}/api/solve`;
  }
  return `${origin}/api/solve`;
}

function buildManifestJson(apiOrigin: string): string {
  const hostPermissions = [
    'https://*.duolingo.com/*',
    'https://translate.googleapis.com/*',
    'https://api.mymemory.translated.net/*',
    'https://*.ai.studio/*',
    'https://*.run.app/*',
  ];
  if (apiOrigin && !hostPermissions.includes(`${apiOrigin}/*`)) {
    hostPermissions.push(`${apiOrigin}/*`);
  }

  return JSON.stringify(
    {
      manifest_version: 3,
      name: "Junior's Hints — Study Helper for Duolingo",
      version: APP_VERSION,
      description:
        "Don't tell Duo. Membantu belajar bahasa Italia ↔ Inggris di Duolingo (termasuk Mode Story) dengan deteksi otomatis, tangkapan solusi resmi Duolingo, Auto-Learn terverifikasi, Confidence Gate, Dark Mode, & log analisis lengkap.",
      permissions: ['storage', 'tabs', 'activeTab', 'clipboardWrite'],
      host_permissions: hostPermissions,
      optional_host_permissions: ['https://*/*', 'http://localhost/*'],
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
      web_accessible_resources: [
        {
          resources: [
            'icons/icon128.png',
            'feedback-modal.html',
            'feedback-modal.js',
            'feedback-modal.css',
          ],
          matches: ['https://*.duolingo.com/*'],
        },
      ],
    },
    null,
    2
  );
}

function buildBackgroundJs(defaultApiEndpoint: string): string {
  return `// Junior's Hints MV3 Background Service Worker v${APP_VERSION} (Don't tell Duo)
// 1) Mencoba server Gemini Fallback AI (/api/solve) dengan konteks Mode Story & melacak aiStatus secara transparan.
// 2) Jika server preview belum dipublikasikan/butuh login, otomatis beralih ke cadangan terjemahan neural
//    (Google Translate + sinonim bilingual, lalu MyMemory tersaring sebagai cadangan kedua) untuk
//    Mode Story (terjemahan dialog, pilih kata, pemahaman ber-IDF/sinonim/negasi, & ringkasan opsi),
//    Isian Teks, Lengkapi Kalimat (hanya kata hilang), Susun Kata (terkunci kepingan layar),
//    Pasangkan Kata 1-ke-1, dan Pilihan Ganda dua arah.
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
    .replace(/^[0-9]\\s*\\n+\\s*/, '')
    .replace(/\\s*\\n+\\s*[0-9]$/, '')
    .replace(/^[0-9]\\s*[.)]\\s+/, '')
    .replace(/^[0-9](?=[A-Za-zÀ-ÿ])/, '')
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

function splitWordTokens(text) {
  return String(text || '')
    .replace(/[’‘\`]/g, "'")
    .replace(/\\b([A-Za-zÀ-ÿ]+')([A-Za-zÀ-ÿ]+)/g, '$1 $2')
    .replace(/[.,!?;:"()]/g, ' ')
    .trim()
    .split(/\\s+/)
    .filter(Boolean);
}

function normTokenKey(tok) {
  return String(tok || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .replace(/[’‘\`]/g, "'")
    .trim();
}

function looseEqual(a, b) {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  return Boolean(na && nb && na === nb);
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

function isRejectedAnswer(candidate, rejectedList) {
  const nc = normalizeText(candidate);
  if (!nc || !Array.isArray(rejectedList) || rejectedList.length === 0) return false;
  return rejectedList.some((r) => normalizeText(r) === nc);
}

function pickBestChoice(candidates, choices, rejectedList) {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const cleanCandidates = (Array.isArray(candidates) ? candidates : [])
    .map((c) => String(c || '').trim())
    .filter(Boolean);
  if (cleanCandidates.length === 0) return null;

  let best = null;
  for (let i = 0; i < choices.length; i++) {
    const choiceText = cleanChoiceText(choices[i]);
    if (!choiceText) continue;
    if (isRejectedAnswer(choiceText, rejectedList)) continue;
    for (const cand of cleanCandidates) {
      const score = scoreTranslationMatch(cand, choiceText);
      if (score >= 60 && (!best || score > best.score)) {
        best = { index: i, text: choiceText, score };
      }
    }
  }
  return best;
}

function extractQuotedPromptFromInstruction(instruction) {
  const raw = String(instruction || '').trim();
  if (!raw) return null;
  const patterns = [
    /[“"]([^”"]{1,140})[”"]/,
    /«([^»]{1,140})»/,
    /(?:^|\\s)[‘']([^’']{1,140})[’'](?=[?!.,\\s]|$)/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1] && m[1].trim()) {
      return m[1].trim();
    }
  }
  return null;
}

const STORY_NOISE_WORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'is', 'are', 'was', 'were',
  'be', 'been', 'and', 'or', 'but', 'with', 'that', 'this', 'from', 'her', 'his',
  'she', 'he', 'they', 'their', 'you', 'your', 'its', 'has', 'have', 'had', 'does',
  'did', 'not', 'yes', 'no', 'why', 'what', 'where', 'when', 'who', 'how',
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'di', 'da', 'su', 'per',
  'con', 'che', 'non', 'del', 'della', 'al', 'alla', 'nel', 'nella', 'e', 'o', 'ma',
  'sua', 'suo', 'mio', 'mia', 'loro', 'sono', 'sei', 'ha', 'hai', 'ho', 'puo', 'piu',
  'questa', 'questo', 'quella', 'quello', 'quindi', 'allora', 'esatto', 'chiede', 'asks',
]);

const STORY_NEGATION_WORDS = new Set([
  'non', 'not', 'no', 'never', 'cannot', 'cant', "can't", 'dont', "don't",
  'doesnt', "doesn't", 'didnt', "didn't", 'wont', "won't", 'isnt', "isn't",
  'arent', "aren't", 'mai', 'senza', 'without', 'nessun', 'nessuno', 'nessuna', 'niente', 'nothing',
]);

const STORY_SYNONYM_GROUPS = {
  __father: ['papa', 'padre', 'babbo', 'dad', 'daddy', 'father'],
  __mother: ['mamma', 'madre', 'mom', 'mum', 'mother'],
  __grandma: ['nonna', 'grandma', 'grandmother'],
  __grandpa: ['nonno', 'grandpa', 'grandfather'],
  __talk: ['parlare', 'parla', 'parli', 'dire', 'dici', 'dice', 'detto', 'talk', 'speak', 'speaks', 'tell', 'tells', 'say', 'says', 'explain', 'spiegare', 'raccontare'],
  __repair: ['riparare', 'ripara', 'aggiustare', 'aggiusta', 'sistemare', 'repair', 'repaired', 'fix', 'fixed', 'mend'],
  __buy: ['comprare', 'comprargli', 'comprarle', 'compra', 'compro', 'acquistare', 'buy', 'bought', 'purchase'],
  __bike: ['bici', 'bicicletta', 'triciclo', 'bike', 'bicycle', 'tricycle'],
  __money: ['soldi', 'denaro', 'portafoglio', 'conto', 'pagare', 'paga', 'money', 'wallet', 'cash', 'bill', 'pay'],
  __forgot: ['dimenticato', 'dimenticare', 'lasciato', 'forgot', 'forgotten', 'forget', 'left'],
  __train: ['treno', 'stazione', 'biglietto', 'train', 'station', 'ticket'],
  __food: ['cena', 'pranzo', 'colazione', 'ristorante', 'mangiare', 'pizza', 'pasta', 'dinner', 'lunch', 'breakfast', 'restaurant', 'eat'],
  __drink: ['bere', 'vino', 'caffe', 'acqua', 'birra', 'drink', 'wine', 'coffee', 'water', 'beer'],
  __home: ['casa', 'appartamento', 'home', 'house', 'apartment'],
  __work: ['lavoro', 'lavorare', 'ufficio', 'capo', 'work', 'job', 'office', 'boss'],
  __late: ['tardi', 'ritardo', 'fretta', 'sbrigati', 'late', 'hurry', 'rush'],
  __help: ['aiuto', 'aiutare', 'aiuta', 'help', 'assist'],
  __new: ['nuovo', 'nuova', 'nuovi', 'nuove', 'new'],
  __old: ['vecchio', 'vecchia', 'vecchi', 'old', 'broken', 'rotto', 'rotta'],
  __closed: ['chiuso', 'chiusa', 'closed', 'close'],
  __device: ['tablet', 'telefono', 'cellulare', 'computer', 'dispositivo', 'oggetto', 'cosa', 'device', 'object', 'thing', 'phone'],
  __use: ['usare', 'utilizzare', 'usa', 'uso', 'usato', 'use', 'using', 'used'],
  __only: ['solo', 'soltanto', 'unicamente', 'only', 'just'],
  __want: ['volere', 'voleva', 'voglio', 'vuole', 'pensare', 'pensavo', 'pensava', 'desiderare', 'want', 'wanted', 'wants', 'thought'],
  __read: ['leggere', 'legge', 'letto', 'read', 'reading'],
  __plan: ['piano', 'progetto', 'plan', 'project', 'pagine', 'pages', 'lungo', 'long'],
};

const STORY_WORD_TO_CONCEPTS = new Map();
for (const [concept, words] of Object.entries(STORY_SYNONYM_GROUPS)) {
  for (const w of words) {
    const existing = STORY_WORD_TO_CONCEPTS.get(w) || [];
    existing.push(concept);
    STORY_WORD_TO_CONCEPTS.set(w, existing);
  }
}

function expandStoryWord(w) {
  const out = [w];
  const direct = STORY_WORD_TO_CONCEPTS.get(w);
  if (direct) {
    out.push(...direct);
    return out;
  }
  if (/(?:gli|le|lo|la|li|ci|mi|ti|si|ne)$/.test(w) && w.length >= 6) {
    const stripped = w.replace(/(?:gli|le|lo|la|li|ci|mi|ti|si|ne)$/, '');
    const withE = stripped.endsWith('r') ? stripped + 'e' : stripped;
    const hit = STORY_WORD_TO_CONCEPTS.get(withE) || STORY_WORD_TO_CONCEPTS.get(stripped);
    if (hit) out.push(...hit);
  }
  return out;
}

function extractStoryFeaturesWithNegation(text) {
  const rawTokens = normalizeText(text).split(/\\s+/).filter(Boolean);
  const positive = [];
  const negated = [];
  let negWindow = 0;

  for (const tok of rawTokens) {
    if (STORY_NEGATION_WORDS.has(tok)) {
      negWindow = 4;
      continue;
    }
    const isNegated = negWindow > 0;
    if (negWindow > 0) negWindow -= 1;

    if (tok.length < 3 || STORY_NOISE_WORDS.has(tok)) continue;
    const expanded = expandStoryWord(tok);
    if (isNegated) {
      negated.push(...expanded);
    } else {
      positive.push(...expanded);
    }
  }
  return { positive, negated };
}

function scoreStoryChoiceAgainstContext(question, choices, contextLines, extraChoiceTexts, rejectedList) {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const cleanChoices = choices.map(cleanChoiceText).filter(Boolean);
  if (cleanChoices.length === 0) return null;

  if (
    cleanChoices.every((c) =>
      /^(yes|no|si|true|false|vero|falso)\\b/i.test(normalizeText(c))
    )
  ) {
    return null;
  }

  const lines = (Array.isArray(contextLines) ? contextLines : [])
    .map((l) => String(l || '').trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const posContextWeights = new Map();
  const negContextWeights = new Map();
  const lastLinePosFeatures = new Set();
  lines.forEach((line, idx) => {
    const isLast = idx === lines.length - 1;
    const isSecondLast = idx === lines.length - 2;
    const recencyWeight = isLast ? 3.0 : isSecondLast ? 1.8 : 1.0;
    const feats = extractStoryFeaturesWithNegation(line);
    for (const feat of feats.positive) {
      posContextWeights.set(feat, Math.max(posContextWeights.get(feat) || 0, recencyWeight));
      if (isLast) lastLinePosFeatures.add(feat);
    }
    for (const feat of feats.negated) {
      negContextWeights.set(feat, Math.max(negContextWeights.get(feat) || 0, recencyWeight));
    }
  });

  const qFeats = extractStoryFeaturesWithNegation(question);
  const questionFeatures = new Set([...qFeats.positive, ...qFeats.negated]);

  const choiceFeatureLists = cleanChoices.map((choiceText, idx) => {
    const extra = Array.isArray(extraChoiceTexts) && Array.isArray(extraChoiceTexts[idx]) ? extraChoiceTexts[idx] : [];
    const texts = [choiceText, ...extra].filter(Boolean);
    const posSet = new Set();
    const negSet = new Set();
    for (const t of texts) {
      const feats = extractStoryFeaturesWithNegation(t);
      feats.positive.forEach((f) => posSet.add(f));
      feats.negated.forEach((f) => negSet.add(f));
    }
    return { pos: Array.from(posSet), neg: Array.from(negSet) };
  });

  const featureDf = new Map();
  for (const cf of choiceFeatureLists) {
    const allInChoice = new Set([...cf.pos, ...cf.neg]);
    for (const f of allInChoice) {
      featureDf.set(f, (featureDf.get(f) || 0) + 1);
    }
  }

  function lookupFeatureWeight(feat, map) {
    const exact = map.get(feat) || 0;
    if (exact > 0) return exact;
    if (!feat.startsWith('__') && feat.length >= 5) {
      const stem = feat.slice(0, 5);
      let best = 0;
      for (const [kw, wVal] of map.entries()) {
        if (!kw.startsWith('__') && (kw.startsWith(stem) || feat.startsWith(kw.slice(0, 5)))) {
          best = Math.max(best, wVal * 0.8);
        }
      }
      return best;
    }
    return 0;
  }

  const scored = [];
  for (let i = 0; i < cleanChoices.length; i++) {
    const { pos, neg } = choiceFeatureLists[i];
    if (pos.length === 0 && neg.length === 0) {
      scored.push({ index: i, text: cleanChoices[i], score: 0 });
      continue;
    }

    let score = 0;
    let lastLineHits = 0;
    const matchedLastConcepts = new Set();
    for (const feat of pos) {
      const df = featureDf.get(feat) || 1;
      const idfFactor = df >= 2 ? 0.35 : 1;
      const qFactor = questionFeatures.has(feat) ? 0.35 : 1;
      const conceptBoost = feat.startsWith('__') ? 1.3 : 1;
      const posW = lookupFeatureWeight(feat, posContextWeights);
      const negW = lookupFeatureWeight(feat, negContextWeights);

      if (negW > 0 && posW === 0) {
        score -= negW * 1.4 * idfFactor * conceptBoost;
      } else if (posW > 0) {
        score += posW * 1.5 * idfFactor * qFactor * conceptBoost;
        if (lastLinePosFeatures.has(feat)) {
          const baseKey = feat.startsWith('__') ? feat : 'w:' + feat;
          if (!matchedLastConcepts.has(baseKey)) {
            matchedLastConcepts.add(baseKey);
            lastLineHits += 1;
          }
        }
      }
    }
    if (lastLineHits >= 2) {
      score += 2.2 * (lastLineHits - 1);
    }

    for (const feat of neg) {
      const df = featureDf.get(feat) || 1;
      const idfFactor = df >= 2 ? 0.35 : 1;
      const conceptBoost = feat.startsWith('__') ? 1.25 : 1;
      const negW = lookupFeatureWeight(feat, negContextWeights);
      const posW = lookupFeatureWeight(feat, posContextWeights);

      if (negW > 0) {
        score += negW * 1.6 * idfFactor * conceptBoost;
      } else if (posW > 0) {
        score -= posW * 1.2 * idfFactor * conceptBoost;
      }
    }

    scored.push({ index: i, text: cleanChoices[i], score: Math.round(score * 10) });
  }

  const eligible = scored.filter((item) => !isRejectedAnswer(item.text, rejectedList));
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => b.score - a.score);
  const top = eligible[0];
  const second = eligible[1];
  if (!top || top.score < 20) return null;
  if (second && top.score - second.score < 8) return null;
  return top;
}

function fillBlankTemplate(blankTemplate, parts) {
  let idx = 0;
  return String(blankTemplate || '')
    .replace(/___+/g, () => {
      const part = Array.isArray(parts) && parts[idx] ? parts[idx] : '';
      idx += 1;
      return part;
    })
    .replace(/\\s+([.,!?;:])/g, '$1')
    .replace(/'\\s+/g, "'")
    .replace(/\\s+/g, ' ')
    .trim();
}

function normalizeBlankTemplateEllipses(template) {
  if (!template) return '';
  let str = String(template)
    .replace(/\\u00a0/g, ' ')
    .replace(/_{2,}/g, '___')
    .replace(/\\s+/g, ' ')
    .trim();
  str = str.replace(
    /(^|[\\s"'«(])(?:\\.{3,}|…|\\.(?:\\s+\\.){2,})(?=\\s|[.,!?;:"'»)]|$)/g,
    '$1 ___ '
  );
  if (!/___+/.test(str)) {
    const ellipsisMatches = str.match(/(?:\\.{3,}|…)/g);
    if (ellipsisMatches && ellipsisMatches.length >= 2) {
      str = str.replace(/(?:\\.{3,}|…)/g, ' ___ ');
    }
  }
  return str
    .replace(/_{2,}/g, '___')
    .replace(/\\s*___\\s*/g, ' ___ ')
    .replace(/\\s+([.,!?;:])/g, '$1')
    .replace(/\\s+/g, ' ')
    .trim();
}

function countTemplateBlanks(template) {
  if (!template) return 0;
  const str = String(template);
  const underscoreMatches = str.match(/___+/g) || [];
  const spacedEllipsisMatches =
    str.match(/(?:^|[\\s"'«(])(?:\\.{3,}|…|\\.(?:\\s+\\.){2,})(?=\\s|[.,!?;:"'»)]|$)/g) || [];
  if (underscoreMatches.length > 0 || spacedEllipsisMatches.length > 0) {
    return underscoreMatches.length + spacedEllipsisMatches.length;
  }
  const ellipsisMatches = str.match(/(?:\\.{3,}|…)/g);
  if (ellipsisMatches && ellipsisMatches.length >= 2) return ellipsisMatches.length;
  if (ellipsisMatches && ellipsisMatches.length === 1 && /\\S\\s+(?:\\.{3,}|…)\\s+\\S/.test(str)) {
    return 1;
  }
  return 0;
}

function formatMultiBlankDisplay(parts) {
  const clean = (Array.isArray(parts) ? parts : [])
    .map((p) => String(p || '').trim())
    .filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  return clean.map((p, i) => (i + 1) + '. ' + p).join(' · ');
}

function splitMultiBlankAnswerParts(rawAnswer, blankCount) {
  const raw = String(rawAnswer || '').trim();
  if (!raw || blankCount < 2) return null;

  const cleanPart = (p) =>
    p
      .replace(/^\\s*(?:#?\\d+[.)]\\s*|\\(\\d+\\)\\s*)/, '')
      .replace(/^[.,!?;:"()\\s]+|[.,!?;:"()\\s]+$/g, '')
      .trim();

  const delimPatterns = [
    /\\s*(?:\\.{2,}|…)\\s*/,
    /\\s*[·•|]\\s*/,
    /\\s*\\/\\s*/,
    /\\s*[;—–]\\s*/,
    /\\s*\\n+\\s*/,
  ];
  for (const pat of delimPatterns) {
    if (pat.test(raw)) {
      const split = raw.split(pat).map(cleanPart).filter(Boolean);
      if (split.length === blankCount) return split;
    }
  }

  const numbered = [];
  const numRe = /(?:^|\\s)\\d+[.)]\\s*([^0-9]+?)(?=(?:\\s+\\d+[.)]\\s)|$)/g;
  let nm;
  while ((nm = numRe.exec(raw)) !== null) {
    const c = cleanPart(nm[1] || '');
    if (c) numbered.push(c);
  }
  if (numbered.length === blankCount) return numbered;

  if (raw.includes(',')) {
    const commaParts = raw.split(/\\s*,\\s*/).map(cleanPart).filter(Boolean);
    if (
      commaParts.length === blankCount &&
      commaParts.every((p) => p.split(/\\s+/).length <= 4)
    ) {
      return commaParts;
    }
  }
  return null;
}

function choicesLookLikePairedBlanks(choices, blankCount) {
  if (!Array.isArray(choices) || choices.length === 0 || blankCount < 2) return false;
  let pairedCount = 0;
  for (const ch of choices) {
    if (splitMultiBlankAnswerParts(ch, blankCount)) pairedCount += 1;
  }
  return pairedCount >= Math.max(2, Math.ceil(choices.length * 0.5));
}

function extractMissingBlankParts(fullTranslation, blankTemplate) {
  const cleanFull = String(fullTranslation || '').trim();
  const cleanTemplate = normalizeBlankTemplateEllipses(blankTemplate);
  if (!cleanFull || !cleanTemplate || !/___+/.test(cleanTemplate)) return null;

  const segments = cleanTemplate.split(/___+/);
  const blankCount = segments.length - 1;
  if (blankCount <= 0) return null;

  const fullTokens = splitWordTokens(cleanFull);
  if (fullTokens.length === 0) return null;

  const segmentTokenLists = segments.map(splitWordTokens);
  const fixedTokens = segmentTokenLists.flat();
  if (fixedTokens.length === 0) return null;

  // Jika jawaban sudah berupa kata hilang saja (mis. langsung dari AI: "scorsa")
  const fixedSet = new Set(fixedTokens.map(normTokenKey));
  const overlapWithFixed = fullTokens.filter((t) => fixedSet.has(normTokenKey(t))).length;
  if (blankCount === 1 && fixedTokens.length >= 2 && fullTokens.length <= 3 && overlapWithFixed === 0) {
    const cleanWord = cleanFull.replace(/^[.,!?;:"()\\s]+|[.,!?;:"()\\s]+$/g, '');
    return {
      missingParts: [cleanWord],
      copyText: cleanWord,
      filledSentence: fillBlankTemplate(cleanTemplate, [cleanWord]),
    };
  }

  if (blankCount >= 2 && overlapWithFixed === 0) {
    const directParts = splitMultiBlankAnswerParts(cleanFull, blankCount);
    if (directParts && directParts.length === blankCount) {
      return {
        missingParts: directParts,
        copyText: formatMultiBlankDisplay(directParts),
        filledSentence: fillBlankTemplate(cleanTemplate, directParts),
      };
    }
  }

  if (blankCount === 1) {
    const prefixTokens = segmentTokenLists[0];
    const suffixTokens = segmentTokenLists[1];

    const prefixMatches =
      prefixTokens.length <= fullTokens.length &&
      prefixTokens.every((pt, i) => normTokenKey(pt) === normTokenKey(fullTokens[i]));
    const suffixMatches =
      suffixTokens.length <= fullTokens.length &&
      suffixTokens.every(
        (st, i) => normTokenKey(st) === normTokenKey(fullTokens[fullTokens.length - suffixTokens.length + i])
      );

    if (prefixMatches && suffixMatches && prefixTokens.length + suffixTokens.length < fullTokens.length) {
      const slice = fullTokens.slice(prefixTokens.length, fullTokens.length - suffixTokens.length);
      const missing = slice.join(' ').replace(/'\\s+/g, "'").trim();
      if (missing) {
        return {
          missingParts: [missing],
          copyText: missing,
          filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
        };
      }
    }

    // Strategi 1.5: Boundary-Anchor Span Extraction (tahan variasi kata ganti opsional seperti "Io"/"mia" atau konektor "che")
    const SHORT_CONNECTOR_RE = /^(che|di|a|da|in|su|per|con|tra|fra|e|o|to|of|at|on|as|by|for|the|and|that)$/i;
    let spanStart = -1;
    let spanEnd = -1;
    let anchorMatches = 0;

    if (prefixTokens.length > 0) {
      const lastPrefixKey = normTokenKey(prefixTokens[prefixTokens.length - 1]);
      const pIdx = fullTokens.findIndex((t) => normTokenKey(t) === lastPrefixKey);
      if (pIdx !== -1) {
        spanStart = pIdx + 1;
        const prefixSet = new Set(prefixTokens.map(normTokenKey));
        for (let i = 0; i <= pIdx; i++) {
          if (prefixSet.has(normTokenKey(fullTokens[i]))) anchorMatches += 1;
        }
      }
    } else {
      spanStart = 0;
    }

    if (suffixTokens.length > 0 && spanStart >= 0) {
      const firstSuffixKey = normTokenKey(suffixTokens[0]);
      let sIdx = -1;
      for (let i = spanStart; i < fullTokens.length; i++) {
        if (normTokenKey(fullTokens[i]) === firstSuffixKey) {
          sIdx = i;
          break;
        }
      }
      if (sIdx === -1 && suffixTokens.length >= 2 && SHORT_CONNECTOR_RE.test(suffixTokens[0])) {
        const secondSuffixKey = normTokenKey(suffixTokens[1]);
        for (let i = spanStart; i < fullTokens.length; i++) {
          if (normTokenKey(fullTokens[i]) === secondSuffixKey) {
            sIdx = i;
            break;
          }
        }
      }
      if (sIdx !== -1) {
        spanEnd = sIdx;
        const suffixSet = new Set(suffixTokens.map(normTokenKey));
        for (let i = sIdx; i < fullTokens.length; i++) {
          if (suffixSet.has(normTokenKey(fullTokens[i]))) anchorMatches += 1;
        }
      }
    } else if (suffixTokens.length === 0 && spanStart >= 0) {
      spanEnd = fullTokens.length;
    }

    if (
      spanStart >= 0 &&
      spanEnd > spanStart &&
      spanEnd - spanStart < fullTokens.length &&
      spanEnd - spanStart <= Math.max(4, fullTokens.length - 2) &&
      anchorMatches >= Math.min(2, fixedTokens.length)
    ) {
      const slice = fullTokens.slice(spanStart, spanEnd);
      const missing = slice.join(' ').replace(/'\\s+/g, "'").trim();
      if (missing) {
        return {
          missingParts: [missing],
          copyText: missing,
          filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
        };
      }
    }

    // Strategi multiset diff tahan pergeseran urutan kata (mis. "La scorsa settimana..." vs "La settimana ___...")
    const fixedCounts = new Map();
    for (const ft of fixedTokens) {
      const k = normTokenKey(ft);
      fixedCounts.set(k, (fixedCounts.get(k) || 0) + 1);
    }

    const unmatched = [];
    let matchedFixed = 0;
    for (const tok of fullTokens) {
      const k = normTokenKey(tok);
      const rem = fixedCounts.get(k) || 0;
      if (rem > 0) {
        fixedCounts.set(k, rem - 1);
        matchedFixed += 1;
      } else {
        unmatched.push(tok);
      }
    }

    if (
      unmatched.length > 0 &&
      unmatched.length < fullTokens.length &&
      (matchedFixed >= Math.max(1, Math.ceil(fixedTokens.length * 0.6)) ||
        (matchedFixed >= 3 && unmatched.length <= 3))
    ) {
      const missing = unmatched.join(' ').replace(/'\\s+/g, "'").trim();
      return {
        missingParts: [missing],
        copyText: missing,
        filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
      };
    }

    return null;
  }

  // Multi-blank berurutan
  const parts = [];
  let cursor = 0;

  const firstSeg = segmentTokenLists[0];
  if (firstSeg.length > 0) {
    let startIdx = -1;
    for (let i = 0; i <= fullTokens.length - firstSeg.length; i++) {
      if (firstSeg.every((t, j) => normTokenKey(t) === normTokenKey(fullTokens[i + j]))) {
        startIdx = i + firstSeg.length;
        break;
      }
    }
    if (startIdx === -1) return null;
    cursor = startIdx;
  }

  for (let b = 0; b < blankCount; b++) {
    const nextSeg = segmentTokenLists[b + 1];
    if (nextSeg.length === 0) {
      const rest = fullTokens.slice(cursor);
      if (rest.length === 0) return null;
      parts.push(rest.join(' ').replace(/'\\s+/g, "'").trim());
      cursor = fullTokens.length;
    } else {
      let nextPos = -1;
      for (let i = cursor + 1; i <= fullTokens.length - nextSeg.length; i++) {
        if (nextSeg.every((t, j) => normTokenKey(t) === normTokenKey(fullTokens[i + j]))) {
          nextPos = i;
          break;
        }
      }
      if (nextPos === -1) return null;
      const missing = fullTokens.slice(cursor, nextPos).join(' ').replace(/'\\s+/g, "'").trim();
      if (!missing) return null;
      parts.push(missing);
      cursor = nextPos + nextSeg.length;
    }
  }

  if (parts.length !== blankCount) return null;
  return {
    missingParts: parts,
    copyText: formatMultiBlankDisplay(parts),
    filledSentence: fillBlankTemplate(cleanTemplate, parts),
  };
}

function normalizeCognateSkeleton(word) {
  return normalizeText(word)
    .replace(/ph/g, 'f')
    .replace(/^ex/, 'es')
    .replace(/tion$/g, 'zion')
    .replace(/th/g, 't')
    .replace(/y/g, 'i')
    .replace(/([a-z])\\1+/g, '$1');
}

function cognateSimilarityScore(a, b) {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 55;
  if (na.includes(' ') || nb.includes(' ')) return 0;

  const pairs = [
    [na, nb],
    [normalizeCognateSkeleton(na), normalizeCognateSkeleton(nb)],
  ];
  let best = 0;
  for (const [sa, sb] of pairs) {
    const minLen = Math.min(sa.length, sb.length);
    const maxLen = Math.max(sa.length, sb.length);
    if (minLen < 4 || maxLen - minLen > 4) continue;
    let prefix = 0;
    while (prefix < minLen && sa[prefix] === sb[prefix]) prefix += 1;
    if (prefix >= 4 && prefix / maxLen >= 0.5) {
      best = Math.max(best, Math.round(36 + (prefix / maxLen) * 24));
    }
  }
  return best;
}

function scoreColumnLanguageBg(words) {
  let en = 0;
  let it = 0;
  for (const raw of words || []) {
    const clean = cleanChoiceText(raw);
    if (!clean) continue;
    const norm = normalizeText(clean);
    if (!norm) continue;
    if (/[àèéìòù]/.test(clean.toLowerCase())) it += 4;
    if (/\\b(the|to|of|with|for|from|and|or|in|my|your|our|their)\\b/.test(norm)) en += 3;
    if (/\\b(il|lo|la|i|gli|le|un|una|uno|di|del|della|per|con|che|non)\\b/.test(norm)) it += 3;
    if (/[kwxyj]/.test(norm)) en += 2.5;
    if (/(th|sh|wh|gh|ph|ck|ight|ough)/.test(norm)) en += 2.5;
    if (/(gli|gn|zz|sc[ei]|cch|ggh)/.test(norm)) it += 2.5;
    for (const tok of norm.split(/\\s+/)) {
      if (tok.length < 3) continue;
      if (/(zione|zioni|mente|aggio|ezza|ismo|ista|abile|ibile|erno|erna|orso|orsa|ale|ali|ica|ico|iche|ichi|ato|ata|ati|ate|uto|uta|ito|ita|ore|ori|are|ere|ire|esa|eso|esi)$/.test(tok)) {
        it += 2.2;
      }
      if (/(ing|ed|tion|sion|ment|ness|less|ship|able|ible|ous|ful|ic|al|ex|st|nt|nd|er|or|ry|ly|se|ce)$/.test(tok)) {
        en += 1.6;
      }
      if (tok.length >= 5 && /[aio]$/.test(tok)) it += 0.8;
      else if (tok.length >= 5 && /[bcdfghklmnpqrstvwxyz]$/.test(tok)) en += 1.1;
    }
  }
  return { en, it };
}

function detectMatchPairsDirectionBg(leftColumn, rightColumn) {
  const left = scoreColumnLanguageBg(leftColumn);
  const right = scoreColumnLanguageBg(rightColumn);
  const enToItScore = left.en - left.it + (right.it - right.en);
  const itToEnScore = left.it - left.en + (right.en - right.it);
  return enToItScore >= itToEnScore ? 'en-it' : 'it-en';
}

function matchPairsBipartiteWithMeta(leftColumn, rightColumn, forwardPerLeft, reversePerRight) {
  const leftClean = (leftColumn || []).map(cleanChoiceText).filter(Boolean);
  const rightClean = (rightColumn || []).map(cleanChoiceText).filter(Boolean);
  const count = Math.min(leftClean.length, rightClean.length);
  if (count === 0) return { pairs: [], matchedEdgeCount: 0, totalScore: 0 };

  const edges = [];
  for (let i = 0; i < leftClean.length; i++) {
    const fwd = forwardPerLeft[i] || [];
    for (let j = 0; j < rightClean.length; j++) {
      const rev = reversePerRight[j] || [];
      let fwdBest = 0;
      for (const c of fwd) {
        const s = scoreTranslationMatch(c, rightClean[j]);
        if (s > fwdBest) fwdBest = s;
      }
      let revBest = 0;
      for (const c of rev) {
        const s = scoreTranslationMatch(c, leftClean[i]);
        if (s > revBest) revBest = s;
      }
      const cog = cognateSimilarityScore(leftClean[i], rightClean[j]);
      let score = Math.max(fwdBest, revBest);
      if (fwdBest >= 60 && revBest >= 60) {
        score = Math.min(200, fwdBest + revBest);
      } else if (score === 0 && cog >= 40) {
        score = cog;
      }
      if (score > 0) {
        edges.push({ i, j, score });
      }
    }
  }

  edges.sort((a, b) => b.score - a.score);
  const usedLeft = new Set();
  const usedRight = new Set();
  const assignments = new Map();
  let matchedEdgeCount = 0;
  let totalScore = 0;

  for (const edge of edges) {
    if (edge.score <= 0) break;
    if (usedLeft.has(edge.i) || usedRight.has(edge.j)) continue;
    usedLeft.add(edge.i);
    usedRight.add(edge.j);
    assignments.set(edge.i, edge.j);
    matchedEdgeCount += 1;
    totalScore += edge.score;
  }

  // Hanya eliminasi jika tepat 1 pasangan tersisa; jangan pernah memasangkan 0->0, 1->1 secara membabi buta!
  const remLeft = [];
  const remRight = [];
  for (let i = 0; i < leftClean.length; i++) if (!usedLeft.has(i)) remLeft.push(i);
  for (let j = 0; j < rightClean.length; j++) if (!usedRight.has(j)) remRight.push(j);
  if (remLeft.length === 1 && remRight.length === 1) {
    assignments.set(remLeft[0], remRight[0]);
  }

  const pairs = [];
  for (let i = 0; i < leftClean.length; i++) {
    const j = assignments.get(i);
    if (typeof j === 'number' && rightClean[j]) {
      pairs.push({ left: leftClean[i], right: rightClean[j] });
    }
  }
  return { pairs, matchedEdgeCount, totalScore };
}

function matchPairsBipartite(leftColumn, rightColumn, forwardPerLeft, reversePerRight) {
  return matchPairsBipartiteWithMeta(leftColumn, rightColumn, forwardPerLeft, reversePerRight).pairs;
}

function isEnglishVerbInflectionOf(baseToken, tileToken) {
  const base = normTokenKey(baseToken);
  const tile = normTokenKey(tileToken);
  if (base.length < 3 || tile.length < 4 || base === tile) return null;
  const baseNoE = base.endsWith('e') ? base.slice(0, -1) : base;
  const doubled = base + base[base.length - 1];
  if (
    tile === base + 'ing' ||
    (baseNoE.length >= 3 && tile === baseNoE + 'ing') ||
    tile === doubled + 'ing'
  ) {
    return 'ing';
  }
  if (
    tile === base + 'ed' ||
    tile === base + 'd' ||
    (baseNoE.length >= 3 && tile === baseNoE + 'ed') ||
    tile === doubled + 'ed' ||
    (base.endsWith('y') && tile === base.slice(0, -1) + 'ied')
  ) {
    return 'ed';
  }
  if (tile === base + 's' || tile === base + 'es') {
    return 's';
  }
  return null;
}

function chooseAuxiliaryForSubject(prevToken, kind) {
  const p = normTokenKey(prevToken);
  if (kind === 'be') {
    if (p === 'i') return ['am'];
    if (['he', 'she', 'it', 'this', 'that'].includes(p)) return ['is'];
    if (['you', 'we', 'they', 'these', 'those'].includes(p)) return ['are'];
    return ['are', 'is'];
  }
  if (['he', 'she', 'it', 'this', 'that'].includes(p)) return ['has'];
  if (['i', 'you', 'we', 'they', 'these', 'those'].includes(p)) return ['have'];
  return ['has', 'have'];
}

function preprocessWordBankCandidate(candidateSentence, cleanTiles, sourcePrompt) {
  const tileKeys = new Set(cleanTiles.map((t) => normTokenKey(t)));
  let working = String(candidateSentence || '').trim();
  const promptStr = String(sourcePrompt || '');

  const isSecondoTe =
    /\\bsecondo\\s+te\\b/i.test(promptStr) || /^in\\s+your\\s+opinion\\b/i.test(working);
  if (
    isSecondoTe &&
    !tileKeys.has('opinion') &&
    tileKeys.has('do') &&
    tileKeys.has('you') &&
    tileKeys.has('think')
  ) {
    working = working.replace(/^in\\s+your\\s+opinion\\s*,?\\s*/i, 'Do you think ');
    working = working.replace(
      /^(Do you think)\\s+(are|is|am|was|were|can|will|should)\\s+((?:the|a|an|this|that|these|those|my|your|his|her|our|their)\\s+[A-Za-zÀ-ÿ'-]+|[A-Za-zÀ-ÿ'-]+)\\s+/i,
      '$1 $3 $2 '
    );
  }

  const isSecondoMe =
    /\\bsecondo\\s+me\\b/i.test(promptStr) || /^in\\s+my\\s+opinion\\b/i.test(working);
  if (
    isSecondoMe &&
    !tileKeys.has('opinion') &&
    tileKeys.has('i') &&
    tileKeys.has('think')
  ) {
    working = working.replace(/^in\\s+my\\s+opinion\\s*,?\\s*/i, 'I think ');
  }

  if (
    /^\\s*did\\s+(i|you|we|they|he|she|it)\\b/i.test(working) &&
    !tileKeys.has('did') &&
    (tileKeys.has('have') || tileKeys.has('has'))
  ) {
    working = working.replace(/^\\s*did\\s+(he|she|it)\\b/i, 'Has $1');
    working = working.replace(/^\\s*did\\s+(i|you|we|they)\\b/i, 'Have $1');
  }

  if (
    /\\bnon\\s+(?:penso|credo)\\b/i.test(working) &&
    !tileKeys.has('non') &&
    tileKeys.has('penso') &&
    tileKeys.has('di') &&
    tileKeys.has('no')
  ) {
    working = working.replace(/\\bnon\\s+(?:penso|credo)\\b/gi, 'penso di no');
  }

  if (
    /\\bso\\s+much\\b/i.test(working) &&
    !tileKeys.has('much') &&
    tileKeys.has('a') &&
    tileKeys.has('lot')
  ) {
    working = working.replace(/\\bso\\s+much\\b/gi, 'a lot');
  }

  if (/\\bas\\s+to\\b/i.test(working) && tileKeys.has('for')) {
    const toTileCount = cleanTiles.filter((t) => normTokenKey(t) === 'to').length;
    const toInSentence = (working.match(/\\bto\\b/gi) || []).length;
    if (toInSentence > toTileCount) {
      working = working.replace(/\\bas\\s+to\\b/i, (m) => (m[0] === 'A' ? 'As for' : 'as for'));
    }
  }

  return working;
}

function alignWordBankToTiles(candidateSentence, wordBank, sourcePrompt, reversePerTile) {
  const cleanTiles = (wordBank || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (cleanTiles.length === 0 || !String(candidateSentence || '').trim()) {
    return { wordOrder: [], fullyMatched: false, unmatchedCount: 1 };
  }

  const preparedSentence = preprocessWordBankCandidate(
    candidateSentence,
    cleanTiles,
    sourcePrompt
  );

  const rawTokens = preparedSentence
    .replace(/[’‘\`]/g, "'")
    .replace(/[.,!?;:"()]/g, ' ')
    .trim()
    .split(/\\s+/)
    .filter(Boolean);

  const usedIndices = new Set();
  const slots = [];

  const findBestCaseTileIndex = (targetTok, tokenPos) => {
    const matches = [];
    for (let idx = 0; idx < cleanTiles.length; idx++) {
      if (!usedIndices.has(idx) && looseEqual(cleanTiles[idx], targetTok)) {
        matches.push(idx);
      }
    }
    if (matches.length <= 1) return matches.length === 1 ? matches[0] : -1;
    if (tokenPos === 0) {
      const capIdx = matches.find((idx) => /^[A-ZÀ-ÖØ-Þ]/.test(cleanTiles[idx]));
      if (capIdx !== undefined) return capIdx;
    } else {
      const exactIdx = matches.find((idx) => cleanTiles[idx].trim() === String(targetTok || '').trim());
      if (exactIdx !== undefined) return exactIdx;
      const expectsUpper = targetTok === 'I' || /^[A-ZÀ-ÖØ-Þ]/.test(String(targetTok || ''));
      if (!expectsUpper) {
        const lowerIdx = matches.find((idx) => /^[a-zà-öø-ÿ]/.test(cleanTiles[idx]));
        if (lowerIdx !== undefined) return lowerIdx;
      }
    }
    return matches[0];
  };

  for (let t = 0; t < rawTokens.length; t++) {
    const tok = rawTokens[t];
    let matchedIdx = findBestCaseTileIndex(tok, t);
    let inflectedAs = null;

    if (matchedIdx === -1 && t + 1 < rawTokens.length) {
      const merged = tok + "'" + rawTokens[t + 1];
      matchedIdx = findBestCaseTileIndex(merged, t);
      if (matchedIdx !== -1) {
        usedIndices.add(matchedIdx);
        slots.push({ tileIdx: matchedIdx, origToken: tok + ' ' + rawTokens[t + 1] });
        t += 1;
        continue;
      }
    }

    if (matchedIdx === -1) {
      const nt = normTokenKey(tok);
      if (nt.length >= 3) {
        matchedIdx = cleanTiles.findIndex((tile, idx) => {
          if (usedIndices.has(idx)) return false;
          const parts = splitWordTokens(tile).map(normTokenKey);
          return parts.length === 2 && parts[0].endsWith("'") && parts[1] === nt;
        });
      }
    }

    if (matchedIdx === -1) {
      for (let idx = 0; idx < cleanTiles.length; idx++) {
        if (usedIndices.has(idx)) continue;
        const kind = isEnglishVerbInflectionOf(tok, cleanTiles[idx]);
        if (kind) {
          matchedIdx = idx;
          inflectedAs = kind;
          break;
        }
      }
    }

    if (matchedIdx === -1) {
      const WB_SYNONYMS = {
        interpreter: ['performer', 'artist'],
        artist: ['performer', 'interprete'],
        performer: ['interpreter', 'artist', 'interprete'],
        interprete: ['artista', 'performer'],
        artista: ['interprete', 'performer'],
        host: ['presenter'],
        announcer: ['presenter'],
        advertisement: ['ad', 'announcement'],
        commercial: ['ad'],
        tune: ['melody'],
      };
      const syns = WB_SYNONYMS[normTokenKey(tok)];
      if (syns) {
        for (let si = 0; si < syns.length; si++) {
          matchedIdx = findBestCaseTileIndex(syns[si], t);
          if (matchedIdx !== -1) break;
        }
      }
    }

    if (matchedIdx !== -1) {
      usedIndices.add(matchedIdx);
      slots.push({ tileIdx: matchedIdx, origToken: tok, inflectedAs });
    } else {
      slots.push({ tileIdx: null, origToken: tok });
    }
  }

  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (slot.inflectedAs === 'ing' && slot.tileIdx !== null && i > 0) {
      const prev = slots[i - 1];
      const prevWord = prev.tileIdx !== null ? cleanTiles[prev.tileIdx] : prev.origToken;
      const prevNorm = normTokenKey(prevWord);
      if (!['am', 'is', 'are', 'was', 'were', 'be', 'been'].includes(prevNorm)) {
        const preferredAux = chooseAuxiliaryForSubject(prevWord, 'be');
        let auxIdx = -1;
        for (const aux of preferredAux) {
          auxIdx = cleanTiles.findIndex(
            (tile, idx) => !usedIndices.has(idx) && normTokenKey(tile) === aux
          );
          if (auxIdx !== -1) break;
        }
        if (auxIdx !== -1) {
          usedIndices.add(auxIdx);
          slots.splice(i, 0, { tileIdx: auxIdx, origToken: cleanTiles[auxIdx] });
          i += 1;
        }
      }
    }
  }

  const promptStr = String(sourcePrompt || '');
  const promptHasPassatoProssimo =
    /\\b(ho|hai|ha|abbiamo|avete|hanno)\\s+(?:gi[aà]\\s+)?[a-zà-ÿ]{3,}(to|ta|ti|te|so|sa|si|se|tto|sto|nto)\\b/i.test(
      promptStr
    );
  const alreadyHasPerfectAux = slots.some(
    (s) =>
      s.tileIdx !== null &&
      ['has', 'have', 'had', 'did'].includes(normTokenKey(cleanTiles[s.tileIdx]))
  );
  if (promptHasPassatoProssimo && !alreadyHasPerfectAux && slots.length >= 2) {
    const subjSlot = slots[0];
    const verbSlot = slots[1];
    if (subjSlot.tileIdx !== null && verbSlot.tileIdx !== null) {
      const subjWord = cleanTiles[subjSlot.tileIdx];
      const verbNorm = normTokenKey(cleanTiles[verbSlot.tileIdx]);
      const looksParticiple =
        /(ed|en|wn|nt|pt|lt|de|id|ht|st)$/.test(verbNorm) ||
        ['been', 'done', 'gone', 'seen', 'made', 'had', 'said', 'read', 'bought', 'found', 'given', 'taken', 'written', 'spoken', 'broken', 'chosen', 'built', 'sent', 'spent', 'left', 'kept', 'lost', 'met', 'paid', 'put', 'sold', 'told', 'thought', 'understood'].includes(
          verbNorm
        );
      if (looksParticiple) {
        const preferredAux = chooseAuxiliaryForSubject(subjWord, 'have');
        let auxIdx = -1;
        for (const aux of preferredAux) {
          auxIdx = cleanTiles.findIndex(
            (tile, idx) => !usedIndices.has(idx) && normTokenKey(tile) === aux
          );
          if (auxIdx !== -1) break;
        }
        if (auxIdx !== -1) {
          usedIndices.add(auxIdx);
          slots.splice(1, 0, { tileIdx: auxIdx, origToken: cleanTiles[auxIdx] });
        }
      }
    }
  }

  const promptStartsWithItDefinite = /^\\s*(il|lo|la|i|gli|le|l')\\b/i.test(promptStr);
  if (promptStartsWithItDefinite && slots.length > 0 && slots[0].tileIdx !== null) {
    const firstNorm = normTokenKey(cleanTiles[slots[0].tileIdx]);
    if (!['the', 'a', 'an', 'my', 'your', 'his', 'her', 'our', 'their', 'this', 'that', 'these', 'those'].includes(firstNorm)) {
      const theIdx = findBestCaseTileIndex('the', 0);
      if (theIdx !== -1) {
        usedIndices.add(theIdx);
        slots.unshift({ tileIdx: theIdx, origToken: cleanTiles[theIdx] });
      }
    }
  }

  const promptStartsWithItIndefinite = /^\\s*(un'|un|una|uno)\\b/i.test(promptStr);
  if (promptStartsWithItIndefinite && slots.length > 0 && slots[0].tileIdx !== null) {
    const firstNorm = normTokenKey(cleanTiles[slots[0].tileIdx]);
    if (!['the', 'a', 'an', 'one', 'my', 'your', 'his', 'her', 'our', 'their', 'this', 'that'].includes(firstNorm)) {
      const preferredIndef = /^[aeiou]/i.test(firstNorm) ? ['an', 'a'] : ['a', 'an'];
      for (let ai = 0; ai < preferredIndef.length; ai++) {
        const artIdx = findBestCaseTileIndex(preferredIndef[ai], 0);
        if (artIdx !== -1) {
          usedIndices.add(artIdx);
          slots.unshift({ tileIdx: artIdx, origToken: cleanTiles[artIdx] });
          break;
        }
      }
    }
  }

  const elidedSlotIdx = slots.findIndex(
    (s) =>
      s.tileIdx !== null &&
      /^(un'|l'|dell'|all'|nell'|sull')/i.test(cleanTiles[s.tileIdx])
  );
  if (elidedSlotIdx > 0) {
    const articleSlotIdx = slots.findIndex(
      (s, idx) =>
        idx < elidedSlotIdx &&
        s.tileIdx === null &&
        ['un', 'una', 'uno', 'il', 'lo', 'la'].includes(normTokenKey(s.origToken))
    );
    if (articleSlotIdx !== -1) {
      const elidedSlot = slots.splice(elidedSlotIdx, 1)[0];
      slots.splice(articleSlotIdx, 1, elidedSlot);
    }
  }

  const hasElidedArticleTile = Array.from(usedIndices).some((idx) =>
    /^(un'|l'|dell'|all'|nell'|sull')/i.test(cleanTiles[idx])
  );
  const filteredSlots = slots.filter((slot) => {
    if (slot.tileIdx !== null) return true;
    const nt = normTokenKey(slot.origToken);
    if (hasElidedArticleTile && ['un', 'una', 'uno', 'il', 'lo', 'la'].includes(nt)) {
      return false;
    }
    return true;
  });

  const promptTokens = contentTokens(sourcePrompt);
  const usedPromptTokens = new Set();
  for (const idx of usedIndices) {
    const revList = (reversePerTile && reversePerTile[idx]) || [];
    for (const rev of revList) {
      for (const pt of contentTokens(rev)) {
        if (promptTokens.includes(pt)) usedPromptTokens.add(pt);
      }
    }
  }
  const missingPromptWords = promptTokens.filter((pt) => !usedPromptTokens.has(pt));

  for (const slot of filteredSlots) {
    if (slot.tileIdx !== null) continue;
    let bestTile = -1;
    let bestScore = 0;

    for (let idx = 0; idx < cleanTiles.length; idx++) {
      if (usedIndices.has(idx)) continue;
      const revList = (reversePerTile && reversePerTile[idx]) || [];
      for (const rev of revList) {
        for (const mp of missingPromptWords) {
          const s = scoreTranslationMatch(rev, mp);
          if (s > bestScore) {
            bestScore = s;
            bestTile = idx;
          }
        }
        for (const pt of promptTokens) {
          const s = scoreTranslationMatch(rev, pt);
          if (s >= 70 && s > bestScore) {
            bestScore = s;
            bestTile = idx;
          }
        }
      }
    }

    if (bestTile !== -1 && bestScore >= 60) {
      usedIndices.add(bestTile);
      slot.tileIdx = bestTile;
    }
  }

  const wordOrder = filteredSlots.filter((s) => s.tileIdx !== null).map((s) => cleanTiles[s.tileIdx]);
  const unmatchedCount = filteredSlots.filter((s) => s.tileIdx === null).length;
  return {
    wordOrder,
    fullyMatched: wordOrder.length > 0 && unmatchedCount === 0,
    unmatchedCount,
    usedIndices,
  };
}

function isLikelyTruncated(prompt, translation) {
  const pWords = splitWordTokens(prompt);
  const tWords = splitWordTokens(translation);
  if (pWords.length >= 4 && tWords.length <= Math.floor(pWords.length * 0.45)) {
    return true;
  }
  return false;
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

async function fetchGoogleTranslateCandidates(text, sl, tl, signal) {
  const clean = String(text || '').trim().slice(0, 400);
  if (!clean) return [];
  const url =
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' +
    encodeURIComponent(sl) +
    '&tl=' +
    encodeURIComponent(tl) +
    '&dt=t&dt=bd&dt=at&q=' +
    encodeURIComponent(clean);

  try {
    const resp = await fetch(url, { signal });
    if (!resp.ok) return [];
    const json = await resp.json();
    const out = [];

    if (Array.isArray(json) && Array.isArray(json[0])) {
      const sentence = json[0]
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('')
        .trim();
      if (sentence) out.push(sentence);
    }

    // Alternatif kalimat penuh dari dt=at (json[5]): sangat membantu Susun Kata dengan tense/frasa berbeda
    if (Array.isArray(json) && Array.isArray(json[5])) {
      const altSegments = json[5]
        .map((seg) =>
          Array.isArray(seg) && Array.isArray(seg[2])
            ? seg[2]
                .map((opt) => (Array.isArray(opt) && typeof opt[0] === 'string' ? opt[0].trim() : ''))
                .filter(Boolean)
            : []
        )
        .filter((arr) => arr.length > 0);
      if (altSegments.length === 1) {
        for (const alt of altSegments[0].slice(0, 6)) {
          if (alt) out.push(alt);
        }
      } else if (altSegments.length > 1) {
        for (let altIdx = 1; altIdx <= 3; altIdx++) {
          const joined = altSegments
            .map((segAlts) => segAlts[Math.min(altIdx, segAlts.length - 1)] || segAlts[0] || '')
            .join(' ')
            .replace(/\\s+([.,!?;:])/g, '$1')
            .trim();
          if (joined) out.push(joined);
        }
      }
    }

    // Kamus bilingual (sinonim: mis. treatment -> trattamento, cura; astonished -> stupefatto, stupito)
    if (Array.isArray(json) && Array.isArray(json[1])) {
      for (const group of json[1]) {
        if (Array.isArray(group) && Array.isArray(group[1])) {
          for (const syn of group[1].slice(0, 10)) {
            if (typeof syn === 'string' && syn.trim()) {
              out.push(syn.trim());
            }
          }
        }
      }
    }

    return Array.from(new Set(out));
  } catch {
    return [];
  }
}

async function fetchFilteredMyMemoryCandidates(text, langpair, signal) {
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
    const mtCandidates = [];
    const otherCandidates = [];

    if (Array.isArray(json.matches)) {
      for (const m of json.matches.slice(0, 10)) {
        if (!m || typeof m.translation !== 'string' || !m.translation.trim()) continue;
        const cand = m.translation.trim();
        if (isLikelyTruncated(clean, cand)) continue;
        const createdBy = String(m['created-by'] || '').toUpperCase();
        const matchScore = typeof m.match === 'number' ? m.match : Number(m.match) || 0;
        if (createdBy === 'MT!' || matchScore >= 0.9) {
          mtCandidates.push(cand);
        } else if (matchScore >= 0.75) {
          otherCandidates.push(cand);
        }
      }
    }

    const mainText =
      json && json.responseData && typeof json.responseData.translatedText === 'string'
        ? json.responseData.translatedText.trim()
        : '';
    if (mainText && !isLikelyTruncated(clean, mainText)) {
      otherCandidates.unshift(mainText);
    }

    return Array.from(new Set([...mtCandidates, ...otherCandidates]));
  } catch {
    return [];
  }
}

async function fetchOnlineCandidates(text, direction, signal) {
  const sl = direction === 'it-en' ? 'it' : 'en';
  const tl = direction === 'it-en' ? 'en' : 'it';
  const langpair = sl + '|' + tl;

  const googleCandidates = await fetchGoogleTranslateCandidates(text, sl, tl, signal);
  if (googleCandidates.length > 0) {
    return googleCandidates;
  }
  return fetchFilteredMyMemoryCandidates(text, langpair, signal);
}

async function queryPublicTranslationFallback(payload) {
  const direction = payload.direction === 'it-en' ? 'it-en' : 'en-it';
  const reverseDir = direction === 'it-en' ? 'en-it' : 'it-en';
  const challengeType = payload.challengeType || 'translate_text';
  const rejectedList = Array.isArray(payload.rejectedAnswers) ? payload.rejectedAnswers : [];
  const retryAttempt = Number(payload.retryAttempt) || 0;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    // 1. Pasangkan Kata (match_pairs): cocokkan kolom kiri & kanan 1-ke-1 secara paralel
    if (
      challengeType === 'match_pairs' &&
      Array.isArray(payload.leftColumn) &&
      Array.isArray(payload.rightColumn) &&
      payload.leftColumn.length > 0 &&
      payload.rightColumn.length > 0
    ) {
      const leftClean = payload.leftColumn.map(cleanChoiceText).filter(Boolean).slice(0, 10);
      const rightClean = payload.rightColumn.map(cleanChoiceText).filter(Boolean).slice(0, 10);
      const initialDir = detectMatchPairsDirectionBg(leftClean, rightClean);
      const initialRevDir = initialDir === 'it-en' ? 'en-it' : 'it-en';

      async function evaluatePairsForDir(dir, revDir) {
        const [forwardLists, reverseLists] = await Promise.all([
          Promise.all(leftClean.map((w) => fetchOnlineCandidates(w, dir, controller.signal))),
          Promise.all(rightClean.map((w) => fetchOnlineCandidates(w, revDir, controller.signal))),
        ]);
        return matchPairsBipartiteWithMeta(leftClean, rightClean, forwardLists, reverseLists);
      }

      let bestMatch = await evaluatePairsForDir(initialDir, initialRevDir);
      const minExpected = Math.max(1, Math.ceil(Math.min(leftClean.length, rightClean.length) / 2));
      if (bestMatch.matchedEdgeCount < minExpected) {
        const oppMatch = await evaluatePairsForDir(initialRevDir, initialDir);
        if (
          oppMatch.matchedEdgeCount > bestMatch.matchedEdgeCount ||
          (oppMatch.matchedEdgeCount === bestMatch.matchedEdgeCount &&
            oppMatch.totalScore > bestMatch.totalScore)
        ) {
          bestMatch = oppMatch;
        }
      }

      const matchedPairs = bestMatch.pairs;
      if (matchedPairs.length === 0) return null;
      return {
        ok: true,
        data: {
          primaryAnswer: matchedPairs.map((p) => p.left + ' -> ' + p.right).join('\\n'),
          alternatives: [],
          matchedPairs,
          grammarNote: 'Pasangan kata dicocokkan 1-ke-1 lewat terjemahan daring dua arah.',
          choiceMatched: true,
          source: 'Terjemahan Daring',
        },
      };
    }

    // 1a. Pasangkan Audio (listen_match): terjemahkan daftar kata teks di kolom kanan ke bahasa audio
    if (
      challengeType === 'listen_match' &&
      Array.isArray(payload.leftColumn) &&
      payload.leftColumn.length > 0
    ) {
      const itemsClean = payload.leftColumn.map(cleanChoiceText).filter(Boolean).slice(0, 10);
      const translatedLists = await Promise.all(
        itemsClean.map((w) => fetchOnlineCandidates(w, direction, controller.signal))
      );
      const matchedPairs = itemsClean.map((w, idx) => {
        const list = translatedLists[idx] || [];
        const pickIdx = retryAttempt > 0 && list.length > retryAttempt ? retryAttempt : 0;
        return {
          left: w,
          right: list[pickIdx] || list[0] || '?',
        };
      });
      if (matchedPairs.length === 0) return null;
      return {
        ok: true,
        data: {
          primaryAnswer: matchedPairs.map((p) => p.left + ' -> ' + p.right).join('\\n'),
          alternatives: [],
          matchedPairs,
          grammarNote:
            'Dengarkan audio di kolom kiri lalu cocokkan dengan terjemahan kata kolom kanan di atas.',
          choiceMatched: true,
          source: 'Terjemahan Daring · Audio',
        },
      };
    }

    const prompt = String(payload.prompt || '').trim().slice(0, 400);
    if (!prompt) return null;

    const cleanChoices = Array.isArray(payload.choices)
      ? payload.choices.map(cleanChoiceText).filter(Boolean).slice(0, 8)
      : [];
    const cleanWordBank = Array.isArray(payload.wordBank)
      ? payload.wordBank.map((w) => String(w || '').trim()).filter(Boolean).slice(0, 24)
      : [];
    const cleanStoryContext = Array.isArray(payload.storyContext)
      ? payload.storyContext.map((l) => String(l || '').trim().slice(0, 260)).filter(Boolean).slice(-36)
      : [];
    const blankTemplate =
      typeof payload.blankTemplate === 'string' && /___+/.test(payload.blankTemplate)
        ? payload.blankTemplate.trim()
        : '';

    // 1b. Mode Story — Dialog bacaan (story_line): terjemahkan langsung baris dialog aktif
    if (challengeType === 'story_line') {
      const lineCandidates = await fetchOnlineCandidates(prompt, direction, controller.signal);
      const nonRejected = lineCandidates.filter((c) => !isRejectedAnswer(c, rejectedList));
      const lineTranslation = nonRejected[0] || lineCandidates[0] || '';
      if (!lineTranslation) return null;
      return {
        ok: true,
        data: {
          primaryAnswer: lineTranslation,
          alternatives: nonRejected.slice(1, 3),
          grammarNote: 'Terjemahan otomatis dialog Mode Story via cadangan neural daring EN <-> IT.',
          choiceMatched: true,
          source: 'Terjemahan Daring · Story',
        },
      };
    }

    // 1c. Mode Story — Pertanyaan pemahaman / pilih kata (story_mode)
    if (challengeType === 'story_mode' && cleanChoices.length > 0) {
      const quoted = extractQuotedPromptFromInstruction(prompt);
      if (quoted) {
        const fwdQuoted = await fetchOnlineCandidates(quoted, direction, controller.signal);
        let matched = pickBestChoice(fwdQuoted, cleanChoices, rejectedList);
        if (!matched) {
          const revQuoted = await fetchOnlineCandidates(quoted, reverseDir, controller.signal);
          matched = pickBestChoice(revQuoted, cleanChoices, rejectedList);
        }
        if (!matched) {
          const revLists = await Promise.all(
            cleanChoices.slice(0, 6).map((ch) =>
              fetchOnlineCandidates(ch, reverseDir, controller.signal)
            )
          );
          let bestRev = null;
          for (let i = 0; i < revLists.length; i++) {
            if (isRejectedAnswer(cleanChoices[i], rejectedList)) continue;
            for (const rev of revLists[i] || []) {
              const s = scoreTranslationMatch(rev, quoted);
              if (s >= 55 && (!bestRev || s > bestRev.score)) {
                bestRev = { index: i, text: cleanChoices[i], score: s };
              }
            }
          }
          matched = bestRev;
        }
        if (matched) {
          return {
            ok: true,
            data: {
              primaryAnswer: matched.text,
              alternatives: [],
              choiceIndex: matched.index,
              choiceMatched: true,
              grammarNote:
                'Cocok dengan Opsi ' +
                (matched.index + 1) +
                ' untuk kata "' +
                quoted +
                '" di Mode Story.',
              source: 'Terjemahan Daring · Story',
            },
          };
        }
      }

      const recentLines = cleanStoryContext.slice(-6);
      const promptForStory = blankTemplate || prompt;
      const storyBlankCount = countTemplateBlanks(blankTemplate);
      const [promptCands, translatedContext, translatedChoiceLists] = await Promise.all([
        fetchOnlineCandidates(promptForStory, direction, controller.signal),
        Promise.all(
          recentLines.map(async (line) => {
            const stripped = line.replace(/^[^:]{1,24}:\\s*/, '').trim() || line;
            const cands = await fetchOnlineCandidates(stripped, direction, controller.signal);
            return cands[0] || '';
          })
        ),
        Promise.all(
          cleanChoices.slice(0, 10).map((ch) =>
            fetchOnlineCandidates(ch, direction, controller.signal)
          )
        ),
      ]);

      const translatedPrompt = promptCands[0] || '';
      const translatedChoices = translatedChoiceLists.map((list) => (list && list[0]) || '');
      const combinedContext = [...recentLines, ...translatedContext.filter(Boolean)];

      // Sub-kasus khusus Mode Story Multi-Blank (aaa ___ bbb ___ ccc): tangani opsi berpasangan maupun kepingan kata satuan!
      if (blankTemplate && storyBlankCount >= 2) {
        const isPaired = choicesLookLikePairedBlanks(cleanChoices, storyBlankCount);
        if (isPaired) {
          const filledChoices = cleanChoices.map((ch) => {
            const split = splitMultiBlankAnswerParts(ch, storyBlankCount);
            return split ? fillBlankTemplate(blankTemplate, split) : ch;
          });
          if (combinedContext.length > 0) {
            const scoredPaired = scoreStoryChoiceAgainstContext(
              blankTemplate,
              filledChoices,
              combinedContext,
              translatedChoiceLists,
              rejectedList
            );
            if (scoredPaired) {
              const rawChoice = cleanChoices[scoredPaired.index];
              const parts = splitMultiBlankAnswerParts(rawChoice, storyBlankCount) || [];
              return {
                ok: true,
                data: {
                  primaryAnswer: rawChoice,
                  alternatives: [],
                  choiceIndex: scoredPaired.index,
                  choiceMatched: true,
                  blankParts: parts.length === storyBlankCount ? parts : undefined,
                  fullSentence: filledChoices[scoredPaired.index],
                  storyContextHint: 'Lengkapi (' + storyBlankCount + ' isian): ' + blankTemplate,
                  grammarNote:
                    'Cocok dengan Opsi ' +
                    (scoredPaired.index + 1) +
                    ' untuk melengkapi ' +
                    storyBlankCount +
                    ' bagian kosong di Mode Story.',
                  source: 'Terjemahan Daring · Story',
                },
              };
            }
          }
        } else {
          // Opsi berupa kata-kata satuan untuk 2+ isian berurutan: cocokkan dengan kalimat di konteks dialog!
          for (const ctxLine of [...recentLines].reverse()) {
            const strippedCtx = ctxLine.replace(/^[^:]{1,24}:\\s*/, '').trim() || ctxLine;
            const extracted = extractMissingBlankParts(strippedCtx, blankTemplate);
            if (extracted && extracted.missingParts.length === storyBlankCount) {
              const snapped = extracted.missingParts.map((part) => {
                const idx = cleanChoices.findIndex((c) => looseEqual(c, part));
                return idx >= 0 ? cleanChoices[idx] : null;
              });
              if (snapped.every(Boolean)) {
                const formatted = formatMultiBlankDisplay(snapped);
                if (!isRejectedAnswer(formatted, rejectedList)) {
                  return {
                    ok: true,
                    data: {
                      primaryAnswer: formatted,
                      alternatives: [],
                      choiceIndex: undefined,
                      choiceMatched: true,
                      blankParts: snapped,
                      fullSentence: fillBlankTemplate(blankTemplate, snapped),
                      storyContextHint: 'Lengkapi (' + storyBlankCount + ' isian): ' + blankTemplate,
                      grammarNote:
                        'Semua ' +
                        storyBlankCount +
                        ' bagian kosong dicocokkan berurutan dari opsi Mode Story.',
                      source: 'Terjemahan Daring · Story',
                    },
                  };
                }
              }
            }
          }
        }
      }

      if (combinedContext.length > 0 && !(blankTemplate && storyBlankCount >= 2)) {
        const scored = scoreStoryChoiceAgainstContext(
          promptForStory,
          cleanChoices,
          combinedContext,
          translatedChoiceLists,
          rejectedList
        );
        if (scored) {
          const matchedTrans = translatedChoices[scored.index] || '';
          const meaningPart =
            matchedTrans && !looseEqual(matchedTrans, scored.text)
              ? ' ("' + matchedTrans + '")'
              : '';
          const contextHint = blankTemplate
            ? 'Lengkapi: ' + blankTemplate
            : translatedPrompt && !looseEqual(translatedPrompt, prompt)
            ? 'Pertanyaan: ' + translatedPrompt
            : undefined;
          return {
            ok: true,
            data: {
              primaryAnswer: scored.text,
              alternatives: [],
              choiceIndex: scored.index,
              choiceMatched: true,
              storyContextHint: contextHint,
              grammarNote:
                'Cocok dengan Opsi ' +
                (scored.index + 1) +
                meaningPart +
                ' berdasarkan konteks dialog Mode Story.',
              source: 'Terjemahan Daring · Story',
            },
          };
        }
      }

      // Safety net: jika soal Story berupa Lengkapi Kalimat / Benar-Salah / logika rumit tanpa server Gemini,
      // tetap tampilkan terjemahan kalimat/pertanyaan + seluruh opsi + dialog terakhir agar user selalu dapat petunjuk!
      const summaryLines = [];
      if (blankTemplate) {
        summaryLines.push(
          (storyBlankCount >= 2 ? 'Lengkapi (' + storyBlankCount + ' isian): ' : 'Lengkapi: ') +
            blankTemplate
        );
        if (translatedPrompt && !looseEqual(translatedPrompt, blankTemplate)) {
          summaryLines.push('Arti: ' + translatedPrompt);
        }
      } else if (translatedPrompt && !looseEqual(translatedPrompt, prompt)) {
        summaryLines.push('Soal: ' + translatedPrompt);
      } else if (prompt) {
        summaryLines.push('Soal: ' + prompt);
      }
      cleanChoices.slice(0, 10).forEach((ch, idx) => {
        const tr = translatedChoices[idx] || '';
        const suffix = tr && !looseEqual(tr, ch) ? ' (' + tr + ')' : '';
        summaryLines.push((idx + 1) + '. ' + ch + suffix);
      });
      const lastTranslatedLine =
        translatedContext.filter(Boolean).slice(-1)[0] || recentLines.slice(-1)[0] || '';

      return {
        ok: true,
        data: {
          primaryAnswer: '',
          alternatives: [],
          choiceIndex: undefined,
          choiceMatched: false,
          storyHintSummary: summaryLines.join('\\n'),
          storyContextHint: lastTranslatedLine
            ? 'Dialog terakhir: ' + lastTranslatedLine
            : undefined,
          grammarNote:
            'Terjemahan soal & opsi Mode Story ditampilkan di atas. Untuk pemilihan otomatis penuh pada soal logika/lengkapi kalimat ganda, pastikan server Fallback AI aktif.',
          source: 'Terjemahan Daring · Story',
        },
      };
    }

    // 1b. Soal Cloze / Gap-Fill pilihan ganda atau Tap-Complete (kalimat berlubang ___ + opsi/blok dalam bahasa yang sama):
    // Jangan pernah menerjemahkan kalimat berlubang lalu mengembalikan teks mentah sebagai jawaban!
    const clozeOptions = cleanChoices.length > 0 ? cleanChoices : cleanWordBank;
    if (blankTemplate && clozeOptions.length > 0) {
      const sentenceTr = await fetchOnlineCandidates(
        blankTemplate.replace(/___+/g, '...'),
        direction,
        controller.signal
      );
      const optionTrs = await Promise.all(
        clozeOptions.slice(0, 6).map((opt) =>
          fetchOnlineCandidates(opt, direction, controller.signal).then((r) => r[0] || '')
        )
      );
      const lines = ['Lengkapi: ' + blankTemplate];
      if (sentenceTr[0]) lines.push('Arti kalimat: ' + sentenceTr[0]);
      clozeOptions.slice(0, 6).forEach((opt, idx) => {
        const tr = optionTrs[idx] || '';
        lines.push((idx + 1) + '. ' + opt + (tr && !looseEqual(tr, opt) ? ' (' + tr + ')' : ''));
      });
      return {
        ok: true,
        data: {
          primaryAnswer: '',
          alternatives: [],
          choiceIndex: undefined,
          choiceMatched: false,
          confidenceLevel: 'low',
          storyHintSummary: lines.join('\\n'),
          grammarNote:
            'Soal Lengkapi Kalimat ini membutuhkan analisis konteks Gemini AI (server AI sedang tidak terjangkau). Arti kalimat & tiap opsi ditampilkan di atas.',
          source: 'Terjemahan Daring',
        },
      };
    }

    const forwardCandidates = await fetchOnlineCandidates(prompt, direction, controller.signal);
    const nonRejectedForward = forwardCandidates.filter((c) => !isRejectedAnswer(c, rejectedList));
    const mainText = nonRejectedForward[0] || forwardCandidates[0] || '';

    // 2. Lengkapi Kalimat (fill_blank): ekstrak HANYA kata yang hilang untuk disalin & diketik!
    if (blankTemplate && mainText) {
      for (const cand of forwardCandidates) {
        const extracted = extractMissingBlankParts(cand, blankTemplate);
        if (
          extracted &&
          extracted.missingParts.length > 0 &&
          !isRejectedAnswer(extracted.copyText, rejectedList)
        ) {
          return {
            ok: true,
            data: {
              primaryAnswer: extracted.copyText,
              blankParts: extracted.missingParts,
              fullSentence: extracted.filledSentence,
              alternatives: [],
              grammarNote:
                'Hanya kata yang hilang disiapkan untuk diketik/disalin. Kalimat lengkap: ' +
                extracted.filledSentence,
              choiceMatched: true,
              source: 'Terjemahan Daring',
            },
          };
        }
      }
      // Pengaman wajib fill_blank: JANGAN PERNAH mengembalikan kalimat utuh sebagai primaryAnswer!
      return {
        ok: true,
        data: {
          primaryAnswer: '',
          fullSentence: mainText,
          alternatives: [],
          confidenceLevel: 'low',
          choiceMatched: false,
          grammarNote:
            'Soal Lengkapi Kalimat: ambil HANYA kata yang hilang dari kalimat rujukan berikut (jangan ketik seluruh kalimat): ' +
            mainText,
          source: 'Terjemahan Daring',
        },
      };
    }

    // 3. Susun Kata (word_bank): uji semua alternatif kalimat terhadap kepingan kata di layar & pilih cakupan tertinggi
    if (cleanWordBank.length > 0 && forwardCandidates.length > 0) {
      const candidatePool = nonRejectedForward.length > 0 ? nonRejectedForward : forwardCandidates;
      let chosenAlign = null;
      let chosenSourceText = mainText;
      let chosenRank = -1;
      let cachedReversePerTile = null;

      for (const candText of candidatePool.slice(0, 6)) {
        let bestAlign = alignWordBankToTiles(candText, cleanWordBank, prompt, []);
        if (!bestAlign.fullyMatched) {
          if (!cachedReversePerTile) {
            cachedReversePerTile = new Array(cleanWordBank.length).fill(null).map(() => []);
            await Promise.all(
              cleanWordBank.slice(0, 14).map(async (tileText, tileIdx) => {
                cachedReversePerTile[tileIdx] = await fetchOnlineCandidates(
                  tileText,
                  reverseDir,
                  controller.signal
                );
              })
            );
          }
          bestAlign = alignWordBankToTiles(candText, cleanWordBank, prompt, cachedReversePerTile);
        }
        const orderedCandidate = bestAlign.wordOrder.join(' ');
        if (
          bestAlign.wordOrder.length > 0 &&
          !isRejectedAnswer(orderedCandidate, rejectedList)
        ) {
          const rank =
            (bestAlign.fullyMatched ? 1000 : 0) +
            bestAlign.wordOrder.length * 10 -
            (bestAlign.unmatchedCount || 0) * 25;
          if (rank > chosenRank) {
            chosenRank = rank;
            chosenAlign = bestAlign;
            chosenSourceText = candText;
          }
          if (bestAlign.fullyMatched && bestAlign.wordOrder.length >= 2) {
            break;
          }
        }
      }

      if (chosenAlign && chosenAlign.wordOrder.length > 0) {
        const orderedText = chosenAlign.wordOrder.join(' ');
        return {
          ok: true,
          data: {
            primaryAnswer: orderedText,
            wordOrder: chosenAlign.wordOrder,
            alternatives:
              normalizeText(chosenSourceText) !== normalizeText(orderedText)
                ? [chosenSourceText]
                : [],
            grammarNote: chosenAlign.fullyMatched
              ? 'Disusun langsung dari kepingan kata yang tersedia di layar.'
              : 'Keyakinan rendah — hanya sebagian kepingan cocok (arti umum: ' + chosenSourceText + ').',
            choiceMatched: chosenAlign.fullyMatched,
            confidenceLevel: chosenAlign.fullyMatched ? 'high' : 'low',
            rawCandidates: forwardCandidates.slice(0, 5),
            source: 'Terjemahan Daring',
          },
        };
      }
    }

    // 4. Pilihan Ganda (multiple_choice): cocokkan forward (termasuk sinonim dt=bd) lalu arti balik paralel, lewati opsi ditolak
    let matchedChoice = pickBestChoice(forwardCandidates, cleanChoices, rejectedList);
    let matchedViaReverse = false;

    if (!matchedChoice && cleanChoices.length > 0) {
      const reverseLists = await Promise.all(
        cleanChoices.slice(0, 6).map((choice) =>
          fetchOnlineCandidates(choice, reverseDir, controller.signal)
        )
      );
      let bestReverse = null;
      for (let i = 0; i < reverseLists.length; i++) {
        if (isRejectedAnswer(cleanChoices[i], rejectedList)) continue;
        const revCandidates = reverseLists[i] || [];
        for (const rev of revCandidates) {
          const score = scoreTranslationMatch(rev, prompt);
          if (score >= 55 && (!bestReverse || score > bestReverse.score)) {
            bestReverse = { index: i, text: cleanChoices[i], score, rev };
          }
        }
      }
      // Jika pilihan & soal berbahasa SAMA (mis. Story "Seleziona l'opzione che significa 'zero persone'" -> ["mezzo", "Nessuno", "cornetto"]),
      // terjemahkan tiap pilihan dengan arah yang SAMA seperti soal lalu cocokkan makna/sinonimnya!
      if (!bestReverse) {
        const sameLangChoiceLists = await Promise.all(
          cleanChoices.slice(0, 6).map((choice) =>
            fetchOnlineCandidates(choice, direction, controller.signal)
          )
        );
        const expandSemanticTerms = (txt) => {
          const norm = normalizeText(txt);
          const out = new Set([norm]);
          if (/\\b(zero people|no people|zero persons|no person|no one|nobody|none)\\b/.test(norm)) {
            out.add('nobody');
            out.add('no one');
            out.add('zero people');
          }
          if (/\\b(music|melody|tune)\\b/.test(norm)) {
            out.add('music');
            out.add('melody');
          }
          return Array.from(out);
        };
        const expandedPromptTerms = new Set();
        for (const fc of forwardCandidates.slice(0, 8)) {
          for (const t of expandSemanticTerms(fc)) expandedPromptTerms.add(t);
        }
        for (let i = 0; i < sameLangChoiceLists.length; i++) {
          if (isRejectedAnswer(cleanChoices[i], rejectedList)) continue;
          const choiceTrans = sameLangChoiceLists[i] || [];
          for (const ct of choiceTrans) {
            for (const cTerm of expandSemanticTerms(ct)) {
              for (const pTerm of expandedPromptTerms) {
                const sc = scoreTranslationMatch(cTerm, pTerm);
                if (sc >= 65 && (!bestReverse || sc > bestReverse.score)) {
                  bestReverse = { index: i, text: cleanChoices[i], score: sc, rev: ct };
                }
              }
            }
          }
        }
      }
      // Jika pencocokan arti balik langsung belum tembus, bandingkan juga lewat stem/kognat terhadap kandidat forward
      if (!bestReverse) {
        for (let i = 0; i < cleanChoices.length; i++) {
          if (isRejectedAnswer(cleanChoices[i], rejectedList)) continue;
          let bestCog = 0;
          for (const fc of forwardCandidates.slice(0, 10)) {
            bestCog = Math.max(bestCog, cognateSimilarityScore(fc, cleanChoices[i]));
          }
          const revCandidates = reverseLists[i] || [];
          for (const rev of revCandidates) {
            bestCog = Math.max(bestCog, cognateSimilarityScore(rev, prompt));
          }
          if (bestCog >= 46 && (!bestReverse || bestCog > bestReverse.score)) {
            bestReverse = { index: i, text: cleanChoices[i], score: bestCog, rev: '' };
          }
        }
      }
      if (bestReverse) {
        matchedChoice = bestReverse;
        matchedViaReverse = true;
      }
    }

    // Saat evaluasi ulang (Dislike) pada pilihan ganda, pilih opsi tersisa yang belum ditolak.
    if (!matchedChoice && retryAttempt > 0 && cleanChoices.length > 0) {
      const remainingIdx = cleanChoices.findIndex((c) => !isRejectedAnswer(c, rejectedList));
      if (remainingIdx >= 0) {
        matchedChoice = { index: remainingIdx, text: cleanChoices[remainingIdx], score: 30 };
      }
    }

    if (!mainText && !matchedChoice) return null;

    const primaryAnswer = matchedChoice ? matchedChoice.text : mainText;
    const alternatives = Array.from(
      new Set(
        forwardCandidates.filter(
          (c) =>
            normalizeText(c) !== normalizeText(primaryAnswer) &&
            !isRejectedAnswer(c, rejectedList)
        )
      )
    ).slice(0, 2);

    const hasChoices = cleanChoices.length > 0;
    const choiceMatched = Boolean(matchedChoice);

    let grammarNote =
      'Terjemahan otomatis via cadangan neural daring EN <-> IT. Untuk catatan tata bahasa AI penuh, deploy aplikasi ke URL publik.';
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
        confidenceLevel: hasChoices && !choiceMatched ? 'low' : 'medium',
        rawCandidates: forwardCandidates.slice(0, 5),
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
  const cleanWordBank = Array.isArray(payload.wordBank)
    ? payload.wordBank.map((w) => String(w || '').trim()).filter(Boolean).slice(0, 24)
    : [];
  const cleanLeft = Array.isArray(payload.leftColumn)
    ? payload.leftColumn.map(cleanChoiceText).filter(Boolean).slice(0, 10)
    : [];
  const cleanRight = Array.isArray(payload.rightColumn)
    ? payload.rightColumn.map(cleanChoiceText).filter(Boolean).slice(0, 10)
    : [];
  const cleanStoryContext = Array.isArray(payload.storyContext)
    ? payload.storyContext.map((l) => String(l || '').trim().slice(0, 260)).filter(Boolean).slice(-36)
    : [];
  const cleanRejected = Array.isArray(payload.rejectedAnswers)
    ? payload.rejectedAnswers.map((r) => String(r || '').trim().slice(0, 220)).filter(Boolean).slice(0, 8)
    : [];
  const retryAttempt = Number(payload.retryAttempt) || 0;
  const domSummary =
    typeof payload.domSummary === 'string' && payload.domSummary.trim()
      ? payload.domSummary.trim().slice(0, 320)
      : undefined;
  const blankTemplate =
    typeof payload.blankTemplate === 'string' && /___+/.test(payload.blankTemplate)
      ? payload.blankTemplate.trim()
      : undefined;

  const requestBody = JSON.stringify({
    prompt: payload.prompt,
    direction: payload.direction,
    challengeType: payload.challengeType || 'translate_text',
    choices: cleanChoices.length > 0 ? cleanChoices : undefined,
    wordBank: cleanWordBank.length > 0 ? cleanWordBank : undefined,
    blankTemplate,
    leftColumn: cleanLeft.length > 0 ? cleanLeft : undefined,
    rightColumn: cleanRight.length > 0 ? cleanRight : undefined,
    storyContext: cleanStoryContext.length > 0 ? cleanStoryContext : undefined,
    rejectedAnswers: cleanRejected.length > 0 ? cleanRejected : undefined,
    retryAttempt: retryAttempt > 0 ? retryAttempt : undefined,
    domSummary,
  });

  async function runGeminiAttempt(timeoutMs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        redirect: 'manual',
        signal: controller.signal,
        body: requestBody,
      });

      // Hindari error CORS saat URL preview AI Studio mengarahkan ke halaman login (302)
      if (resp.type === 'opaqueredirect' || (resp.status >= 300 && resp.status < 400)) {
        return { ok: false, aiStatus: 'auth_redirect', httpStatus: resp.status || 302, retryable: false };
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok || !contentType.includes('application/json')) {
        const statusLabel = resp.status === 429 ? 'quota_exceeded' : 'http_error';
        const isTransient = resp.status === 0 || resp.status >= 500 || (resp.ok && !contentType.includes('application/json'));
        return { ok: false, aiStatus: statusLabel, httpStatus: resp.status || 500, retryable: isTransient };
      }

      const json = await resp.json();
      if (!json || typeof json.primaryAnswer !== 'string' || !json.primaryAnswer.trim()) {
        return { ok: false, aiStatus: 'http_error', httpStatus: resp.status || 502, retryable: true };
      }
      return { ok: true, json };
    } catch (err) {
      const isAbort = err && err.name === 'AbortError';
      return {
        ok: false,
        aiStatus: isAbort ? 'timeout' : 'network_error',
        httpStatus: 0,
        retryable: !isAbort,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  let attempt = await runGeminiAttempt(20000);
  if (!attempt.ok && attempt.retryable) {
    await new Promise((r) => setTimeout(r, 450));
    attempt = await runGeminiAttempt(16000);
  }
  if (!attempt.ok) {
    return { result: null, aiStatus: attempt.aiStatus, httpStatus: attempt.httpStatus };
  }

  try {
    const json = attempt.json;

    let primaryAnswer = json.primaryAnswer.trim();
    let choiceIndex = typeof json.choiceIndex === 'number' ? json.choiceIndex : undefined;
    let choiceMatched = true;
    let blankParts = Array.isArray(json.blankParts)
      ? json.blankParts.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim())
      : undefined;
    let fullSentence = typeof json.fullSentence === 'string' ? json.fullSentence.trim() : undefined;
    const serverBlankCount = countTemplateBlanks(blankTemplate);
    const isMultiBlankIndividual =
      serverBlankCount >= 2 &&
      cleanChoices.length > 0 &&
      !choicesLookLikePairedBlanks(cleanChoices, serverBlankCount);

    if (blankTemplate && cleanChoices.length === 0) {
      if (serverBlankCount >= 2 && blankParts && blankParts.length === serverBlankCount) {
        primaryAnswer = formatMultiBlankDisplay(blankParts);
        fullSentence = fullSentence || fillBlankTemplate(blankTemplate, blankParts);
      } else if (serverBlankCount === 1 && blankParts && blankParts.length === 1) {
        primaryAnswer = blankParts[0];
        fullSentence = fullSentence || fillBlankTemplate(blankTemplate, blankParts);
      } else if (!blankParts || blankParts.length === 0) {
        const extracted =
          extractMissingBlankParts(primaryAnswer, blankTemplate) ||
          (fullSentence ? extractMissingBlankParts(fullSentence, blankTemplate) : null);
        if (extracted) {
          primaryAnswer = extracted.copyText;
          blankParts = extracted.missingParts;
          fullSentence = fullSentence || extracted.filledSentence;
        }
      }
    }

    if (isMultiBlankIndividual) {
      const parts =
        blankParts && blankParts.length === serverBlankCount
          ? blankParts
          : splitMultiBlankAnswerParts(primaryAnswer, serverBlankCount) ||
            (fullSentence
              ? (extractMissingBlankParts(fullSentence, blankTemplate) || {}).missingParts
              : undefined) ||
            (extractMissingBlankParts(primaryAnswer, blankTemplate) || {}).missingParts;
      const singleSnapped = pickBestChoice(
        [
          primaryAnswer,
          ...(blankParts && blankParts.length === 1 ? [blankParts[0]] : []),
          ...(Array.isArray(json.alternatives) ? json.alternatives : []),
        ],
        cleanChoices,
        cleanRejected
      );
      if (parts && parts.length === serverBlankCount) {
        const snappedParts = parts.map((p) => {
          const idx = cleanChoices.findIndex((c) => looseEqual(c, p));
          return idx >= 0 ? cleanChoices[idx] : p;
        });
        const allInChoices = snappedParts.every((p) =>
          cleanChoices.some((c) => looseEqual(c, p))
        );
        if (allInChoices) {
          blankParts = snappedParts;
          primaryAnswer = formatMultiBlankDisplay(blankParts);
          fullSentence = fullSentence || fillBlankTemplate(blankTemplate, blankParts);
          choiceIndex = undefined;
          choiceMatched = true;
        } else if (singleSnapped) {
          choiceIndex = singleSnapped.index;
          primaryAnswer = singleSnapped.text;
          blankParts = [singleSnapped.text];
          fullSentence = fullSentence || fillBlankTemplate(blankTemplate, snappedParts);
          choiceMatched = true;
        } else if (
          typeof choiceIndex === 'number' &&
          choiceIndex >= 0 &&
          choiceIndex < cleanChoices.length &&
          !isRejectedAnswer(cleanChoices[choiceIndex], cleanRejected)
        ) {
          primaryAnswer = cleanChoices[choiceIndex];
          blankParts = [primaryAnswer];
          choiceMatched = true;
        } else {
          blankParts = snappedParts;
          primaryAnswer = formatMultiBlankDisplay(blankParts);
          fullSentence = fullSentence || fillBlankTemplate(blankTemplate, blankParts);
          choiceIndex = undefined;
          choiceMatched = false;
        }
      } else if (singleSnapped) {
        choiceIndex = singleSnapped.index;
        primaryAnswer = singleSnapped.text;
        blankParts = [singleSnapped.text];
        choiceMatched = true;
      } else if (
        typeof choiceIndex === 'number' &&
        choiceIndex >= 0 &&
        choiceIndex < cleanChoices.length &&
        !isRejectedAnswer(cleanChoices[choiceIndex], cleanRejected)
      ) {
        primaryAnswer = cleanChoices[choiceIndex];
        blankParts = [primaryAnswer];
        choiceMatched = true;
      } else {
        choiceIndex = undefined;
        choiceMatched = false;
      }
    } else if (cleanChoices.length > 0) {
      const snapped = pickBestChoice(
        [primaryAnswer, ...(Array.isArray(json.alternatives) ? json.alternatives : [])],
        cleanChoices,
        cleanRejected
      );
      if (snapped) {
        choiceIndex = snapped.index;
        primaryAnswer = snapped.text;
        choiceMatched = true;
      } else if (
        typeof choiceIndex === 'number' &&
        choiceIndex >= 0 &&
        choiceIndex < cleanChoices.length &&
        !isRejectedAnswer(cleanChoices[choiceIndex], cleanRejected)
      ) {
        primaryAnswer = cleanChoices[choiceIndex];
        choiceMatched = true;
      } else {
        choiceIndex = undefined;
        choiceMatched = false;
      }
      if (blankTemplate && serverBlankCount >= 2 && (!blankParts || blankParts.length === 0)) {
        const pairedParts = splitMultiBlankAnswerParts(primaryAnswer, serverBlankCount);
        if (pairedParts) {
          blankParts = pairedParts;
          fullSentence = fullSentence || fillBlankTemplate(blankTemplate, pairedParts);
        }
      }
    }

    // Jika Gemini masih mengulang jawaban yang ditolak pada evaluasi ulang, jatuh ke cadangan alternatif
    if (cleanRejected.length > 0 && isRejectedAnswer(primaryAnswer, cleanRejected)) {
      return { result: null, aiStatus: 'ok', httpStatus: 200 };
    }

    const serverConfidence =
      json.confidenceLevel === 'low' || json.confidenceLevel === 'medium' || json.confidenceLevel === 'high'
        ? json.confidenceLevel
        : cleanChoices.length > 0 && !choiceMatched
        ? 'low'
        : 'high';

    return {
      aiStatus: 'ok',
      httpStatus: 200,
      result: {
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
          blankParts,
          fullSentence,
          matchedPairs: Array.isArray(json.matchedPairs) ? json.matchedPairs : undefined,
          confidenceLevel: serverConfidence,
          rawCandidates: Array.isArray(json.rawCandidates)
            ? json.rawCandidates.slice(0, 5)
            : [primaryAnswer],
          aiStatus: 'ok',
          source: 'Fallback AI',
        },
      },
    };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    return { result: null, aiStatus: isAbort ? 'timeout' : 'network_error', httpStatus: 0 };
  }
}

async function testAiServerHealth(overrideEndpoint) {
  const endpoint = await resolveEndpoint(overrideEndpoint);
  if (!isValidEndpointUrl(endpoint)) {
    return {
      ok: false,
      aiReady: false,
      status: 'network_error',
      message: 'URL server tidak valid. Harus diawali https:// atau http://localhost.',
    };
  }
  let healthUrl = '';
  let serverOrigin = '';
  try {
    const parsed = new URL(endpoint);
    serverOrigin = parsed.origin;
    healthUrl = serverOrigin + '/api/health';
  } catch {
    return {
      ok: false,
      aiReady: false,
      status: 'network_error',
      message: 'Format URL server tidak valid.',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(healthUrl, {
      method: 'GET',
      credentials: 'include',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (resp.type === 'opaqueredirect' || (resp.status >= 300 && resp.status < 400)) {
      return {
        ok: false,
        aiReady: false,
        status: 'auth_redirect',
        httpStatus: resp.status || 302,
        serverOrigin,
        message:
          'Server meminta sesi login AI Studio (302). Klik "Buka Server" untuk membuka aplikasi sekali di tab baru agar sesi aktif, lalu klik "Tes Koneksi AI" lagi — atau gunakan URL publik hasil Deploy Cloud Run.',
      };
    }
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !ct.includes('application/json')) {
      return {
        ok: false,
        aiReady: false,
        status: 'http_error',
        httpStatus: resp.status || 500,
        serverOrigin,
        message: 'Server merespons HTTP ' + (resp.status || 500) + ' (bukan JSON /api/health).',
      };
    }
    const json = await resp.json();
    if (json && json.ok && json.aiReady) {
      return {
        ok: true,
        aiReady: true,
        status: 'ok',
        httpStatus: 200,
        serverOrigin,
        message: 'Terhubung! Server Gemini AI aktif dan siap melayani soal Duolingo.',
      };
    }
    return {
      ok: true,
      aiReady: false,
      status: 'http_error',
      httpStatus: 200,
      serverOrigin,
      message: 'Server terjangkau, tetapi layanan Gemini AI belum aktif di sisi server.',
    };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    const detail = err && err.message ? ' (' + err.message + ')' : '';
    return {
      ok: false,
      aiReady: false,
      status: isAbort ? 'timeout' : 'network_error',
      serverOrigin,
      message: isAbort
        ? 'Koneksi ke server AI timeout (7 detik).'
        : 'Server tidak terjangkau atau diblokir izin host' +
          detail +
          '. Klik "Buka Server" untuk mengecek akses, atau muat ulang ekstensi ZIP terbaru.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleAiSolve(payload, overrideEndpoint) {
  const endpoint = await resolveEndpoint(overrideEndpoint);
  const isRetry =
    Boolean(payload && payload.retryAttempt > 0) ||
    Boolean(payload && Array.isArray(payload.rejectedAnswers) && payload.rejectedAnswers.length > 0);
  const isPairChallenge =
    payload &&
    (payload.challengeType === 'match_pairs' || payload.challengeType === 'listen_match');

  // 0. Fast-path untuk Pasangkan Kata / Pasangkan Audio pada percobaan awal:
  // Terjemahan daring mencocokkan 5 pasangan kata dalam <400ms dengan akurasi sangat tinggi
  // sehingga hemat kuota Gemini dan menghindari timeout 12-20 detik.
  if (isPairChallenge && !isRetry) {
    const fastPairs = await queryPublicTranslationFallback(payload);
    if (
      fastPairs &&
      fastPairs.ok &&
      fastPairs.data &&
      Array.isArray(fastPairs.data.matchedPairs) &&
      fastPairs.data.matchedPairs.length > 0 &&
      fastPairs.data.choiceMatched !== false &&
      fastPairs.data.matchedPairs.every((p) => p && p.left && p.right && p.right !== '?')
    ) {
      fastPairs.data.aiStatus = 'fast_online';
      fastPairs.data.confidenceLevel = 'high';
      return fastPairs;
    }
  }

  // 1. Prioritas pertama: Server Gemini AI (/api/solve)
  const geminiAttempt = await queryGeminiServer(endpoint, payload);
  if (geminiAttempt && geminiAttempt.result) {
    return geminiAttempt.result;
  }

  // 2. Cadangan otomatis (Google Translate neural + sinonim, lalu MyMemory tersaring)
  const publicResult = await queryPublicTranslationFallback(payload);
  if (publicResult && publicResult.ok && publicResult.data) {
    publicResult.data.aiStatus = (geminiAttempt && geminiAttempt.aiStatus) || 'network_error';
    if (!publicResult.data.confidenceLevel) {
      publicResult.data.confidenceLevel =
        publicResult.data.choiceMatched === false ? 'low' : 'medium';
    }
    return publicResult;
  }

  return {
    ok: false,
    aiStatus: (geminiAttempt && geminiAttempt.aiStatus) || 'network_error',
    error: 'Tidak dapat menghubungi layanan Fallback AI maupun cadangan daring. Kamus lokal & Kamus Kustom tetap aktif.',
  };
}

// --- Sinkronisasi Log Ringkas & Auto-Learn Otomatis (Tanpa Screenshot, Multi-Perangkat & Multi-Versi) ---
const LOG_SYNC_BATCH_SIZE = 40;
const LOG_SYNC_LEARNED_BATCH_SIZE = 80;
const LOG_SYNC_DEBOUNCE_MS = 4500;
let logSyncDebounceTimer = null;
let logSyncInFlight = false;
let logSyncPendingResync = false;

function getRuntimeExtensionVersion() {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
      const manifest = chrome.runtime.getManifest();
      if (manifest && typeof manifest.version === 'string' && manifest.version.trim()) {
        return manifest.version.trim();
      }
    }
  } catch {}
  return ${JSON.stringify(APP_VERSION)};
}

function deriveLogApiUrl(apiEndpoint, apiPath) {
  try {
    const parsed = new URL(apiEndpoint);
    return new URL(apiPath, parsed.origin).toString();
  } catch {
    return null;
  }
}

async function getOrCreateDeviceId() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
    return 'dev-local-fallback';
  }
  const stored = await chrome.storage.local.get({ deviceId: '' });
  if (typeof stored.deviceId === 'string' && stored.deviceId.trim().length >= 8) {
    return stored.deviceId.trim();
  }
  const randBytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(randBytes);
  } else {
    for (let i = 0; i < randBytes.length; i++) {
      randBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(randBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const nextId = 'dev-' + Date.now().toString(36) + '-' + hex;
  await chrome.storage.local.set({ deviceId: nextId });
  return nextId;
}

function summarizeDomSnapshotForUpload(snap, userNote) {
  const parts = [];
  if (typeof userNote === 'string' && userNote.trim()) {
    const cleanNote = userNote.trim().replace(/["\\r\\n]+/g, ' ').slice(0, 320);
    parts.push('userNote="' + cleanNote + '"');
  }
  if (snap && typeof snap === 'object') {
    if (snap.challengeTestAttr) parts.push('attr=' + String(snap.challengeTestAttr).slice(0, 60));
    if (snap.headerText) parts.push('hdr=' + String(snap.headerText).slice(0, 80));
    if (snap.urlPath) parts.push('path=' + String(snap.urlPath).slice(0, 60));
    if (Array.isArray(snap.inputKinds) && snap.inputKinds.length > 0) {
      parts.push('inputs=' + snap.inputKinds.slice(0, 5).join(','));
    }
    if (typeof snap.storySkeleton === 'string' && snap.storySkeleton.trim()) {
      parts.push(snap.storySkeleton.trim().slice(0, 560));
    }
    if (typeof snap.insertDebug === 'string' && snap.insertDebug.trim()) {
      parts.push(snap.insertDebug.trim().slice(0, 480));
    }
  }
  const joined = parts.join(' | ').trim();
  return joined ? joined.slice(0, 1200) : null;
}

// Hanya menyertakan data teks ringkas (screenshotDataUrl & screenshotMeta selalu dibuang)
function buildCompactLogForUpload(rec) {
  if (!rec || typeof rec !== 'object' || !rec.id || !rec.promptText) return null;
  const rawVote = String(rec.vote || '').trim();
  const vote = rawVote === 'like' || rawVote === 'up' ? 'up' : rawVote === 'dislike' || rawVote === 'down' ? 'down' : 'passive';
  const rawCapture = String(rec.captureMode || '').trim();
  const captureMode =
    rawCapture === 'passive_collapsed'
      ? 'passive_collapsed'
      : rawCapture === 'passive_expanded' || rawCapture === 'passive_visible'
      ? 'passive_visible'
      : 'active';
  const rawOutcome = typeof rec.passiveOutcome === 'string' ? rec.passiveOutcome.trim() : '';
  const passiveOutcome =
    rawOutcome === 'learned_only' || rawOutcome === 'observed_only'
      ? 'observed_only'
      : rawOutcome === 'eval_match' || rawOutcome === 'eval_mismatch' || rawOutcome === 'eval_missed'
      ? rawOutcome
      : null;

  return {
    clientLogId: String(rec.id).trim().slice(0, 120),
    extensionVersion:
      typeof rec.extensionVersion === 'string' && rec.extensionVersion.trim()
        ? rec.extensionVersion.trim().slice(0, 32)
        : 'unknown',
    recordedAt:
      typeof rec.timestamp === 'string' && rec.timestamp.trim()
        ? rec.timestamp.trim()
        : new Date().toISOString(),
    vote,
    captureMode,
    popupCollapsed: Boolean(rec.popupCollapsed),
    passiveOutcome,
    learnedToDictionary: Boolean(rec.learnedToDictionary),
    attemptNumber: Number.isFinite(Number(rec.attemptNumber)) ? Math.max(1, Math.min(20, Math.floor(Number(rec.attemptNumber)))) : 1,
    gaveUp: Boolean(rec.gaveUp),
    challengeType: String(rec.challengeType || 'unknown').slice(0, 48),
    directionMode: String(rec.directionMode || 'auto').slice(0, 16),
    resolvedDirection: rec.resolvedDirection === 'it-en' ? 'it-en' : 'en-it',
    promptText: String(rec.promptText || '').trim().slice(0, 400),
    suggestedAnswer: String(rec.suggestedAnswer || '').trim().slice(0, 400),
    duolingoOfficialAnswer:
      typeof rec.duolingoOfficialAnswer === 'string' && rec.duolingoOfficialAnswer.trim()
        ? rec.duolingoOfficialAnswer.trim().slice(0, 400)
        : null,
    userSubmittedAnswer:
      typeof rec.userSubmittedAnswer === 'string' && rec.userSubmittedAnswer.trim()
        ? rec.userSubmittedAnswer.trim().slice(0, 400)
        : null,
    userCorrectAnswer:
      typeof rec.userCorrectAnswer === 'string' && rec.userCorrectAnswer.trim()
        ? rec.userCorrectAnswer.trim().slice(0, 400)
        : null,
    duolingoVerdict:
      rec.duolingoVerdict === 'correct' || rec.duolingoVerdict === 'incorrect'
        ? rec.duolingoVerdict
        : null,
    source: String(rec.source || 'unknown').slice(0, 32),
    aiStatus:
      typeof rec.aiStatus === 'string' && rec.aiStatus.trim() ? rec.aiStatus.trim().slice(0, 40) : null,
    confidenceLevel:
      rec.confidenceLevel === 'high' || rec.confidenceLevel === 'medium' || rec.confidenceLevel === 'low'
        ? rec.confidenceLevel
        : null,
    failureCategory:
      typeof rec.failureCategory === 'string' && rec.failureCategory.trim()
        ? rec.failureCategory.trim().slice(0, 64)
        : null,
    choiceIndex:
      typeof rec.choiceIndex === 'number' && Number.isFinite(rec.choiceIndex)
        ? Math.max(0, Math.min(50, Math.floor(rec.choiceIndex)))
        : null,
    blankTemplate:
      typeof rec.blankTemplate === 'string' && rec.blankTemplate.trim()
        ? rec.blankTemplate.trim().slice(0, 400)
        : null,
    rejectedAnswers: Array.isArray(rec.rejectedAnswers) ? rec.rejectedAnswers.slice(0, 8) : [],
    choices: Array.isArray(rec.choices) ? rec.choices.slice(0, 12) : [],
    wordBank: Array.isArray(rec.wordBank) ? rec.wordBank.slice(0, 24) : [],
    storyContext: Array.isArray(rec.storyContext) ? rec.storyContext.slice(-12) : [],
    rawCandidates: Array.isArray(rec.rawCandidates) ? rec.rawCandidates.slice(0, 6) : [],
    domSummary: summarizeDomSnapshotForUpload(rec.domSnapshot, rec.userNote),
  };
}

function computeCompactSyncSignature(compact) {
  return JSON.stringify([
    compact.clientLogId,
    compact.extensionVersion,
    compact.vote,
    compact.captureMode,
    compact.passiveOutcome,
    compact.duolingoVerdict,
    compact.suggestedAnswer,
    compact.duolingoOfficialAnswer,
    compact.userSubmittedAnswer,
    compact.userCorrectAnswer,
    compact.domSummary,
    compact.learnedToDictionary,
    compact.attemptNumber,
    compact.gaveUp,
    compact.failureCategory,
  ]);
}

async function pingLogSyncServer(overrideEndpoint) {
  const endpoint = await resolveEndpoint(overrideEndpoint);
  const pingUrl = deriveLogApiUrl(endpoint, '/api/logs/ping');
  if (!pingUrl) {
    return { ok: false, status: 'invalid_url', message: 'URL server tidak valid.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(pingUrl, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Juniors-Client': 'juniors-hints-ext',
      },
      body: '{}',
      signal: controller.signal,
    });
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        status: 'auth_redirect',
        message: 'Server meminta sesi pratinjau dulu (buka URL server di browser lalu coba lagi).',
      };
    }
    const data = await res.json();
    if (!res.ok || !data || !data.ok) {
      return {
        ok: false,
        status: (data && data.errorCode) || 'http_' + res.status,
        message: (data && data.error) || 'Server log menolak koneksi (' + res.status + ').',
      };
    }
    return {
      ok: true,
      status: 'ok',
      message: 'Koneksi server log aktif! Ekstensi siap mengunggah log ringkas otomatis.',
    };
  } catch (err) {
    return {
      ok: false,
      status: err && err.name === 'AbortError' ? 'timeout' : 'network_error',
      message: 'Gagal menghubungi server sinkronisasi. Periksa URL server atau koneksi internet.',
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeLearnedPairKeyBg(en, it) {
  const norm = (s) =>
    String(s || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\\u0300-\\u036f]/g, '')
      .replace(/\\s+/g, ' ');
  return (norm(en) + '||' + norm(it)).slice(0, 360);
}

function buildCompactLearnedForUpload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const en = typeof raw.en === 'string' ? raw.en.trim().slice(0, 240) : '';
  const it = typeof raw.it === 'string' ? raw.it.trim().slice(0, 240) : '';
  if (!en || !it) return null;
  const pairKey = normalizeLearnedPairKeyBg(en, it);
  if (!pairKey || pairKey === '||') return null;
  const rawNote = typeof raw.note === 'string' ? raw.note : typeof raw.grammarNote === 'string' ? raw.grammarNote : '';
  const note = rawNote.trim() ? rawNote.trim().slice(0, 240) : null;
  const rawAt = typeof raw.learnedAt === 'string' ? raw.learnedAt : typeof raw.createdAt === 'string' ? raw.createdAt : '';
  const parsedAt = rawAt ? Date.parse(rawAt) : NaN;
  const learnedAt = !Number.isNaN(parsedAt) ? new Date(parsedAt).toISOString() : new Date().toISOString();
  return { pairKey, en, it, note, learnedAt };
}

function computeCompactLearnedSignature(entry) {
  return JSON.stringify([entry.pairKey, entry.en, entry.it, entry.note || '']);
}

async function uploadPendingLogsBatch(options) {
  const force = Boolean(options && options.force);
  if (logSyncInFlight) {
    logSyncPendingResync = true;
    return { ok: true, skipped: true, reason: 'in_flight', message: 'Sinkronisasi sedang berjalan...' };
  }
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync || !chrome.storage.local) {
    return { ok: false, skipped: true, reason: 'storage_unavailable', message: 'Penyimpanan ekstensi tidak tersedia.' };
  }

  const syncPrefs = await chrome.storage.sync.get({
    autoUploadLogs: true,
    apiEndpoint: DEFAULT_API_ENDPOINT,
  });

  if (!force && syncPrefs.autoUploadLogs === false) {
    return { ok: true, skipped: true, reason: 'disabled', message: 'Upload log otomatis sedang dimatikan.' };
  }

  const endpoint = await resolveEndpoint(syncPrefs.apiEndpoint);
  const uploadUrl = deriveLogApiUrl(endpoint, '/api/logs/upload');
  if (!uploadUrl) {
    return { ok: false, skipped: true, reason: 'invalid_url', message: 'URL server tidak valid.' };
  }

  const localData = await chrome.storage.local.get({
    feedbackLogs: [],
    syncedLogHashes: {},
    learnedEntries: [],
    syncedLearnedHashes: {},
  });
  const feedbackLogs = Array.isArray(localData.feedbackLogs) ? localData.feedbackLogs : [];
  const syncedLogHashes =
    localData.syncedLogHashes && typeof localData.syncedLogHashes === 'object'
      ? Object.assign({}, localData.syncedLogHashes)
      : {};
  const learnedEntries = Array.isArray(localData.learnedEntries) ? localData.learnedEntries : [];
  const syncedLearnedHashes =
    localData.syncedLearnedHashes && typeof localData.syncedLearnedHashes === 'object'
      ? Object.assign({}, localData.syncedLearnedHashes)
      : {};

  const pendingItems = [];
  for (const rawRec of feedbackLogs) {
    const compact = buildCompactLogForUpload(rawRec);
    if (!compact) continue;
    const sig = computeCompactSyncSignature(compact);
    if (syncedLogHashes[compact.clientLogId] !== sig) {
      pendingItems.push({ compact, sig });
    }
  }

  const pendingLearnedMap = new Map();
  for (const rawLearned of learnedEntries) {
    const compact = buildCompactLearnedForUpload(rawLearned);
    if (!compact) continue;
    const sig = computeCompactLearnedSignature(compact);
    if (syncedLearnedHashes[compact.pairKey] !== sig && !pendingLearnedMap.has(compact.pairKey)) {
      pendingLearnedMap.set(compact.pairKey, { compact, sig });
    }
  }
  const pendingLearned = Array.from(pendingLearnedMap.values());

  if (pendingItems.length === 0 && pendingLearned.length === 0) {
    const statusObj = {
      at: new Date().toISOString(),
      ok: true,
      uploadedCount: 0,
      uploadedLearnedCount: 0,
      pendingCount: 0,
      message:
        'Semua log (' +
        feedbackLogs.length +
        ') & Auto-Learn (' +
        learnedEntries.length +
        ') sudah tersinkronisasi.',
    };
    await chrome.storage.local.set({ lastLogSyncStatus: statusObj });
    return Object.assign({ skipped: false }, statusObj);
  }

  logSyncInFlight = true;
  let totalUploaded = 0;
  let totalLearnedUploaded = 0;
  try {
    const deviceId = await getOrCreateDeviceId();
    const uploaderVersion = getRuntimeExtensionVersion();

    const maxBatches = Math.max(
      Math.ceil(pendingItems.length / LOG_SYNC_BATCH_SIZE),
      Math.ceil(pendingLearned.length / LOG_SYNC_LEARNED_BATCH_SIZE)
    );

    for (let b = 0; b < maxBatches; b++) {
      const logChunk = pendingItems.slice(b * LOG_SYNC_BATCH_SIZE, (b + 1) * LOG_SYNC_BATCH_SIZE);
      const learnedChunk = pendingLearned.slice(
        b * LOG_SYNC_LEARNED_BATCH_SIZE,
        (b + 1) * LOG_SYNC_LEARNED_BATCH_SIZE
      );
      if (logChunk.length === 0 && learnedChunk.length === 0) continue;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(uploadUrl, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Juniors-Client': 'juniors-hints-ext',
          },
          body: JSON.stringify({
            deviceId,
            uploaderVersion,
            logs: logChunk.map((item) => item.compact),
            learnedEntries: learnedChunk.map((item) => item.compact),
          }),
          signal: controller.signal,
        });
        const contentType = String(res.headers.get('content-type') || '').toLowerCase();
        if (!contentType.includes('application/json')) {
          throw new Error('Server memerlukan sesi pratinjau/login aktif terlebih dahulu.');
        }
        const data = await res.json();
        if (!res.ok || !data || !data.ok) {
          throw new Error((data && data.error) || 'Upload log ditolak server (' + res.status + ').');
        }
        for (const item of logChunk) {
          syncedLogHashes[item.compact.clientLogId] = item.sig;
        }
        for (const item of learnedChunk) {
          syncedLearnedHashes[item.compact.pairKey] = item.sig;
        }
        totalUploaded += logChunk.length;
        totalLearnedUploaded += learnedChunk.length;
      } finally {
        clearTimeout(timer);
      }
    }

    // Batasi ukuran peta hash agar penyimpanan lokal tetap ringan
    const hashKeys = Object.keys(syncedLogHashes);
    if (hashKeys.length > 600) {
      const activeIds = new Set(feedbackLogs.map((r) => r && r.id).filter(Boolean));
      for (const k of hashKeys) {
        if (!activeIds.has(k)) {
          delete syncedLogHashes[k];
        }
      }
    }
    const learnedHashKeys = Object.keys(syncedLearnedHashes);
    if (learnedHashKeys.length > 800) {
      const activeLearnedKeys = new Set(
        learnedEntries
          .map((r) => (r ? normalizeLearnedPairKeyBg(r.en, r.it) : ''))
          .filter(Boolean)
      );
      for (const k of learnedHashKeys) {
        if (!activeLearnedKeys.has(k)) {
          delete syncedLearnedHashes[k];
        }
      }
    }

    const parts = [];
    if (totalUploaded > 0) parts.push(totalUploaded + ' log ringkas');
    if (totalLearnedUploaded > 0) parts.push(totalLearnedUploaded + ' entri Auto-Learn');
    const statusObj = {
      at: new Date().toISOString(),
      ok: true,
      uploadedCount: totalUploaded,
      uploadedLearnedCount: totalLearnedUploaded,
      pendingCount: 0,
      message:
        'Berhasil menyinkronkan ' +
        (parts.length > 0 ? parts.join(' & ') : 'data terbaru') +
        ' (tanpa screenshot).',
    };
    await chrome.storage.local.set({
      syncedLogHashes,
      syncedLearnedHashes,
      lastLogSyncStatus: statusObj,
    });
    return Object.assign({ skipped: false }, statusObj);
  } catch (err) {
    const remaining =
      Math.max(0, pendingItems.length - totalUploaded) +
      Math.max(0, pendingLearned.length - totalLearnedUploaded);
    const statusObj = {
      at: new Date().toISOString(),
      ok: false,
      uploadedCount: totalUploaded,
      uploadedLearnedCount: totalLearnedUploaded,
      pendingCount: remaining,
      message:
        err && err.message
          ? err.message
          : 'Gagal mengunggah log. Akan dicoba otomatis lagi saat berikutnya.',
    };
    await chrome.storage.local.set({
      syncedLogHashes,
      syncedLearnedHashes,
      lastLogSyncStatus: statusObj,
    });
    return Object.assign({ skipped: false }, statusObj);
  } finally {
    logSyncInFlight = false;
    if (logSyncPendingResync) {
      logSyncPendingResync = false;
      setTimeout(() => {
        uploadPendingLogsBatch({ force: false }).catch(() => {});
      }, 300);
    }
  }
}

function scheduleAutoLogSync() {
  if (logSyncDebounceTimer) {
    clearTimeout(logSyncDebounceTimer);
  }
  logSyncDebounceTimer = setTimeout(() => {
    logSyncDebounceTimer = null;
    uploadPendingLogsBatch({ force: false }).catch(() => {});
  }, LOG_SYNC_DEBOUNCE_MS);
}

function flushAutoLogSyncImmediately() {
  if (logSyncDebounceTimer) {
    clearTimeout(logSyncDebounceTimer);
    logSyncDebounceTimer = null;
  }
  return uploadPendingLogsBatch({ force: false });
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message) return false;
    if (message.type === 'OPEN_OPTIONS') {
      if (chrome.runtime.openOptionsPage) {
        chrome.runtime.openOptionsPage();
      }
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'SCHEDULE_LOG_SYNC') {
      scheduleAutoLogSync();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'FLUSH_LOGS_ON_LESSON_COMPLETE') {
      flushAutoLogSyncImmediately()
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    if (message.type === 'SYNC_LOGS_NOW') {
      if (logSyncDebounceTimer) {
        clearTimeout(logSyncDebounceTimer);
        logSyncDebounceTimer = null;
      }
      uploadPendingLogsBatch({ force: true })
        .then(sendResponse)
        .catch((err) => {
          sendResponse({
            ok: false,
            message: 'Gagal menyinkronkan log: ' + (err && err.message ? err.message : String(err)),
          });
        });
      return true;
    }
    if (message.type === 'TEST_LOG_SYNC_SERVER') {
      pingLogSyncServer(message.apiEndpoint)
        .then(sendResponse)
        .catch((err) => {
          sendResponse({
            ok: false,
            status: 'network_error',
            message: 'Gagal menghubungi server log: ' + (err && err.message ? err.message : String(err)),
          });
        });
      return true;
    }
    if (message.type === 'TEST_AI_SERVER') {
      testAiServerHealth(message.apiEndpoint)
        .then(sendResponse)
        .catch((err) => {
          sendResponse({
            ok: false,
            aiReady: false,
            status: 'network_error',
            message:
              'Gagal menguji server AI: ' +
              (err && err.message ? err.message : String(err)),
          });
        });
      return true;
    }
    if (message.type === 'CAPTURE_TAB_SCREENSHOT') {
      const winId = sender && sender.tab ? sender.tab.windowId : undefined;
      if (chrome.tabs && typeof chrome.tabs.captureVisibleTab === 'function') {
        try {
          chrome.tabs.captureVisibleTab(winId, { format: 'jpeg', quality: 55 }, (dataUrl) => {
            if (chrome.runtime.lastError || !dataUrl) {
              sendResponse({
                ok: false,
                error: chrome.runtime.lastError ? chrome.runtime.lastError.message : 'capture_failed',
              });
              return;
            }
            sendResponse({ ok: true, dataUrl });
          });
          return true;
        } catch (err) {
          sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
          return false;
        }
      }
      sendResponse({ ok: false, error: 'capture_unsupported' });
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

  return `// Kamus EN <-> IT Diperluas + Dukungan Kamus Kustom & Mode Story Junior's Hints v1.7.2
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
      .replace(/^[0-9]\\s*\\n+\\s*/, '')
      .replace(/\\s*\\n+\\s*[0-9]$/, '')
      .replace(/^[0-9]\\s*[.)]\\s+/, '')
      .replace(/^[0-9](?=[A-Za-zÀ-ÿ])/, '')
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function looseEqual(a, b) {
    const na = stripAccents(normalize(a));
    const nb = stripAccents(normalize(b));
    return Boolean(na && nb && na === nb);
  }

  function splitWordTokens(text) {
    return String(text || '')
      .replace(/[’‘\`]/g, "'")
      .replace(/\\b([A-Za-zÀ-ÿ]+')([A-Za-zÀ-ÿ]+)/g, '$1 $2')
      .replace(/[.,!?;:"()]/g, ' ')
      .trim()
      .split(/\\s+/)
      .filter(Boolean);
  }

  function normTokenKey(tok) {
    return stripAccents(String(tok || '').toLowerCase().replace(/[’‘\`]/g, "'")).trim();
  }

  function extractQuotedPromptFromInstruction(instruction) {
    const raw = String(instruction || '').trim();
    if (!raw) return null;
    const patterns = [
      /[“"]([^”"]{1,140})[”"]/,
      /«([^»]{1,140})»/,
      /(?:^|\\s)[‘']([^’']{1,140})[’'](?=[?!.,\\s]|$)/,
    ];
    for (const re of patterns) {
      const m = raw.match(re);
      if (m && m[1] && m[1].trim()) {
        return m[1].trim();
      }
    }
    return null;
  }

  function fillBlankTemplate(blankTemplate, parts) {
    let idx = 0;
    return String(blankTemplate || '')
      .replace(/___+/g, () => {
        const part = Array.isArray(parts) && parts[idx] ? parts[idx] : '';
        idx += 1;
        return part;
      })
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/'\\s+/g, "'")
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function normalizeBlankTemplateEllipses(template) {
    if (!template) return '';
    let str = String(template)
      .replace(/\\u00a0/g, ' ')
      .replace(/_{2,}/g, '___')
      .replace(/\\s+/g, ' ')
      .trim();
    str = str.replace(
      /(^|[\\s"'«(])(?:\\.{3,}|…|\\.(?:\\s+\\.){2,})(?=\\s|[.,!?;:"'»)]|$)/g,
      '$1 ___ '
    );
    if (!/___+/.test(str)) {
      const ellipsisMatches = str.match(/(?:\\.{3,}|…)/g);
      if (ellipsisMatches && ellipsisMatches.length >= 2) {
        str = str.replace(/(?:\\.{3,}|…)/g, ' ___ ');
      }
    }
    return str
      .replace(/_{2,}/g, '___')
      .replace(/\\s*___\\s*/g, ' ___ ')
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function countTemplateBlanks(template) {
    if (!template) return 0;
    const str = String(template);
    const underscoreMatches = str.match(/___+/g) || [];
    const spacedEllipsisMatches =
      str.match(/(?:^|[\\s"'«(])(?:\\.{3,}|…|\\.(?:\\s+\\.){2,})(?=\\s|[.,!?;:"'»)]|$)/g) || [];
    if (underscoreMatches.length > 0 || spacedEllipsisMatches.length > 0) {
      return underscoreMatches.length + spacedEllipsisMatches.length;
    }
    const ellipsisMatches = str.match(/(?:\\.{3,}|…)/g);
    if (ellipsisMatches && ellipsisMatches.length >= 2) return ellipsisMatches.length;
    if (ellipsisMatches && ellipsisMatches.length === 1 && /\\S\\s+(?:\\.{3,}|…)\\s+\\S/.test(str)) {
      return 1;
    }
    return 0;
  }

  function formatMultiBlankDisplay(parts) {
    const clean = (Array.isArray(parts) ? parts : [])
      .map((p) => String(p || '').trim())
      .filter(Boolean);
    if (clean.length === 0) return '';
    if (clean.length === 1) return clean[0];
    return clean.map((p, i) => (i + 1) + '. ' + p).join(' · ');
  }

  function splitMultiBlankAnswerParts(rawAnswer, blankCount) {
    const raw = String(rawAnswer || '').trim();
    if (!raw || blankCount < 2) return null;
    const cleanPart = (p) =>
      p
        .replace(/^\\s*(?:#?\\d+[.)]\\s*|\\(\\d+\\)\\s*)/, '')
        .replace(/^[.,!?;:"()\\s]+|[.,!?;:"()\\s]+$/g, '')
        .trim();
    const delimPatterns = [
      /\\s*(?:\\.{2,}|…)\\s*/,
      /\\s*[·•|]\\s*/,
      /\\s*\\/\\s*/,
      /\\s*[;—–]\\s*/,
      /\\s*\\n+\\s*/,
    ];
    for (const pat of delimPatterns) {
      if (pat.test(raw)) {
        const split = raw.split(pat).map(cleanPart).filter(Boolean);
        if (split.length === blankCount) return split;
      }
    }
    if (raw.includes(',')) {
      const commaParts = raw.split(/\\s*,\\s*/).map(cleanPart).filter(Boolean);
      if (
        commaParts.length === blankCount &&
        commaParts.every((p) => p.split(/\\s+/).length <= 4)
      ) {
        return commaParts;
      }
    }
    return null;
  }

  function extractMissingBlankParts(fullTranslation, blankTemplate) {
    const cleanFull = String(fullTranslation || '').trim();
    const cleanTemplate = normalizeBlankTemplateEllipses(blankTemplate);
    if (!cleanFull || !cleanTemplate || !/___+/.test(cleanTemplate)) return null;

    const segments = cleanTemplate.split(/___+/);
    const blankCount = segments.length - 1;
    if (blankCount <= 0) return null;

    const fullTokens = splitWordTokens(cleanFull);
    if (fullTokens.length === 0) return null;

    const segmentTokenLists = segments.map(splitWordTokens);
    const fixedTokens = segmentTokenLists.flat();
    if (fixedTokens.length === 0) return null;

    const fixedSet = new Set(fixedTokens.map(normTokenKey));
    const overlapWithFixed = fullTokens.filter((t) => fixedSet.has(normTokenKey(t))).length;
    if (blankCount === 1 && fixedTokens.length >= 2 && fullTokens.length <= 3 && overlapWithFixed === 0) {
      const cleanWord = cleanFull.replace(/^[.,!?;:"()\\s]+|[.,!?;:"()\\s]+$/g, '');
      return {
        missingParts: [cleanWord],
        copyText: cleanWord,
        filledSentence: fillBlankTemplate(cleanTemplate, [cleanWord]),
      };
    }

    if (blankCount >= 2 && overlapWithFixed === 0) {
      const directParts = splitMultiBlankAnswerParts(cleanFull, blankCount);
      if (directParts && directParts.length === blankCount) {
        return {
          missingParts: directParts,
          copyText: formatMultiBlankDisplay(directParts),
          filledSentence: fillBlankTemplate(cleanTemplate, directParts),
        };
      }
    }

    if (blankCount === 1) {
      const prefixTokens = segmentTokenLists[0];
      const suffixTokens = segmentTokenLists[1];

      const prefixMatches =
        prefixTokens.length <= fullTokens.length &&
        prefixTokens.every((pt, i) => normTokenKey(pt) === normTokenKey(fullTokens[i]));
      const suffixMatches =
        suffixTokens.length <= fullTokens.length &&
        suffixTokens.every(
          (st, i) => normTokenKey(st) === normTokenKey(fullTokens[fullTokens.length - suffixTokens.length + i])
        );

      if (prefixMatches && suffixMatches && prefixTokens.length + suffixTokens.length < fullTokens.length) {
        const slice = fullTokens.slice(prefixTokens.length, fullTokens.length - suffixTokens.length);
        const missing = slice.join(' ').replace(/'\\s+/g, "'").trim();
        if (missing) {
          return {
            missingParts: [missing],
            copyText: missing,
            filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
          };
        }
      }

      // Strategi 1.5: Boundary-Anchor Span Extraction (tahan variasi kata ganti opsional / konektor)
      const SHORT_CONNECTOR_RE = /^(che|di|a|da|in|su|per|con|tra|fra|e|o|to|of|at|on|as|by|for|the|and|that)$/i;
      let spanStart = -1;
      let spanEnd = -1;
      let anchorMatches = 0;

      if (prefixTokens.length > 0) {
        const lastPrefixKey = normTokenKey(prefixTokens[prefixTokens.length - 1]);
        const pIdx = fullTokens.findIndex((t) => normTokenKey(t) === lastPrefixKey);
        if (pIdx !== -1) {
          spanStart = pIdx + 1;
          const prefixSet = new Set(prefixTokens.map(normTokenKey));
          for (let i = 0; i <= pIdx; i++) {
            if (prefixSet.has(normTokenKey(fullTokens[i]))) anchorMatches += 1;
          }
        }
      } else {
        spanStart = 0;
      }

      if (suffixTokens.length > 0 && spanStart >= 0) {
        const firstSuffixKey = normTokenKey(suffixTokens[0]);
        let sIdx = -1;
        for (let i = spanStart; i < fullTokens.length; i++) {
          if (normTokenKey(fullTokens[i]) === firstSuffixKey) {
            sIdx = i;
            break;
          }
        }
        if (sIdx === -1 && suffixTokens.length >= 2 && SHORT_CONNECTOR_RE.test(suffixTokens[0])) {
          const secondSuffixKey = normTokenKey(suffixTokens[1]);
          for (let i = spanStart; i < fullTokens.length; i++) {
            if (normTokenKey(fullTokens[i]) === secondSuffixKey) {
              sIdx = i;
              break;
            }
          }
        }
        if (sIdx !== -1) {
          spanEnd = sIdx;
          const suffixSet = new Set(suffixTokens.map(normTokenKey));
          for (let i = sIdx; i < fullTokens.length; i++) {
            if (suffixSet.has(normTokenKey(fullTokens[i]))) anchorMatches += 1;
          }
        }
      } else if (suffixTokens.length === 0 && spanStart >= 0) {
        spanEnd = fullTokens.length;
      }

      if (
        spanStart >= 0 &&
        spanEnd > spanStart &&
        spanEnd - spanStart < fullTokens.length &&
        spanEnd - spanStart <= Math.max(4, fullTokens.length - 2) &&
        anchorMatches >= Math.min(2, fixedTokens.length)
      ) {
        const slice = fullTokens.slice(spanStart, spanEnd);
        const missing = slice.join(' ').replace(/'\\s+/g, "'").trim();
        if (missing) {
          return {
            missingParts: [missing],
            copyText: missing,
            filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
          };
        }
      }

      const fixedCounts = new Map();
      for (const ft of fixedTokens) {
        const k = normTokenKey(ft);
        fixedCounts.set(k, (fixedCounts.get(k) || 0) + 1);
      }

      const unmatched = [];
      let matchedFixed = 0;
      for (const tok of fullTokens) {
        const k = normTokenKey(tok);
        const rem = fixedCounts.get(k) || 0;
        if (rem > 0) {
          fixedCounts.set(k, rem - 1);
          matchedFixed += 1;
        } else {
          unmatched.push(tok);
        }
      }

      if (
        unmatched.length > 0 &&
        unmatched.length < fullTokens.length &&
        (matchedFixed >= Math.max(1, Math.ceil(fixedTokens.length * 0.6)) ||
          (matchedFixed >= 3 && unmatched.length <= 3))
      ) {
        const missing = unmatched.join(' ').replace(/'\\s+/g, "'").trim();
        return {
          missingParts: [missing],
          copyText: missing,
          filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
        };
      }
      return null;
    }

    const parts = [];
    let cursor = 0;
    const firstSeg = segmentTokenLists[0];
    if (firstSeg.length > 0) {
      let startIdx = -1;
      for (let i = 0; i <= fullTokens.length - firstSeg.length; i++) {
        if (firstSeg.every((t, j) => normTokenKey(t) === normTokenKey(fullTokens[i + j]))) {
          startIdx = i + firstSeg.length;
          break;
        }
      }
      if (startIdx === -1) return null;
      cursor = startIdx;
    }

    for (let b = 0; b < blankCount; b++) {
      const nextSeg = segmentTokenLists[b + 1];
      if (nextSeg.length === 0) {
        const rest = fullTokens.slice(cursor);
        if (rest.length === 0) return null;
        parts.push(rest.join(' ').replace(/'\\s+/g, "'").trim());
        cursor = fullTokens.length;
      } else {
        let nextPos = -1;
        for (let i = cursor + 1; i <= fullTokens.length - nextSeg.length; i++) {
          if (nextSeg.every((t, j) => normTokenKey(t) === normTokenKey(fullTokens[i + j]))) {
            nextPos = i;
            break;
          }
        }
        if (nextPos === -1) return null;
        const missing = fullTokens.slice(cursor, nextPos).join(' ').replace(/'\\s+/g, "'").trim();
        if (!missing) return null;
        parts.push(missing);
        cursor = nextPos + nextSeg.length;
      }
    }

    if (parts.length !== blankCount) return null;
    return {
      missingParts: parts,
      copyText: formatMultiBlankDisplay(parts),
      filledSentence: fillBlankTemplate(cleanTemplate, parts),
    };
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

  function isRejectedAnswer(candidate, rejectedList) {
    const key = stripAccents(normalize(candidate));
    if (!key || !Array.isArray(rejectedList) || rejectedList.length === 0) return false;
    return rejectedList.some((r) => stripAccents(normalize(r)) === key);
  }

  function lookupAll(prompt, direction, customEntries, learnedEntries, rejectedList) {
    const norm = normalize(prompt);
    if (!norm) return null;

    const groups = [
      { source: 'Kamus Kustom', hits: collectAllInList(norm, direction, customEntries, 'Entri kamus kustom Anda.') },
      { source: 'Auto-Learn', hits: collectAllInList(norm, direction, learnedEntries, 'Dipelajari otomatis dari Fallback AI (Auto-Learn).') },
      { source: 'Kamus Bawaan', hits: collectAllInList(norm, direction, LEXICON, '') },
    ];

    const answers = [];
    const seen = new Set();
    let topSource = null;
    let topNote = '';

    for (const g of groups) {
      if (g.hits.length === 0) continue;
      for (const h of g.hits) {
        for (const a of h.answers) {
          const key = stripAccents(normalize(a));
          if (!key || seen.has(key)) continue;
          if (isRejectedAnswer(a, rejectedList)) continue;
          seen.add(key);
          if (!topSource) {
            topSource = g.source;
            topNote = h.note;
          }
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

  function lookup(prompt, direction, customEntries, learnedEntries, rejectedList) {
    const norm = normalize(prompt);
    if (!norm) return null;

    const exactHit = lookupAll(prompt, direction, customEntries, learnedEntries, rejectedList);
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

  function matchChoiceLocally(prompt, direction, choices, customEntries, learnedEntries, rejectedList) {
    if (!Array.isArray(choices) || choices.length === 0) return null;
    const cleanedChoices = choices.map(cleanChoiceText);

    const forward = lookupAll(prompt, direction, customEntries, learnedEntries, rejectedList);
    const forwardCandidates = forward ? [...forward.allAnswers] : [];
    const directGlossary = direction === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;
    const directG = directGlossary[normalize(prompt)];
    if (directG && !isRejectedAnswer(directG, rejectedList)) forwardCandidates.push(directG);

    for (let i = 0; i < cleanedChoices.length; i++) {
      const ch = cleanedChoices[i];
      if (!ch || isRejectedAnswer(ch, rejectedList)) continue;
      if (forwardCandidates.some((cand) => looseEqual(cand, ch))) {
        return {
          index: i,
          text: ch,
          source: forward ? forward.source : 'Glosarium Lokal',
          note: forward ? forward.note : '',
        };
      }
    }

    const reverseDir = direction === 'en-it' ? 'it-en' : 'en-it';
    const reverseGlossary = reverseDir === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;
    for (let i = 0; i < cleanedChoices.length; i++) {
      const ch = cleanedChoices[i];
      if (!ch || isRejectedAnswer(ch, rejectedList)) continue;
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

  function matchWordBankLocally(prompt, direction, wordBank, customEntries, learnedEntries, rejectedList) {
    if (!Array.isArray(wordBank) || wordBank.length === 0) return null;
    const hit = lookupAll(prompt, direction, customEntries, learnedEntries, rejectedList);
    if (!hit) return null;

    const promptWordCount = String(prompt || '').trim().split(/\\s+/).filter(Boolean).length;
    let bestMatch = null;

    for (const candidate of hit.allAnswers) {
      if (isRejectedAnswer(candidate, rejectedList)) continue;
      const tokens = candidate.replace(/[.,!?;:]/g, '').split(/\\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      // Abaikan entri Auto-Learn lama yang terpotong terlalu pendek dibanding kalimat soal
      if (
        hit.source === 'Auto-Learn' &&
        promptWordCount >= 4 &&
        tokens.length <= Math.floor(promptWordCount * 0.55)
      ) {
        continue;
      }
      const pool = [...wordBank];
      const ordered = [];
      let allFound = true;
      const pickPoolIndex = (targetTok, tokenPos) => {
        const matches = [];
        for (let i = 0; i < pool.length; i++) {
          if (looseEqual(pool[i], targetTok)) matches.push(i);
        }
        if (matches.length <= 1) return matches.length === 1 ? matches[0] : -1;
        if (tokenPos === 0) {
          const capIdx = matches.find((i) => /^[A-ZÀ-ÖØ-Þ]/.test(pool[i]));
          if (capIdx !== undefined) return capIdx;
        } else {
          const exactIdx = matches.find((i) => pool[i].trim() === String(targetTok || '').trim());
          if (exactIdx !== undefined) return exactIdx;
          const expectsUpper = targetTok === 'I' || /^[A-ZÀ-ÖØ-Þ]/.test(String(targetTok || ''));
          if (!expectsUpper) {
            const lowerIdx = matches.find((i) => /^[a-zà-öø-ÿ]/.test(pool[i]));
            if (lowerIdx !== undefined) return lowerIdx;
          }
        }
        return matches[0];
      };
      for (let t = 0; t < tokens.length; t++) {
        const tok = tokens[t];
        let idx = pickPoolIndex(tok, t);
        if (idx === -1 && t + 1 < tokens.length) {
          const merged = tok + "'" + tokens[t + 1];
          idx = pickPoolIndex(merged, t);
          if (idx !== -1) {
            ordered.push(pool[idx]);
            pool.splice(idx, 1);
            t += 1;
            continue;
          }
        }
        if (idx === -1) {
          allFound = false;
          break;
        }
        ordered.push(pool[idx]);
        pool.splice(idx, 1);
      }
      const joinedCandidate = ordered.join(' ');
      if (
        allFound &&
        !isRejectedAnswer(joinedCandidate, rejectedList) &&
        (!bestMatch || ordered.length > bestMatch.tokenCount)
      ) {
        bestMatch = {
          answer: joinedCandidate,
          source: hit.source,
          note:
            hit.note && /kepingan kata layar terdekat/i.test(hit.note)
              ? 'Disusun langsung dari kepingan kata yang tersedia di layar.'
              : hit.note,
          fullyMatched: true,
          tokenCount: ordered.length,
        };
      }
    }
    if (!bestMatch) return null;
    return {
      answer: bestMatch.answer,
      source: bestMatch.source,
      note: bestMatch.note,
      fullyMatched: true,
    };
  }

  function translateWordListLocally(words, direction, customEntries, learnedEntries) {
    const cleanWords = (Array.isArray(words) ? words : []).map(cleanChoiceText).filter(Boolean);
    if (cleanWords.length === 0) {
      return { pairs: [], matchedCount: 0, allMatched: false };
    }
    const fwdGlossary = direction === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;
    const pairs = [];
    let matchedCount = 0;

    for (const w of cleanWords) {
      const variants = [w];
      if (direction === 'en-it' && /^to\\s+/i.test(w)) {
        variants.push(w.replace(/^to\\s+/i, '').trim());
      }
      let translated = '';
      for (const v of variants) {
        const hit = lookupAll(v, direction, customEntries, learnedEntries);
        if (hit && hit.answer) {
          translated = hit.answer;
          break;
        }
        const g = fwdGlossary[normalize(v)];
        if (g) {
          translated = g;
          break;
        }
      }
      if (translated) {
        matchedCount += 1;
        pairs.push({ left: w, right: translated });
      } else {
        pairs.push({ left: w, right: '?' });
      }
    }

    return {
      pairs,
      matchedCount,
      allMatched: matchedCount === cleanWords.length,
    };
  }

  function matchPairsLocally(leftColumn, rightColumn, direction, customEntries, learnedEntries) {
    const leftClean = (Array.isArray(leftColumn) ? leftColumn : []).map(cleanChoiceText).filter(Boolean);
    const rightClean = (Array.isArray(rightColumn) ? rightColumn : []).map(cleanChoiceText).filter(Boolean);
    if (leftClean.length === 0 || rightClean.length === 0) {
      return { pairs: [], matchedCount: 0, allMatched: false };
    }

    const fwdGlossary = direction === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;
    const revDir = direction === 'en-it' ? 'it-en' : 'en-it';
    const revGlossary = revDir === 'en-it' ? GLOSSARY_EN_IT : GLOSSARY_IT_EN;

    const usedRight = new Set();
    const pairs = [];
    let matchedCount = 0;

    for (let i = 0; i < leftClean.length; i++) {
      const lw = leftClean[i];
      const fwdHit = lookupAll(lw, direction, customEntries, learnedEntries);
      const fwdList = fwdHit ? [...fwdHit.allAnswers] : [];
      const fwdG = fwdGlossary[normalize(lw)];
      if (fwdG) fwdList.push(fwdG);

      let foundIdx = -1;
      for (let j = 0; j < rightClean.length; j++) {
        if (usedRight.has(j)) continue;
        if (fwdList.some((c) => looseEqual(c, rightClean[j]))) {
          foundIdx = j;
          break;
        }
        const revHit = lookupAll(rightClean[j], revDir, customEntries, learnedEntries);
        const revList = revHit ? [...revHit.allAnswers] : [];
        const revG = revGlossary[normalize(rightClean[j])];
        if (revG) revList.push(revG);
        if (revList.some((c) => looseEqual(c, lw))) {
          foundIdx = j;
          break;
        }
      }

      if (foundIdx !== -1) {
        usedRight.add(foundIdx);
        matchedCount += 1;
        pairs.push({ left: lw, right: rightClean[foundIdx] });
      } else {
        pairs.push({ left: lw, right: '?' });
      }
    }

    // Jika tinggal 1 pasangan yang belum ketemu, eliminasi otomatis!
    if (matchedCount === leftClean.length - 1 && leftClean.length === rightClean.length) {
      const remRightIdx = rightClean.findIndex((_, j) => !usedRight.has(j));
      const remPair = pairs.find((p) => p.right === '?');
      if (remRightIdx !== -1 && remPair) {
        remPair.right = rightClean[remRightIdx];
        matchedCount += 1;
      }
    }

    return {
      pairs,
      matchedCount,
      allMatched: matchedCount === leftClean.length && leftClean.length === rightClean.length,
    };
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

    const targetLang =
      normalizeLangTag(input.choicesLangAttr) || normalizeLangTag(input.wordBankLangAttr);
    if (targetLang === 'it') return { direction: 'en-it', reason: 'lang-attr' };
    if (targetLang === 'en') return { direction: 'it-en', reason: 'lang-attr' };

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

  const STORY_NOISE_WORDS = new Set([
    'the','a','an','to','of','in','on','at','for','is','are','was','were','be','been',
    'and','or','but','with','that','this','from','her','his','she','he','they','their',
    'you','your','its','has','have','had','does','did','not','yes','no','why','what',
    'where','when','who','how','il','lo','la','i','gli','le','un','uno','una','di','da',
    'su','per','con','che','non','del','della','al','alla','nel','nella','e','o','ma',
    'sua','suo','mio','mia','loro','sono','sei','ha','hai','ho','puo','piu','questa',
    'questo','quella','quello','quindi','allora','esatto','chiede','asks'
  ]);

  const STORY_NEGATION_WORDS = new Set([
    'non','not','no','never','cannot','cant',"can't",'dont',"don't",'doesnt',"doesn't",
    'didnt',"didn't",'wont',"won't",'isnt',"isn't",'arent',"aren't",'mai','senza',
    'without','nessun','nessuno','nessuna','niente','nothing'
  ]);

  const STORY_SYNONYM_GROUPS = {
    __father: ['papa','padre','babbo','dad','daddy','father'],
    __mother: ['mamma','madre','mom','mum','mother'],
    __grandma: ['nonna','grandma','grandmother'],
    __grandpa: ['nonno','grandpa','grandfather'],
    __talk: ['parlare','parla','parli','dire','dici','dice','detto','talk','speak','speaks','tell','tells','say','says','explain','spiegare','raccontare'],
    __repair: ['riparare','ripara','aggiustare','aggiusta','sistemare','repair','repaired','fix','fixed','mend'],
    __buy: ['comprare','comprargli','comprarle','compra','compro','acquistare','buy','bought','purchase'],
    __bike: ['bici','bicicletta','triciclo','bike','bicycle','tricycle'],
    __money: ['soldi','denaro','portafoglio','conto','pagare','paga','money','wallet','cash','bill','pay'],
    __forgot: ['dimenticato','dimenticare','lasciato','forgot','forgotten','forget','left'],
    __train: ['treno','stazione','biglietto','train','station','ticket'],
    __food: ['cena','pranzo','colazione','ristorante','mangiare','pizza','pasta','dinner','lunch','breakfast','restaurant','eat'],
    __drink: ['bere','vino','caffe','acqua','birra','drink','wine','coffee','water','beer'],
    __home: ['casa','appartamento','home','house','apartment'],
    __work: ['lavoro','lavorare','ufficio','capo','work','job','office','boss'],
    __late: ['tardi','ritardo','fretta','sbrigati','late','hurry','rush'],
    __help: ['aiuto','aiutare','aiuta','help','assist'],
    __new: ['nuovo','nuova','nuovi','nuove','new'],
    __old: ['vecchio','vecchia','vecchi','old','broken','rotto','rotta'],
    __closed: ['chiuso','chiusa','closed','close'],
    __device: ['tablet','telefono','cellulare','computer','dispositivo','oggetto','cosa','device','object','thing','phone'],
    __use: ['usare','utilizzare','usa','uso','usato','use','using','used'],
    __only: ['solo','soltanto','unicamente','only','just'],
    __want: ['volere','voleva','voglio','vuole','pensare','pensavo','pensava','desiderare','want','wanted','wants','thought'],
    __read: ['leggere','legge','letto','read','reading'],
    __plan: ['piano','progetto','plan','project','pagine','pages','lungo','long'],
  };

  const STORY_WORD_TO_CONCEPTS = new Map();
  for (const [concept, words] of Object.entries(STORY_SYNONYM_GROUPS)) {
    for (const w of words) {
      const existing = STORY_WORD_TO_CONCEPTS.get(w) || [];
      existing.push(concept);
      STORY_WORD_TO_CONCEPTS.set(w, existing);
    }
  }

  function expandStoryWord(w) {
    const out = [w];
    const direct = STORY_WORD_TO_CONCEPTS.get(w);
    if (direct) {
      out.push(...direct);
      return out;
    }
    if (/(?:gli|le|lo|la|li|ci|mi|ti|si|ne)$/.test(w) && w.length >= 6) {
      const stripped = w.replace(/(?:gli|le|lo|la|li|ci|mi|ti|si|ne)$/, '');
      const withE = stripped.endsWith('r') ? stripped + 'e' : stripped;
      const hit = STORY_WORD_TO_CONCEPTS.get(withE) || STORY_WORD_TO_CONCEPTS.get(stripped);
      if (hit) out.push(...hit);
    }
    return out;
  }

  function extractStoryFeaturesWithNegation(text) {
    const rawTokens = stripAccents(normalize(text)).split(/\\s+/).filter(Boolean);
    const positive = [];
    const negated = [];
    let negWindow = 0;

    for (const tok of rawTokens) {
      if (STORY_NEGATION_WORDS.has(tok)) {
        negWindow = 4;
        continue;
      }
      const isNegated = negWindow > 0;
      if (negWindow > 0) negWindow -= 1;

      if (tok.length < 3 || STORY_NOISE_WORDS.has(tok)) continue;
      const expanded = expandStoryWord(tok);
      if (isNegated) {
        negated.push(...expanded);
      } else {
        positive.push(...expanded);
      }
    }
    return { positive, negated };
  }

  function scoreStoryChoiceAgainstContext(question, choices, contextLines, extraChoiceTexts) {
    if (!Array.isArray(choices) || choices.length === 0) return null;
    const cleanChoices = choices.map(cleanChoiceText).filter(Boolean);
    if (cleanChoices.length === 0) return null;

    if (
      cleanChoices.every((c) =>
        /^(yes|no|si|true|false|vero|falso)\\b/i.test(stripAccents(normalize(c)))
      )
    ) {
      return null;
    }

    const lines = (Array.isArray(contextLines) ? contextLines : [])
      .map((l) => String(l || '').trim())
      .filter(Boolean);
    if (lines.length === 0) return null;

    const posContextWeights = new Map();
    const negContextWeights = new Map();
    const lastLinePosFeatures = new Set();
    lines.forEach((line, idx) => {
      const isLast = idx === lines.length - 1;
      const isSecondLast = idx === lines.length - 2;
      const recencyWeight = isLast ? 3.0 : isSecondLast ? 1.8 : 1.0;
      const feats = extractStoryFeaturesWithNegation(line);
      for (const feat of feats.positive) {
        posContextWeights.set(feat, Math.max(posContextWeights.get(feat) || 0, recencyWeight));
        if (isLast) lastLinePosFeatures.add(feat);
      }
      for (const feat of feats.negated) {
        negContextWeights.set(feat, Math.max(negContextWeights.get(feat) || 0, recencyWeight));
      }
    });

    const qFeats = extractStoryFeaturesWithNegation(question);
    const questionFeatures = new Set([...qFeats.positive, ...qFeats.negated]);

    const choiceFeatureLists = cleanChoices.map((choiceText, idx) => {
      const extra = Array.isArray(extraChoiceTexts) && Array.isArray(extraChoiceTexts[idx]) ? extraChoiceTexts[idx] : [];
      const texts = [choiceText, ...extra].filter(Boolean);
      const posSet = new Set();
      const negSet = new Set();
      for (const t of texts) {
        const feats = extractStoryFeaturesWithNegation(t);
        feats.positive.forEach((f) => posSet.add(f));
        feats.negated.forEach((f) => negSet.add(f));
      }
      return { pos: Array.from(posSet), neg: Array.from(negSet) };
    });

    const featureDf = new Map();
    for (const cf of choiceFeatureLists) {
      const allInChoice = new Set([...cf.pos, ...cf.neg]);
      for (const f of allInChoice) {
        featureDf.set(f, (featureDf.get(f) || 0) + 1);
      }
    }

    function lookupFeatureWeight(feat, map) {
      const exact = map.get(feat) || 0;
      if (exact > 0) return exact;
      if (!feat.startsWith('__') && feat.length >= 5) {
        const stem = feat.slice(0, 5);
        let best = 0;
        for (const [kw, wVal] of map.entries()) {
          if (!kw.startsWith('__') && (kw.startsWith(stem) || feat.startsWith(kw.slice(0, 5)))) {
            best = Math.max(best, wVal * 0.8);
          }
        }
        return best;
      }
      return 0;
    }

    const scored = [];
    for (let i = 0; i < cleanChoices.length; i++) {
      const { pos, neg } = choiceFeatureLists[i];
      if (pos.length === 0 && neg.length === 0) {
        scored.push({ index: i, text: cleanChoices[i], score: 0 });
        continue;
      }

      let score = 0;
      let lastLineHits = 0;
      const matchedLastConcepts = new Set();
      for (const feat of pos) {
        const df = featureDf.get(feat) || 1;
        const idfFactor = df >= 2 ? 0.35 : 1;
        const qFactor = questionFeatures.has(feat) ? 0.35 : 1;
        const conceptBoost = feat.startsWith('__') ? 1.3 : 1;
        const posW = lookupFeatureWeight(feat, posContextWeights);
        const negW = lookupFeatureWeight(feat, negContextWeights);

        if (negW > 0 && posW === 0) {
          score -= negW * 1.4 * idfFactor * conceptBoost;
        } else if (posW > 0) {
          score += posW * 1.5 * idfFactor * qFactor * conceptBoost;
          if (lastLinePosFeatures.has(feat)) {
            const baseKey = feat.startsWith('__') ? feat : 'w:' + feat;
            if (!matchedLastConcepts.has(baseKey)) {
              matchedLastConcepts.add(baseKey);
              lastLineHits += 1;
            }
          }
        }
      }
      if (lastLineHits >= 2) {
        score += 2.2 * (lastLineHits - 1);
      }

      for (const feat of neg) {
        const df = featureDf.get(feat) || 1;
        const idfFactor = df >= 2 ? 0.35 : 1;
        const conceptBoost = feat.startsWith('__') ? 1.25 : 1;
        const negW = lookupFeatureWeight(feat, negContextWeights);
        const posW = lookupFeatureWeight(feat, posContextWeights);

        if (negW > 0) {
          score += negW * 1.6 * idfFactor * conceptBoost;
        } else if (posW > 0) {
          score -= posW * 1.2 * idfFactor * conceptBoost;
        }
      }

      scored.push({ index: i, text: cleanChoices[i], score: Math.round(score * 10) });
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored[0];
    const second = scored[1];
    if (!top || top.score < 20) return null;
    if (second && top.score - second.score < 8) return null;
    return top;
  }

  function scoreColumnLangDict(words) {
    let en = 0;
    let it = 0;
    for (const raw of words || []) {
      const clean = cleanChoiceText(raw);
      if (!clean) continue;
      const norm = normalize(clean);
      if (!norm) continue;
      if (GLOSSARY_EN_IT[norm] && !GLOSSARY_IT_EN[norm]) en += 4;
      if (GLOSSARY_IT_EN[norm] && !GLOSSARY_EN_IT[norm]) it += 4;
      if (/[àèéìòù]/.test(clean.toLowerCase())) it += 4;
      if (/\\b(the|to|of|with|for|from|and|or|in|my|your|our|their)\\b/.test(norm)) en += 3;
      if (/\\b(il|lo|la|i|gli|le|un|una|uno|di|del|della|per|con|che|non)\\b/.test(norm)) it += 3;
      if (/[kwxyj]/.test(norm)) en += 2.5;
      if (/(th|sh|wh|gh|ph|ck|ight|ough)/.test(norm)) en += 2.5;
      if (/(gli|gn|zz|sc[ei]|cch|ggh)/.test(norm)) it += 2.5;
      for (const tok of norm.split(/\\s+/)) {
        if (tok.length < 3) continue;
        if (/(zione|zioni|mente|aggio|ezza|ismo|ista|abile|ibile|erno|erna|orso|orsa|ale|ali|ica|ico|iche|ichi|ato|ata|ati|ate|uto|uta|ito|ita|ore|ori|are|ere|ire|esa|eso|esi)$/.test(tok)) {
          it += 2.2;
        }
        if (/(ing|ed|tion|sion|ment|ness|less|ship|able|ible|ous|ful|ic|al|ex|st|nt|nd|er|or|ry|ly|se|ce)$/.test(tok)) {
          en += 1.6;
        }
        if (tok.length >= 5 && /[aio]$/.test(tok)) it += 0.8;
        else if (tok.length >= 5 && /[bcdfghklmnpqrstvwxyz]$/.test(tok)) en += 1.1;
      }
    }
    return { en, it };
  }

  function detectMatchPairsDirection(leftColumn, rightColumn) {
    const left = scoreColumnLangDict(leftColumn);
    const right = scoreColumnLangDict(rightColumn);
    const enToItScore = left.en - left.it + (right.it - right.en);
    const itToEnScore = left.it - left.en + (right.en - right.it);
    return enToItScore >= itToEnScore ? 'en-it' : 'it-en';
  }

  const UNSUPPORTED_LANG_NAMES = {
    ko: 'Bahasa Korea',
    ja: 'Bahasa Jepang',
    zh: 'Bahasa Mandarin',
    es: 'Bahasa Spanyol',
    fr: 'Bahasa Prancis',
    de: 'Bahasa Jerman',
    pt: 'Bahasa Portugis',
    ru: 'Bahasa Rusia',
    ar: 'Bahasa Arab',
    hi: 'Bahasa Hindi',
    nl: 'Bahasa Belanda',
    sv: 'Bahasa Swedia',
    tr: 'Bahasa Turki',
    pl: 'Bahasa Polandia',
    vi: 'Bahasa Vietnam',
    id: 'Bahasa Indonesia',
    el: 'Bahasa Yunani',
    he: 'Bahasa Ibrani',
    th: 'Bahasa Thailand',
    uk: 'Bahasa Ukraina',
    no: 'Bahasa Norwegia',
    nb: 'Bahasa Norwegia',
    da: 'Bahasa Denmark',
    fi: 'Bahasa Finlandia',
    cs: 'Bahasa Ceko',
    ro: 'Bahasa Rumania',
    hu: 'Bahasa Hungaria',
    ga: 'Bahasa Irlandia',
    cy: 'Bahasa Wales',
    la: 'Bahasa Latin',
    ca: 'Bahasa Katalan',
    eo: 'Esperanto',
    sw: 'Bahasa Swahili',
    ht: 'Bahasa Kreol Haiti',
    yi: 'Bahasa Yiddish',
    gd: 'Bahasa Gaelik Skotlandia',
    nv: 'Bahasa Navajo',
    zu: 'Bahasa Zulu',
  };

  const INSTRUCTION_TARGET_LANG_MAP = {
    spanish: { code: 'es', name: 'Bahasa Spanyol' },
    spagnolo: { code: 'es', name: 'Bahasa Spanyol' },
    spanyol: { code: 'es', name: 'Bahasa Spanyol' },
    french: { code: 'fr', name: 'Bahasa Prancis' },
    francese: { code: 'fr', name: 'Bahasa Prancis' },
    prancis: { code: 'fr', name: 'Bahasa Prancis' },
    german: { code: 'de', name: 'Bahasa Jerman' },
    tedesco: { code: 'de', name: 'Bahasa Jerman' },
    jerman: { code: 'de', name: 'Bahasa Jerman' },
    japanese: { code: 'ja', name: 'Bahasa Jepang' },
    giapponese: { code: 'ja', name: 'Bahasa Jepang' },
    jepang: { code: 'ja', name: 'Bahasa Jepang' },
    korean: { code: 'ko', name: 'Bahasa Korea' },
    coreano: { code: 'ko', name: 'Bahasa Korea' },
    korea: { code: 'ko', name: 'Bahasa Korea' },
    chinese: { code: 'zh', name: 'Bahasa Mandarin' },
    mandarin: { code: 'zh', name: 'Bahasa Mandarin' },
    cinese: { code: 'zh', name: 'Bahasa Mandarin' },
    portuguese: { code: 'pt', name: 'Bahasa Portugis' },
    portoghese: { code: 'pt', name: 'Bahasa Portugis' },
    portugis: { code: 'pt', name: 'Bahasa Portugis' },
    russian: { code: 'ru', name: 'Bahasa Rusia' },
    russo: { code: 'ru', name: 'Bahasa Rusia' },
    rusia: { code: 'ru', name: 'Bahasa Rusia' },
    arabic: { code: 'ar', name: 'Bahasa Arab' },
    arabo: { code: 'ar', name: 'Bahasa Arab' },
    arab: { code: 'ar', name: 'Bahasa Arab' },
    dutch: { code: 'nl', name: 'Bahasa Belanda' },
    olandese: { code: 'nl', name: 'Bahasa Belanda' },
    belanda: { code: 'nl', name: 'Bahasa Belanda' },
    swedish: { code: 'sv', name: 'Bahasa Swedia' },
    svedese: { code: 'sv', name: 'Bahasa Swedia' },
    turkish: { code: 'tr', name: 'Bahasa Turki' },
    turco: { code: 'tr', name: 'Bahasa Turki' },
    polish: { code: 'pl', name: 'Bahasa Polandia' },
    polacco: { code: 'pl', name: 'Bahasa Polandia' },
    hindi: { code: 'hi', name: 'Bahasa Hindi' },
    greek: { code: 'el', name: 'Bahasa Yunani' },
    greco: { code: 'el', name: 'Bahasa Yunani' },
    vietnamese: { code: 'vi', name: 'Bahasa Vietnam' },
    indonesian: { code: 'id', name: 'Bahasa Indonesia' },
    indonesiano: { code: 'id', name: 'Bahasa Indonesia' },
    norwegian: { code: 'no', name: 'Bahasa Norwegia' },
    danish: { code: 'da', name: 'Bahasa Denmark' },
    finnish: { code: 'fi', name: 'Bahasa Finlandia' },
    czech: { code: 'cs', name: 'Bahasa Ceko' },
    romanian: { code: 'ro', name: 'Bahasa Rumania' },
    hungarian: { code: 'hu', name: 'Bahasa Hungaria' },
    hebrew: { code: 'he', name: 'Bahasa Ibrani' },
    ukrainian: { code: 'uk', name: 'Bahasa Ukraina' },
    irish: { code: 'ga', name: 'Bahasa Irlandia' },
    latin: { code: 'la', name: 'Bahasa Latin' },
    catalan: { code: 'ca', name: 'Bahasa Katalan' },
    esperanto: { code: 'eo', name: 'Esperanto' },
    thai: { code: 'th', name: 'Bahasa Thailand' },
  };

  function detectUnsupportedCourse(params) {
    const p = params || {};
    const langAttrs = Array.isArray(p.langAttrs) ? p.langAttrs : [];
    for (const rawAttr of langAttrs) {
      const clean = String(rawAttr || '').trim().toLowerCase();
      if (!clean) continue;
      const base = clean.split(/[-_]/)[0];
      if (!base || base === 'en' || base === 'it' || base === 'und' || base === 'zxx' || base === 'mul') {
        continue;
      }
      if (UNSUPPORTED_LANG_NAMES[base]) {
        return {
          unsupported: true,
          langCode: base,
          languageName: UNSUPPORTED_LANG_NAMES[base],
          reason: 'lang_attr:' + base,
        };
      }
      if (/^[a-z]{2,3}$/.test(base)) {
        return {
          unsupported: true,
          langCode: base,
          languageName: 'Bahasa (' + base.toUpperCase() + ')',
          reason: 'lang_attr:' + base,
        };
      }
    }

    const samples = Array.isArray(p.samples) ? p.samples : [];
    const joinedSamples = samples.filter(Boolean).join(' ');
    if (joinedSamples) {
      if (/[\\uAC00-\\uD7AF\\u1100-\\u11FF\\u3130-\\u318F]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'ko', languageName: 'Bahasa Korea', reason: 'script:hangul' };
      }
      if (/[\\u3040-\\u309F\\u30A0-\\u30FF]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'ja', languageName: 'Bahasa Jepang', reason: 'script:kana' };
      }
      if (/[\\u4E00-\\u9FFF]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'zh', languageName: 'Bahasa Mandarin / Jepang', reason: 'script:cjk' };
      }
      if (/[\\u0400-\\u04FF]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'ru', languageName: 'Bahasa Rusia / Sirilik', reason: 'script:cyrillic' };
      }
      if (/[\\u0600-\\u06FF]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'ar', languageName: 'Bahasa Arab', reason: 'script:arabic' };
      }
      if (/[\\u0900-\\u097F]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'hi', languageName: 'Bahasa Hindi', reason: 'script:devanagari' };
      }
      if (/[\\u0E00-\\u0E7F]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'th', languageName: 'Bahasa Thailand', reason: 'script:thai' };
      }
      if (/[\\u0370-\\u03FF]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'el', languageName: 'Bahasa Yunani', reason: 'script:greek' };
      }
      if (/[\\u0590-\\u05FF]/.test(joinedSamples)) {
        return { unsupported: true, langCode: 'he', languageName: 'Bahasa Ibrani', reason: 'script:hebrew' };
      }
      if (/[¿¡ßł]/.test(joinedSamples)) {
        const isSpanish = /[¿¡]/.test(joinedSamples);
        const isGerman = /ß/.test(joinedSamples);
        return {
          unsupported: true,
          langCode: isSpanish ? 'es' : isGerman ? 'de' : 'pl',
          languageName: isSpanish ? 'Bahasa Spanyol' : isGerman ? 'Bahasa Jerman' : 'Bahasa Polandia',
          reason: 'script:non_en_it_diacritic',
        };
      }
    }

    const instruction = String(p.instruction || '').trim();
    if (instruction) {
      const headerMatch = instruction.match(
        /\\b(?:write|translate|type|speak|say|traduci|scrivi|tulis|terjemahkan|escribe|écris|schreibe)\\b[^"'“”]{0,36}\\b(?:in|into|to|ke|dalam(?:\\s+bahasa)?|en|auf)\\s+([a-z]+)\\b/i
      );
      if (headerMatch && headerMatch[1]) {
        const mapped = INSTRUCTION_TARGET_LANG_MAP[headerMatch[1].toLowerCase()];
        if (mapped) {
          return {
            unsupported: true,
            langCode: mapped.code,
            languageName: mapped.name,
            reason: 'instruction:' + mapped.code,
          };
        }
      }
    }

    const pathname = String(p.pathname || '').trim().toLowerCase();
    if (pathname) {
      const storyPair = pathname.match(/\\/stories\\/([a-z]{2})-([a-z]{2})-/);
      if (storyPair) {
        const pair = [storyPair[1], storyPair[2]];
        const foreign = pair.find((c) => c !== 'en' && c !== 'it');
        if (foreign) {
          return {
            unsupported: true,
            langCode: foreign,
            languageName: UNSUPPORTED_LANG_NAMES[foreign] || 'Bahasa (' + foreign.toUpperCase() + ')',
            reason: 'story_url:' + foreign,
          };
        }
      }
    }

    return { unsupported: false };
  }

  function stripGluedWordBankSlotFromPrompt(promptText, wordBank) {
    const raw = String(promptText || '').trim();
    if (!raw || !Array.isArray(wordBank) || wordBank.length < 2) return raw;
    const tileNorms = Array.from(
      new Set(
        wordBank
          .map((w) => String(w || '').trim().toLowerCase().replace(/[^a-zà-ÿ0-9']/gi, ''))
          .filter((w) => w.length >= 2)
      )
    ).sort((a, b) => b.length - a.length);
    if (tileNorms.length < 2) return raw;

    function canDecomposeIntoTiles(glued) {
      const clean = glued.toLowerCase().replace(/[^a-zà-ÿ0-9']/gi, '');
      if (clean.length < 4 || tileNorms.includes(clean)) return false;
      const memo = new Map();
      const dfs = (pos, count) => {
        if (pos === clean.length) return count >= 2;
        const key = pos + ':' + Math.min(count, 2);
        if (memo.has(key)) return memo.get(key);
        for (let i = 0; i < tileNorms.length; i++) {
          const t = tileNorms[i];
          if (clean.startsWith(t, pos) && dfs(pos + t.length, count + 1)) {
            memo.set(key, true);
            return true;
          }
        }
        memo.set(key, false);
        return false;
      };
      return dfs(0, 0);
    }

    return raw
      .replace(/[A-Za-zÀ-ÿ0-9']{4,}/g, (token) => (canDecomposeIntoTiles(token) ? '___' : token))
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/\\s{2,}/g, ' ')
      .trim();
  }

  function classifyStoryInstruction(instructionText) {
    const raw = String(instructionText || '').replace(/\\s+/g, ' ').trim();
    const lower = raw.toLowerCase();
    const quoted = extractQuotedPromptFromInstruction(raw);

    if (
      /\\b(tap the matching pairs|select the matching pairs|match the pairs|tap the pairs|seleziona le coppie|abbina le coppie|tocca le coppie|pasangkan)\\b/i.test(
        lower
      )
    ) {
      return { kind: 'match_pairs', quoted };
    }
    if (
      quoted &&
      /\\b(tap|select|choose|means|meaning|word|phrase|option|pilih|arti|seleziona|tocca|scegli|significa|parola|frase|opzione)\\b/i.test(
        lower
      )
    ) {
      return { kind: 'tap_word_meaning', quoted };
    }
    if (
      /\\b(put .* in (?:the )?(?:right |correct )?order|words in (?:the )?(?:right |correct )?order|arrange|tap what you hear|metti .* (?:in ordine|nell'ordine giusto|nel giusto ordine)|parole (?:in ordine|nell'ordine giusto)|riordina|tocca quello che senti|susun kata)\\b/i.test(
        lower
      )
    ) {
      return { kind: 'arrange_words', quoted };
    }
    if (
      /___+/.test(raw) ||
      /\\b(fill in the blank|missing phrase|missing word|complete the (?:next )?(?:sentence|phrase|dialogue)|completing|completa la (?:prossima )?frase|completa il dialogo|parola mancante|frase mancante|riempi .* spazi|lengkapi kalimat)\\b/i.test(
        lower
      )
    ) {
      return { kind: 'fill_blank', quoted };
    }
    if (
      raw.includes('?') ||
      /\\b(yes, that's right|no, that's not right|according to|what happens next|what did|why did|where is|who is|secondo la storia|cosa succede|perché|vero o falso)\\b/i.test(
        lower
      )
    ) {
      return { kind: 'comprehension', quoted };
    }
    return { kind: 'unknown', quoted };
  }

  function shouldTreatTokensAsArrange(input) {
    if (!input || input.isExplicitRadioGroup) return false;
    const tokens = Array.isArray(input.tokenTexts)
      ? input.tokenTexts.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    if (tokens.length < 2) return false;

    const instrRaw = String(input.instruction || '').trim();
    const cls = classifyStoryInstruction(instrRaw);
    if (cls.kind === 'tap_word_meaning' || input.hasQuotedWord) return false;
    if (cls.kind === 'match_pairs') return false;
    if (cls.kind === 'arrange_words') return true;
    if (cls.kind === 'comprehension') return false;
    if (cls.kind === 'fill_blank') {
      const isBareDropZoneOnly =
        /___+/.test(instrRaw) &&
        instrRaw
          .replace(/___+/g, ' ')
          .replace(/^[^:]{1,24}:\\s*/, '')
          .replace(/[^a-zA-ZÀ-ÿ0-9\\s]/g, ' ')
          .trim()
          .split(/\\s+/)
          .filter(Boolean).length < 2;
      if (!isBareDropZoneOnly) return false;
    }

    const hasRealClozeTemplate =
      Boolean(input.hasBlankTemplate) &&
      (typeof input.blankFixedWordCount === 'number' ? input.blankFixedWordCount >= 2 : true);
    if (hasRealClozeTemplate) return false;

    if (tokens.length < 3) return false;
    const wordCounts = tokens.map((t) => t.split(/\\s+/).filter(Boolean).length);
    const singleWordCount = wordCounts.filter((c) => c === 1).length;
    const shortFragmentCount = wordCounts.filter((c) => c <= 2).length;
    const maxWords = Math.max(...wordCounts);
    const maxLen = Math.max(...tokens.map((t) => t.length));
    const sentenceLikeCount = tokens.filter(
      (t) => /[.!?]$/.test(t) && t.split(/\\s+/).length >= 3
    ).length;
    if (sentenceLikeCount >= 2) return false;
    if (maxWords > 4 || maxLen > 28) return false;
    return (
      singleWordCount / tokens.length >= 0.6 ||
      (singleWordCount / tokens.length >= 0.5 && shortFragmentCount / tokens.length >= 0.75)
    );
  }

  function formatStoryDiagnosticSkeleton(blocks, meta) {
    const m = meta || {};
    const safeTotal = Math.max(0, Math.min(999, Math.floor(Number(m.totalElements) || 0)));
    const cont =
      m.continueState === 'enabled' || m.continueState === 'disabled' ? m.continueState : 'absent';
    const subtypePart = m.detectedSubtype
      ? ',sub=' + String(m.detectedSubtype).replace(/[^a-z0-9_-]/gi, '').slice(0, 24)
      : '';
    const header = 'story[els=' + safeTotal + ',cont=' + cont + subtypePart + ']';
    const blockParts = (Array.isArray(blocks) ? blocks : []).slice(-3).map((b) => {
      const idxLabel = 'el[' + String(b.relIndex) + ']';
      const tag = String(b.tag || 'div').toLowerCase().slice(0, 12);
      const dt = String(b.dataTest || '-').replace(/\\s+/g, '_').slice(0, 36);
      const hdr = b.headerSnippet
        ? ',hdr="' + String(b.headerSnippet).replace(/["\\r\\n]+/g, ' ').trim().slice(0, 48) + '"'
        : '';
      const ctrl = b.controlsSummary ? ',ctrl=' + String(b.controlsSummary).slice(0, 110) : '';
      const extras = [];
      if (b.blankCount > 0) extras.push('blk=' + b.blankCount);
      if (b.disabledCount > 0) extras.push('dis=' + b.disabledCount);
      extras.push('txt=' + Math.max(0, Math.floor(Number(b.textLen) || 0)) + 'c');
      return idxLabel + ':' + tag + '(' + dt + ')' + hdr + ctrl + ',' + extras.join(',');
    });
    return [header, ...blockParts].join(' | ').slice(0, 560);
  }

  return {
    LEXICON,
    normalize,
    cleanChoiceText,
    extractQuotedPromptFromInstruction,
    normalizeBlankTemplateEllipses,
    countTemplateBlanks,
    formatMultiBlankDisplay,
    splitMultiBlankAnswerParts,
    fillBlankTemplate,
    extractMissingBlankParts,
    isRejectedAnswer,
    lookup,
    lookupAll,
    matchChoiceLocally,
    matchWordBankLocally,
    matchPairsLocally,
    translateWordListLocally,
    scoreStoryChoiceAgainstContext,
    detectMatchPairsDirection,
    detectDirection,
    detectUnsupportedCourse,
    stripGluedWordBankSlotFromPrompt,
    classifyStoryInstruction,
    shouldTreatTokensAsArrange,
    formatStoryDiagnosticSkeleton,
  };
})();
`;
}

function buildContentJs(defaultApiEndpoint: string): string {
  return `// Junior's Hints Content Script v${APP_VERSION} (Don't tell Duo · Koreksi Jawaban Benar, Screenshot Dislike Otomatis, Posisi Dinamis, Ukuran Fleksibel, Dark Mode Otomatis, & Like/Dislike 3x)
(() => {
  const HOST_ID = 'juniors-hints-shadow-host';
  const PORTAL_ID = 'juniors-hints-feedback-portal';
  const PORTAL_FRAME_ID = 'juniors-hints-feedback-frame';
  const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
  const EXTENSION_VERSION = ${JSON.stringify(APP_VERSION)};
  function getRuntimeExtensionVersion() {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
        const manifest = chrome.runtime.getManifest();
        if (manifest && typeof manifest.version === 'string' && manifest.version.trim()) {
          return manifest.version.trim();
        }
      }
    } catch {}
    return EXTENSION_VERSION;
  }
  const MAX_LEARNED_ENTRIES = 5000;
  const MAX_FEEDBACK_LOGS = 500;
  const MAX_SCREENSHOTS_STORED = 15;
  const MAX_DISLIKED_KEYS = 400;
  const MAX_DISLIKES = 3;
  const POPUP_MIN_WIDTH = 260;
  const POPUP_MAX_WIDTH = 640;
  const POPUP_DEFAULT_WIDTH = 364;
  const POPUP_MIN_HEIGHT = 150;
  const POPUP_MAX_HEIGHT = 560;
  const VALID_POSITIONS = new Set([
    'bottom-right',
    'bottom-left',
    'top-right',
    'top-left',
    'near-challenge',
    'custom',
  ]);
  const POSITION_CYCLE = [
    'near-challenge',
    'bottom-right',
    'bottom-left',
    'top-right',
    'top-left',
  ];
  const POSITION_LABELS = {
    'near-challenge': 'Dekat Soal',
    'bottom-right': 'Kanan Bawah',
    'bottom-left': 'Kiri Bawah',
    'top-right': 'Kanan Atas',
    'top-left': 'Kiri Atas',
    custom: 'Geser Bebas',
  };

  function sanitizePopupDim(val, min, max) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    return Math.round(Math.max(min, Math.min(max, val)));
  }

  let state = {
    enabled: true,
    direction: 'auto',
    lastDetectedDirection: 'en-it',
    showGrammar: true,
    aiFallback: true,
    autoLearn: true,
    autoUploadLogs: true,
    enableAnswerInsert: true,
    captureScreenshotOnDislike: true,
    popupCollapsed: false,
    studyModeAutoCollapse: false,
    popupPosition: 'bottom-right',
    customPosition: null,
    popupWidth: null,
    popupHeight: null,
    themeMode: 'auto',
    apiEndpoint: DEFAULT_API_ENDPOINT,
    customEntries: [],
    learnedEntries: [],
    feedbackLogs: [],
    dislikedAnswers: {},
    lastSignature: '',
    lastRenderedData: null,
    pendingAiPayload: null,
    lastCapturedBannerSig: '',
    isDragging: false,
    isResizing: false,
    wordBankSnapshot: { key: '', tiles: [] },
    gapFillSnapshot: { key: '', template: '' },
    tapCompleteSnapshot: { key: '', template: '' },
    challengeSession: {
      key: '',
      dislikeCount: 0,
      rejectedAnswers: [],
      vote: null,
      gaveUp: false,
      reevaluating: false,
      userCorrectAnswer: '',
      correctionDraft: '',
      correctionEpoch: 0,
      userNote: '',
      bugNoteDraft: '',
      showBugReportModal: false,
      lastUserAnswer: '',
      duolingoOfficialAnswer: '',
      duolingoVerdict: '',
      showCorrectionBox: false,
    },
  };

  function normalizePairKey(en, it) {
    return (
      String(en || '').trim().toLowerCase().replace(/\\s+/g, ' ') +
      '||' +
      String(it || '').trim().toLowerCase().replace(/\\s+/g, ' ')
    );
  }

  // Kunci sesi bersifat independen terhadap arah bahasa agar percobaan Dislike ke-2/ke-3 tidak pernah ter-reset
  function makeFeedbackKey(detected) {
    if (!detected) return '';
    const normPrompt = window.JuniorsHintsDict.normalize(detected.promptText || '');
    const extra =
      detected.type === 'match_pairs' || detected.type === 'listen_match'
        ? (Array.isArray(detected.leftColumn) ? detected.leftColumn.join(',') : '')
        : '';
    return (
      String(detected.type || 'unknown') +
      '|' +
      (normPrompt || window.JuniorsHintsDict.normalize(extra)).slice(0, 180)
    );
  }

  function getPersistedRejectedForKey(fbKey) {
    if (!fbKey || !state.dislikedAnswers || typeof state.dislikedAnswers !== 'object') return [];
    const list = state.dislikedAnswers[fbKey];
    return Array.isArray(list) ? list : [];
  }

  function getCombinedRejectedForKey(fbKey) {
    const persisted = getPersistedRejectedForKey(fbKey);
    const sessionList =
      state.challengeSession.key === fbKey && Array.isArray(state.challengeSession.rejectedAnswers)
        ? state.challengeSession.rejectedAnswers
        : [];
    const out = [];
    for (const item of [...persisted, ...sessionList]) {
      const clean = String(item || '').trim();
      if (!clean) continue;
      if (!window.JuniorsHintsDict.isRejectedAnswer(clean, out)) {
        out.push(clean);
      }
    }
    return out;
  }

  function ensureChallengeSession(fbKey) {
    if (!fbKey) return state.challengeSession;
    if (state.challengeSession.key !== fbKey) {
      state.challengeSession = {
        key: fbKey,
        dislikeCount: 0,
        rejectedAnswers: [...getPersistedRejectedForKey(fbKey)],
        vote: null,
        gaveUp: false,
        reevaluating: false,
        userCorrectAnswer: '',
        correctionDraft: '',
        correctionEpoch: 0,
        userNote: '',
        bugNoteDraft: '',
        showBugReportModal: false,
        lastUserAnswer: '',
        duolingoOfficialAnswer: '',
        duolingoVerdict: '',
        showCorrectionBox: false,
        lastInsertDebug: '',
      };
    }
    return state.challengeSession;
  }

  function pruneOldScreenshotsInLogs(logs) {
    let kept = 0;
    return (Array.isArray(logs) ? logs : []).map((rec) => {
      if (!rec || !rec.screenshotDataUrl) return rec;
      if (kept < MAX_SCREENSHOTS_STORED) {
        kept += 1;
        return rec;
      }
      const copy = Object.assign({}, rec);
      delete copy.screenshotDataUrl;
      delete copy.screenshotMeta;
      return copy;
    });
  }

  function downscaleImageDataUrl(rawDataUrl, maxWidth, quality) {
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const origW = img.naturalWidth || img.width || 1280;
            const origH = img.naturalHeight || img.height || 720;
            const scale = origW > maxWidth ? maxWidth / origW : 1;
            const w = Math.max(1, Math.round(origW * scale));
            const h = Math.max(1, Math.round(origH * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(null);
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const compressed = canvas.toDataURL('image/jpeg', quality);
            if (!compressed || compressed.length > 250000) {
              resolve(null);
              return;
            }
            const sizeKB = Math.max(1, Math.round((compressed.length * 0.75) / 1024));
            resolve({
              dataUrl: compressed,
              meta: {
                width: w,
                height: h,
                sizeKB,
                capturedAt: new Date().toISOString(),
              },
            });
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = rawDataUrl;
      } catch {
        resolve(null);
      }
    });
  }

  function captureDownscaledScreenshot() {
    if (!state.captureScreenshotOnDislike) return Promise.resolve(null);
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 1600);
      try {
        chrome.runtime.sendMessage({ type: 'CAPTURE_TAB_SCREENSHOT' }, async (resp) => {
          clearTimeout(timer);
          if (settled) return;
          if (chrome.runtime.lastError || !resp || !resp.ok || !resp.dataUrl) {
            settled = true;
            resolve(null);
            return;
          }
          const resized = await downscaleImageDataUrl(resp.dataUrl, 960, 0.52);
          settled = true;
          resolve(resized);
        });
      } catch {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }
    });
  }

  function removeLearnedEntry(promptText, wrongAnswer, resolvedDirection) {
    const cleanPrompt = String(promptText || '').trim();
    const cleanAnswer = String(wrongAnswer || '').trim();
    if (!cleanPrompt || !cleanAnswer) return false;
    const dir = resolvedDirection === 'it-en' ? 'it-en' : 'en-it';
    const targetEn = dir === 'en-it' ? cleanPrompt : cleanAnswer;
    const targetIt = dir === 'en-it' ? cleanAnswer : cleanPrompt;
    const targetKey = normalizePairKey(targetEn, targetIt);
    const before = state.learnedEntries.length;
    state.learnedEntries = state.learnedEntries.filter(
      (item) => normalizePairKey(item.en, item.it) !== targetKey
    );
    if (state.learnedEntries.length !== before) {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ learnedEntries: state.learnedEntries });
      }
      return true;
    }
    return false;
  }

  function getStoryContinueState() {
    try {
      const explicitBtn = document.querySelector(
        '[data-test="stories-player-continue"], [data-test="player-next"], [data-test*="stories-continue"]'
      );
      if (explicitBtn && isElementVisible(explicitBtn)) {
        return isButtonDisabled(explicitBtn) ? 'disabled' : 'enabled';
      }
      const footerBtns = Array.from(document.querySelectorAll('footer button, button')).filter(
        (b) => isElementVisible(b) && !b.closest('#' + HOST_ID) && isFooterControlButton(b)
      );
      if (footerBtns.length > 0) {
        const lastBtn = footerBtns[footerBtns.length - 1];
        return isButtonDisabled(lastBtn) ? 'disabled' : 'enabled';
      }
    } catch {}
    return 'absent';
  }

  function captureStoryDiagnosticSkeleton(detected) {
    if (
      !isStoryPage() &&
      !(
        detected &&
        (detected.type === 'story_mode' ||
          detected.type === 'story_line' ||
          detected.type === 'story_standby' ||
          String(detected.typeLabel || '').includes('Story'))
      )
    ) {
      return '';
    }
    try {
      const storiesRoot =
        document.querySelector('[data-test="stories-player"]') ||
        document.querySelector('main') ||
        document.body;
      if (!storiesRoot) return '';
      let blocks = Array.from(storiesRoot.querySelectorAll('[data-test="stories-element"]')).filter(
        (el) => isElementVisible(el) && !el.closest('#' + HOST_ID)
      );
      const totalElements = blocks.length;
      if (blocks.length === 0) {
        blocks = Array.from(storiesRoot.children)
          .filter((el) => isElementVisible(el) && !el.closest('#' + HOST_ID))
          .slice(-3);
      }
      const tail = blocks.slice(-3);
      const summaries = tail.map((el, idx) => {
        const relIndex = idx - tail.length;
        const dt = String(el.getAttribute('data-test') || '-').slice(0, 36);
        const hdrNode = el.querySelector('h1, h2, h3, [data-test*="prompt"], [data-test*="header"]');
        const headerSnippet = hdrNode ? String(hdrNode.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 48) : '';

        const radios = Array.from(
          el.querySelectorAll('[data-test*="stories-choice"], [data-test="challenge-choice"], [role="radio"], [role="checkbox"]')
        ).filter((n) => isElementVisible(n) && !n.closest('#' + HOST_ID));
        const taps = Array.from(
          el.querySelectorAll('button[data-test*="tap-token"], [data-test="word-bank"] button, button[data-test*="phrase-token"], button[data-test*="match-token"]')
        ).filter((n) => isElementVisible(n) && !n.closest('#' + HOST_ID));
        const inputs = Array.from(
          el.querySelectorAll('input[type="text"], input:not([type]), textarea')
        ).filter((n) => isElementVisible(n) && !n.closest('#' + HOST_ID));
        const allBtns = Array.from(el.querySelectorAll('button')).filter(
          (b) => isElementVisible(b) && !b.closest('#' + HOST_ID) && !isFooterControlButton(b)
        );
        const textBtns = allBtns.filter((b) => !isAudioOrIconButton(b));
        const disabledCount = allBtns.filter((b) => isButtonDisabled(b)).length +
          radios.filter((r) => isButtonDisabled(r)).length;

        const ctrlParts = [];
        const previewLabels = (nodes) =>
          nodes
            .slice(0, 5)
            .map((n) => String(extractReadableText(n) || '').replace(/[|\\[\\]\\r\\n]+/g, ' ').trim().slice(0, 18))
            .filter(Boolean)
            .join('|');

        if (radios.length > 0) {
          ctrlParts.push('choice(' + radios.length + ')[' + previewLabels(radios) + ']');
        }
        if (taps.length > 0) {
          ctrlParts.push('tap(' + taps.length + ')[' + previewLabels(taps) + ']');
        } else if (textBtns.length > 0 && radios.length === 0) {
          ctrlParts.push('btn(' + textBtns.length + ')[' + previewLabels(textBtns) + ']');
        }
        if (inputs.length > 0) {
          ctrlParts.push('inp(' + inputs.length + ')');
        }
        const tpl = extractStoryBlankTemplateFromElement(el, []);
        const blankCount = tpl ? window.JuniorsHintsDict.countTemplateBlanks(tpl) : 0;
        const readable = extractReadableText(el);
        return {
          relIndex,
          tag: el.tagName || 'div',
          dataTest: dt,
          headerSnippet,
          controlsSummary: ctrlParts.join('+'),
          textLen: readable.length,
          blankCount,
          disabledCount,
        };
      });

      const baseSkeleton = window.JuniorsHintsDict.formatStoryDiagnosticSkeleton(summaries, {
        totalElements,
        continueState: getStoryContinueState(),
        detectedSubtype: detected && detected.storySubtype ? detected.storySubtype : detected && detected.type,
      });

      // Deteksi juga kontrol aktif yang berada di LUAR [data-test="stories-element"] (struktur asli /lesson Story)
      const outerInputs = Array.from(
        storiesRoot.querySelectorAll('input[type="text"], input:not([type]), textarea')
      ).filter((n) => isElementVisible(n) && !isButtonDisabled(n) && !n.closest('#' + HOST_ID) && !n.closest('[data-test="stories-element"]') && !hasFollowingDialogueElement(storiesRoot, n));
      const outerChoices = Array.from(
        storiesRoot.querySelectorAll('[data-test*="stories-choice"], [data-test="challenge-choice"], [role="radio"], [role="checkbox"]')
      ).filter((n) => isElementVisible(n) && !isButtonDisabled(n) && !n.closest('#' + HOST_ID) && !n.closest('[data-test="stories-element"]') && !hasFollowingDialogueElement(storiesRoot, n));
      const outerTaps = Array.from(
        storiesRoot.querySelectorAll('button[data-test*="tap-token"], [data-test="word-bank"] button, button[data-test*="phrase-token"], button[data-test*="match-token"]')
      ).filter((n) => isElementVisible(n) && !isButtonDisabled(n) && !n.closest('#' + HOST_ID) && !n.closest('[data-test="stories-element"]') && !hasFollowingDialogueElement(storiesRoot, n));
      const outerParts = [];
      if (outerInputs.length > 0) outerParts.push('inp:' + outerInputs.length);
      if (outerChoices.length > 0) outerParts.push('ch:' + outerChoices.length);
      if (outerTaps.length > 0) outerParts.push('tok:' + outerTaps.length);
      if (outerParts.length > 0) {
        return (baseSkeleton + ' | outer(' + outerParts.join(',') + ')').slice(0, 560);
      }
      return baseSkeleton;
    } catch {
      return '';
    }
  }

  function captureDomDiagnosticSnapshot(detected) {
    const root =
      (isStoryPage() ? document.querySelector('[data-test="stories-player"]') : null) ||
      document.querySelector('[data-test*="challenge"]') ||
      document.querySelector('[data-test="stories-player"]') ||
      document.querySelector('main') ||
      document.body;
    const challengeTestAttr = root ? String(root.getAttribute('data-test') || '').slice(0, 160) : '';
    const headerEl = root ? root.querySelector('h1, [data-test="challenge-header"]') : null;
    const headerText = headerEl ? String(headerEl.textContent || '').trim().slice(0, 200) : '';

    const dataTestSet = new Set();
    if (root && root.querySelectorAll) {
      const nodes = root.querySelectorAll('[data-test]');
      for (let i = 0; i < nodes.length && dataTestSet.size < 25; i++) {
        const val = String(nodes[i].getAttribute('data-test') || '').trim();
        if (val) dataTestSet.add(val.slice(0, 64));
      }
    }

    const choicesCount = root ? root.querySelectorAll('[data-test="challenge-choice"], [data-test*="stories-choice"]').length : 0;
    const textInputsCount = root
      ? root.querySelectorAll('textarea, input[type="text"], input:not([type])').length
      : 0;
    const tapInfo = root ? getTapTokenButtonsClassified(root) : { textTokens: [], audioTokens: [] };
    const storyLinesCount = Array.isArray(detected && detected.storyContext)
      ? detected.storyContext.length
      : 0;
    const storySkeleton = captureStoryDiagnosticSkeleton(detected);

    const inputKinds = [];
    if (textInputsCount > 0) inputKinds.push('text-input:' + textInputsCount);
    if (choicesCount > 0) inputKinds.push('choices:' + choicesCount);
    if (root && root.querySelector('[data-test="word-bank"]')) inputKinds.push('word-bank');
    if (tapInfo.textTokens.length > 0) inputKinds.push('text-tokens:' + tapInfo.textTokens.length);
    if (tapInfo.audioTokens.length > 0) inputKinds.push('audio-tokens:' + tapInfo.audioTokens.length);
    if (storyLinesCount > 0) inputKinds.push('story-lines:' + storyLinesCount);

    let urlPath = '';
    try {
      urlPath = String(window.location && window.location.pathname ? window.location.pathname : '').slice(0, 160);
    } catch {
      urlPath = '';
    }

    let insertDebug = '';
    try {
      const activeKey = detected ? makeFeedbackKey(detected) : '';
      if (
        state.challengeSession &&
        state.challengeSession.lastInsertDebug &&
        (!activeKey || state.challengeSession.key === activeKey)
      ) {
        insertDebug = String(state.challengeSession.lastInsertDebug).slice(0, 480);
      } else if (detected && detected.type === 'match_pairs' && tapInfo.textTokens.length > 0) {
        const s0 = tapInfo.textTokens[0];
        const b0 = s0 && s0.el;
        const dt0 = b0 ? String(b0.getAttribute('data-test') || '').slice(0, 40) : '';
        const dig0 = b0 ? extractShortcutDigit(b0) || '-' : '-';
        const aria0 = b0
          ? 'p:' + (b0.getAttribute('aria-pressed') || '-') + ',d:' + (b0.getAttribute('aria-disabled') || String(Boolean(b0.disabled)))
          : '-';
        insertDebug =
          'matchDom[toks=' +
          tapInfo.textTokens.length +
          ',pairs=' +
          (Array.isArray(detected.matchedPairs) ? detected.matchedPairs.length : 0) +
          ',s0=' +
          (b0 ? b0.tagName.toLowerCase() : '-') +
          '(' +
          dt0 +
          ',lbl="' +
          String((s0 && s0.text) || '').slice(0, 20) +
          '",dig=' +
          dig0 +
          ',' +
          aria0 +
          ')]';
      }
    } catch {}

    return {
      urlPath,
      challengeTestAttr,
      headerText,
      inputKinds,
      elementCounts: {
        choices: choicesCount,
        textTokens: tapInfo.textTokens.length,
        audioTokens: tapInfo.audioTokens.length,
        textInputs: textInputsCount,
        storyLines: storyLinesCount,
      },
      sampleDataTests: Array.from(dataTestSet),
      ...(storySkeleton ? { storySkeleton } : {}),
      ...(insertDebug ? { insertDebug } : {}),
    };
  }

  function buildDomSummaryText(snap) {
    if (!snap) return '';
    const parts = [];
    if (snap.challengeTestAttr) parts.push('root=' + snap.challengeTestAttr);
    if (snap.headerText) parts.push('header="' + snap.headerText.slice(0, 80) + '"');
    if (Array.isArray(snap.inputKinds) && snap.inputKinds.length > 0) {
      parts.push('inputs=' + snap.inputKinds.join(','));
    }
    if (typeof snap.storySkeleton === 'string' && snap.storySkeleton.trim()) {
      parts.push(snap.storySkeleton.trim());
    }
    if (typeof snap.insertDebug === 'string' && snap.insertDebug.trim()) {
      parts.push(snap.insertDebug.trim());
    }
    return parts.join(' | ').slice(0, 900);
  }

  function persistFeedbackData(detected, vote, attemptNumber, gaveUp, rejectedList, extra) {
    const extraInfo = extra || {};
    const fbKey = makeFeedbackKey(detected);
    const suggestedAnswer = String(
      (detected && (detected.answer || detected.storyHintSummary)) || ''
    )
      .trim()
      .slice(0, 400);

    if (vote === 'dislike' && fbKey && suggestedAnswer) {
      const prev = getPersistedRejectedForKey(fbKey);
      if (!window.JuniorsHintsDict.isRejectedAnswer(suggestedAnswer, prev)) {
        const nextMap = Object.assign({}, state.dislikedAnswers);
        nextMap[fbKey] = [...prev, suggestedAnswer].slice(-12);
        const keys = Object.keys(nextMap);
        if (keys.length > MAX_DISLIKED_KEYS) {
          delete nextMap[keys[0]];
        }
        state.dislikedAnswers = nextMap;
      }
    }

    const domSnapshot = captureDomDiagnosticSnapshot(detected);
    const runtimeVersion = getRuntimeExtensionVersion();
    const record = {
      id: 'fb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      timestamp: new Date().toISOString(),
      extensionVersion: runtimeVersion,
      vote: vote === 'like' ? 'like' : 'dislike',
      captureMode:
        extraInfo.captureMode === 'passive_collapsed' ||
        extraInfo.captureMode === 'passive_expanded' ||
        extraInfo.captureMode === 'manual'
          ? extraInfo.captureMode
          : 'manual',
      popupCollapsed:
        typeof extraInfo.popupCollapsed === 'boolean'
          ? extraInfo.popupCollapsed
          : Boolean(state.popupCollapsed || !state.enabled),
      attemptNumber: Math.max(1, Math.min(MAX_DISLIKES, Number(attemptNumber) || 1)),
      gaveUp: Boolean(gaveUp),
      challengeType: String((detected && detected.type) || 'unknown').slice(0, 48),
      directionMode: String(state.direction || 'auto').slice(0, 16),
      resolvedDirection:
        detected && detected.resolvedDirection === 'it-en' ? 'it-en' : 'en-it',
      promptText: String((detected && detected.promptText) || '').trim().slice(0, 400),
      suggestedAnswer,
      rejectedAnswers: (Array.isArray(rejectedList) ? rejectedList : [])
        .map((x) => String(x || '').trim().slice(0, 300))
        .filter(Boolean)
        .slice(-12),
      source: String((detected && detected.source) || 'Tidak diketahui').slice(0, 80),
      domSnapshot,
    };

    if (
      extraInfo.passiveOutcome === 'eval_match' ||
      extraInfo.passiveOutcome === 'eval_mismatch' ||
      extraInfo.passiveOutcome === 'eval_missed' ||
      extraInfo.passiveOutcome === 'learned_only'
    ) {
      record.passiveOutcome = extraInfo.passiveOutcome;
    }
    if (typeof extraInfo.learnedToDictionary === 'boolean') {
      record.learnedToDictionary = extraInfo.learnedToDictionary;
    }
    if (detected && typeof detected.choiceIndex === 'number') {
      record.choiceIndex = detected.choiceIndex;
    }
    if (detected && Array.isArray(detected.choices) && detected.choices.length > 0) {
      record.choices = detected.choices.slice(0, 8);
    }
    if (detected && Array.isArray(detected.wordBank) && detected.wordBank.length > 0) {
      record.wordBank = detected.wordBank.slice(0, 24);
    }
    if (detected && Array.isArray(detected.leftColumn) && detected.leftColumn.length > 0) {
      record.leftColumn = detected.leftColumn.slice(0, 10);
    }
    if (detected && Array.isArray(detected.rightColumn) && detected.rightColumn.length > 0) {
      record.rightColumn = detected.rightColumn.slice(0, 10);
    }
    if (detected && detected.blankTemplate) {
      record.blankTemplate = String(detected.blankTemplate).slice(0, 400);
    }
    if (detected && Array.isArray(detected.storyContext) && detected.storyContext.length > 0) {
      record.storyContext = detected.storyContext.slice(-8);
    }
    if (typeof extraInfo.userCorrectAnswer === 'string' && extraInfo.userCorrectAnswer.trim()) {
      record.userCorrectAnswer = extraInfo.userCorrectAnswer.trim().slice(0, 400);
    }
    if (typeof extraInfo.userNote === 'string' && extraInfo.userNote.trim()) {
      record.userNote = extraInfo.userNote.trim().slice(0, 400);
    }
    if (typeof extraInfo.userSubmittedAnswer === 'string' && extraInfo.userSubmittedAnswer.trim()) {
      record.userSubmittedAnswer = extraInfo.userSubmittedAnswer.trim().slice(0, 400);
    }
    if (typeof extraInfo.duolingoOfficialAnswer === 'string' && extraInfo.duolingoOfficialAnswer.trim()) {
      record.duolingoOfficialAnswer = extraInfo.duolingoOfficialAnswer.trim().slice(0, 400);
    }
    if (extraInfo.duolingoVerdict === 'correct' || extraInfo.duolingoVerdict === 'incorrect') {
      record.duolingoVerdict = extraInfo.duolingoVerdict;
    }
    const aiStatusVal =
      (extraInfo && extraInfo.aiStatus) || (detected && detected.aiStatus) || '';
    if (aiStatusVal) {
      record.aiStatus = String(aiStatusVal).slice(0, 32);
    }
    const rawCands =
      (extraInfo && Array.isArray(extraInfo.rawCandidates) && extraInfo.rawCandidates) ||
      (detected && Array.isArray(detected.rawCandidates) && detected.rawCandidates) ||
      null;
    if (rawCands && rawCands.length > 0) {
      record.rawCandidates = rawCands.map((x) => String(x || '').trim().slice(0, 260)).filter(Boolean).slice(0, 5);
    }
    const confLevel =
      (extraInfo && extraInfo.confidenceLevel) || (detected && detected.confidenceLevel) || '';
    if (confLevel === 'high' || confLevel === 'medium' || confLevel === 'low') {
      record.confidenceLevel = confLevel;
    }
    if (record.vote === 'dislike') {
      const hdr = (domSnapshot && domSnapshot.headerText ? domSnapshot.headerText : '').toLowerCase();
      if (!record.promptText) {
        record.failureCategory = 'scraper_or_unknown';
      } else if (
        (/write this in english|translate.*english|traduci in inglese/.test(hdr) &&
          record.resolvedDirection !== 'it-en') ||
        (/write this in italian|translate.*italian|traduci in italiano/.test(hdr) &&
          record.resolvedDirection !== 'en-it')
      ) {
        record.failureCategory = 'direction_bug';
      } else if (
        (record.challengeType === 'multiple_choice' || record.challengeType === 'story_mode') &&
        Array.isArray(record.choices) &&
        record.choices.length > 0 &&
        typeof record.choiceIndex !== 'number'
      ) {
        record.failureCategory = 'choice_unmatched';
      } else if (record.challengeType === 'word_bank' && record.confidenceLevel === 'low') {
        record.failureCategory = 'tile_alignment_miss';
      } else if (
        record.aiStatus === 'auth_redirect' ||
        record.aiStatus === 'http_error' ||
        record.aiStatus === 'network_error' ||
        record.aiStatus === 'timeout'
      ) {
        record.failureCategory = 'ai_unreachable';
      } else {
        record.failureCategory = 'translator_miss';
      }
    }
    if (typeof extraInfo.screenshotDataUrl === 'string' && extraInfo.screenshotDataUrl.startsWith('data:image/')) {
      record.screenshotDataUrl = extraInfo.screenshotDataUrl;
      if (extraInfo.screenshotMeta) {
        record.screenshotMeta = extraInfo.screenshotMeta;
      }
    }

    state.feedbackLogs = pruneOldScreenshotsInLogs(
      [record, ...state.feedbackLogs].slice(0, MAX_FEEDBACK_LOGS)
    );

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        feedbackLogs: state.feedbackLogs,
        dislikedAnswers: state.dislikedAnswers,
      });
    }
    notifyBackgroundLogSync();
    return { record, domSnapshot };
  }

  let lessonSessionActive = false;
  let lessonCompleteFlushedKey = '';

  function notifyBackgroundLogSync() {
    if (!state.autoUploadLogs) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'SCHEDULE_LOG_SYNC' }, () => {
          void (chrome.runtime && chrome.runtime.lastError);
        });
      }
    } catch {}
  }

  function flushBackgroundLogSyncNow(reason) {
    if (!state.autoUploadLogs) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(
          { type: 'FLUSH_LOGS_ON_LESSON_COMPLETE', reason: reason || 'lesson_complete' },
          () => {
            void (chrome.runtime && chrome.runtime.lastError);
          }
        );
      }
    } catch {}
  }

  function isActiveLessonPath(pathname) {
    const p = String(pathname || '');
    return /\\/(lesson|practice|skill|stories\\/.+|alphabets\\/.+|checkpoint|placement|mistakes-review|review)/i.test(
      p
    );
  }

  function isLessonCompleteDomVisible() {
    try {
      const completeMarker = document.querySelector(
        '[data-test="lesson-complete"], [data-test="session-complete-slide"], [data-test="practice-complete"], [data-test="stories-complete"], [data-test="end-carousel"], [data-test="xp-earned"], [data-test="session-complete-xp"]'
      );
      if (completeMarker && isElementVisible(completeMarker)) {
        return true;
      }
      const hasActiveChallenge = Boolean(
        document.querySelector('[data-test*="challenge"], [data-test="challenge-header"]')
      );
      if (!hasActiveChallenge) {
        const headings = document.querySelectorAll('h1, h2, [role="heading"]');
        for (const h of headings) {
          if (!isElementVisible(h)) continue;
          const txt = String(h.textContent || '').trim();
          if (
            /^(lesson|practice|story|session|review|legendary)\\s+(complete|finished)|pelajaran\\s+selesai|latihan\\s+selesai|cerita\\s+selesai|lezione\\s+completata|storia\\s+completata/i.test(
              txt
            )
          ) {
            return true;
          }
        }
      }
    } catch {}
    return false;
  }

  function checkLessonCompletionAndFlush(detected) {
    const pathname = window.location ? String(window.location.pathname || '') : '';
    const onLessonRoute = isActiveLessonPath(pathname);

    if (detected) {
      lessonSessionActive = true;
      lessonCompleteFlushedKey = '';
      return;
    }

    if (!lessonSessionActive) {
      if (onLessonRoute) {
        lessonSessionActive = true;
      }
      return;
    }

    const domCompleted = isLessonCompleteDomVisible();
    const leftLessonRoute = !onLessonRoute;

    if (domCompleted || leftLessonRoute) {
      const flushKey = (domCompleted ? 'dom:' : 'nav:') + pathname;
      if (lessonCompleteFlushedKey !== flushKey) {
        lessonCompleteFlushedKey = flushKey;
        lessonSessionActive = false;
        flushBackgroundLogSyncNow(domCompleted ? 'lesson_complete_screen' : 'lesson_route_exit');
      }
    }
  }

  // Penangkap pasif jawaban pengguna & solusi resmi dari banner Duolingo setelah pengguna menekan tombol CHECK
  function extractUserSubmittedAnswerFromDom(detected) {
    if (!detected) return '';
    try {
      const root =
        document.querySelector('[data-test*="challenge"]') ||
        document.querySelector('[data-test="stories-player"]') ||
        document.querySelector('main');
      if (!root) return '';

      if (detected.type === 'translate_text' || detected.type === 'listening_text') {
        const inp = root.querySelector(
          'textarea[data-test="challenge-translate-input"], textarea, input[type="text"], input:not([type])'
        );
        const val = inp && typeof inp.value === 'string' ? inp.value.trim() : '';
        if (val) return val.slice(0, 360);
      }

      if (detected.type === 'fill_blank') {
        const inputs = Array.from(
          root.querySelectorAll('input[type="text"], input:not([type]), textarea')
        )
          .filter((el) => !el.closest('#' + HOST_ID))
          .map((el) => (typeof el.value === 'string' ? el.value.trim() : ''))
          .filter(Boolean);
        if (inputs.length > 0) {
          if (detected.blankTemplate) {
            return window.JuniorsHintsDict.fillBlankTemplate(detected.blankTemplate, inputs).slice(0, 360);
          }
          return inputs.join(' ').slice(0, 360);
        }
        // Soal challenge-tapComplete (blok kata di dalam kalimat berlubang)
        const wordBankBox = root.querySelector('[data-test="word-bank"]');
        const promptArea = findIsolatedPromptElement(root);
        const allTapTokens = Array.from(
          root.querySelectorAll('[data-test$="-challenge-tap-token"], [data-test="challenge-tap-token"]')
        ).filter((btn) => {
          if (btn.closest('#' + HOST_ID)) return false;
          if (wordBankBox && wordBankBox.contains(btn)) return false;
          if (btn.getAttribute('aria-disabled') === 'true' || isButtonDisabled(btn)) return false;
          if (!isElementVisible(btn)) return false;
          if (isNodeTextVisiblyHidden(btn)) return false;
          return true;
        });
        // Pada sebagian soal tapComplete, Duolingo tidak membungkus bank pilihan dengan [data-test="word-bank"].
        // Jika promptArea ditemukan, utamakan token yang benar-benar berada DI DALAM promptArea (atau di atas baris bank pilihan).
        let placedTokens = allTapTokens;
        if (!wordBankBox && allTapTokens.length > 0) {
          if (promptArea) {
            const insidePrompt = allTapTokens.filter((btn) => promptArea.contains(btn));
            if (insidePrompt.length > 0) {
              placedTokens = insidePrompt;
            } else {
              const pRect = promptArea.getBoundingClientRect ? promptArea.getBoundingClientRect() : null;
              if (pRect && pRect.height > 0) {
                placedTokens = allTapTokens.filter((btn) => {
                  const r = btn.getBoundingClientRect ? btn.getBoundingClientRect() : null;
                  return r && r.top <= pRect.bottom + 12;
                });
              } else {
                placedTokens = [];
              }
            }
          } else {
            placedTokens = [];
          }
        }
        const expectedBankLen = Array.isArray(detected.wordBank) ? detected.wordBank.length : 0;
        const expectedBlanks = detected.blankTemplate
          ? window.JuniorsHintsDict.countTemplateBlanks(detected.blankTemplate)
          : 0;
        if (
          placedTokens.length > 0 &&
          !(expectedBankLen >= 3 && placedTokens.length >= expectedBankLen && expectedBlanks < expectedBankLen)
        ) {
          const orderedParts = placedTokens
            .map((btn) => {
              const r = btn.getBoundingClientRect();
              const textNode = btn.querySelector('[data-test="challenge-tap-token-text"]');
              const raw = textNode ? textNode.textContent : btn.textContent;
              return {
                text: window.JuniorsHintsDict.cleanChoiceText(raw || ''),
                top: Math.round(r.top / 16),
                left: r.left,
              };
            })
            .filter((item) => Boolean(item.text))
            .sort((a, b) => a.top - b.top || a.left - b.left)
            .map((item) => item.text);
          if (orderedParts.length > 0) {
            if (detected.blankTemplate) {
              const bCount = window.JuniorsHintsDict.countTemplateBlanks(detected.blankTemplate);
              if (orderedParts.length === bCount) {
                return window.JuniorsHintsDict.fillBlankTemplate(
                  detected.blankTemplate,
                  orderedParts
                ).slice(0, 360);
              }
            }
            return orderedParts.join(' · ').slice(0, 360);
          }
        }
      }

      if (detected.type === 'word_bank') {
        const wordBankBox = root.querySelector('[data-test="word-bank"]');
        const allTapButtons = Array.from(
          root.querySelectorAll('[data-test$="-challenge-tap-token"], [data-test="challenge-tap-token"]')
        ).filter((btn) => {
          if (btn.closest('#' + HOST_ID)) return false;
          if (wordBankBox && wordBankBox.contains(btn)) return false;
          if (btn.getAttribute('aria-disabled') === 'true') return false;
          const r = btn.getBoundingClientRect ? btn.getBoundingClientRect() : null;
          return r && r.width > 0 && r.height > 0;
        });
        if (allTapButtons.length > 0) {
          const ordered = allTapButtons
            .map((btn) => {
              const r = btn.getBoundingClientRect();
              const textNode = btn.querySelector('[data-test="challenge-tap-token-text"]');
              const raw = textNode ? textNode.textContent : btn.textContent;
              return {
                text: window.JuniorsHintsDict.cleanChoiceText(raw || ''),
                top: Math.round(r.top / 16),
                left: r.left,
              };
            })
            .filter((item) => Boolean(item.text))
            .sort((a, b) => a.top - b.top || a.left - b.left);
          if (ordered.length > 0) {
            return ordered.map((item) => item.text).join(' ').slice(0, 360);
          }
        }
      }

      if (detected.type === 'multiple_choice' || detected.type === 'story_mode') {
        const selectedChoice = root.querySelector(
          '[data-test="challenge-choice"][aria-checked="true"], [data-test="challenge-choice"][aria-pressed="true"], [data-test="stories-choice"][aria-checked="true"], [data-test="stories-choice"][aria-pressed="true"]'
        );
        if (selectedChoice) {
          const text = extractChoiceText(selectedChoice);
          if (text) return text.slice(0, 360);
        }
        const checkedInput = root.querySelector(
          '[data-test="challenge-choice"] input:checked, [role="radio"][aria-checked="true"]'
        );
        if (checkedInput) {
          const hostChoice =
            checkedInput.closest('[data-test="challenge-choice"], [role="radio"]') || checkedInput;
          const text = extractChoiceText(hostChoice);
          if (text) return text.slice(0, 360);
        }
      }
    } catch {}
    return '';
  }

  function captureCurrentUserAnswerSnapshot(detected) {
    const target = detected || state.lastRenderedData;
    if (!target || target.type === 'unsupported_course' || !target.promptText) return '';
    const answer = extractUserSubmittedAnswerFromDom(target);
    if (answer) {
      const fbKey = makeFeedbackKey(target);
      if (fbKey) {
        const session = ensureChallengeSession(fbKey);
        session.lastUserAnswer = answer;
      }
    }
    return answer;
  }

  function extractOfficialAnswerFromBlame(blameEl, verdict) {
    if (!blameEl) return '';
    const heading = blameEl.querySelector('h2, h3');
    const headingText = heading ? String(heading.textContent || '').trim() : '';
    const rawText = String(blameEl.innerText || blameEl.textContent || '').trim();
    const lines = rawText
      .split(/\\n+/)
      .map((l) => l.trim())
      .filter(Boolean)
      .filter(
        (l) =>
          !/^(report|segnala|discuss|continue|continua|got it|ok|capito|correct solution:?|another correct solution:?|soluzione corretta:?|meaning:?|significato:?|nicely done!?|great job!?|excellent!?|good job!?|awesome!?|amazing!?|correct!?|ottimo!?|bravo!?|esatto!?|perfetto!?)$/i.test(
            l
          )
      );
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(
        /(?:correct solution|another correct solution|soluzione corretta|meaning|significato)\\s*:\\s*(.+)$/i
      );
      if (m && m[1] && m[1].trim().length >= 2) {
        return m[1].trim().slice(0, 320);
      }
    }
    if (/correct solution|another correct solution|soluzione corretta|meaning|significato/i.test(headingText) && heading && heading.nextElementSibling) {
      const sibText = String(heading.nextElementSibling.textContent || '').trim();
      if (sibText && sibText.length >= 2 && sibText.length <= 320) {
        return sibText;
      }
    }
    // Pada banner benar (blame-correct), hindari mengambil pesan pujian acak jika bukan baris solusi/arti
    if (verdict === 'correct') {
      const labelMatch = rawText.match(/(?:meaning|significato|another correct solution|correct solution)\\s*:?\\s*(?:\\n+|:\\s*)([^\\n]{2,320})/i);
      if (labelMatch && labelMatch[1]) {
        const candidate = labelMatch[1].trim();
        if (candidate && !/^(report|segnala|discuss|continue|continua)$/i.test(candidate)) {
          return candidate.slice(0, 320);
        }
      }
      return '';
    }
    if (lines.length >= 1) {
      const candidate = lines[0];
      if (candidate && candidate.length >= 2 && candidate.length <= 320 && !/^you have a typo/i.test(candidate)) {
        return candidate;
      }
    }
    return '';
  }

  function evaluatePassiveShadowOutcome(activeData, verifiedAnswer, evalCtx) {
    const ctx = evalCtx || {};
    const dict = window.JuniorsHintsDict;
    const normVerified = dict.normalize(verifiedAnswer || '');
    const rawSuggested = String(
      (activeData && (activeData.answer || activeData.storyHintSummary)) ||
        ctx.fallbackSuggested ||
        ''
    ).trim();
    const normSuggested = dict.normalize(rawSuggested);
    const normFull = dict.normalize((activeData && activeData.fullSentence) || '');
    const blankTpl = String(
      (activeData && activeData.blankTemplate) || ctx.fallbackBlankTemplate || ''
    ).trim();
    const blankParts = Array.isArray(activeData && activeData.blankParts)
      ? activeData.blankParts.filter(Boolean)
      : [];

    if (!normSuggested && !normFull && blankParts.length === 0) {
      return 'eval_missed';
    }

    // Kumpulkan semua representasi setara dari saran ekstensi (kata isian tunggal, multi-isian, maupun kalimat lengkap)
    const suggestedForms = new Set();
    if (normSuggested) suggestedForms.add(normSuggested);
    if (normFull) suggestedForms.add(normFull);
    if (blankParts.length > 0) {
      suggestedForms.add(dict.normalize(blankParts.join(' ')));
      suggestedForms.add(dict.normalize(dict.formatMultiBlankDisplay(blankParts)));
      if (blankTpl) {
        suggestedForms.add(dict.normalize(dict.fillBlankTemplate(blankTpl, blankParts)));
      }
    }
    if (blankTpl && rawSuggested) {
      const bCount = dict.countTemplateBlanks(blankTpl);
      if (bCount === 1) {
        suggestedForms.add(dict.normalize(dict.fillBlankTemplate(blankTpl, [rawSuggested])));
      }
      const extFromSugg = dict.extractMissingBlankParts(rawSuggested, blankTpl);
      if (extFromSugg && extFromSugg.copyText) {
        suggestedForms.add(dict.normalize(extFromSugg.copyText));
        suggestedForms.add(dict.normalize(extFromSugg.filledSentence));
      }
    }

    function matchesAnySuggestedForm(candidateText) {
      const normCand = dict.normalize(candidateText || '');
      if (!normCand) return false;
      if (suggestedForms.has(normCand)) return true;
      if (blankTpl) {
        const bCount = dict.countTemplateBlanks(blankTpl);
        if (bCount === 1) {
          const filledCand = dict.normalize(dict.fillBlankTemplate(blankTpl, [candidateText]));
          if (filledCand && suggestedForms.has(filledCand)) return true;
        }
        const extCand = dict.extractMissingBlankParts(candidateText, blankTpl);
        if (extCand) {
          if (extCand.copyText && suggestedForms.has(dict.normalize(extCand.copyText))) return true;
          if (extCand.filledSentence && suggestedForms.has(dict.normalize(extCand.filledSentence))) {
            return true;
          }
        }
      }
      return false;
    }

    // Aturan utama: jika Duolingo menyatakan BENAR (verdict === 'correct') dan jawaban yang dikirim pengguna
    // cocok dengan saran ekstensi, maka saran ekstensi TERBUKTI DITERIMA Duolingo — meskipun banner hijau
    // menampilkan "Another correct solution" atau "Meaning: <terjemahan>"!
    if (ctx.verdict === 'correct' && ctx.userSubmittedAnswer && matchesAnySuggestedForm(ctx.userSubmittedAnswer)) {
      return 'eval_match';
    }

    if (!normVerified) {
      return 'learned_only';
    }
    if (matchesAnySuggestedForm(verifiedAnswer)) {
      return 'eval_match';
    }
    return 'eval_mismatch';
  }

  function scanDuolingoCheckBanner() {
    const activeData = state.lastRenderedData;
    if (!activeData || activeData.type === 'unsupported_course' || !activeData.promptText) return;

    const correctEl = document.querySelector(
      '[data-test="blame blame-correct"], [data-test*="blame-correct"]'
    );
    const incorrectEl = document.querySelector(
      '[data-test="blame blame-incorrect"], [data-test*="blame-incorrect"]'
    );
    if (!correctEl && !incorrectEl) return;

    const verdict = incorrectEl ? 'incorrect' : 'correct';
    const fbKey = makeFeedbackKey(activeData);
    const session = ensureChallengeSession(fbKey);
    const domUserAnswer = extractUserSubmittedAnswerFromDom(activeData);
    const userSubmittedAnswer = domUserAnswer || session.lastUserAnswer || '';
    const bannerAnswer = extractOfficialAnswerFromBlame(
      incorrectEl || correctEl,
      verdict
    );
    const verifiedAnswer =
      verdict === 'incorrect'
        ? bannerAnswer
        : bannerAnswer || userSubmittedAnswer;

    const recordedOfficialForSession =
      verifiedAnswer || (verdict === 'correct' ? userSubmittedAnswer : '');
    const bannerSig = fbKey + '|' + verdict + '|' + recordedOfficialForSession;
    if (bannerSig === state.lastCapturedBannerSig) return;
    state.lastCapturedBannerSig = bannerSig;

    session.duolingoVerdict = verdict;
    if (recordedOfficialForSession) {
      session.duolingoOfficialAnswer = recordedOfficialForSession;
    }

    const matchIdx = state.feedbackLogs.findIndex((rec) => {
      const recKey = makeFeedbackKey({
        type: rec.challengeType,
        promptText: rec.promptText,
        leftColumn: rec.leftColumn,
      });
      return recKey === fbKey;
    });
    const existingLog = matchIdx !== -1 ? state.feedbackLogs[matchIdx] : null;

    const isCollapsedOrHidden = Boolean(state.popupCollapsed || !state.enabled);
    const captureMode = isCollapsedOrHidden ? 'passive_collapsed' : 'passive_expanded';
    const passiveOutcome =
      verifiedAnswer || (verdict === 'correct' && userSubmittedAnswer)
        ? evaluatePassiveShadowOutcome(activeData, verifiedAnswer, {
            verdict,
            userSubmittedAnswer,
            fallbackSuggested: existingLog ? existingLog.suggestedAnswer : '',
            fallbackBlankTemplate: existingLog ? existingLog.blankTemplate : '',
          })
        : '';
    const suggestedAnswer = String(
      activeData.answer || activeData.storyHintSummary || ''
    ).trim();

    // 1. Jika usulan ekstensi ternyata SALAH dibanding jawaban benar Duolingo, bersihkan dari Auto-Learn & daftar hitamkan!
    if (passiveOutcome === 'eval_mismatch' && suggestedAnswer) {
      removeLearnedEntry(activeData.promptText, suggestedAnswer, activeData.resolvedDirection);
      if (fbKey) {
        const prevRejected = getPersistedRejectedForKey(fbKey);
        if (!window.JuniorsHintsDict.isRejectedAnswer(suggestedAnswer, prevRejected)) {
          const nextMap = Object.assign({}, state.dislikedAnswers);
          nextMap[fbKey] = [...prevRejected, suggestedAnswer].slice(-12);
          const keys = Object.keys(nextMap);
          if (keys.length > MAX_DISLIKED_KEYS) {
            delete nextMap[keys[0]];
          }
          state.dislikedAnswers = nextMap;
          if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({ dislikedAnswers: state.dislikedAnswers });
          }
        }
      }
    }

    // 2. Pelajari jawaban benar terverifikasi dari Duolingo (termasuk saat popup terlipat/collapsed!)
    // Pastikan soal fill_blank selalu menyimpan KALIMAT LENGKAP (bukan 1 kata isian saja) dan gapFill / tapComplete tidak mencemari Auto-Learn.
    let learnedToDictionary = false;
    const isGapFillChallenge =
      activeData.type === 'multiple_choice' && Boolean(activeData.blankTemplate);
    const isTapCompleteChallenge =
      Boolean(activeData.isTapComplete) ||
      (activeData.type === 'fill_blank' && !activeData.isTextInput && Boolean(activeData.blankTemplate));
    const canLearnType =
      activeData.type !== 'match_pairs' &&
      activeData.type !== 'listen_match' &&
      activeData.type !== 'story_mode' &&
      activeData.type !== 'story_line' &&
      activeData.type !== 'story_standby' &&
      activeData.type !== 'speaking_hint' &&
      !isGapFillChallenge &&
      !isTapCompleteChallenge;
    let learnAnswerCandidate = verifiedAnswer;
    const effectiveTpl = activeData.blankTemplate || (existingLog && existingLog.blankTemplate) || '';
    if (
      activeData.type === 'fill_blank' &&
      effectiveTpl &&
      verifiedAnswer &&
      !/^_[^_\\s]+_/.test(effectiveTpl)
    ) {
      const cleanBlankCount = window.JuniorsHintsDict.countTemplateBlanks(effectiveTpl);
      const verWords = String(verifiedAnswer).trim().split(/\\s+/).filter(Boolean).length;
      const tplFixedWords = String(effectiveTpl)
        .replace(/___+/g, '')
        .trim()
        .split(/\\s+/)
        .filter(Boolean).length;
      if (cleanBlankCount === 1 && tplFixedWords >= 1 && verWords <= Math.max(2, tplFixedWords)) {
        learnAnswerCandidate = window.JuniorsHintsDict.fillBlankTemplate(
          effectiveTpl,
          [verifiedAnswer]
        );
      }
    }
    if (
      state.autoLearn &&
      learnAnswerCandidate &&
      canLearnType &&
      !isAnswerTooShortForPrompt(activeData.promptText, learnAnswerCandidate)
    ) {
      const learnNote =
        verdict === 'incorrect'
          ? isCollapsedOrHidden
            ? 'Dipetik pasif dari solusi resmi Duolingo (mode terlipat).'
            : 'Solusi resmi Duolingo tertangkap otomatis.'
          : isCollapsedOrHidden
          ? 'Dipetik pasif dari jawaban benar terverifikasi Duolingo (mode terlipat).'
          : 'Terverifikasi benar oleh Duolingo (Auto-Learn).';
      learnedToDictionary = persistLearnedEntry(
        activeData.promptText,
        learnAnswerCandidate,
        learnNote,
        activeData.resolvedDirection
      );
    }

    // 3. Simpan pelajaran & hasil evaluasi mandiri ke log analisis (termasuk saat collapsed atau lokal belum tahu)
    if (verifiedAnswer || (verdict === 'correct' && userSubmittedAnswer)) {
      const recordedOfficial = verifiedAnswer || userSubmittedAnswer;
      if (matchIdx !== -1) {
        const updated = Object.assign({}, state.feedbackLogs[matchIdx], {
          duolingoVerdict: verdict,
          duolingoOfficialAnswer: recordedOfficial,
          ...(userSubmittedAnswer ? { userSubmittedAnswer } : {}),
          ...(passiveOutcome ? { passiveOutcome } : {}),
          learnedToDictionary: Boolean(
            state.feedbackLogs[matchIdx].learnedToDictionary || learnedToDictionary
          ),
        });
        state.feedbackLogs = [
          ...state.feedbackLogs.slice(0, matchIdx),
          updated,
          ...state.feedbackLogs.slice(matchIdx + 1),
        ];
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ feedbackLogs: state.feedbackLogs });
        }
        notifyBackgroundLogSync();
      } else {
        const passiveVote = passiveOutcome === 'eval_match' ? 'like' : 'dislike';
        const passiveRejected =
          passiveOutcome === 'eval_mismatch' && suggestedAnswer ? [suggestedAnswer] : [];
        const passiveAiStatus =
          activeData.aiStatus || (isCollapsedOrHidden ? 'local_only' : undefined);
        persistFeedbackData(activeData, passiveVote, 1, false, passiveRejected, {
          captureMode,
          popupCollapsed: isCollapsedOrHidden,
          passiveOutcome: passiveOutcome || 'learned_only',
          learnedToDictionary,
          duolingoVerdict: verdict,
          duolingoOfficialAnswer: recordedOfficial,
          userSubmittedAnswer,
          aiStatus: passiveAiStatus,
        });
      }
    }

    // 4. Perbarui tampilan hanya jika popup sedang terbuka (baik saat benar maupun salah agar solusi resmi Duolingo selalu terlihat!)
    if (state.enabled && !state.popupCollapsed && recordedOfficialForSession) {
      renderPopup(activeData, {
        feedbackMsg:
          verdict === 'incorrect'
            ? 'Solusi resmi Duolingo tertangkap otomatis & disimpan.'
            : 'Jawaban benar terverifikasi Duolingo & disimpan.',
      });
    }
  }

  function handleUserCorrectionSubmit(data, rawCorrectAnswer) {
    const cleanCorrect = String(rawCorrectAnswer || '').trim().slice(0, 400);
    if (!data || !cleanCorrect) return;
    const fbKey = makeFeedbackKey(data);
    const session = ensureChallengeSession(fbKey);

    const wrongAnswer = String(data.answer || data.storyHintSummary || '').trim();
    if (wrongAnswer && !window.JuniorsHintsDict.isRejectedAnswer(wrongAnswer, session.rejectedAnswers)) {
      session.rejectedAnswers = [...session.rejectedAnswers, wrongAnswer].slice(-12);
    }

    // Perbarui log terbaru yang cocok dengan soal ini agar analisis punya kunci jawaban benar dari pengguna
    const matchIdx = state.feedbackLogs.findIndex((rec) => {
      const recKey = makeFeedbackKey({
        type: rec.challengeType,
        promptText: rec.promptText,
        leftColumn: rec.leftColumn,
      });
      return recKey === fbKey;
    });

    if (matchIdx !== -1) {
      const updated = Object.assign({}, state.feedbackLogs[matchIdx], {
        userCorrectAnswer: cleanCorrect,
      });
      const nextLogs = [...state.feedbackLogs];
      nextLogs[matchIdx] = updated;
      state.feedbackLogs = nextLogs;
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ feedbackLogs: state.feedbackLogs });
      }
      notifyBackgroundLogSync();
    } else {
      persistFeedbackData(
        data,
        'dislike',
        Math.max(1, session.dislikeCount || 1),
        Boolean(session.gaveUp),
        session.rejectedAnswers,
        { userCorrectAnswer: cleanCorrect }
      );
    }

    // Hapus pasangan salah & pelajari jawaban benar dari pengguna ke Auto-Learn
    if (wrongAnswer && wrongAnswer !== cleanCorrect) {
      removeLearnedEntry(data.promptText, wrongAnswer, data.resolvedDirection);
    }
    const isGapFillCorrection =
      data.type === 'multiple_choice' && Boolean(data.blankTemplate);
    if (
      state.autoLearn &&
      data.type !== 'match_pairs' &&
      data.type !== 'listen_match' &&
      data.type !== 'story_mode' &&
      data.type !== 'story_standby' &&
      !isGapFillCorrection &&
      data.promptText
    ) {
      let correctionForLearn = cleanCorrect;
      if (
        data.type === 'fill_blank' &&
        data.blankTemplate &&
        !/^_[^_\\s]+_/.test(data.blankTemplate)
      ) {
        const bCount = window.JuniorsHintsDict.countTemplateBlanks(data.blankTemplate);
        const corrWords = cleanCorrect.split(/\\s+/).filter(Boolean).length;
        const tplFixedWords = String(data.blankTemplate)
          .replace(/___+/g, '')
          .trim()
          .split(/\\s+/)
          .filter(Boolean).length;
        if (bCount === 1 && tplFixedWords >= 1 && corrWords <= Math.max(2, tplFixedWords)) {
          correctionForLearn = window.JuniorsHintsDict.fillBlankTemplate(
            data.blankTemplate,
            [cleanCorrect]
          );
        } else if (bCount >= 2) {
          const splitParts = window.JuniorsHintsDict.splitMultiBlankAnswerParts(
            cleanCorrect,
            bCount
          );
          if (splitParts && splitParts.length === bCount) {
            correctionForLearn = window.JuniorsHintsDict.fillBlankTemplate(
              data.blankTemplate,
              splitParts
            );
          }
        }
      }
      if (!isAnswerTooShortForPrompt(data.promptText, correctionForLearn)) {
        persistLearnedEntry(
          data.promptText,
          correctionForLearn,
          'Koreksi jawaban benar dari pengguna (Auto-Learn).',
          data.resolvedDirection
        );
      }
    }

    session.userCorrectAnswer = cleanCorrect;
    session.correctionDraft = '';
    session.correctionEpoch = (session.correctionEpoch || 0) + 1;
    session.reevaluating = false;
    session.showCorrectionBox = false;

    if (
      state.lastRenderedData &&
      makeFeedbackKey(state.lastRenderedData) === fbKey &&
      document.getElementById(HOST_ID)
    ) {
      renderPopup(state.lastRenderedData, {
        gaveUp: session.gaveUp,
        dislikeCount: session.dislikeCount,
        feedbackMsg: 'Koreksi disimpan ke log & Auto-Learn!',
        forceRerender: true,
      });
    }
  }

  function handleBugReportSubmit(data, rawNote) {
    const cleanNote = String(rawNote || '').replace(/\\s+/g, ' ').trim().slice(0, 420);
    if (!data || !cleanNote) return;
    const fbKey = makeFeedbackKey(data);
    const session = ensureChallengeSession(fbKey);
    const reportData = data.promptText
      ? data
      : Object.assign({}, data, {
          promptText:
            data.originalLine ||
            data.unsupportedLanguage ||
            '[' +
              (data.type || 'page') +
              '] ' +
              ((typeof window !== 'undefined' && window.location && window.location.pathname) || '/'),
        });

    const matchIdx = state.feedbackLogs.findIndex((rec) => {
      const recKey = makeFeedbackKey({
        type: rec.challengeType,
        promptText: rec.promptText,
        leftColumn: rec.leftColumn,
      });
      return recKey === fbKey;
    });

    if (matchIdx !== -1) {
      const existingNote = String(state.feedbackLogs[matchIdx].userNote || '').trim();
      const combinedNote =
        existingNote && existingNote !== cleanNote
          ? (existingNote + ' | ' + cleanNote).slice(0, 420)
          : cleanNote;
      const updated = Object.assign({}, state.feedbackLogs[matchIdx], {
        userNote: combinedNote,
      });
      const nextLogs = [...state.feedbackLogs];
      nextLogs[matchIdx] = updated;
      state.feedbackLogs = nextLogs;
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ feedbackLogs: state.feedbackLogs });
      }
      notifyBackgroundLogSync();
    } else {
      persistFeedbackData(
        reportData,
        session.vote || 'note',
        Math.max(0, session.dislikeCount || 0),
        Boolean(session.gaveUp),
        session.rejectedAnswers,
        { userNote: cleanNote }
      );
    }

    // Catatan bug TIDAK pernah disimpan ke Auto-Learn atau userCorrectAnswer agar kamus tetap bersih
    session.userNote = cleanNote;
    session.bugNoteDraft = '';
    session.showBugReportModal = false;

    if (
      state.lastRenderedData &&
      makeFeedbackKey(state.lastRenderedData) === fbKey &&
      document.getElementById(HOST_ID)
    ) {
      renderPopup(state.lastRenderedData, {
        gaveUp: session.gaveUp,
        dislikeCount: session.dislikeCount,
        feedbackMsg: 'Catatan bug disimpan ke log (tidak masuk Auto-Learn).',
        forceRerender: true,
      });
    }
  }

  function persistLearnedEntry(promptText, answer, note, resolvedDirection) {
    if (!state.autoLearn) return false;
    const cleanPrompt = String(promptText || '').trim().slice(0, 300);
    const cleanAnswer = String(answer || '').trim().slice(0, 300);
    if (!cleanPrompt || !cleanAnswer) return false;
    // Tolak entri yang mengandung template kosong (___), sizing-mirror Duolingo (_kata_), atau celah ganda
    if (
      /___+/.test(cleanPrompt) ||
      /___+/.test(cleanAnswer) ||
      /(?:^|\\s)_[^_\\s]+_(?:\\s|$)/.test(cleanPrompt) ||
      /(?:^|\\s)_[^_\\s]+_(?:\\s|$)/.test(cleanAnswer) ||
      /\\s{2,}/.test(cleanPrompt)
    ) {
      return false;
    }

    const dir = resolvedDirection === 'it-en' ? 'it-en' : 'en-it';
    const en = dir === 'en-it' ? cleanPrompt : cleanAnswer;
    const it = dir === 'en-it' ? cleanAnswer : cleanPrompt;
    const key = normalizePairKey(en, it);
    const cleanNote =
      String(note || '').trim().slice(0, 400) ||
      'Dipelajari otomatis dari Fallback AI (Auto-Learn).';

    const filtered = state.learnedEntries.filter(
      (item) => normalizePairKey(item.en, item.it) !== key
    );
    state.learnedEntries = [
      { en, it, note: cleanNote, learnedAt: new Date().toISOString() },
      ...filtered,
    ].slice(0, MAX_LEARNED_ENTRIES);

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ learnedEntries: state.learnedEntries });
    }
    notifyBackgroundLogSync();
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
          autoUploadLogs: true,
          enableAnswerInsert: true,
          captureScreenshotOnDislike: true,
          popupCollapsed: false,
          studyModeAutoCollapse: false,
          popupPosition: 'bottom-right',
          customPosition: null,
          popupWidth: null,
          popupHeight: null,
          themeMode: 'auto',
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
          state.autoUploadLogs = res.autoUploadLogs !== false;
          state.enableAnswerInsert = res.enableAnswerInsert !== false;
          state.captureScreenshotOnDislike = res.captureScreenshotOnDislike !== false;
          state.studyModeAutoCollapse = Boolean(res.studyModeAutoCollapse);
          state.popupCollapsed = Boolean(res.popupCollapsed || res.studyModeAutoCollapse);
          state.popupPosition = VALID_POSITIONS.has(res.popupPosition)
            ? res.popupPosition
            : 'bottom-right';
          state.customPosition =
            res.customPosition &&
            typeof res.customPosition === 'object' &&
            typeof res.customPosition.left === 'number' &&
            typeof res.customPosition.top === 'number'
              ? { left: res.customPosition.left, top: res.customPosition.top }
              : null;
          state.popupWidth = sanitizePopupDim(res.popupWidth, POPUP_MIN_WIDTH, POPUP_MAX_WIDTH);
          state.popupHeight = sanitizePopupDim(res.popupHeight, POPUP_MIN_HEIGHT, POPUP_MAX_HEIGHT);
          state.themeMode =
            res.themeMode === 'light' || res.themeMode === 'dark' || res.themeMode === 'auto'
              ? res.themeMode
              : 'auto';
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
      chrome.storage.local.get(
        { learnedEntries: [], feedbackLogs: [], dislikedAnswers: {} },
        (res) => {
          state.learnedEntries = Array.isArray(res.learnedEntries) ? res.learnedEntries : [];
          state.feedbackLogs = Array.isArray(res.feedbackLogs) ? res.feedbackLogs : [];
          state.dislikedAnswers =
            res.dislikedAnswers && typeof res.dislikedAnswers === 'object'
              ? res.dislikedAnswers
              : {};
          done();
        }
      );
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
      choicesLangAttr: params.choicesLangAttr || '',
      wordBankLangAttr: params.wordBankLangAttr || '',
      choices: params.choices || [],
      wordBank: params.wordBank || [],
      customEntries: state.customEntries,
      learnedEntries: state.learnedEntries,
      fallbackDirection: state.lastDetectedDirection,
    });
    state.lastDetectedDirection = detected.direction;
    return detected.direction;
  }

  function extractTapTokenText(el) {
    if (!el) return '';
    const inner = el.querySelector('[data-test="challenge-tap-token-text"]');
    if (inner && inner.textContent && inner.textContent.trim()) {
      return window.JuniorsHintsDict.cleanChoiceText(inner.textContent);
    }
    const clone = el.cloneNode(true);
    clone
      .querySelectorAll(
        'svg, audio, img, canvas, [aria-hidden="true"], [data-test="challenge-choice-number"], kbd'
      )
      .forEach((n) => n.remove());
    clone.querySelectorAll('span, div').forEach((n) => {
      if (n.children.length === 0 && /^[0-9]$/.test(n.textContent.trim())) {
        n.remove();
      }
    });
    return window.JuniorsHintsDict.cleanChoiceText(clone.textContent);
  }

  function resolveStableWordBank(key, scannedTiles) {
    const cleanScanned = (Array.isArray(scannedTiles) ? scannedTiles : []).filter(Boolean);
    if (!key) return cleanScanned;
    // Kunci multiset kepingan kata awal agar saat pengguna mengetuk/memindahkan kata ke kolom isian,
    // kepingan yang pindah tidak pernah dikira hilang!
    if (state.wordBankSnapshot.key === key && state.wordBankSnapshot.tiles.length > 0) {
      if (cleanScanned.length > state.wordBankSnapshot.tiles.length) {
        state.wordBankSnapshot = { key, tiles: [...cleanScanned] };
      }
      return [...state.wordBankSnapshot.tiles];
    }
    if (cleanScanned.length > 0) {
      state.wordBankSnapshot = { key, tiles: [...cleanScanned] };
    }
    return cleanScanned;
  }

  function getTapTokenButtonsClassified(root) {
    const raw = Array.from(
      root.querySelectorAll(
        'button[data-test*="challenge-tap-token"], [data-test="word-bank"] button'
      )
    );
    const seen = new Set();
    const textTokens = [];
    const audioTokens = [];
    for (const btn of raw) {
      if (seen.has(btn)) continue;
      seen.add(btn);
      if (
        btn.closest('[data-test="challenge-choice"]') ||
        btn.closest('[data-test="hint-sentence"]') ||
        btn.closest('[data-test="challenge-translate-prompt"]') ||
        btn.closest('[data-test="challenge-speak-prompt"]') ||
        btn.closest('h1')
      ) {
        continue;
      }
      // Abaikan tombol yang berada di dalam tombol tap-token lain
      const parentBtn =
        btn.parentElement && btn.parentElement.closest('button[data-test*="challenge-tap-token"]');
      if (parentBtn) continue;

      // Abaikan slot placeholder abu-abu kosong/nonaktif di dalam word-bank saat kepingan sudah dipindah ke kolom isian
      const inWordBank = Boolean(btn.closest('[data-test="word-bank"]'));
      if (inWordBank && (isButtonDisabled(btn) || !isElementVisible(btn))) {
        continue;
      }

      const label = extractTapTokenText(btn);
      if (!label) {
        const hasAudioCue =
          Boolean(btn.querySelector('svg, canvas, [data-test*="audio"], [data-test*="speaker"]')) ||
          /(audio|speak|listen|sound|play)/i.test(btn.getAttribute('aria-label') || '');
        if (hasAudioCue && isElementVisible(btn)) {
          audioTokens.push({ el: btn });
        }
        continue;
      }
      textTokens.push({ el: btn, text: label });
    }
    return { textTokens, audioTokens };
  }

  function getOuterTapTokenButtons(root) {
    return getTapTokenButtonsClassified(root).textTokens;
  }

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
      if (n.children.length === 0 && /^[0-9]$/.test(n.textContent.trim())) {
        n.remove();
      }
    });
    return window.JuniorsHintsDict.cleanChoiceText(clone.textContent);
  }

  function findLangInElements(elements) {
    for (const el of elements) {
      if (!el) continue;
      const direct = el.getAttribute && el.getAttribute('lang');
      if (direct) return direct;
      const inner = el.querySelector && el.querySelector('[lang]');
      if (inner && inner.getAttribute('lang')) return inner.getAttribute('lang');
      const parent = el.closest && el.closest('[lang]');
      if (parent && parent.getAttribute('lang') && parent !== document.documentElement) {
        return parent.getAttribute('lang');
      }
    }
    return '';
  }

  function isDuolingoInputMirrorNode(node, activeInputs) {
    if (!node || node.nodeType !== 1) return false;
    // Jangan pernah menganggap pembungkus (mis. <label>) yang berisi <input> aktif sebagai node cermin
    if (
      Array.isArray(activeInputs) &&
      activeInputs.some((inp) => inp === node || (node.contains && node.contains(inp)))
    ) {
      return false;
    }
    if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')) return true;
    if (isNodeTextVisiblyHidden(node)) return true;
    const ownText = String(node.textContent || '').trim();
    if (!ownText) return false;
    // Duolingo menaruh elemen cermin ukuran lebar (_kata_) di dalam <label> pembungkus <input>
    if (/^_[^_\\s][^_]*_$/.test(ownText)) return true;
    const parent = node.parentElement;
    if (
      parent &&
      activeInputs.some((inp) => inp.parentElement === parent && inp !== node) &&
      (node.getBoundingClientRect &&
        (node.getBoundingClientRect().height <= 1 || node.getBoundingClientRect().width <= 1))
    ) {
      return true;
    }
    return false;
  }

  function extractBlankTemplate(root, promptEl, headerEl) {
    const inputs = Array.from(
      root.querySelectorAll('input[type="text"], input:not([type])')
    ).filter((inp) => {
      if (inp.closest('#' + HOST_ID)) return false;
      const t = (inp.getAttribute('type') || 'text').toLowerCase();
      return t === 'text' || t === 'search' || t === '';
    });
    if (inputs.length === 0) return '';

    const hasAnyEditableInput = inputs.some(
      (inp) => !inp.disabled && !inp.readOnly && inp.getAttribute('aria-disabled') !== 'true'
    );

    function buildTemplateFromNode(node) {
      let out = '';
      node.childNodes.forEach((child) => {
        if (child.nodeType === 3) {
          out += child.textContent || '';
        } else if (child.nodeType === 1) {
          const tag = child.tagName ? child.tagName.toUpperCase() : '';
          if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'SVG' || tag === 'AUDIO' || tag === 'IMG') {
            return;
          }
          if (promptEl && (child === promptEl || child.contains(promptEl))) return;
          if (headerEl && (child === headerEl || child.contains(headerEl))) return;
          if (tag === 'INPUT') {
            // Hanya anggap input disabled sebagai teks terkunci jika masih ada input aktif lain (mis. Story multi-tahap).
            // Saat seluruh input terkunci setelah klik Check Duolingo, tetap pertahankan '___' agar template tidak hilang!
            const isLocked =
              hasAnyEditableInput &&
              (child.disabled || child.readOnly || child.getAttribute('aria-disabled') === 'true');
            const lockedVal =
              isLocked && typeof child.value === 'string' ? child.value.trim() : '';
            out += lockedVal ? ' ' + lockedVal + ' ' : ' ___ ';
            return;
          }
          if (isDuolingoInputMirrorNode(child, inputs)) return;
          if (tag === 'BUTTON') {
            const dt = (child.getAttribute('data-test') || '').toLowerCase();
            if (
              isAudioOrIconButton(child) ||
              isFooterControlButton(child) ||
              dt.includes('tap-token') ||
              dt.includes('challenge-choice')
            ) {
              return;
            }
          }
          out += buildTemplateFromNode(child);
        }
      });
      return out;
    }

    let container = inputs[0].parentElement;
    for (let depth = 0; depth < 8 && container && container !== root; depth++) {
      const containsAll = inputs.every((inp) => container.contains(inp));
      if (containsAll) {
        const raw = buildTemplateFromNode(container)
          .replace(/(?:^|\\s)_[^_\\s][^_]*_(?=\\s|$)/g, ' ')
          .replace(/\\s+([.,!?;:])/g, '$1')
          .replace(/\\s+/g, ' ')
          .trim();
        const withoutBlanks = raw.replace(/___+/g, '').replace(/[.,!?;:()\\s]/g, '').trim();
        if (/___+/.test(raw) && withoutBlanks.length >= 2) {
          return raw;
        }
      }
      container = container.parentElement;
    }
    return '';
  }

  function hasHiddenOptionSizingSpans(node, optionNormSet) {
    if (!node || !node.querySelectorAll || !optionNormSet || optionNormSet.size === 0) return false;
    const spans = node.querySelectorAll('span, div');
    let hiddenMatches = 0;
    for (let i = 0; i < spans.length; i++) {
      const sp = spans[i];
      if (sp.children.length > 0) continue;
      const txt = String(sp.textContent || '').trim();
      if (!txt) continue;
      if (
        (sp.getAttribute('aria-hidden') === 'true' || isNodeTextVisiblyHidden(sp)) &&
        optionNormSet.has(window.JuniorsHintsDict.normalize(txt))
      ) {
        hiddenMatches += 1;
      }
    }
    return hiddenMatches >= 1;
  }

  function extractGapFillBlankTemplate(root, promptEl, choices) {
    if (!root || !promptEl) return '';
    const normChoices = new Set(
      (Array.isArray(choices) ? choices : [])
        .map((c) => window.JuniorsHintsDict.normalize(c))
        .filter(Boolean)
    );
    const choiceSig = (Array.isArray(choices) ? choices : []).join('|');

    function walkGapNode(node, singleFallbackSlotEl) {
      let out = '';
      node.childNodes.forEach((child) => {
        if (child.nodeType === 3) {
          out += child.textContent || '';
        } else if (child.nodeType === 1) {
          const tag = child.tagName ? child.tagName.toUpperCase() : '';
          if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'SVG' || tag === 'AUDIO' || tag === 'IMG') {
            return;
          }
          if (tag === 'BUTTON' && (isAudioOrIconButton(child) || isFooterControlButton(child))) {
            return;
          }
          const dt = (child.getAttribute('data-test') || '').toLowerCase();
          const aria = (child.getAttribute('aria-label') || '').toLowerCase();
          const visTxt = collectVisibleText(child).trim();
          const cs =
            typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
              ? window.getComputedStyle(child)
              : null;
          const borderBottomWidth = cs ? parseFloat(cs.borderBottomWidth || '0') : 0;
          const hasUnderlineBorder =
            borderBottomWidth >= 1.5 && cs && cs.borderBottomStyle !== 'none';
          const rect = child.getBoundingClientRect ? child.getBoundingClientRect() : null;
          const hasHiddenChoiceMirrors = !visTxt && hasHiddenOptionSizingSpans(child, normChoices);
          const looksExplicitEmptySlot =
            dt.includes('blank') ||
            dt.includes('gap') ||
            aria.includes('blank') ||
            hasHiddenChoiceMirrors ||
            (hasUnderlineBorder && !visTxt && (!rect || rect.width >= 18)) ||
            Boolean(singleFallbackSlotEl && child === singleFallbackSlotEl);
          const looksFilledChoiceSlot =
            Boolean(visTxt) &&
            normChoices.has(window.JuniorsHintsDict.normalize(visTxt)) &&
            (dt.includes('blank') ||
              dt.includes('gap') ||
              hasUnderlineBorder ||
              hasHiddenOptionSizingSpans(child, normChoices) ||
              child.querySelector('[data-test*="challenge-tap-token"]'));
          if (looksExplicitEmptySlot || looksFilledChoiceSlot) {
            out += ' ___ ';
            return;
          }
          if (!visTxt && child.children.length === 0) {
            if (rect && rect.width >= 2) out += ' ';
            return;
          }
          if (isNodeTextVisiblyHidden(child)) return;
          out += walkGapNode(child, singleFallbackSlotEl);
        }
      });
      return out;
    }

    let tpl = walkGapNode(promptEl, null)
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/\\s{2,}/g, ' ')
      .trim();

    // Fallback aman: hanya pakai kotak kosong tanpa garis bawah jika di dalam promptEl ada TEPAT 1 kotak kandidat
    // (mencegah spacer layout menghasilkan 3 lubang palsu seperti "We ___ clean ___ day ___.")
    if (!/___+/.test(tpl)) {
      const emptyBoxCandidates = [];
      const walkEmptyBoxes = (node) => {
        node.childNodes.forEach((child) => {
          if (child.nodeType !== 1) return;
          const tag = child.tagName ? child.tagName.toUpperCase() : '';
          if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'SVG' || tag === 'AUDIO' || tag === 'IMG' || tag === 'BUTTON') {
            return;
          }
          const visTxt = collectVisibleText(child).trim();
          const rect = child.getBoundingClientRect ? child.getBoundingClientRect() : null;
          if (!visTxt && rect && rect.width >= 28 && rect.height >= 12 && rect.height <= 56 && child.children.length <= 2) {
            emptyBoxCandidates.push(child);
            return;
          }
          walkEmptyBoxes(child);
        });
      };
      walkEmptyBoxes(promptEl);
      if (emptyBoxCandidates.length === 1) {
        tpl = walkGapNode(promptEl, emptyBoxCandidates[0])
          .replace(/\\s+([.,!?;:])/g, '$1')
          .replace(/\\s{2,}/g, ' ')
          .trim();
      }
    }

    if (!/___+/.test(tpl)) {
      const rawBubble = collectVisibleText(promptEl);
      if (/\\s{2,}/.test(rawBubble)) {
        tpl = rawBubble
          .replace(/\\s{2,}/g, ' ___ ')
          .replace(/\\s+([.,!?;:])/g, '$1')
          .replace(/\\s+/g, ' ')
          .trim();
      } else if (/\\s[.,!?;:]$/.test(rawBubble.trim())) {
        tpl = rawBubble
          .trim()
          .replace(/\\s([.,!?;:])$/, ' ___$1')
          .replace(/\\s+/g, ' ')
          .trim();
      }
    }

    if (/___+/.test(tpl)) {
      state.gapFillSnapshot = { key: choiceSig, template: tpl };
      return tpl;
    }

    // Jika pilihan sudah masuk ke dalam kalimat di DOM, pertahankan template awal soal ini agar tidak memicu log ganda
    if (
      state.gapFillSnapshot &&
      state.gapFillSnapshot.key === choiceSig &&
      state.gapFillSnapshot.template
    ) {
      const normCurrent = window.JuniorsHintsDict.normalize(collectVisibleText(promptEl) || promptEl.textContent || '');
      const skeletonWords = window.JuniorsHintsDict.normalize(
        state.gapFillSnapshot.template.replace(/___+/g, '')
      )
        .split(' ')
        .filter((w) => w.length >= 2);
      const hits = skeletonWords.filter((w) => normCurrent.includes(w)).length;
      if (skeletonWords.length > 0 && hits >= Math.ceil(skeletonWords.length * 0.6)) {
        return state.gapFillSnapshot.template;
      }
    }
    return '';
  }

  function extractTapCompleteBlankTemplate(root, promptEl, headerEl, wordBank) {
    if (!root) return '';
    const wordBankBox = root.querySelector('[data-test="word-bank"]');
    const normTiles = new Set(
      (Array.isArray(wordBank) ? wordBank : [])
        .map((w) => window.JuniorsHintsDict.normalize(w))
        .filter(Boolean)
    );
    const tileSig = (Array.isArray(wordBank) ? [...wordBank].sort() : []).join('|');

    const candidateRoot =
      promptEl ||
      root.querySelector('[data-test="challenge-tapComplete"] [dir], [data-test="hint-sentence"]') ||
      root;

    function isTapCompleteSlot(el) {
      if (!el || el.nodeType !== 1) return false;
      const dt = (el.getAttribute('data-test') || '').toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      if (dt.includes('word-bank')) return false;
      if (dt.includes('challenge-tap-token')) {
        return !(wordBankBox && wordBankBox.contains(el));
      }
      if (dt.includes('blank') || dt.includes('gap') || aria.includes('blank')) return true;
      const visTxt = collectVisibleText(el).trim();
      if (!visTxt && hasHiddenOptionSizingSpans(el, normTiles)) return true;
      // Cek elemen pembungkus kecil yang hanya berisi token tersembunyi (seperti "did" + "didn't" + "not" bertumpuk untuk lebar slot)
      const directLeafTexts = Array.from(el.querySelectorAll('span, button, div'))
        .filter((n) => n.children.length === 0)
        .map((n) => String(n.textContent || '').trim())
        .filter(Boolean);
      if (
        directLeafTexts.length >= 2 &&
        directLeafTexts.length <= 6 &&
        directLeafTexts.every((t) => normTiles.has(window.JuniorsHintsDict.normalize(t)))
      ) {
        return true;
      }
      const cs =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(el)
          : null;
      const borderBottomWidth = cs ? parseFloat(cs.borderBottomWidth || '0') : 0;
      const hasUnderline = borderBottomWidth >= 1.5 && cs && cs.borderBottomStyle !== 'none';
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (hasUnderline && !visTxt && (!rect || rect.width >= 18)) return true;
      return false;
    }

    function walkTapNode(node) {
      let out = '';
      node.childNodes.forEach((child) => {
        if (child.nodeType === 3) {
          out += child.textContent || '';
        } else if (child.nodeType === 1) {
          if (child.closest && child.closest('#' + HOST_ID)) return;
          if (wordBankBox && (child === wordBankBox || wordBankBox.contains(child))) return;
          if (headerEl && (child === headerEl || child.contains(headerEl))) return;
          const tag = child.tagName ? child.tagName.toUpperCase() : '';
          if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'SVG' || tag === 'AUDIO' || tag === 'IMG') {
            return;
          }
          if (tag === 'BUTTON') {
            const dtBtn = (child.getAttribute('data-test') || '').toLowerCase();
            if (isAudioOrIconButton(child) || isFooterControlButton(child)) return;
            if (dtBtn.includes('tap-token')) {
              out += ' ___ ';
              return;
            }
          }
          if (isTapCompleteSlot(child)) {
            out += ' ___ ';
            return;
          }
          if (child.getAttribute('aria-hidden') === 'true' || isNodeTextVisiblyHidden(child)) {
            const hiddenRaw = String(child.textContent || '').trim();
            const hiddenNorm = window.JuniorsHintsDict.normalize(hiddenRaw);
            const looksHiddenOption =
              Boolean(hiddenNorm) &&
              (normTiles.has(hiddenNorm) ||
                window.JuniorsHintsDict.stripGluedWordBankSlotFromPrompt(hiddenRaw, wordBank) === '___');
            if (looksHiddenOption) {
              out += ' ___ ';
            }
            return;
          }
          out += walkTapNode(child);
        }
      });
      return out;
    }

    let tpl = walkTapNode(candidateRoot)
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/(?:___\\s*){2,}/g, '___ ')
      .replace(/\\s{2,}/g, ' ')
      .trim();

    if (!/___+/.test(tpl) && candidateRoot) {
      const rawCandidate = String(candidateRoot.textContent || '').replace(/\\s+/g, ' ').trim();
      const stripped = window.JuniorsHintsDict.stripGluedWordBankSlotFromPrompt(rawCandidate, wordBank);
      if (/___+/.test(stripped)) {
        tpl = stripped;
      }
    }

    const withoutBlanks = tpl.replace(/___+/g, '').replace(/[.,!?;:()\\s]/g, '').trim();
    if (/___+/.test(tpl) && withoutBlanks.length >= 2) {
      state.tapCompleteSnapshot = { key: tileSig, template: tpl };
      return tpl;
    }

    if (
      state.tapCompleteSnapshot &&
      state.tapCompleteSnapshot.key === tileSig &&
      state.tapCompleteSnapshot.template
    ) {
      return state.tapCompleteSnapshot.template;
    }
    return '';
  }

  function findIsolatedPromptElement(root) {
    const dedicated =
      root.querySelector('[data-test="hint-sentence"]') ||
      root.querySelector('[data-test="challenge-translate-prompt"]') ||
      root.querySelector('[data-test="challenge-speak-prompt"]') ||
      root.querySelector('[data-test="challenge-dialogue-prompt"]');
    if (dedicated) return dedicated;

    const candidates = Array.from(root.querySelectorAll('h1 + div span[dir="ltr"], [dir="ltr"]'));
    for (const el of candidates) {
      if (
        el.closest('[data-test="challenge-choice"]') ||
        el.closest('[data-test="word-bank"]') ||
        el.closest('[data-test*="challenge-tap-token"]') ||
        el.closest('button') ||
        el.closest('h1')
      ) {
        continue;
      }
      if (el.textContent && el.textContent.trim()) {
        return el;
      }
    }
    return null;
  }

  function isElementVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.hasAttribute && el.hasAttribute('hidden')) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (
      style &&
      (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05)
    ) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function isButtonDisabled(btn) {
    if (!btn) return true;
    return Boolean(
      btn.disabled ||
      btn.getAttribute('disabled') !== null ||
      btn.getAttribute('aria-disabled') === 'true'
    );
  }

  function isStoryPage() {
    const path = (window.location && window.location.pathname) || '';
    if (path.includes('/stories')) return true;
    return Boolean(
      document.querySelector(
        '[data-test="stories-player"], [data-test="stories-element"], [data-test*="stories-choice"], [data-test*="stories-phrase"]'
      )
    );
  }

  function isAudioOrIconButton(btn) {
    if (!btn) return false;
    const dt = (btn.getAttribute('data-test') || '').toLowerCase();
    const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
    if (
      dt.includes('audio') ||
      dt.includes('speaker') ||
      dt.includes('sound') ||
      aria.includes('audio') ||
      aria.includes('speak') ||
      aria.includes('listen') ||
      aria.includes('play') ||
      aria.includes('read')
    ) {
      return true;
    }
    const clone = btn.cloneNode(true);
    clone.querySelectorAll('svg, img, audio, [aria-hidden="true"]').forEach((n) => n.remove());
    const txt = (clone.textContent || '').replace(/\\s+/g, '').trim();
    return txt.length === 0;
  }

  function isFooterControlButton(btn) {
    if (!btn) return false;
    const dt = (btn.getAttribute('data-test') || '').toLowerCase();
    if (
      dt.includes('continue') ||
      dt.includes('player-next') ||
      dt.includes('skip') ||
      dt.includes('quit') ||
      dt.includes('close')
    ) {
      return true;
    }
    const txt = (btn.textContent || '').trim().toLowerCase();
    return /^(continue|check|next|skip|quit|exit|lanjutan|lanjutkan|periksa|lewati)$/.test(txt);
  }

  function stripNonTextUiControls(clone) {
    if (!clone || !clone.querySelectorAll) return;
    clone
      .querySelectorAll(
        'svg, audio, img, script, style, input, [aria-hidden="true"], [data-test*="audio"], [data-test*="speaker"], [data-test="challenge-choice-number"], kbd'
      )
      .forEach((n) => n.remove());
    // Hapus HANYA tombol ikon/kosong atau tombol footer (jangan hapus tombol kata hover-hint bertitik!)
    clone.querySelectorAll('button').forEach((btn) => {
      if (isAudioOrIconButton(btn) || isFooterControlButton(btn)) {
        btn.remove();
      }
    });
    clone.querySelectorAll('span, div').forEach((n) => {
      if (n.children.length === 0 && /^[0-9]$/.test((n.textContent || '').trim())) {
        n.remove();
      }
    });
  }

  function extractReadableText(rootNode) {
    if (!rootNode) return '';
    let out = '';
    const blockTags = new Set(['DIV', 'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'BR', 'SECTION', 'ARTICLE']);

    function appendSegment(seg, forceSpaceBoundary) {
      if (!seg) return;
      if (
        forceSpaceBoundary &&
        out &&
        !/[\\s'’‘([{-]$/.test(out) &&
        !/^[\\s.,!?;:)'’\\]}]/.test(seg)
      ) {
        out += ' ';
      }
      out += seg;
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const val = node.textContent || '';
        if (val) appendSegment(val, false);
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName ? node.tagName.toUpperCase() : '';
      if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT' || tag === 'AUDIO' || tag === 'IMG') return;
      if (tag === 'BR') {
        appendSegment(' ', false);
        return;
      }
      const isTokenLike =
        tag === 'BUTTON' ||
        blockTags.has(tag) ||
        (node.getAttribute && (
          (node.getAttribute('data-test') || '').includes('phrase') ||
          (node.getAttribute('data-test') || '').includes('word')
        ));
      if (isTokenLike && out && !/[\\s'’‘([{-]$/.test(out)) {
        const preview = (node.textContent || '').trim();
        if (preview && !/^[.,!?;:)'’\\]}]/.test(preview)) {
          out += ' ';
        }
      }
      node.childNodes.forEach((child) => walk(child));
      if (blockTags.has(tag) && out && !/\\s$/.test(out)) {
        out += ' ';
      }
    }

    walk(rootNode);
    return out
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function cleanStoryDialogueElement(el) {
    if (!el) return '';
    const phraseNodes = Array.from(
      el.querySelectorAll('[data-test="stories-phrase"], [data-test*="stories-phrase-text"]')
    );
    let bodyText = '';
    if (phraseNodes.length > 0) {
      bodyText = phraseNodes
        .map((n) => {
          const c = n.cloneNode(true);
          stripNonTextUiControls(c);
          return extractReadableText(c);
        })
        .filter(Boolean)
        .join(' ')
        .replace(/\\s+/g, ' ')
        .trim();
    } else {
      const clone = el.cloneNode(true);
      stripNonTextUiControls(clone);
      bodyText = extractReadableText(clone);
    }
    if (!bodyText || bodyText.length < 2) return '';

    const speakerEl = el.querySelector('[data-test*="speaker-name"], [data-test*="character-name"]');
    let speaker = speakerEl && speakerEl.textContent ? speakerEl.textContent.trim() : '';
    if (!speaker) {
      const avatarNode = el.querySelector('img[alt], [aria-label], [data-character]');
      const rawHint = avatarNode
        ? String(
            avatarNode.getAttribute('data-character') ||
              avatarNode.getAttribute('alt') ||
              avatarNode.getAttribute('aria-label') ||
              ''
          ).trim()
        : '';
      const charMatch = rawHint.match(
        /\\b(vikram|lin|eddy|junior|bea|zari|lily|oscar|lucy|falstaff|vik|lucia|marco|sofia)\\b/i
      );
      if (charMatch && charMatch[1]) {
        speaker = charMatch[1].charAt(0).toUpperCase() + charMatch[1].slice(1).toLowerCase();
      } else {
        const imgNode = el.querySelector('img[src]');
        const srcStr = imgNode ? String(imgNode.getAttribute('src') || '') : '';
        const srcMatch = srcStr.match(
          /(?:^|[^a-z])(vikram|lin|eddy|junior|bea|zari|lily|oscar|lucy|falstaff)(?:[^a-z]|$)/i
        );
        if (srcMatch && srcMatch[1]) {
          speaker = srcMatch[1].charAt(0).toUpperCase() + srcMatch[1].slice(1).toLowerCase();
        }
      }
    }
    if (speaker && speaker.length <= 24 && !bodyText.toLowerCase().startsWith(speaker.toLowerCase())) {
      return speaker + ': ' + bodyText;
    }
    return bodyText;
  }

  function extractStoryOptionText(ctrl, allChoiceControls) {
    if (!ctrl) return '';
    // 1. Coba baca teks langsung dari elemen pilihan (jika tombol membungkus teks opsi)
    const directClone = ctrl.cloneNode(true);
    stripNonTextUiControls(directClone);
    const directText = window.JuniorsHintsDict.cleanChoiceText(extractReadableText(directClone));
    if (directText && directText.length >= 2 && !/^[0-9]$/.test(directText)) {
      return directText;
    }

    // 2. Jika tombol hanyalah kotak centang (checkbox/radio) kosong, naik ke baris <li>/<div> induknya
    //    yang membungkus kotak centang + teks label saudara (sibling), tanpa menyentuh pilihan lain!
    const others = (Array.isArray(allChoiceControls) ? allChoiceControls : []).filter((c) => c !== ctrl);
    let bestRow = null;
    let cur = ctrl.parentElement;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
      const containsOther = others.some((other) => cur.contains(other));
      if (containsOther) break;
      const clone = cur.cloneNode(true);
      // Hapus kontrol checkbox/radio di dalam clone agar tidak mengacaukan teks
      clone
        .querySelectorAll(
          '[data-test="stories-choice"], [data-test*="stories-choice"], [role="checkbox"], [role="radio"], input[type="checkbox"], input[type="radio"]'
        )
        .forEach((n) => n.remove());
      stripNonTextUiControls(clone);
      const rowText = window.JuniorsHintsDict.cleanChoiceText(extractReadableText(clone));
      if (rowText && rowText.length >= 2 && rowText.length <= 200) {
        bestRow = { el: cur, text: rowText };
        // Jika sudah berada di <li> atau label atau listitem, berhenti di sini
        const tag = cur.tagName ? cur.tagName.toUpperCase() : '';
        if (tag === 'LI' || tag === 'LABEL' || cur.getAttribute('role') === 'listitem') {
          break;
        }
      }
      cur = cur.parentElement;
    }
    return bestRow ? bestRow.text : '';
  }

  function findRowContainerForChoice(ctrl, allChoiceControls) {
    const others = (Array.isArray(allChoiceControls) ? allChoiceControls : []).filter((c) => c !== ctrl);
    let row = ctrl;
    let cur = ctrl.parentElement;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
      if (others.some((other) => cur.contains(other))) break;
      row = cur;
      const tag = cur.tagName ? cur.tagName.toUpperCase() : '';
      if (tag === 'LI' || tag === 'LABEL' || cur.getAttribute('role') === 'listitem') break;
      cur = cur.parentElement;
    }
    return row;
  }

  function findSharedListContainer(nodes) {
    if (!Array.isArray(nodes) || nodes.length === 0) return null;
    let ancestor = nodes[0].parentElement;
    while (ancestor && ancestor !== document.body) {
      if (nodes.every((n) => ancestor.contains(n))) {
        return ancestor;
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  function isNodeTextVisiblyHidden(node) {
    if (!node || node.nodeType !== 1 || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
      return false;
    }
    const cs = window.getComputedStyle(node);
    if (!cs) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
    const opacity = parseFloat(cs.opacity || '1');
    if (Number.isFinite(opacity) && opacity < 0.05) return true;
    const fontSize = parseFloat(cs.fontSize || '12');
    if (Number.isFinite(fontSize) && fontSize <= 0.5) return true;
    const colorStr = String(cs.color || '').trim().toLowerCase();
    if (colorStr === 'transparent') return true;
    const rgbaMatch = colorStr.match(
      /^rgba?\\(\\s*[^,]+,\\s*[^,]+,\\s*[^,]+,\\s*([0-9.]+)(%?)\\s*\\)$/
    );
    if (rgbaMatch) {
      const a = parseFloat(rgbaMatch[1]);
      if ((rgbaMatch[2] === '%' ? a / 100 : a) < 0.05) return true;
    }
    const slashAlpha = colorStr.match(/\\/\\s*([0-9.]+)(%?)\\s*\\)/);
    if (slashAlpha) {
      const a = parseFloat(slashAlpha[1]);
      if ((slashAlpha[2] === '%' ? a / 100 : a) < 0.05) return true;
    }
    return false;
  }

  function collectVisibleText(node) {
    if (!node) return '';
    if (node.nodeType === 3) return String(node.nodeValue || '');
    if (node.nodeType !== 1) return '';
    if (isNodeTextVisiblyHidden(node)) return '';
    let out = '';
    const kids = node.childNodes;
    for (let i = 0; i < kids.length; i++) {
      out += collectVisibleText(kids[i]);
    }
    return out;
  }

  function hasBlankSlotDescendant(node) {
    if (!node || node.nodeType !== 1 || !node.querySelector) return false;
    return Boolean(
      node.querySelector(
        'input, textarea, [data-test*="blank"], [data-test*="gap"], [data-test*="missing"], [data-test*="slot"], [aria-label*="blank" i]'
      )
    );
  }

  function inspectStoryBlankSlot(node) {
    if (!node || node.nodeType !== 1) return null;
    const tag = node.tagName;
    if (tag !== 'SPAN' && tag !== 'DIV' && tag !== 'BUTTON') return null;
    if (tag === 'BUTTON' && (isAudioOrIconButton(node) || isFooterControlButton(node))) return null;
    const dt = (node.getAttribute('data-test') || '').toLowerCase();
    const aria = (node.getAttribute('aria-label') || '').toLowerCase();
    const hasExplicitBlankAttr =
      dt.includes('blank') ||
      dt.includes('gap') ||
      dt.includes('missing') ||
      dt.includes('slot') ||
      aria.includes('blank');

    if (node.querySelector && node.querySelector('input, textarea, ul, ol, img, svg')) {
      return null;
    }

    const visibleTxt = collectVisibleText(node).replace(/\\u00a0/g, ' ').trim();
    const hasVisibleWord = /[a-zA-ZÀ-ÿ0-9]/.test(visibleTxt);
    const isPlaceholderOnly = !hasVisibleWord && /^[_—–\\-·•\\.…\\s?]*$/.test(visibleTxt);

    if (hasExplicitBlankAttr) {
      if (hasVisibleWord) {
        return { state: 'filled', text: visibleTxt };
      }
      return { state: 'unfilled', text: '' };
    }

    if (visibleTxt.length > 0 && /^[_—–\\-\\.…]{2,}$/.test(visibleTxt)) {
      return { state: 'unfilled', text: '' };
    }
    if (visibleTxt.length > 0 && /^\\.(?:\\s+\\.){2,}$/.test(visibleTxt)) {
      return { state: 'unfilled', text: '' };
    }

    if (isPlaceholderOnly && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
      if (rect && rect.width >= 16 && rect.width <= 280 && rect.height >= 1 && rect.height <= 52) {
        const cs = window.getComputedStyle(node);
        const bw = parseFloat(cs.borderBottomWidth || '0');
        // Hindari border dotted/dashed (itu garis bawah petunjuk arti kata Duolingo, bukan slot rumpang!)
        const hasUnderline = bw >= 1 && cs.borderBottomStyle === 'solid';
        const borderTopW = parseFloat(cs.borderTopWidth || '0');
        const hasBoxBorder =
          borderTopW >= 1 && cs.borderTopStyle === 'solid' && hasUnderline;
        const bg = String(cs.backgroundColor || '').trim().toLowerCase();
        const hasBgFill = Boolean(bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)');
        if (hasUnderline || hasBoxBorder || (hasBgFill && rect.height >= 14)) {
          return { state: 'unfilled', text: '' };
        }
      }
    }

    return null;
  }

  function isLiveUnderlinedBlankSlot(node) {
    const inspected = inspectStoryBlankSlot(node);
    return Boolean(inspected && inspected.state === 'unfilled');
  }

  function extractStoryBlankTemplateFromElement(el, excludeNodes) {
    if (!el) return '';
    let foundBlank = false;
    const parts = [];
    const excludeList = (Array.isArray(excludeNodes) ? excludeNodes : []).filter(Boolean);
    const skipSelector =
      'ul, ol, [role="radiogroup"], [role="group"], [data-test="stories-choice"], [data-test*="stories-choice"], [data-test="challenge-choice"], [data-test="word-bank"], button[data-test*="challenge-tap-token"], button[data-test*="stories-phrase-token"], button[data-test*="stories-match-token"], script, style, svg, img, audio';

    function isExcludedNode(node) {
      for (let i = 0; i < excludeList.length; i++) {
        const ex = excludeList[i];
        if (node === ex || (ex.contains && ex.contains(node))) return true;
      }
      return false;
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const t = String(node.nodeValue || '');
        if (t) parts.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      if (isExcludedNode(node)) return;
      if (node.matches && node.matches(skipSelector)) return;
      if (node.tagName === 'BUTTON' && (isAudioOrIconButton(node) || isFooterControlButton(node))) {
        return;
      }
      if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') {
        const lockedVal =
          (node.disabled || node.readOnly || node.getAttribute('aria-disabled') === 'true') &&
          typeof node.value === 'string'
            ? node.value.trim()
            : '';
        if (lockedVal) {
          parts.push(' ' + lockedVal + ' ');
        } else {
          foundBlank = true;
          parts.push(' ___ ');
        }
        return;
      }
      const slotInfo = inspectStoryBlankSlot(node);
      if (slotInfo) {
        if (slotInfo.state === 'unfilled') {
          foundBlank = true;
          parts.push(' ___ ');
        } else if (slotInfo.text) {
          parts.push(' ' + slotInfo.text + ' ');
        }
        return;
      }
      if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') {
        if (!hasBlankSlotDescendant(node)) return;
      }
      if (isNodeTextVisiblyHidden(node) && !hasBlankSlotDescendant(node)) {
        return;
      }
      const children = node.childNodes;
      for (let i = 0; i < children.length; i++) {
        walk(children[i]);
      }
    }

    walk(el);
    let text = parts
      .join('')
      .replace(/\\u00a0/g, ' ')
      .replace(/_{2,}/g, '___')
      .replace(/\\s+/g, ' ')
      .trim();

    // Konversi pola isian elipsis ("aaa ... bbb ...", "aaa ___ bbb ...", "aaa word1 bbb ...?")
    // tetap berjalan meskipun slot pertama sudah terdeteksi sebagai ___ (kasus campuran slot + ...)
    const spacedEllipsisRe = /(^|[\\s"'«(])(?:\\.{3,}|…|\\.(?:\\s+\\.){2,})(?=\\s|[.,!?;:"'»)]|$)/g;
    if (spacedEllipsisRe.test(text)) {
      text = text.replace(spacedEllipsisRe, '$1 ___ ');
      foundBlank = true;
    } else if (!foundBlank) {
      const ellipsisMatches = text.match(/(?:\\.{3,}|…)/g) || [];
      if (ellipsisMatches.length >= 2) {
        text = text.replace(/(?:\\.{3,}|…)/g, ' ___ ');
        foundBlank = true;
      } else if (ellipsisMatches.length === 1 && /\\S\\s+(?:\\.{3,}|…)\\s+\\S/.test(text)) {
        text = text.replace(/(?:\\.{3,}|…)/g, ' ___ ');
        foundBlank = true;
      }
    }

    text = text
      .replace(/_{2,}/g, '___')
      .replace(/\\s*___\\s*/g, ' ___ ')
      .replace(/\\s+([.,!?;:])/g, '$1')
      .replace(/\\s+/g, ' ')
      .trim();

    if ((foundBlank || /___+/.test(text)) && text.replace(/___+/g, '').replace(/[^a-zA-ZÀ-ÿ]/g, '').length >= 2) {
      return text;
    }
    return '';
  }

  function findActiveStoryScope(root) {
    if (!root) return { storyElements: [], activeEl: null, prevEl: null };
    const storyElements = Array.from(root.querySelectorAll('[data-test="stories-element"]')).filter(
      (el) => isElementVisible(el) && !el.closest('#' + HOST_ID)
    );
    const activeEl = storyElements.length > 0 ? storyElements[storyElements.length - 1] : root;
    const prevEl = storyElements.length >= 2 ? storyElements[storyElements.length - 2] : null;
    return { storyElements, activeEl, prevEl };
  }

  function findStoryQuestionForGroup(root, groupContainer, choiceRows) {
    if (!groupContainer) return { questionText: '', blankTemplate: '', questionEl: null };

    // 1. Baca teks pertanyaan di dalam blok stories-element aktif terlebih dahulu
    const wrapper = groupContainer.closest('[data-test="stories-element"]') || groupContainer;
    const choiceTextSet = new Set(
      choiceRows.map((r) => window.JuniorsHintsDict.normalize(r.text)).filter(Boolean)
    );

    const wrapperClone = wrapper.cloneNode(true);
    wrapperClone
      .querySelectorAll(
        'ul, ol, [role="radiogroup"], [role="group"], [data-test="stories-choice"], [data-test*="stories-choice"], [data-test="challenge-choice"]'
      )
      .forEach((n) => n.remove());
    stripNonTextUiControls(wrapperClone);
    let qText = extractReadableText(wrapperClone);
    if (qText && choiceTextSet.has(window.JuniorsHintsDict.normalize(qText))) {
      qText = '';
    }

    // Jika instruksi eksplisit meminta arti kata ("means '...'" / "significa '...'"),
    // JANGAN pernah menggabungkannya dengan slot rumpang (___) dari elemen lain!
    const qCls = window.JuniorsHintsDict.classifyStoryInstruction(qText);
    if (qCls.kind === 'tap_word_meaning' && qText && qText.length <= 220) {
      return { questionText: qText, blankTemplate: '', questionEl: wrapper };
    }

    const wrapperBlank = extractStoryBlankTemplateFromElement(wrapper, [groupContainer]);
    if (wrapperBlank && !choiceTextSet.has(window.JuniorsHintsDict.normalize(wrapperBlank))) {
      return { questionText: wrapperBlank, blankTemplate: wrapperBlank, questionEl: wrapper };
    }

    if (qText && qText.length >= 4 && qText.length <= 220) {
      return { questionText: qText, blankTemplate: /___+/.test(qText) ? qText : '', questionEl: wrapper };
    }

    // 2. Hanya bila blok aktif adalah wadah pilihan murni tanpa teks pertanyaan,
    //    cek MAKSIMAL 1 elemen saudara langsung di atasnya (bukan 4 blok mundur ke soal lama!)
    let target = wrapper;
    for (let depth = 0; depth < 2 && target && target !== root; depth++) {
      let prev = target.previousElementSibling;
      while (prev && (!isElementVisible(prev) || prev === groupContainer || (prev.contains && prev.contains(groupContainer)))) {
        prev = prev.previousElementSibling;
      }
      if (prev) {
        const prevClone = prev.cloneNode(true);
        stripNonTextUiControls(prevClone);
        const prevText = extractReadableText(prevClone);
        const prevCls = window.JuniorsHintsDict.classifyStoryInstruction(prevText);
        if (prevCls.kind === 'tap_word_meaning' && prevText && prevText.length <= 220) {
          return { questionText: prevText, blankTemplate: '', questionEl: prev };
        }
        const prevBlank = extractStoryBlankTemplateFromElement(prev, [groupContainer]);
        if (prevBlank && !choiceTextSet.has(window.JuniorsHintsDict.normalize(prevBlank))) {
          return { questionText: prevBlank, blankTemplate: prevBlank, questionEl: prev };
        }
        const hasAudioBtn = Boolean(
          prev.querySelector('[data-test*="audio"], [data-test*="speaker"]') ||
          Array.from(prev.querySelectorAll('button')).some((b) => {
            const aria = (b.getAttribute('aria-label') || '').toLowerCase();
            return aria.includes('audio') || aria.includes('speak') || aria.includes('listen') || Boolean(b.querySelector('svg'));
          })
        );
        if (
          !hasAudioBtn &&
          prevText &&
          prevText.length >= 4 &&
          prevText.length <= 220 &&
          !choiceTextSet.has(window.JuniorsHintsDict.normalize(prevText))
        ) {
          return { questionText: prevText, blankTemplate: '', questionEl: prev };
        }
      }
      target = target.parentElement;
    }

    // 3. Jika wadah pilihan berada di luar [data-test="stories-element"] (tata letak asli /lesson Story),
    //    ambil instruksi/kalimat rumpang dari blok [data-test="stories-element"] terakhir di atasnya.
    if (!groupContainer.closest('[data-test="stories-element"]')) {
      const trailingScope = findActiveStoryScope(root);
      const anchorEl = trailingScope && trailingScope.activeEl && trailingScope.activeEl !== root
        ? trailingScope.activeEl
        : null;
      if (anchorEl && anchorEl !== groupContainer && !groupContainer.contains(anchorEl)) {
        const anchorBlank = extractStoryBlankTemplateFromElement(anchorEl, [groupContainer]);
        const anchorClone = anchorEl.cloneNode(true);
        stripNonTextUiControls(anchorClone);
        const anchorText = extractReadableText(anchorClone);
        const anchorCls = window.JuniorsHintsDict.classifyStoryInstruction(anchorText);
        if (anchorCls.kind === 'tap_word_meaning' && anchorText && anchorText.length <= 220) {
          return { questionText: anchorText, blankTemplate: '', questionEl: anchorEl };
        }
        if (anchorBlank && !choiceTextSet.has(window.JuniorsHintsDict.normalize(anchorBlank))) {
          return { questionText: anchorBlank, blankTemplate: anchorBlank, questionEl: anchorEl };
        }
        if (
          anchorText &&
          anchorText.length >= 4 &&
          anchorText.length <= 220 &&
          !choiceTextSet.has(window.JuniorsHintsDict.normalize(anchorText))
        ) {
          return { questionText: anchorText, blankTemplate: /___+/.test(anchorText) ? anchorText : '', questionEl: anchorEl };
        }
      }
    }

    return { questionText: '', blankTemplate: '', questionEl: null };
  }

  function hasFollowingDialogueElement(root, groupContainer) {
    if (!root || !groupContainer || typeof Node === 'undefined') return false;
    const storyEls = Array.from(root.querySelectorAll('[data-test="stories-element"]')).filter(
      isElementVisible
    );
    for (const el of storyEls) {
      if (el === groupContainer || el.contains(groupContainer) || groupContainer.contains(el)) {
        continue;
      }
      const pos = groupContainer.compareDocumentPosition(el);
      if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
        const txt = cleanStoryDialogueElement(el);
        if (txt && txt.length >= 4) {
          return true;
        }
      }
    }
    return false;
  }

  function findActiveStoryChoiceGroup(root, scopeEl) {
    if (!root) return null;
    // Kunci pencarian ketat ke blok stories-element paling bawah (scopeEl) agar soal lama tidak pernah bocor!
    const searchRoot = scopeEl || root;

    // 1. Kontrol pilihan eksplisit (data-test, ARIA role, atau input checkbox/radio)
    const explicitSelector = [
      '[data-test="stories-choice"]',
      '[data-test*="stories-choice"]',
      '[data-test="challenge-choice"]',
      '[role="radio"]',
      '[role="checkbox"]',
      'input[type="radio"]',
      'input[type="checkbox"]',
    ].join(', ');

    const rawExplicit = Array.from(searchRoot.querySelectorAll(explicitSelector)).filter((el) => {
      if (el.closest('#' + HOST_ID)) return false;
      if (!isElementVisible(el)) return false;
      if (isButtonDisabled(el)) return false;
      if (isFooterControlButton(el)) return false;
      return true;
    });

    const candidateGroups = [];

    if (rawExplicit.length >= 2) {
      const byParent = new Map();
      for (const ctrl of rawExplicit) {
        const listParent =
          ctrl.closest('ul, ol, [role="radiogroup"], [role="group"], [data-test="stories-element"]') ||
          (ctrl.parentElement && ctrl.parentElement.parentElement) ||
          ctrl.parentElement;
        if (!listParent) continue;
        if (!byParent.has(listParent)) byParent.set(listParent, []);
        byParent.get(listParent).push(ctrl);
      }
      for (const [container, ctrls] of byParent.entries()) {
        if (ctrls.length >= 2) {
          candidateGroups.push({ container, controls: ctrls, isExplicit: true });
        }
      }
    }

    // 2. Fallback struktural 1: daftar vertikal berisi kotak centang kosong (<= 56px) + teks opsi
    if (candidateGroups.length === 0) {
      const lists = Array.from(searchRoot.querySelectorAll('ul, ol, [role="list"], div')).filter((el) => {
        if (el.closest('#' + HOST_ID) || el.closest('header') || el.closest('footer') || el.closest('nav')) {
          return false;
        }
        if (!isElementVisible(el)) return false;
        const children = Array.from(el.children).filter(isElementVisible);
        return children.length >= 2 && children.length <= 5;
      });

      for (const listEl of lists) {
        const rows = Array.from(listEl.children).filter(isElementVisible);
        const matchedControls = [];
        let hasSquareCheck = false;
        for (const row of rows) {
          if (row.querySelector('[data-test*="audio"], [data-test*="speaker"], audio, img, canvas')) {
            break;
          }
          const btns = Array.from(row.querySelectorAll('button')).filter(
            (b) => isElementVisible(b) && !isButtonDisabled(b) && !isFooterControlButton(b)
          );
          if (btns.length === 0) break;
          const squareCheckBtn = btns.find((b) => {
            const r = b.getBoundingClientRect ? b.getBoundingClientRect() : null;
            const isSmallSquare = r && r.width >= 14 && r.width <= 56 && r.height >= 14 && r.height <= 56;
            const aria = (b.getAttribute('aria-label') || '').toLowerCase();
            if (aria.includes('audio') || aria.includes('speak') || aria.includes('listen')) return false;
            const clone = b.cloneNode(true);
            clone.querySelectorAll('svg, [aria-hidden="true"]').forEach((n) => n.remove());
            const txt = (clone.textContent || '').trim();
            return isSmallSquare && txt.length === 0 && !b.querySelector('svg');
          });
          if (squareCheckBtn) hasSquareCheck = true;
          const ctrl = squareCheckBtn || (btns.length === 1 && !isAudioOrIconButton(btns[0]) ? btns[0] : null);
          if (!ctrl) break;
          matchedControls.push(ctrl);
        }
        if (matchedControls.length === rows.length && matchedControls.length >= 2) {
          // Hanya klaim sebagai daftar pilihan bila berupa checkbox kotak atau baris multi-kata (bukan chip susun kata!)
          const previewTexts = matchedControls.map((c) => extractStoryOptionText(c, matchedControls)).filter(Boolean);
          const qPreview = extractStoryQuestionText(searchRoot);
          const looksLikeArrange =
            !hasSquareCheck &&
            window.JuniorsHintsDict.shouldTreatTokensAsArrange({
              instruction: qPreview,
              hasBlankTemplate: Boolean(extractStoryBlankTemplateFromElement(searchRoot, [listEl])),
              tokenTexts: previewTexts,
              hasQuotedWord: Boolean(window.JuniorsHintsDict.extractQuotedPromptFromInstruction(qPreview)),
              isExplicitRadioGroup: false,
            });
          if (!looksLikeArrange) {
            candidateGroups.push({ container: listEl, controls: matchedControls, isExplicit: hasSquareCheck });
          }
        }
      }
    }

    // Pilih grup TERAKHIR yang valid di blok aktif & tidak diikuti dialog baru di bawahnya
    for (let i = candidateGroups.length - 1; i >= 0; i--) {
      const grp = candidateGroups[i];
      const rows = [];
      for (const ctrl of grp.controls) {
        const text = extractStoryOptionText(ctrl, grp.controls);
        if (text) {
          rows.push({ ctrl, rowEl: findRowContainerForChoice(ctrl, grp.controls), text });
        }
      }
      if (rows.length < 2) continue;
      const sharedContainer = findSharedListContainer(rows.map((r) => r.rowEl)) || grp.container;
      if (hasFollowingDialogueElement(root, sharedContainer)) {
        continue;
      }
      const { questionText, blankTemplate, questionEl } = findStoryQuestionForGroup(
        root,
        sharedContainer,
        rows
      );
      return {
        container: sharedContainer,
        questionEl,
        questionText: questionText || blankTemplate || 'Pilih jawaban yang tepat sesuai cerita',
        blankTemplate: blankTemplate || '',
        choices: rows.map((r) => r.text).slice(0, 10),
        rows,
        isExplicit: Boolean(grp.isExplicit),
      };
    }

    return null;
  }

  function hasActiveInteractiveControls(el) {
    if (!el || !el.querySelectorAll) return false;
    const ctrls = Array.from(
      el.querySelectorAll(
        '[data-test="stories-choice"], [data-test*="stories-choice"], [data-test="challenge-choice"], [role="checkbox"], [role="radio"], button[data-test*="challenge-tap-token"], button[data-test*="stories-phrase-token"], button[data-test*="stories-match-token"], input[type="text"], input:not([type]), textarea'
      )
    );
    return ctrls.some((c) => isElementVisible(c) && !isButtonDisabled(c));
  }

  function extractStoryContextLines(root, stopBeforeEl, excludeEls, questionTextToSkip) {
    const excludeList = (Array.isArray(excludeEls) ? excludeEls : []).filter(Boolean);
    const normQuestion = questionTextToSkip ? window.JuniorsHintsDict.normalize(questionTextToSkip) : '';

    function isExcludedOrAfterStop(el) {
      if (!el) return true;
      if (el.closest('#' + HOST_ID)) return true;
      for (const ex of excludeList) {
        if (el === ex || el.contains(ex) || ex.contains(el)) return true;
      }
      if (stopBeforeEl && typeof Node !== 'undefined') {
        if (el === stopBeforeEl || el.contains(stopBeforeEl) || stopBeforeEl.contains(el)) return true;
        const pos = stopBeforeEl.compareDocumentPosition(el);
        if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return true;
      }
      return false;
    }

    const lines = [];
    let lastElementNode = null;
    const storyElements = Array.from(root.querySelectorAll('[data-test="stories-element"]'));
    for (const el of storyElements) {
      if (isExcludedOrAfterStop(el)) continue;
      if (!isElementVisible(el)) continue;
      if (hasActiveInteractiveControls(el)) continue;
      const line = cleanStoryDialogueElement(el);
      if (!line) continue;
      if (normQuestion && window.JuniorsHintsDict.normalize(line) === normQuestion) continue;
      lastElementNode = el;
      if (lines[lines.length - 1] !== line) {
        lines.push(line);
      }
    }

    // Fallback 1 / Pelengkap progresif: [data-test="stories-phrase"]
    const phraseEls = Array.from(root.querySelectorAll('[data-test="stories-phrase"]'));
    for (const p of phraseEls) {
      if (isExcludedOrAfterStop(p)) continue;
      if (!isElementVisible(p)) continue;
      if (lastElementNode && typeof Node !== 'undefined') {
        if (lastElementNode.contains(p)) continue;
        const pos = lastElementNode.compareDocumentPosition(p);
        if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) === 0 && lines.length > 0) continue;
      }
      const c = p.cloneNode(true);
      stripNonTextUiControls(c);
      const txt = extractReadableText(c);
      if (!txt) continue;
      if (normQuestion && window.JuniorsHintsDict.normalize(txt) === normQuestion) continue;
      if (lines[lines.length - 1] !== txt) {
        lines.push(txt);
      }
    }

    // Fallback 2: gelembung dialog yang memuat tombol audio/speaker (tanpa data-test)
    if (lines.length === 0) {
      const audioBtns = Array.from(root.querySelectorAll('button')).filter((b) => {
        if (isExcludedOrAfterStop(b) || !isElementVisible(b) || isFooterControlButton(b)) return false;
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        const dt = (b.getAttribute('data-test') || '').toLowerCase();
        return (
          dt.includes('audio') ||
          dt.includes('speaker') ||
          aria.includes('audio') ||
          aria.includes('speak') ||
          aria.includes('listen') ||
          (Boolean(b.querySelector('svg')) && isAudioOrIconButton(b))
        );
      });
      const seenBubbles = new Set();
      for (const btn of audioBtns) {
        let bubble = btn.parentElement;
        for (let d = 0; d < 3 && bubble && bubble !== root; d++) {
          const clone = bubble.cloneNode(true);
          stripNonTextUiControls(clone);
          const txt = extractReadableText(clone);
          if (txt && txt.length >= 3 && txt.length <= 320) {
            break;
          }
          bubble = bubble.parentElement;
        }
        if (!bubble || seenBubbles.has(bubble) || isExcludedOrAfterStop(bubble)) continue;
        seenBubbles.add(bubble);
        const line = cleanStoryDialogueElement(bubble);
        if (!line) continue;
        if (normQuestion && window.JuniorsHintsDict.normalize(line) === normQuestion) continue;
        if (lines[lines.length - 1] !== line) {
          lines.push(line);
        }
      }
    }

    return lines.slice(-36);
  }

  function getStoryTapTokenButtons(container) {
    if (!container) return [];
    const raw = Array.from(
      container.querySelectorAll(
        'button[data-test*="challenge-tap-token"], [data-test="word-bank"] button, button[data-test*="stories-phrase-token"], button[data-test*="stories-match-token"]'
      )
    );
    const seen = new Set();
    const out = [];
    for (const btn of raw) {
      if (seen.has(btn)) continue;
      seen.add(btn);
      if (btn.closest('[data-test="challenge-choice"], [data-test*="stories-choice"], [data-test*="blank"], [data-test*="stories-blank"]')) continue;
      if (!isElementVisible(btn) || isButtonDisabled(btn) || isFooterControlButton(btn)) continue;
      const parentBtn = btn.parentElement && btn.parentElement.closest('button[data-test*="challenge-tap-token"]');
      if (parentBtn) continue;
      const label = extractTapTokenText(btn);
      if (!label) continue;
      out.push({ el: btn, text: label, explicitToken: true });
    }
    return out;
  }

  function getStoryInteractiveChipButtons(container) {
    if (!container) return [];
    const explicit = getStoryTapTokenButtons(container);
    if (explicit.length >= 2) return explicit;

    // Fallback khusus blok Story aktif: cari tray tombol kata aktif tanpa data-test tap-token
    // (mis. tombol susun kata ["pagine", "Sono", "solo", "quaranta"] atau tombol pilih kata dalam blok aktif)
    const trays = Array.from(container.querySelectorAll('div, ul, ol, section')).filter((el) => {
      if (
        el.closest('#' + HOST_ID) ||
        el.closest('header') ||
        el.closest('footer') ||
        el.closest('nav') ||
        el.closest('[data-test="stories-phrase"]')
      ) {
        return false;
      }
      if (!isElementVisible(el)) return false;
      const kids = Array.from(el.children).filter(isElementVisible);
      if (kids.length < 2 || kids.length > 14) return false;
      let enabledChipCount = 0;
      const allValid = kids.every((k) => {
        const btn =
          k.tagName === 'BUTTON'
            ? k
            : k.children.length === 1 && k.firstElementChild && k.firstElementChild.tagName === 'BUTTON'
            ? k.firstElementChild
            : null;
        if (!btn || isAudioOrIconButton(btn) || isFooterControlButton(btn)) {
          return false;
        }
        const dt = (btn.getAttribute('data-test') || '').toLowerCase();
        if (dt.includes('hint-token')) return false;
        const txt = window.JuniorsHintsDict.cleanChoiceText(extractReadableText(btn));
        if (txt.length < 1 || txt.length > 120) return false;
        if (!isButtonDisabled(btn)) enabledChipCount += 1;
        return true;
      });
      return allValid && enabledChipCount >= 1;
    });

    if (trays.length > 0) {
      const targetTray = trays[trays.length - 1];
      const kids = Array.from(targetTray.children).filter(isElementVisible);
      const out = [];
      for (const k of kids) {
        const btn = k.tagName === 'BUTTON' ? k : k.firstElementChild;
        if (!btn || isButtonDisabled(btn)) continue;
        const label = extractTapTokenText(btn) || window.JuniorsHintsDict.cleanChoiceText(extractReadableText(btn));
        if (label) out.push({ el: btn, text: label, explicitToken: false });
      }
      if (out.length >= 1) return out;
    }

    return explicit;
  }

  function extractStoryQuestionText(container) {
    if (!container) return '';
    const explicit =
      container.querySelector(
        '[data-test*="stories-prompt"], [data-test*="challenge-header"], h1, h2, h3'
      );
    if (explicit && !explicit.closest('button')) {
      const c = explicit.cloneNode(true);
      stripNonTextUiControls(c);
      const t = extractReadableText(c);
      if (t) return t;
    }
    const clone = container.cloneNode(true);
    clone
      .querySelectorAll(
        '[data-test="stories-choice"], [data-test*="stories-choice"], [data-test="challenge-choice"], [data-test="word-bank"], button[data-test*="challenge-tap-token"], button[data-test*="stories-phrase-token"], button[data-test*="stories-match-token"], ul, ol'
      )
      .forEach((n) => n.remove());
    stripNonTextUiControls(clone);
    return extractReadableText(clone);
  }

  function detectStoryMode() {
    if (!isStoryPage()) return null;
    const root =
      document.querySelector('[data-test="stories-player"]') ||
      document.querySelector('main') ||
      document.body;
    if (!root) return null;

    const { storyElements, activeEl, prevEl } = findActiveStoryScope(root);
    if (!activeEl) return null;

    // 0. Jeda otomatis bila halaman Story berasal dari kursus selain pasangan EN <-> IT
    const storyLangAttrs = Array.from(root.querySelectorAll('[lang]'))
      .filter((el) => el !== document.documentElement && !el.closest('#' + HOST_ID))
      .map((el) => el.getAttribute('lang') || '')
      .filter(Boolean)
      .slice(0, 12);
    const storySampleText = (activeEl.textContent || '').slice(0, 400);
    const storyUnsupported = window.JuniorsHintsDict.detectUnsupportedCourse({
      langAttrs: storyLangAttrs,
      instruction: storySampleText,
      samples: [storySampleText],
      pathname: typeof window !== 'undefined' && window.location ? window.location.pathname : '',
    });
    if (storyUnsupported && storyUnsupported.unsupported) {
      return {
        type: 'unsupported_course',
        typeLabel: 'Kursus Belum Didukung',
        unsupportedLanguage: storyUnsupported.languageName || 'Bahasa Lain',
        detectedLangCode: storyUnsupported.langCode || '',
        promptText: '',
        resolvedDirection: 'en-it',
        isTextInput: false,
        answer: '',
        exact: true,
        source: 'Dijeda Otomatis',
      };
    }

    const activeText = (activeEl.textContent || '').toLowerCase();
    const storyContinueState = getStoryContinueState();
    const isTrailingActiveNode = (node) =>
      Boolean(node) &&
      (activeEl.contains(node) || !hasFollowingDialogueElement(root, node));

    let activeChipTokens = getStoryInteractiveChipButtons(activeEl);
    let chipTokensFromOuter = false;
    if (activeChipTokens.length < 2) {
      const outerTokens = getStoryInteractiveChipButtons(root).filter((item) =>
        isTrailingActiveNode(item.el)
      );
      if (outerTokens.length >= 2) {
        activeChipTokens = outerTokens;
        chipTokensFromOuter = true;
      }
    }

    // 1. Mode Story — Penutup Pasangkan Kata (Match Pairs) pada blok aktif atau wadah terpisah di bawahnya
    const rootHeaderNode = root.querySelector('h1, h2, [data-test*="challenge-header"], [data-test*="stories-prompt"]');
    const outerHeaderText = rootHeaderNode ? (rootHeaderNode.textContent || '').toLowerCase() : '';
    const looksLikeMatchHeader =
      window.JuniorsHintsDict.classifyStoryInstruction(activeText).kind === 'match_pairs' ||
      window.JuniorsHintsDict.classifyStoryInstruction(outerHeaderText).kind === 'match_pairs' ||
      Boolean(activeEl.querySelector('[data-test*="match"]')) ||
      activeChipTokens.some((item) =>
        String(item.el.getAttribute('data-test') || '').toLowerCase().includes('match')
      );

    if (activeChipTokens.length >= 4 && looksLikeMatchHeader) {
      const rects = activeChipTokens.map((item) => {
        const r = item.el.getBoundingClientRect ? item.el.getBoundingClientRect() : null;
        return { text: item.text, left: r ? r.left : 0, top: r ? r.top : 0, width: r ? r.width : 0 };
      });
      const validRects = rects.filter((r) => r.width > 0);
      let left = [];
      let right = [];
      if (validRects.length === rects.length) {
        const xs = validRects.map((r) => r.left);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        if (maxX - minX > 60) {
          const midX = (minX + maxX) / 2;
          left = validRects.filter((r) => r.left <= midX).sort((a, b) => a.top - b.top).map((r) => r.text);
          right = validRects.filter((r) => r.left > midX).sort((a, b) => a.top - b.top).map((r) => r.text);
        }
      }
      if (left.length === 0 || right.length === 0) {
        const half = Math.floor(activeChipTokens.length / 2);
        left = activeChipTokens.slice(0, half).map((b) => b.text);
        right = activeChipTokens.slice(half).map((b) => b.text);
      }

      const resolvedDirection = resolveEffectiveDirection({
        prompt: left.join(' '),
        instruction: activeText || outerHeaderText,
        choices: right,
      });
      const localPairs = window.JuniorsHintsDict.matchPairsLocally(
        left,
        right,
        resolvedDirection,
        state.customEntries,
        state.learnedEntries
      );
      return {
        type: 'match_pairs',
        storySubtype: 'match_pairs',
        storyElementCount: storyElements.length,
        typeLabel: 'Mode Story · Pasangkan Kata',
        promptText: 'Cocokkan pasangan kata Story',
        resolvedDirection,
        isTextInput: false,
        leftColumn: left,
        rightColumn: right,
        matchedPairs: localPairs.pairs,
        answer: localPairs.pairs.map((p) => p.left + ' -> ' + p.right).join('\\n'),
        note: localPairs.allMatched
          ? 'Cocokkan setiap kata kolom kiri dengan pasangannya di kolom kanan.'
          : 'Mencocokkan pasangan kata penutup Mode Story otomatis...',
        exact: localPairs.allMatched,
        source: localPairs.allMatched ? 'Kamus Lokal · Story' : 'Mode Story · Pasangkan',
      };
    }

    // 2. Mode Story — Lengkapi Kalimat dengan Input Teks (cek di dalam blok aktif, lalu wadah trailing di luar stories-element!)
    const filterActiveTextInputs = (scopeNode) =>
      Array.from(scopeNode.querySelectorAll('input[type="text"], input:not([type]), textarea')).filter((inp) => {
        if (inp.closest('#' + HOST_ID) || inp.closest('#' + PORTAL_ID)) return false;
        if (!isElementVisible(inp) || isButtonDisabled(inp) || inp.readOnly) return false;
        const t = (inp.getAttribute('type') || 'text').toLowerCase();
        return inp.tagName === 'TEXTAREA' || t === 'text' || t === 'search' || t === '';
      });

    let activeStoryInputs = filterActiveTextInputs(activeEl);
    if (activeStoryInputs.length === 0) {
      activeStoryInputs = filterActiveTextInputs(root).filter((inp) => isTrailingActiveNode(inp));
    }
    // Jika blok aktif punya >= 3 chip kata (mis. susun kata 4 kepingan [Vik,] [la] [gente] [se ne va]) dan input hanya ada di luar blok aktif,
    // jangan biarkan input di luar blok membajak soal susun kata menjadi isian 1 kata!
    if (
      activeStoryInputs.length > 0 &&
      activeChipTokens.length >= 3 &&
      activeStoryInputs.every((inp) => !activeEl.contains(inp))
    ) {
      activeStoryInputs = [];
    }

    if (activeStoryInputs.length > 0) {
      const inputContainer =
        activeStoryInputs[0].closest('[data-test="stories-element"]') ||
        activeStoryInputs[0].closest('[data-test*="stories"], section, form') ||
        activeStoryInputs[0].parentElement ||
        activeEl;
      const blankTemplate =
        extractStoryBlankTemplateFromElement(inputContainer) ||
        extractStoryBlankTemplateFromElement(activeEl) ||
        extractBlankTemplate(inputContainer, null, null) ||
        extractBlankTemplate(activeEl, null, null) ||
        (prevEl ? extractStoryBlankTemplateFromElement(prevEl) : '');
      const blankCount = window.JuniorsHintsDict.countTemplateBlanks(blankTemplate);
      const questionText = extractStoryQuestionText(inputContainer) || extractStoryQuestionText(activeEl);
      const storyContext = extractStoryContextLines(
        root,
        inputContainer !== activeEl ? activeEl : activeEl,
        [activeEl, inputContainer],
        questionText
      );
      const promptText = blankTemplate || questionText || 'Lengkapi kalimat Mode Story';
      const contextSample = storyContext.slice(-4).join(' ');
      const resolvedDirection = resolveEffectiveDirection({
        prompt: blankTemplate || contextSample || promptText,
        instruction: questionText,
      });

      return {
        type: 'fill_blank',
        storySubtype: 'fill_blank_input',
        storyElementCount: storyElements.length,
        typeLabel:
          blankCount >= 2
            ? 'Mode Story · Lengkapi Kalimat (' + blankCount + ' Isian)'
            : 'Mode Story · Lengkapi Kalimat',
        promptText,
        blankTemplate: blankTemplate || undefined,
        storyContext,
        storyContextHint: blankTemplate
          ? 'Lengkapi: ' + blankTemplate
          : questionText
          ? 'Soal: ' + questionText
          : undefined,
        resolvedDirection,
        isTextInput: true,
        answer: '',
        note:
          blankCount >= 2
            ? 'Menyusun ' + blankCount + ' bagian isian yang tepat untuk melengkapi kalimat Mode Story...'
            : 'Menyusun kata yang tepat untuk melengkapi kalimat Mode Story...',
        exact: false,
        source: 'Mode Story · Isian',
      };
    }

    // 3. Mode Story — Grup Pilihan Eksplisit (cek di dalam blok aktif dulu, lalu wadah trailing di luar stories-element!)
    const activeChoiceGroup =
      findActiveStoryChoiceGroup(root, activeEl) ||
      findActiveStoryChoiceGroup(root, root);
    if (activeChoiceGroup && activeChoiceGroup.choices.length >= 2) {
      const { questionText, blankTemplate, questionEl, choices, container } = activeChoiceGroup;
      const questionCls = window.JuniorsHintsDict.classifyStoryInstruction(questionText);
      const stopBefore = questionEl || container;
      const storyContext = extractStoryContextLines(
        root,
        stopBefore,
        [container, questionEl],
        questionText
      );

      // Hanya cari blankTemplate di 1 blok sebelumnya (prevEl) JIKA soal bukan tap_word_meaning & bukan comprehension!
      let prevBlockBlank = '';
      if (
        !blankTemplate &&
        !/___+/.test(questionText) &&
        questionCls.kind !== 'tap_word_meaning' &&
        questionCls.kind !== 'comprehension' &&
        prevEl &&
        prevEl !== activeEl
      ) {
        prevBlockBlank = extractStoryBlankTemplateFromElement(prevEl, [container]);
      }

      const effectiveBlank =
        questionCls.kind === 'tap_word_meaning'
          ? ''
          : blankTemplate || (/___+/.test(questionText) ? questionText : '') || prevBlockBlank;
      const quoted = questionCls.quoted || window.JuniorsHintsDict.extractQuotedPromptFromInstruction(questionText);
      const contextSample = storyContext.slice(-4).join(' ');
      const resolvedDirection = resolveEffectiveDirection({
        prompt: quoted || effectiveBlank || contextSample || questionText,
        instruction: questionText,
        choices,
      });

      // Sub-kasus 3a: "Tap the option that means ..." / "Seleziona l'opzione che significa ..."
      if (questionCls.kind === 'tap_word_meaning' && quoted) {
        const localChoice = window.JuniorsHintsDict.matchChoiceLocally(
          quoted,
          resolvedDirection,
          choices,
          state.customEntries,
          state.learnedEntries
        );
        if (localChoice) {
          return {
            type: 'multiple_choice',
            storySubtype: 'tap_word_meaning',
            storyElementCount: storyElements.length,
            typeLabel: 'Mode Story · Pilih Kata',
            promptText: quoted,
            storyContext,
            storyContextHint: 'Soal: ' + questionText,
            resolvedDirection,
            isTextInput: false,
            answer: localChoice.text,
            choiceIndex: localChoice.index,
            note:
              'Cocok dengan Opsi ' +
              (localChoice.index + 1) +
              (localChoice.note ? ' — ' + localChoice.note : '.'),
            exact: true,
            source: (localChoice.source || 'Kamus Lokal') + ' · Story',
            choices,
          };
        }
        return {
          type: 'multiple_choice',
          storySubtype: 'tap_word_meaning',
          storyElementCount: storyElements.length,
          typeLabel: 'Mode Story · Pilih Kata',
          promptText: quoted,
          storyContext,
          storyContextHint: 'Soal: ' + questionText,
          resolvedDirection,
          isTextInput: false,
          answer: '',
          choiceIndex: undefined,
          note: 'Mencari pilihan yang tepat untuk arti "' + quoted + '"...',
          exact: false,
          source: 'Mode Story · Pilih Kata',
          choices: choices.slice(0, 10),
        };
      }

      // Sub-kasus 3b: Pertanyaan pemahaman / benar-salah berdasarkan konteks dialog
      if (!effectiveBlank) {
        const localStoryMatch = window.JuniorsHintsDict.scoreStoryChoiceAgainstContext(
          questionText,
          choices,
          storyContext
        );
        if (localStoryMatch && localStoryMatch.score >= 35) {
          return {
            type: 'story_mode',
            storySubtype: 'comprehension',
            storyElementCount: storyElements.length,
            typeLabel: 'Mode Story · Pemahaman',
            promptText: questionText,
            storyContext,
            storyContextHint: 'Pertanyaan: ' + questionText,
            resolvedDirection,
            isTextInput: false,
            answer: localStoryMatch.text,
            choiceIndex: localStoryMatch.index,
            note: 'Cocok dengan Opsi ' + (localStoryMatch.index + 1) + ' berdasarkan konteks dialog cerita.',
            exact: true,
            source: 'Konteks Story',
            choices,
          };
        }
      }

      const blankCount = window.JuniorsHintsDict.countTemplateBlanks(effectiveBlank);
      return {
        type: 'story_mode',
        storySubtype: effectiveBlank ? 'fill_blank_choice' : 'comprehension',
        storyElementCount: storyElements.length,
        typeLabel: effectiveBlank
          ? blankCount >= 2
            ? 'Mode Story · Lengkapi Kalimat (' + blankCount + ' Isian)'
            : 'Mode Story · Lengkapi Kalimat'
          : 'Mode Story · Pemahaman',
        promptText: effectiveBlank || questionText,
        blankTemplate: effectiveBlank || undefined,
        storyContext,
        storyContextHint: effectiveBlank
          ? 'Lengkapi: ' + effectiveBlank
          : 'Pertanyaan: ' + questionText,
        resolvedDirection,
        isTextInput: false,
        answer: '',
        choiceIndex: undefined,
        note: effectiveBlank
          ? blankCount >= 2
            ? 'Mencari ' + blankCount + ' bagian isian yang tepat untuk melengkapi kalimat Mode Story...'
            : 'Mencari pilihan kata yang tepat untuk melengkapi kalimat Mode Story...'
          : 'Membaca konteks dialog Mode Story untuk menentukan jawaban terbaik...',
        exact: false,
        source: effectiveBlank ? 'Mode Story · Lengkapi' : 'Mode Story',
        choices: choices.slice(0, 10),
      };
    }

    // 4. Mode Story — Susun Kata (Arrange), Pilih Kata Inline, atau Lengkapi Kalimat Token di blok aktif / wadah trailing
    if (
      activeChipTokens.length >= 2 &&
      (!chipTokensFromOuter || storyContinueState === 'disabled' || activeChipTokens.some((b) => b.explicitToken))
    ) {
      const tokenExcludeNodes = activeChipTokens.map((b) => b.el);
      const tokenHostContainer =
        chipTokensFromOuter && activeChipTokens[0] && activeChipTokens[0].el
          ? activeChipTokens[0].el.closest('[data-test*="challenge"], [data-test*="stories"], section') ||
            activeChipTokens[0].el.parentElement
          : activeEl;
      const questionText =
        extractStoryQuestionText(activeEl) ||
        (tokenHostContainer && tokenHostContainer !== activeEl
          ? extractStoryQuestionText(tokenHostContainer)
          : '');
      const questionCls = window.JuniorsHintsDict.classifyStoryInstruction(questionText);
      const dedupeChoices = (arr) => {
        const seen = new Set();
        const out = [];
        for (const item of arr) {
          const k = window.JuniorsHintsDict.normalize(item);
          if (!k || seen.has(k)) continue;
          seen.add(k);
          out.push(item);
        }
        return out;
      };

      // Sub-kasus 4a: "Tap the option that means ..." / "Seleziona l'opzione che significa ..."
      // JANGAN pernah menarik blankTemplate dari blok dialog sebelumnya!
      if (questionCls.kind === 'tap_word_meaning' && questionCls.quoted) {
        const inlineChoices = dedupeChoices(activeChipTokens.map((b) => b.text)).slice(0, 8);
        const storyContext = extractStoryContextLines(root, activeEl, [activeEl, tokenHostContainer], questionText);
        const resolvedDirection = resolveEffectiveDirection({
          prompt: questionCls.quoted,
          instruction: questionText,
          choices: inlineChoices,
        });
        const localChoice = window.JuniorsHintsDict.matchChoiceLocally(
          questionCls.quoted,
          resolvedDirection,
          inlineChoices,
          state.customEntries,
          state.learnedEntries
        );
        if (localChoice) {
          return {
            type: 'multiple_choice',
            storySubtype: 'inline_tap_word',
            storyElementCount: storyElements.length,
            typeLabel: 'Mode Story · Pilih Kata',
            promptText: questionCls.quoted,
            storyContext,
            storyContextHint: 'Soal: ' + questionText,
            resolvedDirection,
            isTextInput: false,
            answer: localChoice.text,
            choiceIndex: localChoice.index,
            note: 'Cocok dengan Opsi ' + (localChoice.index + 1) + ' untuk kata "' + questionCls.quoted + '".',
            exact: true,
            source: (localChoice.source || 'Kamus Lokal') + ' · Story',
            choices: inlineChoices,
          };
        }
        return {
          type: 'multiple_choice',
          storySubtype: 'inline_tap_word',
          storyElementCount: storyElements.length,
          typeLabel: 'Mode Story · Pilih Kata',
          promptText: questionCls.quoted,
          storyContext,
          storyContextHint: 'Soal: ' + questionText,
          resolvedDirection,
          isTextInput: false,
          answer: '',
          choiceIndex: undefined,
          note: 'Mencocokkan kata "' + questionCls.quoted + '" dengan tombol dialog di layar...',
          exact: false,
          source: 'Mode Story · Pilih Kata',
          choices: inlineChoices,
        };
      }

      // Cari blankTemplate di wadah token, blok aktif, atau 1 blok prevEl jika instruksi mengarah ke lengkapi kalimat
      let blankTemplate =
        (tokenHostContainer && tokenHostContainer !== activeEl
          ? extractStoryBlankTemplateFromElement(tokenHostContainer, tokenExcludeNodes)
          : '') ||
        extractStoryBlankTemplateFromElement(activeEl, tokenExcludeNodes);
      let blankSourceEl = blankTemplate ? activeEl : null;
      if (
        !blankTemplate &&
        questionCls.kind !== 'arrange_words' &&
        (!questionText || questionCls.kind === 'fill_blank') &&
        prevEl &&
        prevEl !== activeEl
      ) {
        const prevBlank = extractStoryBlankTemplateFromElement(prevEl, tokenExcludeNodes);
        if (prevBlank) {
          blankTemplate = prevBlank;
          blankSourceEl = prevEl;
        }
      }

      const blankFixedWordCount = blankTemplate
        ? blankTemplate
            .replace(/___+/g, ' ')
            .replace(/^[^:]{1,24}:\\s*/, '')
            .replace(/[^a-zA-ZÀ-ÿ0-9\\s]/g, ' ')
            .trim()
            .split(/\\s+/)
            .filter(Boolean).length
        : 0;
      const hasRealClozeTemplate = Boolean(blankTemplate) && blankFixedWordCount >= 2;

      const storyContext = extractStoryContextLines(
        root,
        blankSourceEl || activeEl,
        [activeEl, blankSourceEl, tokenHostContainer],
        questionText
      );
      const rawTokenTexts = activeChipTokens.map((b) => b.text);
      const treatAsArrange = window.JuniorsHintsDict.shouldTreatTokensAsArrange({
        instruction: questionText,
        hasBlankTemplate: Boolean(blankTemplate),
        blankFixedWordCount,
        tokenTexts: rawTokenTexts,
        hasQuotedWord: Boolean(questionCls.quoted),
        isExplicitRadioGroup: false,
      });

      // Sub-kasus 4b: Lengkapi Kalimat dengan pilihan kata/token (HANYA jika benar-benar cloze dengan >= 2 kata tetap, bukan slot susun kalimat kosong!)
      if (
        (hasRealClozeTemplate || (questionCls.kind === 'fill_blank' && !treatAsArrange)) &&
        activeChipTokens.length <= 10 &&
        !treatAsArrange
      ) {
        const inlineChoices = dedupeChoices(rawTokenTexts).slice(0, 10);
        const blankCount = hasRealClozeTemplate ? window.JuniorsHintsDict.countTemplateBlanks(blankTemplate) : 1;
        const promptForBlank = (hasRealClozeTemplate ? blankTemplate : '') || questionText || 'Completa la frase';
        const resolvedDirection = resolveEffectiveDirection({
          prompt: (hasRealClozeTemplate ? blankTemplate : '') || storyContext.slice(-3).join(' ') || promptForBlank,
          instruction: questionText,
          choices: inlineChoices,
        });
        return {
          type: 'story_mode',
          storySubtype: 'fill_blank_tokens',
          storyElementCount: storyElements.length,
          typeLabel:
            blankCount >= 2
              ? 'Mode Story · Lengkapi Kalimat (' + blankCount + ' Isian)'
              : 'Mode Story · Lengkapi Kalimat',
          promptText: promptForBlank,
          blankTemplate: hasRealClozeTemplate ? blankTemplate : undefined,
          storyContext,
          storyContextHint: hasRealClozeTemplate ? 'Lengkapi: ' + blankTemplate : 'Soal: ' + promptForBlank,
          resolvedDirection,
          isTextInput: false,
          answer: '',
          choiceIndex: undefined,
          note:
            blankCount >= 2
              ? 'Memilih ' + blankCount + ' kata secara berurutan untuk melengkapi kalimat Mode Story...'
              : 'Memilih kata yang tepat untuk melengkapi kalimat Mode Story...',
          exact: false,
          source: 'Mode Story · Lengkapi',
          choices: inlineChoices,
        };
      }

      // Sub-kasus 4c: Susun Kata (Arrange / Put the words in order) — termasuk tanpa data-test tap-token atau dengan slot kosong "___"!
      const isArrangeChallenge =
        treatAsArrange ||
        activeChipTokens.some((b) => b.explicitToken);

      if (isArrangeChallenge) {
        const rawStoryWordBank = rawTokenTexts.slice(0, 24);
        const hasRealNonHeaderPrompt =
          Boolean(questionText) &&
          questionCls.kind !== 'arrange_words' &&
          questionCls.kind !== 'fill_blank' &&
          questionText.length >= 4;
        const promptForArrange = hasRealNonHeaderPrompt
          ? questionText
          : 'Susun kata Story berikut menjadi kalimat yang benar: ' + rawStoryWordBank.join(' / ');
        const resolvedDirection = resolveEffectiveDirection({
          prompt: rawStoryWordBank.join(' '),
          instruction: questionText,
          wordBank: rawStoryWordBank,
        });
        const wordBank = resolveStableWordBank(
          'story_wb|' + resolvedDirection + '|' + rawStoryWordBank.slice().sort().join('|'),
          rawStoryWordBank
        );
        const wbMatch = hasRealNonHeaderPrompt
          ? window.JuniorsHintsDict.matchWordBankLocally(
              promptForArrange,
              resolvedDirection,
              wordBank,
              state.customEntries,
              state.learnedEntries
            )
          : null;
        return {
          type: 'word_bank',
          storySubtype: 'arrange_words',
          storyElementCount: storyElements.length,
          typeLabel: 'Mode Story · Susun Kata',
          promptText: promptForArrange,
          storyContext,
          storyContextHint: 'Susun ' + wordBank.length + ' kepingan kata secara berurutan.',
          resolvedDirection,
          isTextInput: false,
          answer: wbMatch ? wbMatch.answer : '',
          wordOrder: wbMatch && Array.isArray(wbMatch.wordOrder) ? wbMatch.wordOrder : undefined,
          note: wbMatch
            ? wbMatch.note
            : 'Menyusun kepingan kata Mode Story sesuai urutan kalimat yang alami...',
          exact: Boolean(wbMatch),
          source: wbMatch ? (wbMatch.source || 'Kamus Lokal') + ' · Story' : 'Mode Story · Susun Kata',
          wordBank,
        };
      }

      // Sub-kasus 4d: Tombol pilihan inline lain saat tombol Lanjutkan sedang terkunci (menunggu jawaban)
      if (getStoryContinueState() === 'disabled') {
        const inlineChoices = dedupeChoices(rawTokenTexts).slice(0, 8);
        const qTextFinal = questionText || 'Pilih jawaban yang tepat sesuai cerita';
        const resolvedDirection = resolveEffectiveDirection({
          prompt: qTextFinal,
          choices: inlineChoices,
        });
        return {
          type: 'story_mode',
          storySubtype: 'inline_choice',
          storyElementCount: storyElements.length,
          typeLabel: 'Mode Story · Pilihan',
          promptText: qTextFinal,
          storyContext,
          storyContextHint: 'Pertanyaan: ' + qTextFinal,
          resolvedDirection,
          isTextInput: false,
          answer: '',
          choiceIndex: undefined,
          note: 'Membaca konteks dialog Mode Story untuk memilih tombol yang tepat...',
          exact: false,
          source: 'Mode Story',
          choices: inlineChoices,
        };
      }
    }

    // 5. Mode Story — Siaga Membaca Dialog (Interactive-Only: nol panggilan AI otomatis!)
    //    Pengguna tetap bisa klik tombol "Terjemahkan Dialog Ini" jika memang ingin menerjemahkan 1 baris dialog.
    const allLines = extractStoryContextLines(root, null, [], '');
    const latestFullLine = allLines.length > 0 ? allLines[allLines.length - 1] : '';
    const strippedLine = latestFullLine
      ? latestFullLine.replace(/^[^:]{1,24}:\\s*/, '').trim() || latestFullLine
      : '';
    const prevContext = allLines.length > 1 ? allLines.slice(0, -1) : [];
    const resolvedDirection = strippedLine
      ? resolveEffectiveDirection({ prompt: strippedLine })
      : state.direction === 'it-en'
      ? 'it-en'
      : 'en-it';

    return {
      type: 'story_standby',
      storySubtype: 'standby',
      storyElementCount: storyElements.length,
      typeLabel: 'Mode Story · Membaca Dialog',
      promptText: strippedLine || 'Mode Story aktif',
      originalLine: latestFullLine,
      storyContext: prevContext,
      storyLineCount: allLines.length,
      resolvedDirection,
      isTextInput: false,
      answer: '',
      note: 'Siaga otomatis: bantuan muncul begitu ada soal interaktif Story. Klik tombol di bawah jika ingin menerjemahkan dialog ini.',
      exact: true,
      source: 'Siaga · Story',
    };
  }

  function detectChallenge() {
    const storyDetected = detectStoryMode();
    if (storyDetected) return storyDetected;

    const root =
      document.querySelector('[data-test*="challenge"]') ||
      document.querySelector('main');
    if (!root) return null;

    const testAttr = (root.getAttribute('data-test') || '').toLowerCase();
    const headerEl = root.querySelector('h1, [data-test="challenge-header"]');
    const instructionText = headerEl ? headerEl.textContent.trim() : '';
    const textInput = root.querySelector(
      'textarea[data-test="challenge-translate-input"], textarea, input[type="text"], input:not([type])'
    );
    const isTextInput = Boolean(textInput);
    const inputLangAttr = textInput ? textInput.getAttribute('lang') || '' : '';

    const promptEl = findIsolatedPromptElement(root);
    const quotedFromHeader = window.JuniorsHintsDict.extractQuotedPromptFromInstruction(instructionText);
    const rawBubblePrompt = promptEl ? promptEl.textContent.trim() : '';
    let promptText = rawBubblePrompt || quotedFromHeader || '';
    const promptLangNode =
      promptEl && rawBubblePrompt ? promptEl.closest('[lang]') : null;
    const promptLangAttr =
      promptLangNode && promptLangNode !== document.documentElement
        ? promptLangNode.getAttribute('lang') || ''
        : '';

    const choiceNodes = Array.from(root.querySelectorAll('[data-test="challenge-choice"]'));
    const choices = choiceNodes.map(extractChoiceText).filter(Boolean).slice(0, 8);
    const choicesLangAttr = findLangInElements(choiceNodes);

    const tapInfo = getTapTokenButtonsClassified(root);
    const outerTapButtons = tapInfo.textTokens;
    const rawWordBank = outerTapButtons.map((b) => b.text).slice(0, 24);
    const wordBankLangAttr = findLangInElements(outerTapButtons.map((b) => b.el));

    const inputBlankTemplate = extractBlankTemplate(root, promptEl, headerEl);
    const cleanedGluedCandidate =
      !isTextInput && choices.length === 0 && rawWordBank.length >= 2 && promptText
        ? window.JuniorsHintsDict.stripGluedWordBankSlotFromPrompt(promptText, rawWordBank)
        : '';
    const hasGluedSlotInPrompt = Boolean(cleanedGluedCandidate && /___+/.test(cleanedGluedCandidate));
    const isTapComplete =
      testAttr.includes('tapcomplete') ||
      testAttr.includes('tapcloze') ||
      testAttr.includes('cloze') ||
      (!isTextInput &&
        choices.length === 0 &&
        rawWordBank.length >= 2 &&
        (hasGluedSlotInPrompt ||
          /fill in the blank|complete the sentence|completa la frase|riempi gli spazi|riempi lo spazio|lengkapi kalimat/i.test(
            instructionText
          )));
    let tapCompleteTemplate = isTapComplete
      ? extractTapCompleteBlankTemplate(root, promptEl, headerEl, rawWordBank)
      : '';
    if (isTapComplete && !tapCompleteTemplate && hasGluedSlotInPrompt) {
      tapCompleteTemplate = cleanedGluedCandidate;
    }
    const isGapFillChoice =
      choices.length >= 2 &&
      (testAttr.includes('gapfill') ||
        /fill in the blank|complete the sentence|completa la frase|riempi lo spazio|lengkapi kalimat/i.test(
          instructionText
        ));
    const gapFillTemplate = isGapFillChoice
      ? extractGapFillBlankTemplate(root, promptEl, choices)
      : '';
    const blankTemplate = inputBlankTemplate || tapCompleteTemplate || gapFillTemplate;
    if (!promptText && (tapCompleteTemplate || gapFillTemplate)) {
      promptText = tapCompleteTemplate || gapFillTemplate;
    } else if (isTapComplete && tapCompleteTemplate && /___+/.test(tapCompleteTemplate)) {
      promptText = tapCompleteTemplate;
    }

    // Deteksi kursus selain pasangan Inggris <-> Italia: jeda otomatis agar tidak salah bahasa atau mencemari Auto-Learn
    const rootLangAttrs = [
      promptLangAttr,
      inputLangAttr,
      choicesLangAttr,
      wordBankLangAttr,
      ...Array.from(root.querySelectorAll('[lang]'))
        .filter((el) => el !== document.documentElement && !el.closest('#' + HOST_ID))
        .map((el) => el.getAttribute('lang') || '')
        .slice(0, 12),
    ].filter(Boolean);
    const unsupportedCheck = window.JuniorsHintsDict.detectUnsupportedCourse({
      langAttrs: rootLangAttrs,
      instruction: instructionText,
      samples: [promptText, blankTemplate, ...choices, ...rawWordBank],
      pathname: typeof window !== 'undefined' && window.location ? window.location.pathname : '',
    });
    if (unsupportedCheck && unsupportedCheck.unsupported) {
      return {
        type: 'unsupported_course',
        typeLabel: 'Kursus Belum Didukung',
        unsupportedLanguage: unsupportedCheck.languageName || 'Bahasa Lain',
        detectedLangCode: unsupportedCheck.langCode || '',
        promptText: '',
        resolvedDirection: 'en-it',
        isTextInput: false,
        answer: '',
        exact: true,
        source: 'Dijeda Otomatis',
      };
    }

    const isListenMatch =
      testAttr.includes('listenmatch') ||
      ((testAttr.includes('match') || testAttr.includes('listen')) &&
        tapInfo.audioTokens.length >= 2 &&
        outerTapButtons.length >= 2);

    let type = 'translate_text';
    let typeLabel = 'Isian Teks';

    const hasWordBankContainer = Boolean(root.querySelector('[data-test="word-bank"]'));

    if (isListenMatch) {
      type = 'listen_match';
      typeLabel = 'Pasangkan Audio';
    } else if (testAttr.includes('match')) {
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
      testAttr.includes('select') ||
      testAttr.includes('dialogue') ||
      testAttr.includes('readcomprehension') ||
      choices.length > 0
    ) {
      type = 'multiple_choice';
      typeLabel = isGapFillChoice ? 'Lengkapi Kalimat · Pilihan' : 'Pilihan Ganda';
    } else if (isTapComplete) {
      type = 'fill_blank';
      typeLabel = 'Lengkapi Kalimat · Blok Kata';
    } else if (
      blankTemplate ||
      testAttr.includes('complete') ||
      testAttr.includes('gapfill')
    ) {
      type = 'fill_blank';
      typeLabel = 'Lengkapi Kalimat';
    } else if (!isTextInput && (rawWordBank.length >= 2 || hasWordBankContainer)) {
      type = 'word_bank';
      typeLabel = 'Susun Kata';
    } else if (!isTextInput) {
      type = 'unknown_or_custom';
      typeLabel = 'Latihan Umum';
    }

    function buildListenMatchResult(textButtons) {
      const textItems = textButtons.map((b) => b.text).slice(0, 10);
      if (textItems.length < 2) return null;
      const resolvedDirection = resolveEffectiveDirection({
        prompt: textItems.join(' '),
        instruction: instructionText,
      });
      const localList = window.JuniorsHintsDict.translateWordListLocally(
        textItems,
        resolvedDirection,
        state.customEntries,
        state.learnedEntries
      );
      return {
        type: 'listen_match',
        typeLabel: 'Pasangkan Audio',
        promptText: 'Terjemahan kata soal Pasangkan Audio',
        resolvedDirection,
        isTextInput: false,
        leftColumn: textItems,
        rightColumn: [],
        matchedPairs: localList.pairs,
        answer: localList.pairs.map((p) => p.left + ' -> ' + p.right).join('\\n'),
        note: localList.allMatched
          ? 'Dengarkan audio di kolom kiri lalu cocokkan dengan terjemahan kata kolom kanan di atas.'
          : 'Menerjemahkan daftar kata kolom kanan untuk membantu soal Pasangkan Audio...',
        exact: localList.allMatched,
        source: localList.allMatched ? 'Kamus Lokal · Audio' : 'Pasangkan Audio',
      };
    }

    // 0. Pasangkan Audio (listen_match): satu kolom berupa tombol audio waveform, satu kolom berupa teks
    if (type === 'listen_match') {
      return buildListenMatchResult(outerTapButtons);
    }

    // 1. Pasangkan Kata (match_pairs): pisah kolom Kiri & Kanan berdasarkan posisi horizontal + bersihkan angka 0-9
    if (type === 'match_pairs') {
      if (outerTapButtons.length < 2) return null;

      let left = [];
      let right = [];
      const rects = outerTapButtons.map((item) => {
        const r = item.el.getBoundingClientRect ? item.el.getBoundingClientRect() : null;
        return { text: item.text, left: r ? r.left : 0, top: r ? r.top : 0, width: r ? r.width : 0 };
      });
      const validRects = rects.filter((r) => r.width > 0);
      if (validRects.length === rects.length) {
        const xs = validRects.map((r) => r.left);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        if (maxX - minX > 60) {
          const midX = (minX + maxX) / 2;
          left = validRects
            .filter((r) => r.left <= midX)
            .sort((a, b) => a.top - b.top)
            .map((r) => r.text);
          right = validRects
            .filter((r) => r.left > midX)
            .sort((a, b) => a.top - b.top)
            .map((r) => r.text);
        } else {
          // Seluruh tombol teks menumpuk di SATU kolom vertikal (kolom pasangannya berupa audio waveform!)
          // Jangan pernah membelah satu kolom yang sama menjadi pasangan!
          return buildListenMatchResult(outerTapButtons);
        }
      }
      if (left.length === 0 || right.length === 0) {
        if (tapInfo.audioTokens.length > 0) {
          return buildListenMatchResult(outerTapButtons);
        }
        const half = Math.floor(outerTapButtons.length / 2);
        left = outerTapButtons.slice(0, half).map((b) => b.text);
        right = outerTapButtons.slice(half).map((b) => b.text);
      }

      const resolvedDirection =
        state.direction === 'en-it' || state.direction === 'it-en'
          ? state.direction
          : window.JuniorsHintsDict.detectMatchPairsDirection(left, right);

      const localPairs = window.JuniorsHintsDict.matchPairsLocally(
        left,
        right,
        resolvedDirection,
        state.customEntries,
        state.learnedEntries
      );

      return {
        type,
        typeLabel,
        promptText: 'Cocokkan pasangan kata',
        resolvedDirection,
        isTextInput: false,
        leftColumn: left,
        rightColumn: right,
        matchedPairs: localPairs.pairs,
        answer: localPairs.pairs.map((p) => p.left + ' -> ' + p.right).join('\\n'),
        note: localPairs.allMatched
          ? 'Cocokkan setiap kata kolom kiri dengan pasangannya di kolom kanan.'
          : 'Sebagian kata belum ada di kamus lokal — mencocokkan pasangan otomatis...',
        exact: localPairs.allMatched,
        source: localPairs.allMatched ? 'Kamus Lokal' : 'Mencocokkan Pasangan',
      };
    }

    const wordBank = rawWordBank;

    if (!promptText) return null;

    const resolvedDirection = resolveEffectiveDirection({
      prompt: promptText,
      instruction: instructionText,
      promptLangAttr,
      inputLangAttr,
      choicesLangAttr,
      wordBankLangAttr,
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

    const fbKeyForLookup = makeFeedbackKey({
      type,
      resolvedDirection,
      promptText,
    });
    const knownRejected = getCombinedRejectedForKey(fbKeyForLookup);

    // 2. Pilihan Ganda: jika gapFill (kalimat berlubang + opsi satu bahasa), teruskan blankTemplate ke Gemini AI
    if (type === 'multiple_choice' && choices.length > 0) {
      if (gapFillTemplate) {
        const stableGapPrompt = gapFillTemplate;
        return {
          type,
          typeLabel,
          promptText: stableGapPrompt,
          blankTemplate: gapFillTemplate,
          resolvedDirection,
          isTextInput: false,
          answer: '',
          choiceIndex: undefined,
          note: 'Menganalisis kalimat berlubang & memilih opsi yang tepat secara tata bahasa...',
          exact: false,
          source: 'Lengkapi Kalimat · Pilihan',
          choices,
          wordBank,
        };
      }

      const localChoice = window.JuniorsHintsDict.matchChoiceLocally(
        promptText,
        resolvedDirection,
        choices,
        state.customEntries,
        state.learnedEntries,
        knownRejected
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
        state.learnedEntries,
        knownRejected
      );
      return {
        type,
        typeLabel,
        promptText,
        resolvedDirection,
        isTextInput: false,
        answer: referenceLookup && referenceLookup.exact ? referenceLookup.answer : '',
        choiceIndex: undefined,
        note: 'Jawaban kamus lokal belum persis ada di pilihan layar — mencocokkan arti tiap opsi...',
        exact: false,
        source: 'Mencocokkan Opsi',
        choices,
        wordBank,
      };
    }

    // 3. Lengkapi Kalimat (fill_blank): tangani challenge-tapComplete (blok kata) & isian ketik terpisah
    if (type === 'fill_blank' && isTapComplete) {
      const cleanTapPrompt = tapCompleteTemplate || blankTemplate || promptText;
      const stableTapBank = resolveStableWordBank(
        'tc|' + resolvedDirection + '|' + cleanTapPrompt,
        wordBank
      );
      return {
        type,
        typeLabel,
        promptText: cleanTapPrompt,
        blankTemplate: tapCompleteTemplate || blankTemplate || undefined,
        resolvedDirection,
        isTextInput: false,
        isTapComplete: true,
        answer: '',
        note: 'Menganalisis kalimat berlubang & memilih blok kata yang tepat secara tata bahasa...',
        exact: false,
        source: 'Lengkapi Kalimat · Blok Kata',
        choices,
        wordBank: stableTapBank,
      };
    }

    if (type === 'fill_blank' && blankTemplate) {
      const solvedBlank = window.JuniorsHintsDict.lookupAll(
        promptText,
        resolvedDirection,
        state.customEntries,
        state.learnedEntries,
        knownRejected
      );
      if (solvedBlank) {
        for (const cand of solvedBlank.allAnswers) {
          const extracted = window.JuniorsHintsDict.extractMissingBlankParts(cand, blankTemplate);
          if (
            extracted &&
            extracted.missingParts.length > 0 &&
            !window.JuniorsHintsDict.isRejectedAnswer(extracted.copyText, knownRejected)
          ) {
            return {
              type,
              typeLabel,
              promptText,
              blankTemplate,
              blankParts: extracted.missingParts,
              fullSentence: extracted.filledSentence,
              resolvedDirection,
              isTextInput: true,
              answer: extracted.copyText,
              note: solvedBlank.note || 'Hanya kata yang hilang disiapkan untuk disalin.',
              exact: true,
              source: solvedBlank.source || 'Kamus Lokal',
              choices,
              wordBank,
            };
          }
        }
      }

      return {
        type,
        typeLabel,
        promptText,
        blankTemplate,
        resolvedDirection,
        isTextInput: true,
        answer: '',
        note: 'Mencari kata yang hilang agar tombol Salin hanya menyalin bagian yang dibutuhkan...',
        exact: false,
        source: 'Mencari Kata Hilang',
        choices,
        wordBank,
      };
    }

    // 4. Susun Kata (word_bank): kunci kepingan kata awal agar kata yang sudah dipindah ke kolom isian tidak dikira hilang
    if (type === 'word_bank') {
      const stableWordBank = resolveStableWordBank(
        'wb|' + resolvedDirection + '|' + promptText,
        wordBank
      );
      if (stableWordBank.length > 0) {
        const wbMatch = window.JuniorsHintsDict.matchWordBankLocally(
          promptText,
          resolvedDirection,
          stableWordBank,
          state.customEntries,
          state.learnedEntries,
          knownRejected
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
            wordBank: stableWordBank,
          };
        }
        return {
          type,
          typeLabel,
          promptText,
          resolvedDirection,
          isTextInput: false,
          answer: '',
          note: 'Menyusun kalimat hanya dari kepingan kata yang tersedia di layar...',
          exact: false,
          source: 'Menyusun Kepingan Kata',
          choices,
          wordBank: stableWordBank,
        };
      }
    }

    const solved = window.JuniorsHintsDict.lookup(
      promptText,
      resolvedDirection,
      state.customEntries,
      state.learnedEntries,
      knownRejected
    );
    if (!solved) return null;

    return {
      type,
      typeLabel,
      promptText,
      blankTemplate: blankTemplate || undefined,
      resolvedDirection,
      isTextInput,
      answer: window.JuniorsHintsDict.isRejectedAnswer(solved.answer, knownRejected)
        ? ''
        : solved.answer,
      note: solved.note,
      exact:
        solved.exact &&
        !window.JuniorsHintsDict.isRejectedAnswer(solved.answer, knownRejected),
      source: solved.source || 'Kamus Lokal',
      choices,
      wordBank,
    };
  }

  function parseRgbLuminance(colorStr) {
    if (!colorStr || typeof colorStr !== 'string') return null;
    const trimmed = colorStr.trim().toLowerCase();
    if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return null;
    const m = trimmed.match(
      /^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(\\d+(?:\\.\\d+)?)\\s*[,\\s]\\s*(\\d+(?:\\.\\d+)?)(?:\\s*[,\\/]\\s*(\\d*(?:\\.\\d+)?))?\\s*\\)$/
    );
    if (m) {
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      const a = m[4] !== undefined ? Number(m[4]) : 1;
      if (!Number.isFinite(a) || a < 0.15) return null;
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }
    const srgb = trimmed.match(
      /^color\\(\\s*srgb\\s+(\\d*(?:\\.\\d+)?)\\s+(\\d*(?:\\.\\d+)?)\\s+(\\d*(?:\\.\\d+)?)(?:\\s*\\/\\s*(\\d*(?:\\.\\d+)?))?\\s*\\)$/
    );
    if (srgb) {
      const r = Number(srgb[1]);
      const g = Number(srgb[2]);
      const b = Number(srgb[3]);
      const a = srgb[4] !== undefined ? Number(srgb[4]) : 1;
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a) || a < 0.15) {
        return null;
      }
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return null;
  }

  function detectDuolingoTheme() {
    try {
      const rootNode = document.getElementById('root');
      const candidates = [
        document.querySelector('[data-test*="challenge"]'),
        document.querySelector('[data-test="stories-player"]'),
        document.querySelector('main'),
        rootNode,
        document.body,
        document.documentElement,
      ];
      for (const el of candidates) {
        if (!el) continue;
        const bg = window.getComputedStyle(el).backgroundColor;
        const lum = parseRgbLuminance(bg);
        if (lum !== null) {
          return lum < 0.45 ? 'dark' : 'light';
        }
      }
      const rootEl = document.documentElement;
      const bodyEl = document.body;
      const dataThemeHint = [
        rootEl ? rootEl.getAttribute('data-theme') || '' : '',
        rootEl ? rootEl.getAttribute('data-color-scheme') || '' : '',
        bodyEl ? bodyEl.getAttribute('data-theme') || '' : '',
        bodyEl ? bodyEl.getAttribute('data-color-scheme') || '' : '',
        rootNode ? rootNode.getAttribute('data-theme') || '' : '',
        rootNode ? rootNode.getAttribute('data-color-scheme') || '' : '',
      ]
        .join(' ')
        .toLowerCase();
      if (/\\bdark\\b/.test(dataThemeHint)) return 'dark';
      if (/\\blight\\b/.test(dataThemeHint)) return 'light';

      const colorSchemeRaw = (
        rootEl ? window.getComputedStyle(rootEl).colorScheme || '' : ''
      )
        .trim()
        .toLowerCase()
        .replace(/\\s+/g, ' ');
      if (colorSchemeRaw === 'dark' || colorSchemeRaw === 'only dark') return 'dark';
      if (colorSchemeRaw === 'light' || colorSchemeRaw === 'only light') return 'light';

      const clsHint = (
        ((rootEl && rootEl.className) || '') +
        ' ' +
        ((bodyEl && bodyEl.className) || '') +
        ' ' +
        ((rootNode && rootNode.className) || '')
      ).toLowerCase();
      if (/(^|\\s)(dark|dark-mode|theme-dark)(\\s|$)/.test(clsHint)) return 'dark';
      if (/(^|\\s)(light|light-mode|theme-light)(\\s|$)/.test(clsHint)) return 'light';
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch {
      // Fallback to light
    }
    return 'light';
  }

  function resolveEffectiveTheme() {
    if (state.themeMode === 'dark') return 'dark';
    if (state.themeMode === 'light') return 'light';
    return detectDuolingoTheme();
  }

  function clampNum(val, min, max) {
    if (max < min) return min;
    return Math.max(min, Math.min(max, val));
  }

  function findChallengeAnchorRect() {
    const vpW = window.innerWidth || 1280;
    const vpH = window.innerHeight || 800;
    const container =
      document.querySelector('[data-test^="challenge "]') ||
      document.querySelector('[data-test*="challenge"]') ||
      document.querySelector('[data-test="stories-player"]') ||
      document.querySelector('main');
    if (!container) return null;

    // Collect tight bounding box of the actual exercise content inside the challenge
    // (Duolingo outer challenge wrappers often span 100% viewport width even when content is centered)
    const contentNodes = container.querySelectorAll(
      'h1, [data-test="challenge-header"], [data-test="hint-sentence"], [data-test="challenge-choice"], [data-test="word-bank"], [data-test="challenge-tap-token"], textarea, input[type="text"], [role="radiogroup"]'
    );
    let minL = Infinity;
    let minT = Infinity;
    let maxR = -Infinity;
    let maxB = -Infinity;
    let found = 0;
    for (let i = 0; i < contentNodes.length; i++) {
      const el = contentNodes[i];
      if (!el || !el.getBoundingClientRect) continue;
      if (el.closest && el.closest('#' + HOST_ID)) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.bottom < 0 || r.top > vpH) continue;
      minL = Math.min(minL, r.left);
      minT = Math.min(minT, r.top);
      maxR = Math.max(maxR, r.right);
      maxB = Math.max(maxB, r.bottom);
      found += 1;
    }
    if (found > 0 && maxR > minL && maxB > minT) {
      return {
        left: minL,
        top: minT,
        right: maxR,
        bottom: maxB,
        width: maxR - minL,
        height: maxB - minT,
      };
    }

    const fallbackRect = container.getBoundingClientRect();
    if (fallbackRect.width > 0 && fallbackRect.height > 0 && fallbackRect.width < vpW - 60) {
      return fallbackRect;
    }
    return null;
  }

  function computeNearChallengePosition(anchorRect, popW, popH) {
    const vpW = Math.max(320, window.innerWidth || 1280);
    const vpH = Math.max(320, window.innerHeight || 800);
    const margin = 16;
    const gap = 18;
    const avoidBottom = 104;
    const usableBottom = Math.max(margin + popH, vpH - avoidBottom);
    const maxLeft = Math.max(margin, vpW - popW - margin);
    const maxTop = Math.max(margin, usableBottom - popH);

    if (!anchorRect || anchorRect.width <= 0 || anchorRect.height <= 0) {
      return { left: maxLeft, top: maxTop };
    }

    // 1. Right of exercise content if comfortable space exists
    if (vpW - (anchorRect.right + gap) - margin >= popW) {
      const idealTop = anchorRect.top + Math.min(24, Math.max(0, (anchorRect.height - popH) / 4));
      return {
        left: clampNum(anchorRect.right + gap, margin, maxLeft),
        top: clampNum(idealTop, margin, maxTop),
      };
    }

    // 2. Left of exercise content
    if (anchorRect.left - gap - margin >= popW) {
      const idealTop = anchorRect.top + Math.min(24, Math.max(0, (anchorRect.height - popH) / 4));
      return {
        left: clampNum(anchorRect.left - gap - popW, margin, maxLeft),
        top: clampNum(idealTop, margin, maxTop),
      };
    }

    // 3. Below exercise content (above Duolingo Check footer)
    if (usableBottom - (anchorRect.bottom + gap) >= popH) {
      return {
        left: clampNum(anchorRect.left + (anchorRect.width - popW) / 2, margin, maxLeft),
        top: clampNum(anchorRect.bottom + gap, margin, maxTop),
      };
    }

    // 4. Above exercise content
    if (anchorRect.top - gap - margin >= popH) {
      return {
        left: clampNum(anchorRect.left + (anchorRect.width - popW) / 2, margin, maxLeft),
        top: clampNum(anchorRect.top - gap - popH, margin, maxTop),
      };
    }

    return { left: maxLeft, top: maxTop };
  }

  function applyOverlayPosition() {
    const host = document.getElementById(HOST_ID);
    if (!host || state.isDragging || state.isResizing) return;
    const mode = state.popupPosition || 'bottom-right';
    const margin = 16;

    if (mode === 'bottom-right') {
      host.style.left = 'auto';
      host.style.top = 'auto';
      host.style.right = margin + 'px';
      host.style.bottom = margin + 'px';
      return;
    }
    if (mode === 'bottom-left') {
      host.style.left = margin + 'px';
      host.style.top = 'auto';
      host.style.right = 'auto';
      host.style.bottom = margin + 'px';
      return;
    }
    if (mode === 'top-right') {
      host.style.left = 'auto';
      host.style.top = margin + 'px';
      host.style.right = margin + 'px';
      host.style.bottom = 'auto';
      return;
    }
    if (mode === 'top-left') {
      host.style.left = margin + 'px';
      host.style.top = margin + 'px';
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      return;
    }

    const hostRect = host.getBoundingClientRect();
    const fallbackW = state.popupCollapsed ? 52 : state.popupWidth || POPUP_DEFAULT_WIDTH;
    const fallbackH = state.popupCollapsed ? 52 : state.popupHeight || 220;
    const popW = hostRect.width > 28 ? hostRect.width : fallbackW;
    const popH = hostRect.height > 28 ? hostRect.height : fallbackH;
    const vpW = Math.max(320, window.innerWidth || 1280);
    const vpH = Math.max(320, window.innerHeight || 800);

    if (mode === 'custom' && state.customPosition) {
      const left = clampNum(state.customPosition.left, 12, Math.max(12, vpW - popW - 12));
      const top = clampNum(state.customPosition.top, 12, Math.max(12, vpH - popH - 12));
      host.style.left = Math.round(left) + 'px';
      host.style.top = Math.round(top) + 'px';
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      return;
    }

    // Dynamic near-challenge positioning
    const anchorRect = findChallengeAnchorRect();
    const coords = computeNearChallengePosition(anchorRect, popW, popH);
    host.style.left = Math.round(coords.left) + 'px';
    host.style.top = Math.round(coords.top) + 'px';
    host.style.right = 'auto';
    host.style.bottom = 'auto';
  }

  function applyThemeToHost() {
    const host = document.getElementById(HOST_ID);
    if (!host || !host.shadowRoot) return;
    const effective = resolveEffectiveTheme();
    const card = host.shadowRoot.querySelector('.card');
    if (card) {
      card.setAttribute('data-theme', effective);
    }
    const fab = host.shadowRoot.querySelector('.collapsed-fab');
    if (fab) {
      fab.setAttribute('data-theme', effective);
    }
    const posBtn = host.shadowRoot.getElementById('pd-cycle-pos');
    if (posBtn) {
      posBtn.textContent = POSITION_LABELS[state.popupPosition] || 'Kanan Bawah';
    }
  }

  let repositionRaf = null;
  function scheduleReposition() {
    if (state.isDragging || state.isResizing) return;
    if (repositionRaf) return;
    repositionRaf = window.requestAnimationFrame(() => {
      repositionRaf = null;
      applyOverlayPosition();
      applyThemeToHost();
    });
  }

  function initHeaderDrag(headEl) {
    if (!headEl) return;
    headEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      if (ev.target && ev.target.closest && ev.target.closest('button')) return;
      const host = document.getElementById(HOST_ID);
      if (!host) return;
      ev.preventDefault();
      const rect = host.getBoundingClientRect();
      const offsetX = ev.clientX - rect.left;
      const offsetY = ev.clientY - rect.top;
      state.isDragging = true;
      headEl.style.cursor = 'grabbing';

      const onMove = (moveEv) => {
        const vpW = Math.max(320, window.innerWidth || 1280);
        const vpH = Math.max(320, window.innerHeight || 800);
        const popW = rect.width || state.popupWidth || POPUP_DEFAULT_WIDTH;
        const popH = rect.height || state.popupHeight || 200;
        const left = clampNum(moveEv.clientX - offsetX, 10, Math.max(10, vpW - popW - 10));
        const top = clampNum(moveEv.clientY - offsetY, 10, Math.max(10, vpH - popH - 10));
        host.style.left = Math.round(left) + 'px';
        host.style.top = Math.round(top) + 'px';
        host.style.right = 'auto';
        host.style.bottom = 'auto';
        state.customPosition = { left: Math.round(left), top: Math.round(top) };
      };

      const onUp = () => {
        state.isDragging = false;
        headEl.style.cursor = 'grab';
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (state.customPosition) {
          state.popupPosition = 'custom';
          applyThemeToHost();
          if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
            chrome.storage.sync.set({
              popupPosition: 'custom',
              customPosition: state.customPosition,
            });
          }
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  function initCardResize(cardEl, shadow) {
    if (!cardEl || !shadow) return;
    const handles = shadow.querySelectorAll('.resize-handle');
    if (!handles || handles.length === 0) return;

    const resetDimensions = () => {
      state.popupWidth = null;
      state.popupHeight = null;
      cardEl.style.width = POPUP_DEFAULT_WIDTH + 'px';
      cardEl.style.height = '';
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ popupWidth: null, popupHeight: null });
      }
      window.requestAnimationFrame(() => applyOverlayPosition());
    };

    handles.forEach((handle) => {
      const axis = handle.getAttribute('data-resize') || 'e';
      handle.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        resetDimensions();
      });

      handle.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        const host = document.getElementById(HOST_ID);
        if (!host) return;
        ev.preventDefault();
        ev.stopPropagation();

        const startX = ev.clientX;
        const startY = ev.clientY;
        const cardRect = cardEl.getBoundingClientRect();
        const hostRect = host.getBoundingClientRect();
        const startW = Math.round(cardRect.width || state.popupWidth || POPUP_DEFAULT_WIDTH);
        const startH = Math.round(cardRect.height || state.popupHeight || 220);
        const startLeft = Math.round(hostRect.left);
        const startTop = Math.round(hostRect.top);
        const startRight = startLeft + startW;
        const bodyEl = shadow.getElementById('pd-card-body');
        let nextW = state.popupWidth;
        let nextH = state.popupHeight;
        let shiftedLeft = false;

        state.isResizing = true;

        const onMove = (moveEv) => {
          const vpW = Math.max(320, window.innerWidth || 1280);
          const vpH = Math.max(320, window.innerHeight || 800);
          const maxW = Math.min(POPUP_MAX_WIDTH, vpW - 24);
          const maxH = Math.min(POPUP_MAX_HEIGHT, vpH - 24);
          const dx = moveEv.clientX - startX;
          const dy = moveEv.clientY - startY;

          if (axis === 'e') {
            nextW = Math.round(clampNum(startW + dx, POPUP_MIN_WIDTH, maxW));
            nextH = null; // Lebar diubah -> tinggi menyesuaikan isi otomatis
            cardEl.style.width = nextW + 'px';
            cardEl.style.height = '';
          } else if (axis === 'w') {
            nextW = Math.round(clampNum(startW - dx, POPUP_MIN_WIDTH, maxW));
            nextH = null; // Lebar diubah -> tinggi menyesuaikan isi otomatis
            cardEl.style.width = nextW + 'px';
            cardEl.style.height = '';
            if (state.popupPosition === 'custom' || state.popupPosition === 'near-challenge' || state.popupPosition === 'bottom-left' || state.popupPosition === 'top-left') {
              const newLeft = Math.round(clampNum(startRight - nextW, 12, Math.max(12, vpW - nextW - 12)));
              host.style.left = newLeft + 'px';
              host.style.top = Math.round(clampNum(startTop, 12, Math.max(12, vpH - 120))) + 'px';
              host.style.right = 'auto';
              host.style.bottom = 'auto';
              state.customPosition = { left: newLeft, top: Math.round(clampNum(startTop, 12, Math.max(12, vpH - 120))) };
              shiftedLeft = true;
            }
          } else if (axis === 's') {
            nextH = Math.round(clampNum(startH + dy, POPUP_MIN_HEIGHT, maxH));
            cardEl.style.height = nextH + 'px';
            // Tinggi diperpendek & konten meluap -> perlebar otomatis agar isi tetap nyaman dibaca
            if (bodyEl && bodyEl.scrollHeight > bodyEl.clientHeight + 6 && nextH < startH) {
              const ratio = Math.min(1.65, bodyEl.scrollHeight / Math.max(60, bodyEl.clientHeight));
              const adaptedW = Math.round(clampNum(Math.round(startW * Math.sqrt(ratio)), POPUP_MIN_WIDTH, Math.min(600, maxW)));
              if (adaptedW > startW) {
                nextW = adaptedW;
                cardEl.style.width = adaptedW + 'px';
              }
            } else if (nextH >= startH && state.popupWidth === null) {
              nextW = null;
              cardEl.style.width = POPUP_DEFAULT_WIDTH + 'px';
            }
          } else if (axis === 'se') {
            nextW = Math.round(clampNum(startW + dx, POPUP_MIN_WIDTH, maxW));
            nextH = Math.round(clampNum(startH + dy, POPUP_MIN_HEIGHT, maxH));
            cardEl.style.width = nextW + 'px';
            cardEl.style.height = nextH + 'px';
          } else if (axis === 'sw') {
            nextW = Math.round(clampNum(startW - dx, POPUP_MIN_WIDTH, maxW));
            nextH = Math.round(clampNum(startH + dy, POPUP_MIN_HEIGHT, maxH));
            cardEl.style.width = nextW + 'px';
            cardEl.style.height = nextH + 'px';
            if (state.popupPosition === 'custom' || state.popupPosition === 'near-challenge' || state.popupPosition === 'bottom-left' || state.popupPosition === 'top-left') {
              const newLeft = Math.round(clampNum(startRight - nextW, 12, Math.max(12, vpW - nextW - 12)));
              host.style.left = newLeft + 'px';
              host.style.top = Math.round(clampNum(startTop, 12, Math.max(12, vpH - nextH - 12))) + 'px';
              host.style.right = 'auto';
              host.style.bottom = 'auto';
              state.customPosition = { left: newLeft, top: Math.round(clampNum(startTop, 12, Math.max(12, vpH - nextH - 12))) };
              shiftedLeft = true;
            }
          }
        };

        const onUp = () => {
          state.isResizing = false;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          state.popupWidth = sanitizePopupDim(nextW, POPUP_MIN_WIDTH, POPUP_MAX_WIDTH);
          state.popupHeight = sanitizePopupDim(nextH, POPUP_MIN_HEIGHT, POPUP_MAX_HEIGHT);
          const patch = {
            popupWidth: state.popupWidth,
            popupHeight: state.popupHeight,
          };
          if (shiftedLeft && state.customPosition) {
            state.popupPosition = 'custom';
            patch.popupPosition = 'custom';
            patch.customPosition = state.customPosition;
            applyThemeToHost();
          }
          if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
            chrome.storage.sync.set(patch);
          }
          window.requestAnimationFrame(() => applyOverlayPosition());
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    });
  }

  // ============================================================================
  // PANEL TERPISAH (ISOLATED IFRAME PORTAL) UNTUK KOREKSI JAWABAN & LAPOR BUG
  // Berjalan di origin chrome-extension:// terpisah (feedback-modal.html) & DOM
  // root terpisah (#juniors-hints-feedback-portal) agar 100% kebal terhadap
  // listener keyboard Duolingo (capture/bubble) maupun re-render kartu hint!
  // ============================================================================
  let activeFeedbackPortal = null;
  let portalInstanceCounter = 0;

  function isInsideExtensionUi(node) {
    if (!node) return false;
    if (node.id === HOST_ID || node.id === PORTAL_ID) return true;
    if (typeof node.closest === 'function') {
      return Boolean(node.closest('#' + HOST_ID) || node.closest('#' + PORTAL_ID));
    }
    return false;
  }

  function buildFrozenFeedbackSnapshot(data) {
    const src = data || state.lastRenderedData || {
      type: 'story_standby',
      typeLabel: 'Halaman Aktif',
      promptText: '[' + ((window.location && window.location.pathname) || '/') + ']',
      resolvedDirection: state.direction === 'it-en' ? 'it-en' : 'en-it',
    };
    const fbKey = makeFeedbackKey(src);
    const session = ensureChallengeSession(fbKey);
    const frozenData = {
      type: src.type || 'translate_text',
      storySubtype: src.storySubtype || undefined,
      storyElementCount: typeof src.storyElementCount === 'number' ? src.storyElementCount : undefined,
      typeLabel: src.typeLabel || 'Latihan Duolingo',
      promptText: String(src.promptText || src.originalLine || '').trim(),
      originalLine: src.originalLine || undefined,
      unsupportedLanguage: src.unsupportedLanguage || undefined,
      resolvedDirection: src.resolvedDirection || (state.direction === 'it-en' ? 'it-en' : 'en-it'),
      answer: String(src.answer || '').trim(),
      storyHintSummary: String(src.storyHintSummary || '').trim(),
      blankTemplate: src.blankTemplate || undefined,
      choices: Array.isArray(src.choices) ? [...src.choices] : undefined,
      wordBank: Array.isArray(src.wordBank) ? [...src.wordBank] : undefined,
      leftColumn: Array.isArray(src.leftColumn) ? [...src.leftColumn] : undefined,
      rightColumn: Array.isArray(src.rightColumn) ? [...src.rightColumn] : undefined,
      storyContext: Array.isArray(src.storyContext) ? [...src.storyContext] : undefined,
      source: src.source || '',
      aiStatus: src.aiStatus || undefined,
      confidenceLevel: src.confidenceLevel || undefined,
      duolingoOfficialAnswer: session.duolingoOfficialAnswer || undefined,
    };
    return frozenData;
  }

  function buildPortalInitPayload(portal) {
    const d = portal.data || {};
    return {
      type: 'JH_MODAL_INIT',
      instanceId: portal.instanceId,
      mode: portal.mode === 'bug' ? 'bug' : 'correction',
      theme: resolveEffectiveTheme(),
      snapshot: {
        typeLabel: d.typeLabel || 'Latihan Duolingo',
        promptText: d.promptText || d.originalLine || '(Halaman aktif)',
        suggestedAnswer: d.answer || d.storyHintSummary || '',
        officialAnswer: d.duolingoOfficialAnswer || '',
        choices: Array.isArray(d.choices) ? d.choices.slice(0, 5) : [],
      },
    };
  }

  function closeFeedbackPortal() {
    if (activeFeedbackPortal && activeFeedbackPortal.closeTimer) {
      clearTimeout(activeFeedbackPortal.closeTimer);
    }
    const existing = document.getElementById(PORTAL_ID);
    if (existing) existing.remove();
    activeFeedbackPortal = null;
  }

  function clampPortalCoords(left, top, width, height) {
    const vpW = Math.max(360, window.innerWidth || 1280);
    const vpH = Math.max(380, window.innerHeight || 800);
    return {
      left: Math.max(12, Math.min(vpW - width - 12, Math.round(left))),
      top: Math.max(12, Math.min(vpH - height - 12, Math.round(top))),
    };
  }

  function openFeedbackPortal(mode, data) {
    const cleanMode = mode === 'bug' ? 'bug' : 'correction';
    const frozenData = buildFrozenFeedbackSnapshot(data);

    // Jika panel terpisah sudah terbuka, cukup beralih tab & fokus tanpa membongkar iframe
    if (
      activeFeedbackPortal &&
      activeFeedbackPortal.containerEl &&
      activeFeedbackPortal.containerEl.isConnected &&
      activeFeedbackPortal.frameEl
    ) {
      activeFeedbackPortal.mode = cleanMode;
      activeFeedbackPortal.data = frozenData;
      try {
        if (activeFeedbackPortal.frameEl.contentWindow) {
          activeFeedbackPortal.frameEl.contentWindow.postMessage(
            buildPortalInitPayload(activeFeedbackPortal),
            '*'
          );
        }
      } catch {}
      return activeFeedbackPortal;
    }

    closeFeedbackPortal();

    const portalWidth = 360;
    const portalHeight = 368;
    const vpW = Math.max(360, window.innerWidth || 1280);
    const vpH = Math.max(380, window.innerHeight || 800);
    let initLeft = Math.max(16, vpW - portalWidth - 24);
    let initTop = Math.max(16, Math.round((vpH - portalHeight) / 2));

    const hostEl = document.getElementById(HOST_ID);
    if (hostEl && typeof hostEl.getBoundingClientRect === 'function') {
      const hr = hostEl.getBoundingClientRect();
      if (hr && hr.width > 0) {
        if (hr.left - portalWidth - 16 >= 12) {
          initLeft = hr.left - portalWidth - 16;
          initTop = Math.max(16, hr.top);
        } else if (hr.top - portalHeight - 14 >= 12) {
          initLeft = Math.min(vpW - portalWidth - 16, Math.max(12, hr.right - portalWidth));
          initTop = hr.top - portalHeight - 14;
        }
      }
    }
    const clamped = clampPortalCoords(initLeft, initTop, portalWidth, portalHeight);

    portalInstanceCounter += 1;
    const instanceId = 'jh_portal_' + Date.now() + '_' + portalInstanceCounter;

    const container = document.createElement('div');
    container.id = PORTAL_ID;
    container.setAttribute('data-jh-isolated-portal', '1');
    container.style.position = 'fixed';
    container.style.zIndex = '2147483647';
    container.style.left = clamped.left + 'px';
    container.style.top = clamped.top + 'px';
    container.style.width = portalWidth + 'px';
    container.style.height = portalHeight + 'px';
    container.style.borderRadius = '16px';
    container.style.overflow = 'hidden';
    container.style.boxShadow = '0 22px 54px rgba(2, 6, 23, 0.34)';
    container.style.background = 'transparent';
    container.style.pointerEvents = 'auto';

    const frame = document.createElement('iframe');
    frame.id = PORTAL_FRAME_ID;
    frame.setAttribute('title', 'Panel Terpisah Koreksi Jawaban & Lapor Bug');
    frame.setAttribute('allow', 'clipboard-read; clipboard-write');
    frame.style.width = '100%';
    frame.style.height = '100%';
    frame.style.border = '0';
    frame.style.display = 'block';
    frame.style.background = 'transparent';

    const modalBaseUrl =
      typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function'
        ? chrome.runtime.getURL('feedback-modal.html')
        : 'feedback-modal.html';
    frame.setAttribute('src', modalBaseUrl + '?id=' + encodeURIComponent(instanceId));

    container.appendChild(frame);
    (document.documentElement || document.body).appendChild(container);

    activeFeedbackPortal = {
      instanceId,
      mode: cleanMode,
      data: frozenData,
      left: clamped.left,
      top: clamped.top,
      width: portalWidth,
      height: portalHeight,
      containerEl: container,
      frameEl: frame,
      closeTimer: null,
    };

    frame.addEventListener('load', () => {
      if (!activeFeedbackPortal || activeFeedbackPortal.instanceId !== instanceId) return;
      try {
        if (frame.contentWindow) {
          frame.contentWindow.postMessage(buildPortalInitPayload(activeFeedbackPortal), '*');
        }
      } catch {}
    });

    return activeFeedbackPortal;
  }

  window.addEventListener('message', (ev) => {
    if (!activeFeedbackPortal || !activeFeedbackPortal.frameEl) return;
    const msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.instanceId !== activeFeedbackPortal.instanceId) return;
    if (activeFeedbackPortal.frameEl.contentWindow && ev.source !== activeFeedbackPortal.frameEl.contentWindow) {
      return;
    }

    if (msg.type === 'JH_MODAL_READY') {
      try {
        if (activeFeedbackPortal.frameEl.contentWindow) {
          activeFeedbackPortal.frameEl.contentWindow.postMessage(
            buildPortalInitPayload(activeFeedbackPortal),
            '*'
          );
        }
      } catch {}
      return;
    }

    if (msg.type === 'JH_MODAL_CLOSE') {
      closeFeedbackPortal();
      return;
    }

    if (msg.type === 'JH_MODAL_DRAG') {
      const dx = Number(msg.dx) || 0;
      const dy = Number(msg.dy) || 0;
      const next = clampPortalCoords(
        activeFeedbackPortal.left + dx,
        activeFeedbackPortal.top + dy,
        activeFeedbackPortal.width,
        activeFeedbackPortal.height
      );
      activeFeedbackPortal.left = next.left;
      activeFeedbackPortal.top = next.top;
      activeFeedbackPortal.containerEl.style.left = next.left + 'px';
      activeFeedbackPortal.containerEl.style.top = next.top + 'px';
      return;
    }

    if (msg.type === 'JH_MODAL_SUBMIT') {
      const submitMode = msg.mode === 'bug' ? 'bug' : 'correction';
      const cleanText = String(msg.text || '').trim();
      if (!cleanText) return;
      const frozenData = activeFeedbackPortal.data;
      if (submitMode === 'bug') {
        handleBugReportSubmit(frozenData, cleanText);
      } else {
        handleUserCorrectionSubmit(frozenData, cleanText);
      }
      try {
        if (activeFeedbackPortal.frameEl.contentWindow) {
          activeFeedbackPortal.frameEl.contentWindow.postMessage(
            {
              type: 'JH_MODAL_SAVED',
              instanceId: activeFeedbackPortal.instanceId,
              mode: submitMode,
              message:
                submitMode === 'bug'
                  ? 'Catatan bug tersimpan (tidak masuk Auto-Learn).'
                  : 'Koreksi tersimpan ke log & Auto-Learn!',
            },
            '*'
          );
        }
      } catch {}
      if (activeFeedbackPortal.closeTimer) {
        clearTimeout(activeFeedbackPortal.closeTimer);
      }
      if (msg.immediateClose) {
        closeFeedbackPortal();
      } else {
        const closingId = activeFeedbackPortal.instanceId;
        activeFeedbackPortal.closeTimer = setTimeout(() => {
          if (activeFeedbackPortal && activeFeedbackPortal.instanceId === closingId) {
            closeFeedbackPortal();
          }
        }, 420);
      }
    }
  });

  function ensureOverlay() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.style.position = 'fixed';
      host.style.zIndex = '2147483647';
      document.body.appendChild(host);
      host.attachShadow({ mode: 'open' });
    }
    applyOverlayPosition();
    return host.shadowRoot;
  }

  let activeFillRunId = 0;
  let isFillingAnswer = false;

  function cancelActiveFill() {
    activeFillRunId += 1;
    isFillingAnswer = false;
  }

  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function randomJitterMs(minMs, maxMs) {
    return Math.round(minMs + Math.random() * Math.max(0, maxMs - minMs));
  }

  function isFillCancelled(runId) {
    return runId !== activeFillRunId;
  }

  function blurExtensionHost() {
    try {
      const host = document.getElementById(HOST_ID);
      if (host && host.shadowRoot && host.shadowRoot.activeElement) {
        const shadowActive = host.shadowRoot.activeElement;
        if (typeof shadowActive.blur === 'function') shadowActive.blur();
      }
      const active = document.activeElement;
      if (active && (active.id === HOST_ID || (active.closest && active.closest('#' + HOST_ID)))) {
        if (typeof active.blur === 'function') active.blur();
      }
    } catch {}
  }

  function extractShortcutDigit(el) {
    if (!el || !el.querySelectorAll) return null;
    const explicit = el.querySelector('[data-test="challenge-choice-number"], kbd');
    if (explicit) {
      const t = (explicit.textContent || '').trim();
      if (/^[0-9]$/.test(t)) return t;
    }
    const leaves = el.querySelectorAll('span, div');
    for (let i = 0; i < leaves.length; i++) {
      const node = leaves[i];
      if (!node || node.children.length > 0) continue;
      if (node.closest && node.closest('[data-test="challenge-tap-token-text"]')) continue;
      const t = (node.textContent || '').trim();
      if (/^[0-9]$/.test(t)) return t;
    }
    // Cek sibling langsung di pembungkus 1-tombol jika Duolingo menaruh lencana angka di luar <button>
    const parent = el.parentElement;
    if (parent && parent.querySelectorAll && parent.querySelectorAll('button').length === 1) {
      const parentLeaves = parent.querySelectorAll('span, div, kbd');
      for (let i = 0; i < parentLeaves.length; i++) {
        const node = parentLeaves[i];
        if (!node || node.children.length > 0 || el.contains(node)) continue;
        const t = (node.textContent || '').trim();
        if (/^[0-9]$/.test(t)) return t;
      }
    }
    return null;
  }

  function getCleanInteractiveLabel(el) {
    if (!el) return '';
    const tokenText = el.querySelector && el.querySelector('[data-test="challenge-tap-token-text"]');
    if (tokenText && tokenText.textContent && tokenText.textContent.trim()) {
      return window.JuniorsHintsDict.cleanChoiceText(tokenText.textContent.trim());
    }
    const clone = el.cloneNode(true);
    stripNonTextUiControls(clone);
    return window.JuniorsHintsDict.cleanChoiceText(extractReadableText(clone));
  }

  function captureTileVisualState(btn) {
    if (!btn || !btn.isConnected) return 'disconnected';
    let bg = '';
    let border = '';
    let borderBottom = '';
    let color = '';
    let opacity = '';
    try {
      const cs = window.getComputedStyle(btn);
      bg = cs.backgroundColor || '';
      border = cs.borderColor || '';
      borderBottom = cs.borderBottomColor || '';
      color = cs.color || '';
      opacity = cs.opacity || '';
    } catch {}
    const childClasses = btn.querySelectorAll
      ? Array.from(btn.querySelectorAll('[class]'))
          .slice(0, 6)
          .map((c) => String(c.className || ''))
          .join('|')
      : '';
    return [
      btn.disabled ? 'D1' : 'D0',
      btn.getAttribute('aria-disabled') || '',
      btn.getAttribute('aria-pressed') || '',
      btn.getAttribute('aria-selected') || '',
      btn.getAttribute('aria-checked') || '',
      btn.getAttribute('data-test') || '',
      String(btn.className || ''),
      childClasses,
      bg,
      border,
      borderBottom,
      color,
      opacity,
    ].join('::');
  }

  function dispatchPointerClick(el) {
    if (!el || !el.isConnected) return;
    let cx = 0;
    let cy = 0;
    try {
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (r && r.width > 0 && r.height > 0) {
        cx = Math.round(r.left + r.width / 2);
        cy = Math.round(r.top + r.height / 2);
      }
    } catch {}
    const baseInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      buttons: 1,
      clientX: cx,
      clientY: cy,
    };
    try {
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, baseInit)));
      }
    } catch {}
    try {
      el.dispatchEvent(new MouseEvent('mousedown', baseInit));
    } catch {}
    try {
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerup', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 }, baseInit)));
      }
    } catch {}
    try {
      el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, baseInit, { buttons: 0 })));
    } catch {}
    try {
      el.dispatchEvent(new MouseEvent('click', Object.assign({}, baseInit, { buttons: 0 })));
    } catch {}
  }

  function pressKeyboardDigit(digit) {
    if (!/^[0-9]$/.test(String(digit || ''))) return false;
    blurExtensionHost();
    const d = String(digit);
    const code = 'Digit' + d;
    const keyCode = d.charCodeAt(0);
    const active = document.activeElement;
    const target =
      (active && active !== document.body && !isInsideExtensionUi(active)
        ? active
        : document.body) || document.documentElement;
    const evInit = {
      key: d,
      code,
      keyCode,
      which: keyCode,
      charCode: keyCode,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    try {
      target.dispatchEvent(new KeyboardEvent('keydown', evInit));
      target.dispatchEvent(new KeyboardEvent('keypress', evInit));
      target.dispatchEvent(new KeyboardEvent('keyup', evInit));
      return true;
    } catch {
      return false;
    }
  }

  function isChoiceMarkedSelected(el) {
    if (!el) return false;
    if (
      el.getAttribute('aria-checked') === 'true' ||
      el.getAttribute('aria-pressed') === 'true' ||
      el.getAttribute('aria-selected') === 'true'
    ) {
      return true;
    }
    const nested = el.querySelector && el.querySelector('input[type="radio"], input[type="checkbox"]');
    if (nested && nested.checked) return true;
    return false;
  }

  // Mengetik karakter demi karakter ke kolom isian secara alami lewat mesin input browser
  // (tanpa memodifikasi properti internal React / kode halaman Duolingo)
  async function typeTextNaturallyIntoField(field, text, runId) {
    if (!field || !field.isConnected || field.disabled || field.readOnly) {
      return false;
    }
    const cleanText = String(text || '').trim();
    if (!cleanText) return false;

    blurExtensionHost();
    field.focus();
    await sleepMs(randomJitterMs(45, 90));
    if (isFillCancelled(runId) || !field.isConnected) return false;

    // Bersihkan teks lama secara alami jika kolom belum kosong
    if (typeof field.value === 'string' && field.value.length > 0) {
      try {
        if (typeof field.select === 'function') {
          field.select();
        } else {
          document.execCommand('selectAll', false);
        }
        document.execCommand('delete', false);
      } catch {}
      await sleepMs(randomJitterMs(35, 70));
    }

    const chars = Array.from(cleanText);
    let insertedAny = false;
    for (let i = 0; i < chars.length; i++) {
      if (isFillCancelled(runId) || !field.isConnected || field.disabled || field.readOnly) {
        return false;
      }
      const ch = chars[i];
      if (document.activeElement !== field) {
        field.focus();
      }
      const keyCode = ch.charCodeAt(0);
      try {
        field.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: ch,
            keyCode,
            which: keyCode,
            bubbles: true,
            cancelable: true,
          })
        );
      } catch {}

      let okExec = false;
      try {
        okExec = document.execCommand('insertText', false, ch);
      } catch {
        okExec = false;
      }
      if (okExec) {
        insertedAny = true;
      }

      try {
        field.dispatchEvent(
          new KeyboardEvent('keyup', {
            key: ch,
            keyCode,
            which: keyCode,
            bubbles: true,
            cancelable: true,
          })
        );
      } catch {}

      const isPauseChar = ch === ' ' || /[.,!?;:'"]/.test(ch);
      const delay = isPauseChar ? randomJitterMs(55, 115) : randomJitterMs(26, 66);
      await sleepMs(delay);
    }

    const finalVal = typeof field.value === 'string' ? field.value.trim() : '';
    return insertedAny && finalVal.length > 0;
  }

  function findActiveChallengeRootForFill() {
    if (isStoryPage()) {
      const storiesRoot =
        document.querySelector('[data-test="stories-player"]') ||
        document.querySelector('main') ||
        document.body;
      if (storiesRoot) {
        const storyScope = findActiveStoryScope(storiesRoot);
        const activeEl = storyScope && storyScope.activeEl ? storyScope.activeEl : null;
        if (activeEl && activeEl !== storiesRoot) {
          const hasInsideControls =
            hasActiveInteractiveControls(activeEl) ||
            getStoryInteractiveChipButtons(activeEl).length > 0;
          if (hasInsideControls) {
            return activeEl;
          }
        }
        // Jika kontrol aktif berada di wadah terpisah di luar stories-element,
        // cari wadah aktif terakhir (tidak diikuti dialog baru di bawahnya) agar tidak pernah menyentuh soal lama!
        const activeGroup = findActiveStoryChoiceGroup(storiesRoot, storiesRoot);
        if (activeGroup && activeGroup.container) {
          return activeGroup.container;
        }
        const trailingTokens = getStoryInteractiveChipButtons(storiesRoot).filter(
          (item) => !hasFollowingDialogueElement(storiesRoot, item.el)
        );
        if (trailingTokens.length > 0 && trailingTokens[0].el) {
          // Cari leluhur bersama terdekat (LCA) agar soal 2 kolom seperti Story Match Pairs mencakup KEDUA kolom!
          let lca = trailingTokens[0].el.parentElement || storiesRoot;
          while (
            lca &&
            lca !== storiesRoot &&
            !trailingTokens.every((item) => lca.contains && lca.contains(item.el))
          ) {
            lca = lca.parentElement;
          }
          return lca || storiesRoot;
        }
        const trailingInput = Array.from(
          storiesRoot.querySelectorAll('input[type="text"], input:not([type]), textarea')
        ).find(
          (inp) =>
            !isInsideExtensionUi(inp) &&
            isElementVisible(inp) &&
            !isButtonDisabled(inp) &&
            !inp.readOnly &&
            !hasFollowingDialogueElement(storiesRoot, inp)
        );
        if (trailingInput) {
          return trailingInput.parentElement || storiesRoot;
        }
        return activeEl || storiesRoot;
      }
    }
    return (
      document.querySelector('[data-test~="challenge"]') ||
      document.querySelector('[data-test*="challenge"]') ||
      document.querySelector('[data-test="stories-player"]') ||
      document.querySelector('main') ||
      document.body
    );
  }

  function findEditableTextFields(root) {
    if (!root || !root.querySelectorAll) return [];
    const selector =
      'textarea[data-test="challenge-translate-input"], textarea, input[type="text"], input:not([type])';
    return Array.from(root.querySelectorAll(selector)).filter((el) => {
      if (!el || !el.isConnected) return false;
      if (el.closest && el.closest('#' + HOST_ID)) return false;
      if (el.disabled || el.readOnly || el.getAttribute('aria-disabled') === 'true') return false;
      return isElementVisible(el);
    });
  }

  function collectActiveChoiceButtons(root) {
    if (!root || !root.querySelectorAll) return [];
    const nodes = Array.from(
      root.querySelectorAll(
        '[data-test="challenge-choice"], [data-test="stories-choice"], [data-test*="stories-choice"], [role="radio"]'
      )
    ).filter((el) => {
      if (!el || !el.isConnected) return false;
      if (el.closest && el.closest('#' + HOST_ID)) return false;
      if (isButtonDisabled(el)) return false;
      return isElementVisible(el);
    });
    // Hindari duplikat pembungkus & anak (mis. [role="radio"] di dalam [data-test="challenge-choice"])
    return nodes.filter(
      (el) => !nodes.some((other) => other !== el && other.contains && other.contains(el))
    );
  }

  function getWordBankTokenButtonsForFill(root) {
    const wordBankBox = root.querySelector('[data-test="word-bank"]');
    const scope = wordBankBox || root;
    const raw = Array.from(
      scope.querySelectorAll(
        'button[data-test$="-challenge-tap-token"], button[data-test="challenge-tap-token"], [data-test="word-bank"] button, button[data-test*="stories-phrase-token"]'
      )
    ).filter((btn) => {
      if (!btn || !btn.isConnected) return false;
      if (btn.closest && btn.closest('#' + HOST_ID)) return false;
      if (isAudioOrIconButton(btn) || isFooterControlButton(btn)) return false;
      return isElementVisible(btn);
    });
    if (raw.length === 0 && isStoryPage()) {
      const storyChips = getStoryInteractiveChipButtons(scope).map((b) => b.el);
      if (storyChips.length > 0) {
        return { wordBankBox: null, buttons: storyChips };
      }
    }
    return { wordBankBox, buttons: raw };
  }

  function getSelectedAnswerTrayTokens(root, wordBankBox) {
    if (!wordBankBox) return [];
    const trayBtns = Array.from(
      root.querySelectorAll(
        'button[data-test$="-challenge-tap-token"], button[data-test="challenge-tap-token"]'
      )
    ).filter((btn) => {
      if (!btn || !btn.isConnected) return false;
      if (btn.closest && btn.closest('#' + HOST_ID)) return false;
      if (wordBankBox.contains(btn)) return false;
      if (isButtonDisabled(btn)) return false;
      return isElementVisible(btn);
    });
    return trayBtns
      .map((btn) => ({
        rect: btn.getBoundingClientRect(),
        text: getCleanInteractiveLabel(btn),
      }))
      .sort((a, b) =>
        Math.abs(a.rect.top - b.rect.top) > 14 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left
      )
      .map((x) => x.text)
      .filter(Boolean);
  }

  function normalizeMatchWord(w) {
    return window.JuniorsHintsDict.normalize(String(w || ''));
  }

  function canInsertAnswerForData(data) {
    if (!state.enableAnswerInsert || !data) return false;
    if (
      data.type === 'speaking' ||
      data.type === 'listen_match' ||
      data.type === 'story_line' ||
      data.type === 'story_standby' ||
      data.type === 'unsupported_course'
    ) {
      return false;
    }
    if (data.isTextInput && data.answer) return true;
    if (
      data.type === 'fill_blank' &&
      !data.isTextInput &&
      ((Array.isArray(data.blankParts) && data.blankParts.length > 0) ||
        (Array.isArray(data.wordOrder) && data.wordOrder.length > 0) ||
        Boolean(data.answer))
    ) {
      return true;
    }
    if (
      data.type === 'word_bank' &&
      ((Array.isArray(data.wordOrder) && data.wordOrder.length > 0) || Boolean(data.answer))
    ) {
      return true;
    }
    if (
      (data.type === 'multiple_choice' || data.type === 'story_mode') &&
      (typeof data.choiceIndex === 'number' || Boolean(data.answer))
    ) {
      return true;
    }
    const matchPairs =
      Array.isArray(data.matchedPairs) && data.matchedPairs.length > 0
        ? data.matchedPairs
        : Array.isArray(data.pairs)
        ? data.pairs
        : [];
    if (data.type === 'match_pairs' && matchPairs.length > 0) {
      return true;
    }
    return false;
  }

  async function insertAnswerIntoDuolingo(data, blankParts, runId) {
    const root = findActiveChallengeRootForFill();
    if (!root) return { ok: false, message: 'Area soal tidak ditemukan.' };

    // 1. Soal isian teks (terjemahan ketik, listening ketik, lengkapi kalimat tunggal/ganda)
    if (data.isTextInput && data.answer) {
      const fields = findEditableTextFields(root);
      if (fields.length === 0) {
        return { ok: false, message: 'Kolom ketik tidak ditemukan di layar.' };
      }

      let effectiveBlankParts =
        data.type === 'fill_blank' && Array.isArray(blankParts) && blankParts.length > 0
          ? blankParts.filter(Boolean)
          : [];
      if (data.type === 'fill_blank' && effectiveBlankParts.length === 0) {
        if (fields.length >= 2) {
          const splitMulti = window.JuniorsHintsDict.splitMultiBlankAnswerParts(
            data.answer,
            fields.length
          );
          if (splitMulti && splitMulti.length > 0) {
            effectiveBlankParts = splitMulti;
          }
        }
        if (effectiveBlankParts.length === 0 && data.blankTemplate) {
          const extracted =
            window.JuniorsHintsDict.extractMissingBlankParts(
              data.fullSentence || data.answer,
              data.blankTemplate
            ) ||
            window.JuniorsHintsDict.extractMissingBlankParts(data.answer, data.blankTemplate);
          if (extracted && Array.isArray(extracted.missingParts) && extracted.missingParts.length > 0) {
            effectiveBlankParts = extracted.missingParts;
          }
        }
      }

      const parts =
        data.type === 'fill_blank' && effectiveBlankParts.length > 0
          ? effectiveBlankParts
          : [data.answer];

      if (fields.length >= 2 && parts.length >= 2) {
        let filledCount = 0;
        const limit = Math.min(fields.length, parts.length);
        for (let i = 0; i < limit; i++) {
          if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
          const ok = await typeTextNaturallyIntoField(fields[i], parts[i], runId);
          if (ok) filledCount += 1;
          if (i < limit - 1) await sleepMs(randomJitterMs(160, 250));
        }
        if (filledCount === 0) {
          return { ok: false, message: 'Gagal mengetik otomatis — gunakan Salin.' };
        }
        return { ok: true, message: 'Terketik (' + filledCount + ' isian)!' };
      }

      // Guardrail keras untuk soal fill_blank: JANGAN pernah mengetik kalimat lengkap ke kolom isian 1 kata!
      if (data.type === 'fill_blank' && effectiveBlankParts.length === 0 && data.blankTemplate) {
        const fixedWords = window.JuniorsHintsDict.normalize(
          String(data.blankTemplate).replace(/___+/g, '')
        )
          .split(' ')
          .filter((w) => w.length >= 2);
        const ansWords = window.JuniorsHintsDict.normalize(data.answer).split(' ').filter(Boolean);
        const overlapCount = fixedWords.filter((w) => ansWords.includes(w)).length;
        if (fixedWords.length >= 2 && ansWords.length >= 4 && overlapCount >= 2) {
          return { ok: false, message: 'Kata isian belum terisolasi — cek kalimat lengkap.' };
        }
      }

      const targetText =
        data.type === 'fill_blank' && parts.length >= 1 ? parts[0] : data.answer;
      const typedOk = await typeTextNaturallyIntoField(fields[0], targetText, runId);
      if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
      return typedOk
        ? { ok: true, message: 'Terketik!' }
        : { ok: false, message: 'Gagal mengetik otomatis — gunakan Salin.' };
    }

    // 2. Soal Susun Blok Kata (Word Bank, Story tap tokens, & challenge-tapComplete)
    if (data.type === 'word_bank' || (data.type === 'fill_blank' && !data.isTextInput)) {
      const rawTargets =
        data.type === 'fill_blank' && Array.isArray(blankParts) && blankParts.length > 0
          ? blankParts
          : Array.isArray(data.wordOrder) && data.wordOrder.length > 0
          ? data.wordOrder
          : String(data.answer || '')
              .split(/\\s+/)
              .map((w) => w.trim())
              .filter(Boolean);
      if (rawTargets.length === 0) {
        return { ok: false, message: 'Urutan kata belum tersedia.' };
      }

      const initialBank = getWordBankTokenButtonsForFill(root);
      const alreadyPicked = getSelectedAnswerTrayTokens(root, initialBank.wordBankBox);
      let startIdx = 0;
      if (alreadyPicked.length > 0 && alreadyPicked.length <= rawTargets.length) {
        let matchesPrefix = true;
        for (let i = 0; i < alreadyPicked.length; i++) {
          if (normalizeMatchWord(alreadyPicked[i]) !== normalizeMatchWord(rawTargets[i])) {
            matchesPrefix = false;
            break;
          }
        }
        if (matchesPrefix) startIdx = alreadyPicked.length;
      }

      if (startIdx >= rawTargets.length) {
        return { ok: true, message: 'Sudah tersusun!' };
      }

      const usedButtons = new Set();
      let placedCount = 0;
      let usedKeyboardCount = 0;

      for (let i = startIdx; i < rawTargets.length; i++) {
        if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
        const targetWord = rawTargets[i];
        const targetNorm = normalizeMatchWord(targetWord);
        const targetRaw = String(targetWord || '').trim();
        const targetExact = targetRaw.toLowerCase();

        const currentBank = getWordBankTokenButtonsForFill(root);
        const candidates = currentBank.buttons.filter(
          (btn) => !usedButtons.has(btn) && !isButtonDisabled(btn)
        );
        let matchBtn = candidates.find(
          (btn) => getCleanInteractiveLabel(btn).trim() === targetRaw
        );
        if (!matchBtn) {
          matchBtn = candidates.find(
            (btn) => getCleanInteractiveLabel(btn).trim().toLowerCase() === targetExact
          );
        }
        if (!matchBtn) {
          matchBtn = candidates.find(
            (btn) => normalizeMatchWord(getCleanInteractiveLabel(btn)) === targetNorm
          );
        }
        if (!matchBtn) continue;

        let consumed = false;
        const digit = extractShortcutDigit(matchBtn);
        if (digit) {
          pressKeyboardDigit(digit);
          await sleepMs(115);
          if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
          consumed =
            !matchBtn.isConnected ||
            isButtonDisabled(matchBtn) ||
            (currentBank.wordBankBox && !currentBank.wordBankBox.contains(matchBtn));
          if (consumed) usedKeyboardCount += 1;
        }
        if (!consumed) {
          blurExtensionHost();
          matchBtn.click();
          consumed = true;
        }
        usedButtons.add(matchBtn);
        placedCount += 1;
        if (i < rawTargets.length - 1) {
          await sleepMs(randomJitterMs(105, 185));
        }
      }

      if (placedCount === 0) {
        return { ok: false, message: 'Kepingan kata tidak cocok di layar.' };
      }
      return {
        ok: true,
        message: usedKeyboardCount > 0 ? 'Tersusun (Keyboard)!' : 'Tersusun!',
      };
    }

    // 3. Soal Pilihan Ganda & Pilihan Mode Story (prioritaskan shortcut angka keyboard!)
    if (data.type === 'multiple_choice' || data.type === 'story_mode') {
      const resolveChoicePool = (scopeNode) => {
        const explicitChoices = collectActiveChoiceButtons(scopeNode);
        if (explicitChoices.length > 0) {
          return { buttons: explicitChoices, isInlineChip: false };
        }
        if (isStoryPage()) {
          const inlineChips = getStoryInteractiveChipButtons(scopeNode).map((b) => b.el);
          if (inlineChips.length > 0) {
            return { buttons: inlineChips, isInlineChip: true };
          }
        }
        return { buttons: [], isInlineChip: false };
      };

      // Sub-kasus: soal pilihan ganda / Story dengan 2+ blank berurutan (mis. "A / B")
      const multiBlankChoices =
        Array.isArray(blankParts) && blankParts.length >= 2
          ? blankParts.filter(Boolean)
          : [];
      if (multiBlankChoices.length >= 2) {
        let clickedParts = 0;
        for (let bIdx = 0; bIdx < multiBlankChoices.length; bIdx++) {
          if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
          const activeScope = findActiveChallengeRootForFill() || root;
          const pool = resolveChoicePool(activeScope);
          if (pool.buttons.length === 0) break;
          const partNorm = normalizeMatchWord(multiBlankChoices[bIdx]);
          let matchBtn = pool.buttons.find(
            (el) => normalizeMatchWord(getCleanInteractiveLabel(el)) === partNorm
          );
          if (!matchBtn && partNorm) {
            matchBtn = pool.buttons.find((el) => {
              const n = normalizeMatchWord(getCleanInteractiveLabel(el));
              return n && (n.includes(partNorm) || partNorm.includes(n));
            });
          }
          if (!matchBtn) break;
          blurExtensionHost();
          matchBtn.click();
          clickedParts += 1;
          if (bIdx < multiBlankChoices.length - 1) {
            await sleepMs(260);
          }
        }
        if (clickedParts > 0) {
          return { ok: true, message: 'Terpilih (' + clickedParts + ' bagian)!' };
        }
      }

      const initialPool = resolveChoicePool(root);
      const choiceButtons = initialPool.buttons;
      if (choiceButtons.length === 0) {
        // Beberapa soal Mode Story memakai kepingan kata (tap tokens) alih-alih radio choices
        const bank = getWordBankTokenButtonsForFill(root);
        if (bank.buttons.length > 0 && data.answer) {
          const singleParts =
            Array.isArray(blankParts) && blankParts.length > 0 ? blankParts : [data.answer];
          return insertAnswerIntoDuolingo(
            Object.assign({}, data, { type: 'word_bank', wordOrder: singleParts }),
            singleParts,
            runId
          );
        }
        return { ok: false, message: 'Opsi pilihan tidak ditemukan.' };
      }

      let targetIdx = -1;
      const ansNorm = normalizeMatchWord(data.answer);
      if (
        !initialPool.isInlineChip &&
        typeof data.choiceIndex === 'number' &&
        data.choiceIndex >= 0 &&
        data.choiceIndex < choiceButtons.length
      ) {
        const idxLabelNorm = normalizeMatchWord(getCleanInteractiveLabel(choiceButtons[data.choiceIndex]));
        if (!ansNorm || !idxLabelNorm || idxLabelNorm === ansNorm || idxLabelNorm.includes(ansNorm) || ansNorm.includes(idxLabelNorm)) {
          targetIdx = data.choiceIndex;
        }
      }
      if (targetIdx < 0 && ansNorm) {
        targetIdx = choiceButtons.findIndex(
          (el) => normalizeMatchWord(getCleanInteractiveLabel(el)) === ansNorm
        );
      }
      if (targetIdx < 0 && ansNorm) {
        targetIdx = choiceButtons.findIndex((el) => {
          const n = normalizeMatchWord(getCleanInteractiveLabel(el));
          return n && (n.includes(ansNorm) || ansNorm.includes(n));
        });
      }
      if (targetIdx < 0) {
        return { ok: false, message: 'Pilihan jawaban tidak ditemukan.' };
      }

      const targetBtn = choiceButtons[targetIdx];
      if (!initialPool.isInlineChip) {
        const explicitDigit = extractShortcutDigit(targetBtn);
        const digitToTry = explicitDigit || (targetIdx < 9 ? String(targetIdx + 1) : null);
        if (digitToTry) {
          pressKeyboardDigit(digitToTry);
          await sleepMs(120);
          if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
          if (isChoiceMarkedSelected(targetBtn)) {
            return { ok: true, message: 'Terpilih (Tombol ' + digitToTry + ')!' };
          }
        }
      }
      blurExtensionHost();
      targetBtn.click();
      return { ok: true, message: 'Terpilih!' };
    }

    // 4. Soal Pasangkan Kata (Match Pairs)
    //    Gunakan detektor kepingan yang sama persis dengan detectChallenge(), pisah kolom Kiri/Kanan secara geometris,
    //    deteksi perubahan visual/DOM (class/style/aria/disabled) agar shortcut angka TIDAK pernah double-toggle membatalkan pilihan,
    //    dan catat jejak debug lengkap (insertDebug) ke sesi & log Cloud SQL!
    function resolvePairsToInsertList(d) {
      if (Array.isArray(d.matchedPairs) && d.matchedPairs.length > 0) return d.matchedPairs;
      if (Array.isArray(d.pairs) && d.pairs.length > 0) return d.pairs;
      const rawAns = String(d.answer || '').trim();
      if (!rawAns) return [];
      const parsed = [];
      for (const line of rawAns.split(/\\r?\\n/)) {
        const m = line.match(/^\\s*(.+?)\\s*(?:->|→)\\s*(.+?)\\s*$/);
        if (m && m[1] && m[2]) {
          parsed.push({ left: m[1].trim(), right: m[2].trim() });
        }
      }
      return parsed;
    }

    function collectMatchButtonsSplit(scopeRoot) {
      const classified = getTapTokenButtonsClassified(scopeRoot);
      const rawItems = [];
      const seen = new Set();
      for (const item of classified.textTokens) {
        if (!item || !item.el || seen.has(item.el)) continue;
        seen.add(item.el);
        rawItems.push({ el: item.el, text: item.text || extractTapTokenText(item.el) });
      }
      const fallbackNodes = Array.from(
        scopeRoot.querySelectorAll(
          'button[data-test$="-challenge-tap-token"], button[data-test="challenge-tap-token"], button[data-test*="tap-token"], button[data-test*="stories-match-token"], [role="button"][data-test*="tap-token"]'
        )
      );
      for (const btn of fallbackNodes) {
        if (!btn || seen.has(btn)) continue;
        seen.add(btn);
        const lbl = extractTapTokenText(btn);
        if (lbl) rawItems.push({ el: btn, text: lbl });
      }

      const active = rawItems.filter((item) => {
        const btn = item.el;
        if (!btn || !btn.isConnected) return false;
        if (isInsideExtensionUi(btn)) return false;
        if (isButtonDisabled(btn) || isFooterControlButton(btn)) return false;
        if (!item.text) return false;
        return isElementVisible(btn);
      });

      const withRect = active.map((item) => {
        const r = item.el.getBoundingClientRect ? item.el.getBoundingClientRect() : null;
        return {
          el: item.el,
          text: item.text,
          norm: normalizeMatchWord(item.text),
          left: r ? r.left : 0,
          top: r ? r.top : 0,
          width: r ? r.width : 0,
        };
      });

      let leftCol = [];
      let rightCol = [];
      const validRects = withRect.filter((x) => x.width > 0);
      if (validRects.length === withRect.length && validRects.length >= 2) {
        const xs = validRects.map((x) => x.left);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        if (maxX - minX > 60) {
          const midX = (minX + maxX) / 2;
          leftCol = validRects.filter((x) => x.left <= midX).sort((a, b) => a.top - b.top);
          rightCol = validRects.filter((x) => x.left > midX).sort((a, b) => a.top - b.top);
        }
      }
      return { all: withRect, leftCol, rightCol };
    }

    async function activateMatchTile(btn, partnerBtn, digit, runId) {
      const btnBefore = captureTileVisualState(btn);
      const partnerBefore = partnerBtn ? captureTileVisualState(partnerBtn) : '';
      const didReact = () => {
        if (!btn.isConnected || isButtonDisabled(btn) || isChoiceMarkedSelected(btn)) return true;
        if (captureTileVisualState(btn) !== btnBefore) return true;
        if (partnerBtn) {
          if (!partnerBtn.isConnected || isButtonDisabled(partnerBtn)) return true;
          if (captureTileVisualState(partnerBtn) !== partnerBefore) return true;
        }
        return false;
      };

      // Strategi 1: Shortcut angka keyboard Duolingo (1-5 kiri, 6-0 kanan)
      if (digit) {
        pressKeyboardDigit(digit);
        await sleepMs(105);
        if (isFillCancelled(runId)) return { ok: false, cancelled: true, method: 'x' };
        if (didReact()) {
          return { ok: true, method: 'k' + digit };
        }
      }

      // Strategi 2: Klik native button.click() HANYA jika shortcut keyboard tidak mengubah state visual/DOM sama sekali
      blurExtensionHost();
      btn.click();
      await sleepMs(100);
      if (isFillCancelled(runId)) return { ok: false, cancelled: true, method: 'x' };
      if (didReact()) {
        return { ok: true, method: 'c' };
      }

      // Strategi 3: Urutan lengkap pointerdown -> mousedown -> pointerup -> mouseup -> click
      blurExtensionHost();
      dispatchPointerClick(btn);
      await sleepMs(100);
      if (isFillCancelled(runId)) return { ok: false, cancelled: true, method: 'x' };
      if (didReact()) {
        return { ok: true, method: 'p' };
      }

      return { ok: false, method: '0' };
    }

    const pairsToInsert = resolvePairsToInsertList(data);
    if (data.type === 'match_pairs' && pairsToInsert.length > 0) {
      const rootAttr = root && root.getAttribute ? String(root.getAttribute('data-test') || root.tagName || '').slice(0, 36) : '';
      const initialPool = collectMatchButtonsSplit(root);
      const sampleItem = initialPool.all[0];
      const sampleStr = sampleItem
        ? 's0:' +
          sampleItem.el.tagName.toLowerCase() +
          '(' +
          String(sampleItem.el.getAttribute('data-test') || '').slice(0, 32) +
          ',lbl="' +
          sampleItem.text.slice(0, 18) +
          '",dig=' +
          (extractShortcutDigit(sampleItem.el) || '-') +
          ',ap=' +
          (sampleItem.el.getAttribute('aria-pressed') || '-') +
          ')'
        : 's0:none';

      let tappedPairsCount = 0;
      let reactedPairsCount = 0;
      let verifiedDisabledCount = 0;
      const methodStats = { k: 0, c: 0, p: 0, f: 0 };
      const pairTraces = [];

      function buildMatchDebugSummary() {
        return (
          'fill[match,root=' +
          rootAttr.replace(/\\s+/g, '_') +
          ',pairs=' +
          pairsToInsert.length +
          ',toks=' +
          initialPool.all.length +
          '(L' +
          initialPool.leftCol.length +
          '/R' +
          initialPool.rightCol.length +
          '),tap=' +
          tappedPairsCount +
          ',chg=' +
          reactedPairsCount +
          ',dis=' +
          verifiedDisabledCount +
          ',m=K' +
          methodStats.k +
          '/C' +
          methodStats.c +
          '/P' +
          methodStats.p +
          '/F' +
          methodStats.f +
          ' | ' +
          pairTraces.join(';') +
          ' | ' +
          sampleStr +
          ']'
        ).slice(0, 480);
      }

      function saveMatchDebugSummary() {
        const line = buildMatchDebugSummary();
        try {
          const fbKey = makeFeedbackKey(data);
          const sess = ensureChallengeSession(fbKey);
          sess.lastInsertDebug = line;
        } catch {}
        return line;
      }

      for (let p = 0; p < pairsToInsert.length; p++) {
        if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };
        const pair = pairsToInsert[p];
        if (!pair || !pair.left || !pair.right) continue;

        const pool = collectMatchButtonsSplit(root);
        const leftNorm = normalizeMatchWord(pair.left);
        const rightNorm = normalizeMatchWord(pair.right);

        let leftItem = null;
        let rightItem = null;
        if (pool.leftCol.length > 0 && pool.rightCol.length > 0) {
          leftItem = pool.leftCol.find((x) => x.norm === leftNorm) || null;
          rightItem = pool.rightCol.find((x) => x.norm === rightNorm) || null;
          // Jika urutan pasangan dari solver terbalik kolomnya, cek sisi sebaliknya
          if (!leftItem || !rightItem) {
            const swapL = pool.rightCol.find((x) => x.norm === leftNorm) || null;
            const swapR = pool.leftCol.find((x) => x.norm === rightNorm) || null;
            if (swapL && swapR) {
              leftItem = swapR;
              rightItem = swapL;
            }
          }
        }
        if (!leftItem || !rightItem) {
          leftItem = pool.all.find((x) => x.norm === leftNorm) || null;
          rightItem = pool.all.find((x) => x !== leftItem && x.norm === rightNorm) || null;
        }
        if (!leftItem || !rightItem) {
          pairTraces.push(
            'p' + p + ':miss(' + (leftItem ? 'R:' + pair.right.slice(0, 12) : 'L:' + pair.left.slice(0, 12)) + ')'
          );
          methodStats.f += 1;
          saveMatchDebugSummary();
          continue;
        }

        const leftBtn = leftItem.el;
        const rightBtn = rightItem.el;
        const leftDigit = extractShortcutDigit(leftBtn);
        const rightDigit = extractShortcutDigit(rightBtn);

        const leftRes = await activateMatchTile(leftBtn, null, leftDigit, runId);
        if (leftRes.cancelled) return { ok: false, cancelled: true, message: 'Dibatalkan' };
        await sleepMs(randomJitterMs(125, 190));
        if (isFillCancelled(runId)) return { ok: false, cancelled: true, message: 'Dibatalkan' };

        const rightRes = await activateMatchTile(rightBtn, leftBtn, rightDigit, runId);
        if (rightRes.cancelled) return { ok: false, cancelled: true, message: 'Dibatalkan' };

        if (
          (leftBtn.isConnected && !isButtonDisabled(leftBtn)) ||
          (rightBtn.isConnected && !isButtonDisabled(rightBtn))
        ) {
          await sleepMs(135);
        }
        const lDis = !leftBtn.isConnected || isButtonDisabled(leftBtn) ? 1 : 0;
        const rDis = !rightBtn.isConnected || isButtonDisabled(rightBtn) ? 1 : 0;
        const bothReacted = Boolean(leftRes.ok || rightRes.ok || lDis || rDis);

        tappedPairsCount += 1;
        if (bothReacted) reactedPairsCount += 1;
        if (lDis && rDis) verifiedDisabledCount += 1;

        for (const r of [leftRes, rightRes]) {
          if (r.method && r.method[0] === 'k') methodStats.k += 1;
          else if (r.method === 'c') methodStats.c += 1;
          else if (r.method === 'p') methodStats.p += 1;
          else methodStats.f += 1;
        }
        pairTraces.push(
          'p' + p + ':' + leftRes.method + '>' + rightRes.method + '(d' + lDis + '/' + rDis + ')'
        );
        saveMatchDebugSummary();

        if (p < pairsToInsert.length - 1) {
          await sleepMs(randomJitterMs(190, 270));
        }
      }

      const debugSummary = saveMatchDebugSummary();

      if (tappedPairsCount === 0) {
        return { ok: false, message: 'Kepingan pasangan tidak ditemukan.', debugSummary };
      }
      if (reactedPairsCount === 0) {
        // Catat otomatis log diagnostik pasif jika 0 kepingan bereaksi agar penyebabnya langsung terlihat di Cloud SQL!
        try {
          persistFeedbackData(data, 'dislike', 1, false, [], {
            captureMode: 'passive_expanded',
            passiveOutcome: 'eval_mismatch',
            userNote: 'Auto-debug match_pairs: 0 kepingan bereaksi saat Masukkan Jawaban',
          });
        } catch {}
        return { ok: false, message: 'Gagal klik otomatis (cek log)', debugSummary };
      }
      return {
        ok: true,
        message:
          (verifiedDisabledCount > 0 ? verifiedDisabledCount : reactedPairsCount) +
          ' pasangan dipilih!',
        debugSummary,
      };
    }

    return { ok: false, message: 'Tipe soal ini tidak mendukung isi otomatis.' };
  }

  function removeOverlay() {
    cancelActiveFill();
    const host = document.getElementById(HOST_ID);
    if (host) host.remove();
  }

  function queryAiFallback(data, extra) {
    const ext = extra || {};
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
            blankTemplate: data.blankTemplate,
            leftColumn: data.leftColumn,
            rightColumn: data.rightColumn,
            storyContext: data.storyContext,
            rejectedAnswers: Array.isArray(ext.rejectedAnswers) ? ext.rejectedAnswers : undefined,
            retryAttempt: typeof ext.retryAttempt === 'number' ? ext.retryAttempt : undefined,
            domSummary: typeof ext.domSummary === 'string' ? ext.domSummary : undefined,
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

  function handleLikeFeedback(data) {
    if (!data) return;
    const fbKey = makeFeedbackKey(data);
    const session = ensureChallengeSession(fbKey);
    if (session.gaveUp) return;
    if (session.reevaluating) {
      session.reevaluating = false;
      session.correctionEpoch = (session.correctionEpoch || 0) + 1;
    }
    session.vote = 'like';

    // Auto-Learn Verified-Only: saat pengguna klik Like, simpan jawaban terverifikasi ke Auto-Learn
    if (
      state.autoLearn &&
      data.answer &&
      data.type !== 'story_mode' &&
      data.type !== 'speaking_hint' &&
      data.type !== 'match_pairs' &&
      data.type !== 'listen_match'
    ) {
      const answerToLearn =
        data.type === 'fill_blank' && data.fullSentence ? data.fullSentence : data.answer;
      if (answerToLearn && !isAnswerTooShortForPrompt(data.promptText, answerToLearn)) {
        persistLearnedEntry(
          data.promptText,
          answerToLearn,
          'Terverifikasi benar via tombol Like (Auto-Learn).',
          data.resolvedDirection
        );
      }
    }

    persistFeedbackData(
      data,
      'like',
      Math.min(MAX_DISLIKES, session.dislikeCount + 1),
      false,
      session.rejectedAnswers
    );
    renderPopup(data, {
      vote: 'like',
      dislikeCount: session.dislikeCount,
      feedbackMsg: 'Terima kasih! Jawaban ditandai benar & disimpan ke Auto-Learn.',
    });
  }

  async function handleDislikeFeedback(data) {
    if (!data) return;
    const fbKey = makeFeedbackKey(data);
    const session = ensureChallengeSession(fbKey);
    if (session.gaveUp || session.reevaluating) return;

    const wrongAnswer = String(data.answer || data.storyHintSummary || '').trim();
    if (wrongAnswer && !window.JuniorsHintsDict.isRejectedAnswer(wrongAnswer, session.rejectedAnswers)) {
      session.rejectedAnswers = [...session.rejectedAnswers, wrongAnswer].slice(-12);
    }
    session.dislikeCount += 1;
    session.vote = 'dislike';
    session.showCorrectionBox = true;

    // Hapus jawaban salah dari Auto-Learn agar tidak pernah terulang otomatis
    if (wrongAnswer) {
      removeLearnedEntry(data.promptText, wrongAnswer, data.resolvedDirection);
    }

    // Bersihkan cache AI & kunci bank kata agar halaman dievaluasi ulang dari nol
    aiCache.delete(makeCacheKey(data));
    state.wordBankSnapshot = { key: '', tiles: [] };

    // Jangan pernah memblokir UI menunggu screenshot! Ambil screenshot di latar belakang dan tempelkan ke log setelah selesai.
    function attachScreenshotLater(logId) {
      if (!logId || !state.captureScreenshotOnDislike) return;
      captureDownscaledScreenshot().then((shot) => {
        if (!shot) return;
        const idx = state.feedbackLogs.findIndex((r) => r && r.id === logId);
        if (idx === -1) return;
        const patched = Object.assign({}, state.feedbackLogs[idx], {
          screenshotDataUrl: shot.dataUrl,
          screenshotMeta: shot.meta,
        });
        const nextLogs = pruneOldScreenshotsInLogs([
          ...state.feedbackLogs.slice(0, idx),
          patched,
          ...state.feedbackLogs.slice(idx + 1),
        ]);
        state.feedbackLogs = nextLogs;
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ feedbackLogs: state.feedbackLogs });
        }
      });
    }

    // Pastikan banner Check yang sudah muncul di layar sempat dipindai sebelum memutuskan apakah perlu evaluasi ulang AI
    if (!session.duolingoOfficialAnswer && isCheckBannerVisible()) {
      scanDuolingoCheckBanner();
    }

    // Jika solusi resmi Duolingo sudah muncul di layar/sesi, cukup catat Dislike & tampilkan kotak koreksi opsional TANPA evaluasi ulang AI!
    const hasOfficialAlready = Boolean(session.duolingoOfficialAnswer) || isCheckBannerVisible();
    if (hasOfficialAlready) {
      session.reevaluating = false;
      const savedOfficialDislike = persistFeedbackData(
        data,
        'dislike',
        session.dislikeCount,
        false,
        session.rejectedAnswers,
        {
          ...(session.duolingoVerdict ? { duolingoVerdict: session.duolingoVerdict } : {}),
          ...(session.duolingoOfficialAnswer
            ? { duolingoOfficialAnswer: session.duolingoOfficialAnswer }
            : {}),
        }
      );
      attachScreenshotLater(savedOfficialDislike && savedOfficialDislike.id);
      renderPopup(data, {
        vote: 'dislike',
        dislikeCount: session.dislikeCount,
        screenshotCaptured: Boolean(state.captureScreenshotOnDislike),
        feedbackMsg:
          'Dislike dicatat — solusi resmi Duolingo sudah tersedia (evaluasi ulang AI dilewati).',
        forceRerender: true,
      });
      return;
    }

    // 3x Dislike -> berhenti total secara instan & tampilkan kotak koreksi manual
    if (session.dislikeCount >= MAX_DISLIKES) {
      session.gaveUp = true;
      session.reevaluating = false;
      const savedGiveUp = persistFeedbackData(
        data,
        'dislike',
        MAX_DISLIKES,
        true,
        session.rejectedAnswers
      );
      attachScreenshotLater(savedGiveUp && savedGiveUp.id);
      renderPopup(data, {
        gaveUp: true,
        dislikeCount: session.dislikeCount,
        screenshotCaptured: Boolean(state.captureScreenshotOnDislike),
        focusCorrection: true,
        forceRerender: true,
      });
      return;
    }

    // Dislike ke-1 atau ke-2 -> langsung buka kotak koreksi manual + tampilkan semua tombol tanpa delay (0ms),
    // lalu jalankan evaluasi ulang AI & pengambilan screenshot secara paralel di latar belakang.
    const saved = persistFeedbackData(
      data,
      'dislike',
      session.dislikeCount,
      false,
      session.rejectedAnswers
    );
    attachScreenshotLater(saved && saved.id);
    session.reevaluating = true;

    const freshDetected = detectChallenge();
    // Jangan pernah turunkan soal aktif (khususnya story_line dari 'Terjemahkan Dialog Ini') menjadi story_standby!
    const keepCurrentData =
      !freshDetected ||
      freshDetected.type === 'story_standby' ||
      freshDetected.type === 'unsupported_course' ||
      (data.type === 'story_line' && freshDetected.type !== 'story_line');
    const baseTarget = keepCurrentData ? data : freshDetected;
    const mergedTarget = {
      ...baseTarget,
      answer: data.answer || baseTarget.answer,
      fullSentence: data.fullSentence || baseTarget.fullSentence,
      blankParts: data.blankParts || baseTarget.blankParts,
      wordOrder: data.wordOrder || baseTarget.wordOrder,
      choiceIndex:
        typeof data.choiceIndex === 'number' ? data.choiceIndex : baseTarget.choiceIndex,
      resolvedDirection:
        baseTarget.resolvedDirection || data.resolvedDirection || 'en-it',
    };
    const domSummary = buildDomSummaryText(saved.domSnapshot);
    const activeSig = state.lastSignature;

    renderPopup(mergedTarget, {
      loadingAi: true,
      retryAttempt: session.dislikeCount,
      focusCorrection: true,
      forceRerender: true,
    });

    try {
      await triggerAiSolve(mergedTarget, activeSig, true, {
        rejectedAnswers: [...session.rejectedAnswers],
        retryAttempt: session.dislikeCount,
        domSummary,
      });
    } finally {
      session.reevaluating = false;
    }
  }

  function renderPopup(data, options) {
    const opts = options || {};
    if (!state.enabled || !data) {
      removeOverlay();
      return;
    }
    state.lastRenderedData = data;

    const fbKey = makeFeedbackKey(data);
    const session = ensureChallengeSession(fbKey);
    const isGaveUp = Boolean(opts.gaveUp || session.gaveUp);
    const activeVote = opts.vote || session.vote;
    const dislikeCount =
      typeof opts.dislikeCount === 'number' ? opts.dislikeCount : session.dislikeCount;
    const retryAttempt =
      typeof opts.retryAttempt === 'number' ? opts.retryAttempt : dislikeCount;

    const shadow = ensureOverlay();
    const effectiveTheme = resolveEffectiveTheme();

    const getExtensionIconUrl = (file) =>
      typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function'
        ? chrome.runtime.getURL('icons/' + file)
        : '';
    const fabIconUrl = getExtensionIconUrl('icon128.png');

    // Mode Terlipat Jadi Ikon (untuk belajar mandiri tanpa spoiler; klik untuk membuka hint)
    if (state.popupCollapsed && !opts.forceExpand) {
      const fabVisualHtml = fabIconUrl
        ? \`<img src="\${fabIconUrl}" alt="" class="fab-logo" draggable="false" />\`
        : \`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/>
            <path d="M9 18h6"/>
            <path d="M10 22h4"/>
          </svg>\`;
      shadow.innerHTML = \`
        <style>
          .collapsed-fab {
            position: relative;
            width: 52px;
            height: 52px;
            border-radius: 15px;
            border: 2px solid #0284c7;
            background: #ffffff;
            color: #0369a1;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            box-shadow: 0 10px 26px rgba(2, 106, 167, 0.32);
            padding: 0;
            overflow: visible;
            user-select: none;
            touch-action: none;
            transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
          }
          .collapsed-fab:hover {
            transform: scale(1.06);
            box-shadow: 0 12px 30px rgba(2, 106, 167, 0.42);
            border-color: #38bdf8;
          }
          .collapsed-fab[data-theme="dark"] {
            background: #131f24;
            border-color: #38bdf8;
            color: #38bdf8;
            box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
          }
          .fab-logo {
            width: 100%;
            height: 100%;
            object-fit: cover;
            border-radius: 13px;
            display: block;
            pointer-events: none;
          }
          .fab-dot {
            position: absolute;
            top: -3px;
            right: -3px;
            width: 11px;
            height: 11px;
            border-radius: 999px;
            background: #f97316;
            border: 2px solid #ffffff;
          }
          .collapsed-fab[data-theme="dark"] .fab-dot {
            border-color: #131f24;
          }
        </style>
        <button
          type="button"
          id="pd-expand-fab"
          class="collapsed-fab"
          data-theme="\${effectiveTheme}"
          aria-expanded="false"
          aria-label="Buka Hint Junior's Hints"
          title="Buka Hint Junior's Hints (seret untuk memindahkan)"
        >
          \${fabVisualHtml}
          <span class="fab-dot" aria-hidden="true"></span>
        </button>
      \`;

      const fabBtn = shadow.getElementById('pd-expand-fab');
      if (fabBtn) {
        let dragMoved = false;
        fabBtn.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0) return;
          const host = document.getElementById(HOST_ID);
          if (!host) return;
          dragMoved = false;
          const startX = ev.clientX;
          const startY = ev.clientY;
          const rect = host.getBoundingClientRect();
          const offsetX = ev.clientX - rect.left;
          const offsetY = ev.clientY - rect.top;

          const onMove = (moveEv) => {
            const dx = moveEv.clientX - startX;
            const dy = moveEv.clientY - startY;
            if (!dragMoved && Math.hypot(dx, dy) < 5) return;
            dragMoved = true;
            state.isDragging = true;
            const vpW = Math.max(320, window.innerWidth || 1280);
            const vpH = Math.max(320, window.innerHeight || 800);
            const left = clampNum(moveEv.clientX - offsetX, 10, Math.max(10, vpW - 58));
            const top = clampNum(moveEv.clientY - offsetY, 10, Math.max(10, vpH - 58));
            host.style.left = Math.round(left) + 'px';
            host.style.top = Math.round(top) + 'px';
            host.style.right = 'auto';
            host.style.bottom = 'auto';
            state.customPosition = { left: Math.round(left), top: Math.round(top) };
          };

          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            if (dragMoved) {
              state.isDragging = false;
              if (state.customPosition) {
                state.popupPosition = 'custom';
                if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
                  chrome.storage.sync.set({
                    popupPosition: 'custom',
                    customPosition: state.customPosition,
                  });
                }
              }
            }
          };

          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });

        fabBtn.addEventListener('click', () => {
          if (dragMoved) return;
          state.popupCollapsed = false;
          if (!state.studyModeAutoCollapse && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
            chrome.storage.sync.set({ popupCollapsed: false });
          }
          const pending = state.pendingAiPayload;
          state.pendingAiPayload = null;
          renderPopup(data, { ...opts, forceExpand: true });
          if (
            pending &&
            pending.sig === state.lastSignature &&
            pending.detected &&
            !pending.detected.exact &&
            state.aiFallback
          ) {
            triggerAiSolve(pending.detected, pending.sig, false);
          }
        });
      }
      window.requestAnimationFrame(() => applyOverlayPosition());
      return;
    }

    const activeDir = data.resolvedDirection || (state.direction === 'it-en' ? 'it-en' : 'en-it');
    const dirCore = activeDir === 'en-it' ? 'Inggris -> Italia' : 'Italia -> Inggris';
    const dirLabel = state.direction === 'auto' ? 'Otomatis (' + dirCore + ')' : dirCore;
    const posLabel = POSITION_LABELS[state.popupPosition] || 'Kanan Bawah';

    const cardWidth = state.popupWidth || POPUP_DEFAULT_WIDTH;
    const cardHeightCss = state.popupHeight ? 'height: ' + state.popupHeight + 'px;' : '';

    shadow.innerHTML = \`
      <style>
        *, *::before, *::after { box-sizing: border-box; }
        .card {
          position: relative;
          display: flex;
          flex-direction: column;
          width: \${cardWidth}px;
          \${cardHeightCss}
          min-width: 260px;
          max-width: calc(100vw - 32px);
          max-height: calc(100vh - 32px);
          overflow: hidden;
          box-sizing: border-box;
          font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
          background: #ffffff;
          color: #0f172a;
          border: 1px solid #7dd3fc;
          border-radius: 14px;
          box-shadow: 0 14px 36px rgba(2, 106, 167, 0.16);
          padding: 14px 15px;
          --jh-scroll-track: transparent;
          --jh-scroll-thumb: rgba(56, 137, 178, 0.34);
          --jh-scroll-thumb-hover: rgba(3, 105, 161, 0.58);
          --jh-scroll-thumb-active: rgba(3, 105, 161, 0.8);
          transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
        }
        .card-body {
          flex: 1 1 auto;
          min-height: 0;
          min-width: 0;
          max-width: 100%;
          overflow-y: auto;
          overflow-x: hidden;
          overflow-wrap: anywhere;
          word-break: break-word;
          padding-right: 4px;
        }
        .card-body::-webkit-scrollbar {
          width: 8px;
          height: 8px;
        }
        .card-body::-webkit-scrollbar-track {
          background: rgba(148, 163, 184, 0.14);
          border-radius: 9999px;
        }
        .card-body::-webkit-scrollbar-thumb {
          background-color: rgba(14, 116, 144, 0.36);
          border-radius: 9999px;
          border: 2px solid transparent;
          background-clip: content-box;
        }
        .card-body::-webkit-scrollbar-thumb:hover {
          background-color: rgba(3, 105, 161, 0.62);
        }
        .card-body::-webkit-scrollbar-thumb:active {
          background-color: rgba(3, 105, 161, 0.82);
        }
        .card-body::-webkit-scrollbar-button {
          display: none;
          width: 0;
          height: 0;
        }
        .card-body::-webkit-scrollbar-corner {
          background: transparent;
        }
        @supports not selector(::-webkit-scrollbar) {
          .card-body {
            scrollbar-width: thin;
            scrollbar-color: var(--jh-scroll-thumb) var(--jh-scroll-track);
          }
        }
        .head {
          flex-shrink: 0;
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 6px;
          gap: 6px 8px;
          min-width: 0;
          max-width: 100%;
          cursor: grab;
          user-select: none;
        }
        .brand-wrap {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-width: 0;
          flex: 1 1 auto;
        }
        .drag-dots { font-size: 11px; color: #94a3b8; letter-spacing: -1px; flex-shrink: 0; }
        .brand {
          font-size: 13px;
          font-weight: 700;
          color: #0369a1;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .head-right {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: flex-end;
          gap: 4px 5px;
          min-width: 0;
          max-width: 100%;
        }
        .attempt-tag {
          font-size: 10px;
          font-weight: 700;
          color: #c2410c;
          background: #fff7ed;
          border: 1px solid #fed7aa;
          border-radius: 6px;
          padding: 2px 6px;
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .btn-pos {
          flex: 0 1 auto;
          max-width: 120px;
          overflow: hidden;
          text-overflow: ellipsis;
          background: #f0f9ff;
          border: 1px solid #bae6fd;
          border-radius: 6px;
          padding: 2px 7px;
          font-size: 10px;
          font-weight: 600;
          color: #0369a1;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn-pos:hover { background: #e0f2fe; border-color: #7dd3fc; }
        .btn-settings {
          flex: 0 0 auto;
          background: transparent;
          border: none;
          padding: 2px 4px;
          font-size: 11px;
          font-weight: 600;
          color: #0369a1;
          cursor: pointer;
          white-space: nowrap;
          text-decoration: underline;
          text-underline-offset: 2px;
        }
        .btn-settings:hover { color: #ea580c; }
        .meta {
          font-size: 11px;
          color: #64748b;
          margin-bottom: 6px;
          display: block;
          min-width: 0;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
        .answer {
          font-size: 15px; font-weight: 700; color: #0f172a;
          background: #f0f9ff; border: 1px solid #bae6fd;
          border-radius: 10px; padding: 10px 12px; margin: 8px 0 8px; line-height: 1.45;
          max-width: 100%;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
        .answer-pairs {
          white-space: pre-line;
          font-size: 13px;
          line-height: 1.6;
        }
        .answer-hint {
          background: #fff7ed; border-color: #fed7aa; color: #9a3412; font-size: 13px;
        }
        .answer-low-confidence {
          background: #fffbeb;
          border-color: #f59e0b;
        }
        .answer-giveup {
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #991b1b;
          font-size: 13px;
          line-height: 1.5;
        }
        .context {
          font-size: 11px;
          color: #0369a1;
          background: #f8fafc;
          border-left: 3px solid #38bdf8;
          padding: 6px 8px;
          border-radius: 0 6px 6px 0;
          margin: 0 0 8px;
          line-height: 1.4;
          max-width: 100%;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
        .context-official {
          border-left-color: #10b981;
          color: #065f46;
        }
        .note {
          font-size: 12px;
          color: #475569;
          line-height: 1.5;
          margin: 0 0 10px;
          max-width: 100%;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
        .note-err { color: #c2410c; }
        .feedback-bar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 6px 8px;
          padding: 8px 0 10px;
          margin-bottom: 10px;
          border-top: 1px solid #e2e8f0;
          border-bottom: 1px solid #e2e8f0;
          min-width: 0;
          max-width: 100%;
        }
        .feedback-label {
          font-size: 11px;
          color: #64748b;
          line-height: 1.35;
          min-width: 0;
          flex: 1 1 90px;
          overflow-wrap: anywhere;
        }
        .feedback-label.ok { color: #047857; font-weight: 600; }
        .feedback-btns {
          display: flex;
          flex-wrap: wrap;
          gap: 5px;
          min-width: 0;
          max-width: 100%;
        }
        .btn-vote {
          flex: 0 0 auto;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 5px 8px;
          border-radius: 7px;
          font-size: 11px;
          font-weight: 600;
          border: 1px solid #cbd5e1;
          background: #f8fafc;
          color: #334155;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn-vote:hover { background: #f1f5f9; border-color: #94a3b8; }
        .btn-vote.like-active {
          background: #ecfdf5;
          border-color: #34d399;
          color: #065f46;
        }
        .btn-vote.dislike-active {
          background: #fef2f2;
          border-color: #fca5a5;
          color: #991b1b;
        }
        .actions {
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
          flex-shrink: 0;
          min-width: 0;
          max-width: 100%;
          padding-top: 2px;
        }
        button {
          border: none; border-radius: 8px; padding: 8px 11px;
          font-size: 12px; font-weight: 600; cursor: pointer;
          max-width: 100%;
          box-sizing: border-box;
        }
        .actions > button {
          flex: 1 1 auto;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .btn-copy { background: #0369a1; color: #ffffff; }
        .btn-copy:hover { background: #075985; }
        .btn-fill { background: #059669; color: #ffffff; }
        .btn-fill:hover { background: #047857; }
        .btn-fill-busy { background: #d97706; color: #ffffff; }
        .btn-fill-busy:hover { background: #b45309; }
        .btn-ai { background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa; }
        .btn-ai:hover { background: #ffedd5; }
        .actions > .btn-close { flex: 0 0 auto; background: #f1f5f9; color: #334155; }

        /* Dark Mode matching Duolingo dark canvas (#131f24) */
        .card[data-theme="dark"] {
          color-scheme: dark;
          background: #1a2830;
          color: #f1f5f9;
          border-color: #2f4858;
          box-shadow: 0 18px 42px rgba(0, 0, 0, 0.48);
          --jh-scroll-track: rgba(15, 23, 42, 0.34);
          --jh-scroll-thumb: rgba(125, 211, 252, 0.32);
          --jh-scroll-thumb-hover: rgba(56, 189, 248, 0.58);
          --jh-scroll-thumb-active: rgba(56, 189, 248, 0.82);
        }
        .card[data-theme="dark"] .card-body::-webkit-scrollbar-track {
          background: rgba(15, 23, 42, 0.34);
        }
        .card[data-theme="dark"] .card-body::-webkit-scrollbar-thumb {
          background-color: rgba(125, 211, 252, 0.32);
        }
        .card[data-theme="dark"] .card-body::-webkit-scrollbar-thumb:hover {
          background-color: rgba(56, 189, 248, 0.58);
        }
        .card[data-theme="dark"] .card-body::-webkit-scrollbar-thumb:active {
          background-color: rgba(56, 189, 248, 0.82);
        }
        .card[data-theme="dark"] .drag-dots { color: #64748b; }
        .card[data-theme="dark"] .brand { color: #38bdf8; }
        .card[data-theme="dark"] .attempt-tag {
          color: #fdba74;
          background: #332012;
          border-color: #9a3412;
        }
        .card[data-theme="dark"] .btn-pos {
          background: #20333e;
          border-color: #365364;
          color: #7dd3fc;
        }
        .card[data-theme="dark"] .btn-pos:hover {
          background: #29414f;
          border-color: #38bdf8;
        }
        .card[data-theme="dark"] .btn-settings { color: #7dd3fc; }
        .card[data-theme="dark"] .btn-settings:hover { color: #fb923c; }
        .card[data-theme="dark"] .meta { color: #94a3b8; }
        .card[data-theme="dark"] .answer {
          background: #132028;
          border-color: #274a5f;
          color: #f8fafc;
        }
        .card[data-theme="dark"] .answer-low-confidence {
          background: #2c2212;
          border-color: #d97706;
          color: #fef3c7;
        }
        .card[data-theme="dark"] .answer-hint {
          background: #2b1d12;
          border-color: #9a3412;
          color: #fed7aa;
        }
        .card[data-theme="dark"] .answer-giveup {
          background: #2e1619;
          border-color: #9f1239;
          color: #fecdd3;
        }
        .card[data-theme="dark"] .context {
          background: #142129;
          border-left-color: #38bdf8;
          color: #7dd3fc;
        }
        .card[data-theme="dark"] .context-official {
          border-left-color: #10b981;
          color: #6ee7b7;
        }
        .card[data-theme="dark"] .note { color: #cbd5e1; }
        .card[data-theme="dark"] .note-err { color: #fdba74; }
        .card[data-theme="dark"] .feedback-bar {
          border-top-color: #293e4a;
          border-bottom-color: #293e4a;
        }
        .card[data-theme="dark"] .feedback-label { color: #94a3b8; }
        .card[data-theme="dark"] .feedback-label.ok { color: #34d399; }
        .card[data-theme="dark"] .btn-vote {
          background: #223540;
          border-color: #385261;
          color: #e2e8f0;
        }
        .card[data-theme="dark"] .btn-vote:hover {
          background: #2c4351;
          border-color: #4f6f82;
        }
        .card[data-theme="dark"] .btn-vote.like-active {
          background: #0b3b2c;
          border-color: #34d399;
          color: #a7f3d0;
        }
        .card[data-theme="dark"] .btn-vote.dislike-active {
          background: #45121d;
          border-color: #fb7185;
          color: #fecdd3;
        }
        .card[data-theme="dark"] .btn-copy { background: #0284c7; color: #ffffff; }
        .card[data-theme="dark"] .btn-copy:hover { background: #0369a1; }
        .card[data-theme="dark"] .btn-fill { background: #059669; color: #ecfdf5; }
        .card[data-theme="dark"] .btn-fill:hover { background: #047857; }
        .card[data-theme="dark"] .btn-fill-busy { background: #d97706; color: #fffbeb; }
        .card[data-theme="dark"] .btn-fill-busy:hover { background: #b45309; }
        .card[data-theme="dark"] .btn-ai {
          background: #332012;
          color: #fdba74;
          border-color: #9a3412;
        }
        .card[data-theme="dark"] .btn-ai:hover { background: #432815; }
        .card[data-theme="dark"] .actions > .btn-close,
        .card[data-theme="dark"] .btn-close {
          background: #243742;
          color: #e2e8f0;
        }
        .card[data-theme="dark"] .actions > .btn-close:hover,
        .card[data-theme="dark"] .btn-close:hover { background: #2f4654; }
        .correct-box {
          margin-top: 8px;
          padding: 8px 10px;
          background: #f8fafc;
          border: 1px solid #cbd5e1;
          border-radius: 10px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .correct-title {
          font-size: 11px;
          font-weight: 700;
          color: #0369a1;
        }
        .correct-row {
          display: flex;
          gap: 6px;
          align-items: center;
        }
        .correct-input {
          flex: 1;
          min-width: 0;
          padding: 6px 8px;
          font-size: 12px;
          font-family: inherit;
          border: 1px solid #cbd5e1;
          border-radius: 7px;
          background: #ffffff;
          color: #0f172a;
        }
        .correct-input:focus {
          outline: 2px solid #38bdf8;
          outline-offset: 0;
        }
        .btn-save-correct {
          flex: 0 0 auto;
          border: none;
          border-radius: 7px;
          padding: 6px 10px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          background: #0369a1;
          color: #ffffff;
          white-space: nowrap;
        }
        .btn-save-correct:hover { background: #075985; }
        .correct-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 4px;
          min-width: 0;
          max-width: 100%;
        }
        .chip-btn {
          flex: 0 1 auto;
          border: 1px solid #bae6fd;
          background: #f0f9ff;
          color: #0369a1;
          border-radius: 6px;
          padding: 3px 7px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .chip-btn:hover { background: #e0f2fe; }
        .correct-saved {
          margin-top: 8px;
          padding: 6px 9px;
          border-radius: 8px;
          background: #ecfdf5;
          border: 1px solid #6ee7b7;
          color: #065f46;
          font-size: 11px;
          font-weight: 600;
          max-width: 100%;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
        .btn-correct-open {
          flex: 0 0 auto;
          border: 1px solid #bae6fd;
          background: #f0f9ff;
          color: #0369a1;
          border-radius: 7px;
          padding: 4px 8px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn-correct-open:hover { background: #e0f2fe; }
        .card[data-theme="dark"] .correct-box {
          background: #14222b;
          border-color: #2f4654;
        }
        .card[data-theme="dark"] .correct-title { color: #7dd3fc; }
        .card[data-theme="dark"] .correct-input {
          background: #1a2c36;
          border-color: #385261;
          color: #f8fafc;
        }
        .card[data-theme="dark"] .correct-input::placeholder { color: #94a3b8; }
        .card[data-theme="dark"] .btn-save-correct { background: #0284c7; color: #ffffff; }
        .card[data-theme="dark"] .btn-save-correct:hover { background: #0369a1; }
        .card[data-theme="dark"] .chip-btn,
        .card[data-theme="dark"] .btn-correct-open {
          background: #1e3340;
          border-color: #385261;
          color: #7dd3fc;
        }
        .card[data-theme="dark"] .chip-btn:hover,
        .card[data-theme="dark"] .btn-correct-open:hover { background: #264252; }
        .btn-bug {
          flex: 0 0 auto;
          border: 1px solid #cbd5e1;
          background: transparent;
          color: #64748b;
          border-radius: 6px;
          padding: 2px 6px;
          font-size: 10px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn-bug:hover { background: #fff7ed; border-color: #fdba74; color: #c2410c; }
        .btn-bug[aria-expanded="true"] { background: #fff7ed; border-color: #fb923c; color: #9a3412; }
        .card[data-theme="dark"] .btn-bug {
          border-color: #365364;
          color: #94a3b8;
        }
        .card[data-theme="dark"] .btn-bug:hover,
        .card[data-theme="dark"] .btn-bug[aria-expanded="true"] {
          background: #3b2216;
          border-color: #f97316;
          color: #fdba74;
        }
        .bug-modal {
          margin-top: 8px;
          padding: 9px 10px;
          border-radius: 10px;
          background: #fffbeb;
          border: 1px solid #fcd34d;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .bug-modal-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
        }
        .bug-modal-title {
          font-size: 11px;
          font-weight: 700;
          color: #92400e;
        }
        .bug-modal-sub {
          font-size: 10px;
          color: #78350f;
          line-height: 1.35;
          margin: 0;
        }
        .bug-textarea {
          width: 100%;
          min-height: 58px;
          resize: vertical;
          border: 1px solid #f59e0b;
          border-radius: 7px;
          padding: 6px 8px;
          font-size: 12px;
          font-family: inherit;
          background: #ffffff;
          color: #0f172a;
          outline: none;
        }
        .bug-textarea:focus {
          border-color: #d97706;
          box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.22);
        }
        .bug-modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 6px;
        }
        .btn-bug-cancel {
          border: 1px solid #cbd5e1;
          background: #ffffff;
          color: #475569;
          border-radius: 7px;
          padding: 5px 9px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        .btn-bug-cancel:hover { background: #f1f5f9; }
        .btn-bug-send {
          border: none;
          background: #d97706;
          color: #ffffff;
          border-radius: 7px;
          padding: 5px 10px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
        }
        .btn-bug-send:hover { background: #b45309; }
        .bug-saved {
          margin-top: 7px;
          padding: 6px 9px;
          border-radius: 8px;
          background: #fffbeb;
          border: 1px solid #fcd34d;
          color: #92400e;
          font-size: 11px;
          font-weight: 600;
          overflow-wrap: anywhere;
          word-break: break-word;
        }
        .card[data-theme="dark"] .bug-modal {
          background: #271e12;
          border-color: #b45309;
        }
        .card[data-theme="dark"] .bug-modal-title { color: #fcd34d; }
        .card[data-theme="dark"] .bug-modal-sub { color: #fde68a; }
        .card[data-theme="dark"] .bug-textarea {
          background: #1a242c;
          border-color: #b45309;
          color: #f8fafc;
        }
        .card[data-theme="dark"] .bug-textarea::placeholder { color: #94a3b8; }
        .card[data-theme="dark"] .btn-bug-cancel {
          background: #20333e;
          border-color: #365364;
          color: #cbd5e1;
        }
        .card[data-theme="dark"] .btn-bug-cancel:hover { background: #2c4351; }
        .card[data-theme="dark"] .bug-saved {
          background: #271e12;
          border-color: #b45309;
          color: #fde68a;
        }
        .btn-collapse {
          flex: 0 0 auto;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 22px;
          padding: 0;
          border-radius: 6px;
          border: 1px solid #cbd5e1;
          background: #f8fafc;
          color: #334155;
          cursor: pointer;
        }
        .btn-collapse:hover { background: #e2e8f0; color: #0f172a; }
        .card[data-theme="dark"] .btn-collapse {
          background: #20333e;
          border-color: #365364;
          color: #cbd5e1;
        }
        .card[data-theme="dark"] .btn-collapse:hover {
          background: #2c4351;
          color: #ffffff;
        }
        .card[data-theme="dark"] .correct-saved {
          background: #0b3b2c;
          border-color: #34d399;
          color: #a7f3d0;
        }
        .actions { flex-shrink: 0; }
        .resize-handle {
          position: absolute;
          z-index: 4;
          touch-action: none;
          user-select: none;
        }
        .resize-e { top: 14px; right: 0; bottom: 14px; width: 7px; cursor: ew-resize; }
        .resize-w { top: 14px; left: 0; bottom: 14px; width: 7px; cursor: ew-resize; }
        .resize-s { left: 14px; right: 14px; bottom: 0; height: 7px; cursor: ns-resize; }
        .resize-se {
          right: 2px;
          bottom: 2px;
          width: 14px;
          height: 14px;
          cursor: nwse-resize;
          border-right: 2px solid rgba(3, 105, 161, 0.35);
          border-bottom: 2px solid rgba(3, 105, 161, 0.35);
          border-bottom-right-radius: 5px;
        }
        .resize-sw { left: 2px; bottom: 2px; width: 14px; height: 14px; cursor: nesw-resize; }
        .card[data-theme="dark"] .resize-se {
          border-right-color: rgba(125, 211, 252, 0.42);
          border-bottom-color: rgba(125, 211, 252, 0.42);
        }
      </style>
      <div class="card" id="pd-card" data-theme="\${effectiveTheme}" role="dialog" aria-label="Saran Jawaban Junior's Hints">
        <div class="head" id="pd-drag-head" title="Seret untuk memindahkan popup">
          <span class="brand-wrap">
            <span class="drag-dots" aria-hidden="true">⋮⋮</span>
            <span class="brand">Junior's Hints</span>
          </span>
          <div class="head-right">
            <span class="attempt-tag" id="pd-attempt" style="display:none"></span>
            <button type="button" class="btn-pos" id="pd-cycle-pos" title="Klik untuk ganti posisi popup">\${posLabel}</button>
            <button type="button" class="btn-bug" id="pd-open-bug-modal" aria-expanded="\${session.showBugReportModal ? 'true' : 'false'}" aria-controls="pd-bug-modal" title="Tulis catatan atau laporan bug (tidak mengubah Auto-Learn)">Lapor Bug</button>
            <button type="button" class="btn-settings" id="pd-open-options">Pengaturan</button>
            <button type="button" class="btn-collapse" id="pd-collapse-btn" aria-label="Lipat popup jadi ikon" title="Lipat jadi ikon (Mode Belajar Mandiri)">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
          </div>
        </div>
        <div class="card-body" id="pd-card-body">
          <span class="meta" id="pd-meta"></span>
          <div class="answer" id="pd-answer"></div>
          <div class="context" id="pd-context"></div>
          <p class="note" id="pd-note"></p>
          <div class="feedback-bar" id="pd-feedback" style="display:none"></div>
          <div id="pd-correction-slot"></div>
          <div id="pd-bug-modal-slot"></div>
        </div>
        <div class="actions" id="pd-actions"></div>
        <div class="resize-handle resize-e" data-resize="e" title="Seret untuk atur lebar (klik 2x untuk reset)"></div>
        <div class="resize-handle resize-w" data-resize="w" title="Seret untuk atur lebar (klik 2x untuk reset)"></div>
        <div class="resize-handle resize-s" data-resize="s" title="Seret untuk atur tinggi (klik 2x untuk reset)"></div>
        <div class="resize-handle resize-se" data-resize="se" title="Seret sudut untuk atur lebar & tinggi (klik 2x untuk reset)"></div>
        <div class="resize-handle resize-sw" data-resize="sw" title="Seret sudut untuk atur lebar & tinggi (klik 2x untuk reset)"></div>
      </div>
    \`;

    initHeaderDrag(shadow.getElementById('pd-drag-head'));
    initCardResize(shadow.getElementById('pd-card'), shadow);

    const cyclePosBtn = shadow.getElementById('pd-cycle-pos');
    if (cyclePosBtn) {
      cyclePosBtn.addEventListener('click', () => {
        const curIdx = POSITION_CYCLE.indexOf(state.popupPosition);
        const nextPos = POSITION_CYCLE[(curIdx + 1) % POSITION_CYCLE.length];
        state.popupPosition = nextPos;
        applyOverlayPosition();
        applyThemeToHost();
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
          chrome.storage.sync.set({ popupPosition: nextPos });
        }
      });
    }

    const openOptionsBtn = shadow.getElementById('pd-open-options');
    if (openOptionsBtn) {
      openOptionsBtn.addEventListener('click', () => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
        }
      });
    }

    const collapseBtn = shadow.getElementById('pd-collapse-btn');
    if (collapseBtn) {
      collapseBtn.addEventListener('click', () => {
        state.popupCollapsed = true;
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
          chrome.storage.sync.set({ popupCollapsed: true });
        }
        renderPopup(data, opts);
      });
    }

    const attemptEl = shadow.getElementById('pd-attempt');
    if (attemptEl && (dislikeCount > 0 || isGaveUp)) {
      attemptEl.style.display = 'inline-block';
      attemptEl.textContent = isGaveUp
        ? 'Berhenti (3/3 Dislike)'
        : 'Percobaan ' + Math.min(MAX_DISLIKES, dislikeCount + 1) + '/' + MAX_DISLIKES;
    }

    const sourceSuffix = data.source ? ' · ' + data.source : '';
    shadow.getElementById('pd-meta').textContent = data.typeLabel + ' · ' + dirLabel + sourceSuffix;
    const answerEl = shadow.getElementById('pd-answer');
    const contextEl = shadow.getElementById('pd-context');
    const noteEl = shadow.getElementById('pd-note');
    const feedbackEl = shadow.getElementById('pd-feedback');
    const correctionSlot = shadow.getElementById('pd-correction-slot');
    const bugModalSlot = shadow.getElementById('pd-bug-modal-slot');
    const actions = shadow.getElementById('pd-actions');
    const openBugBtn = shadow.getElementById('pd-open-bug-modal');

    function mountBugReportModal() {
      if (!bugModalSlot) return;
      bugModalSlot.textContent = '';
      if (openBugBtn) {
        const portalOpen = Boolean(
          activeFeedbackPortal &&
            activeFeedbackPortal.containerEl &&
            activeFeedbackPortal.containerEl.isConnected
        );
        openBugBtn.setAttribute('aria-expanded', portalOpen ? 'true' : 'false');
      }
      if (session.userNote) {
        const savedBug = document.createElement('div');
        savedBug.className = 'bug-saved';
        savedBug.id = 'pd-bug-saved';
        savedBug.textContent = 'Catatan bug tersimpan: ' + session.userNote;
        bugModalSlot.appendChild(savedBug);
      }
    }

    if (openBugBtn) {
      openBugBtn.addEventListener('click', () => {
        openFeedbackPortal('bug', data);
      });
    }

    // Tampilkan badge catatan bug bila sudah tersimpan; input ketik dipisahkan ke iframe portal terisolasi
    mountBugReportModal();

    function mountCorrectionUi(forceOpen) {
      if (!correctionSlot) return;
      correctionSlot.textContent = '';
      if (session.userCorrectAnswer) {
        const savedBox = document.createElement('div');
        savedBox.className = 'correct-saved';
        savedBox.textContent = 'Koreksi tersimpan: ' + session.userCorrectAnswer;
        correctionSlot.appendChild(savedBox);
        return;
      }
      if (!forceOpen && !session.showCorrectionBox) return;

      const box = document.createElement('div');
      box.className = 'correct-box';
      box.id = 'pd-correct-box';

      const title = document.createElement('span');
      title.className = 'correct-title';
      title.textContent = 'Bantu perbaiki log — pilih atau tulis jawaban benar:';
      box.appendChild(title);

      if (Array.isArray(data.choices) && data.choices.length > 0) {
        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'correct-chips';
        data.choices.slice(0, 5).forEach((ch) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'chip-btn';
          chip.textContent = ch;
          chip.addEventListener('click', () => handleUserCorrectionSubmit(data, ch));
          chipsWrap.appendChild(chip);
        });
        box.appendChild(chipsWrap);
      }

      const openPortalBtn = document.createElement('button');
      openPortalBtn.type = 'button';
      openPortalBtn.id = 'pd-open-correct-panel';
      openPortalBtn.className = 'btn-save-correct';
      openPortalBtn.style.width = '100%';
      openPortalBtn.textContent = 'Buka Panel Koreksi Terpisah';
      openPortalBtn.addEventListener('click', () => {
        openFeedbackPortal('correction', data);
      });
      box.appendChild(openPortalBtn);
      correctionSlot.appendChild(box);
    }

    if (data.type === 'unsupported_course') {
      const langLabel = data.unsupportedLanguage || 'Bahasa Lain';
      shadow.getElementById('pd-meta').textContent = 'Dijeda · Kursus Belum Didukung';
      answerEl.className = 'answer answer-hint';
      answerEl.textContent = 'Kursus ' + langLabel + ' belum didukung';
      contextEl.remove();
      noteEl.textContent =
        "Junior's Hints dijeda otomatis karena saat ini baru mendukung pasangan Inggris ↔ Italia (EN ↔ IT). Auto-Learn dan log juga ikut dijeda agar data kamus tetap bersih.";
      if (feedbackEl) feedbackEl.remove();
      if (correctionSlot) correctionSlot.remove();

      const foldBtn = document.createElement('button');
      foldBtn.type = 'button';
      foldBtn.className = 'btn-copy';
      foldBtn.textContent = 'Lipat Jadi Ikon';
      foldBtn.addEventListener('click', () => {
        state.popupCollapsed = true;
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
          chrome.storage.sync.set({ popupCollapsed: true });
        }
        renderPopup(data, opts);
      });
      actions.appendChild(foldBtn);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn-close';
      closeBtn.textContent = 'Tutup';
      closeBtn.addEventListener('click', () => removeOverlay());
      actions.appendChild(closeBtn);
      window.requestAnimationFrame(() => applyOverlayPosition());
      return;
    }

    if (data.type === 'story_standby') {
      shadow.getElementById('pd-meta').textContent = 'Mode Story · Siaga';
      answerEl.className = 'answer answer-hint';
      answerEl.textContent = 'Menunggu soal interaktif Story...';
      if (data.originalLine) {
        contextEl.textContent = 'Dialog terakhir: ' + data.originalLine;
      } else {
        contextEl.remove();
      }
      noteEl.textContent =
        'Terjemahan dialog otomatis dimatikan agar hemat kuota & bebas gangguan.';
      if (feedbackEl) feedbackEl.remove();
      if (correctionSlot) correctionSlot.remove();

      if (data.originalLine && data.promptText) {
        const translateBtn = document.createElement('button');
        translateBtn.type = 'button';
        translateBtn.id = 'pd-story-translate-now';
        translateBtn.className = 'btn-ai';
        translateBtn.textContent = 'Terjemahkan Dialog Ini';
        translateBtn.addEventListener('click', () => {
          const linePrompt = String(data.promptText || '').trim();
          if (!linePrompt) return;
          const localSolved = window.JuniorsHintsDict.lookup(
            linePrompt,
            data.resolvedDirection || 'it-en',
            state.customEntries,
            state.learnedEntries
          );
          const lineData = {
            type: 'story_line',
            storySubtype: 'manual_dialogue',
            typeLabel: 'Mode Story · Dialog',
            promptText: linePrompt,
            originalLine: data.originalLine,
            storyContext: Array.isArray(data.storyContext) ? data.storyContext : [],
            storyLineCount: data.storyLineCount || 0,
            resolvedDirection: data.resolvedDirection || 'it-en',
            isTextInput: false,
            answer: localSolved && localSolved.exact ? localSolved.answer : '',
            note:
              localSolved && localSolved.exact
                ? localSolved.note || 'Terjemahan dialog dari kamus lokal.'
                : 'Menerjemahkan baris dialog Story atas permintaan...',
            exact: Boolean(localSolved && localSolved.exact),
            source:
              localSolved && localSolved.exact
                ? (localSolved.source || 'Kamus Lokal') + ' · Story'
                : 'Mode Story · Manual',
          };
          if (lineData.exact && lineData.answer) {
            renderPopup(lineData);
          } else {
            triggerAiSolve(lineData, state.lastSignature, true);
          }
        });
        actions.appendChild(translateBtn);
      }

      const foldBtn = document.createElement('button');
      foldBtn.type = 'button';
      foldBtn.className = 'btn-copy';
      foldBtn.textContent = 'Lipat Jadi Ikon';
      foldBtn.addEventListener('click', () => {
        state.popupCollapsed = true;
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
          chrome.storage.sync.set({ popupCollapsed: true });
        }
        renderPopup(data, opts);
      });
      actions.appendChild(foldBtn);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn-close';
      closeBtn.textContent = 'Tutup';
      closeBtn.addEventListener('click', () => removeOverlay());
      actions.appendChild(closeBtn);
      window.requestAnimationFrame(() => applyOverlayPosition());
      return;
    }

    if (isGaveUp) {
      answerEl.className = 'answer answer-giveup';
      answerEl.textContent =
        'Maaf, Junior\\'s Hints belum bisa memberi jawaban untuk soal ini.';
      contextEl.remove();
      noteEl.textContent =
        'Setelah 3 kali Dislike, laporan diagnostik' +
        (opts.screenshotCaptured ? ' beserta screenshot layar' : '') +
        ' telah disimpan otomatis. Isi jawaban yang benar di bawah agar log analisis makin lengkap.';

      mountCorrectionUi(true);

      const reportBtn = document.createElement('button');
      reportBtn.type = 'button';
      reportBtn.className = 'btn-ai';
      reportBtn.textContent = 'Lihat Laporan Analisis';
      reportBtn.addEventListener('click', () => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
        }
      });
      actions.appendChild(reportBtn);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn-close';
      closeBtn.textContent = 'Tutup';
      closeBtn.addEventListener('click', () => removeOverlay());
      actions.appendChild(closeBtn);
      window.requestAnimationFrame(() => applyOverlayPosition());
      return;
    }

    const isMcWithChoices =
      (data.type === 'multiple_choice' || data.type === 'story_mode') &&
      Array.isArray(data.choices) &&
      data.choices.length > 0;
    const blankParts = Array.isArray(data.blankParts) ? data.blankParts.filter(Boolean) : [];

    if (opts.loadingAi && retryAttempt > 0) {
      answerEl.className = 'answer answer-hint';
      answerEl.textContent =
        'Mengevaluasi ulang halaman (percobaan ' +
        Math.min(MAX_DISLIKES, retryAttempt + 1) +
        '/' +
        MAX_DISLIKES +
        ')...';
    } else if (isMcWithChoices && typeof data.choiceIndex === 'number') {
      answerEl.textContent = 'Opsi ' + (data.choiceIndex + 1) + ' · ' + data.answer;
    } else if (blankParts.length >= 2) {
      answerEl.className = 'answer answer-pairs';
      const formattedLines = blankParts.map((part, idx) => {
        if (Array.isArray(data.choices) && data.choices.length > 0) {
          const normPart = window.JuniorsHintsDict.normalize(part);
          const chIdx = data.choices.findIndex(
            (c) => window.JuniorsHintsDict.normalize(c) === normPart
          );
          if (chIdx >= 0) {
            return 'Isian ' + (idx + 1) + ': ' + part + ' (Opsi ' + (chIdx + 1) + ')';
          }
        }
        return 'Isian ' + (idx + 1) + ': ' + part;
      });
      answerEl.textContent = formattedLines.join('\\n');
    } else if (isMcWithChoices && data.storyHintSummary) {
      answerEl.className = 'answer answer-pairs';
      answerEl.textContent = data.storyHintSummary;
    } else if (isMcWithChoices) {
      answerEl.className = 'answer answer-hint';
      answerEl.textContent = data.answer
        ? 'Arti umum: ' + data.answer + ' (tidak ada di opsi)'
        : data.type === 'story_mode'
        ? 'Membaca konteks Mode Story...'
        : 'Mencocokkan opsi di layar...';
    } else if (data.type === 'match_pairs' || data.type === 'listen_match') {
      answerEl.className = 'answer answer-pairs';
      answerEl.textContent =
        data.answer ||
        (data.type === 'listen_match'
          ? 'Menerjemahkan daftar kata audio...'
          : 'Mencocokkan pasangan kata...');
    } else if (!data.answer && opts.loadingAi) {
      answerEl.className = 'answer answer-hint';
      answerEl.textContent =
        data.type === 'fill_blank'
          ? 'Mencari kata yang hilang...'
          : data.type === 'word_bank'
          ? 'Menyusun kepingan kata di layar...'
          : data.type === 'story_line'
          ? 'Menerjemahkan dialog Mode Story...'
          : 'Memuat saran jawaban...';
    } else {
      answerEl.textContent = data.answer || 'Menunggu saran...';
    }

    if (data.confidenceLevel === 'low' && !opts.loadingAi) {
      answerEl.classList.add('answer-low-confidence');
    }

    if (session.duolingoOfficialAnswer) {
      contextEl.textContent = 'Solusi resmi Duolingo: ' + session.duolingoOfficialAnswer;
      contextEl.classList.add('context-official');
    } else if (
      (data.type === 'fill_blank' || data.type === 'story_mode' || data.type === 'multiple_choice') &&
      data.fullSentence
    ) {
      contextEl.textContent = 'Kalimat lengkap: ' + data.fullSentence;
    } else if (data.type === 'story_line' && data.originalLine) {
      contextEl.textContent = 'Dialog asli: ' + data.originalLine;
    } else if (data.storyContextHint) {
      contextEl.textContent = data.storyContextHint;
    } else {
      contextEl.remove();
    }

    if (opts.loadingAi) {
      noteEl.textContent =
        retryAttempt > 0
          ? 'Memindai ulang struktur halaman & mencari jawaban berbeda dari yang ditolak...'
          : data.type === 'story_mode'
          ? 'Membaca konteks cerita & memilih jawaban terbaik...'
          : data.type === 'story_line'
          ? 'Menerjemahkan dialog Mode Story dengan konteks cerita...'
          : isMcWithChoices
          ? 'Mencocokkan setiap pilihan layar dengan soal...'
          : data.type === 'listen_match'
          ? 'Menerjemahkan daftar kata kolom kanan untuk membantu soal Pasangkan Audio...'
          : data.type === 'match_pairs'
          ? 'Mencocokkan pasangan kata kolom kiri & kanan...'
          : data.type === 'word_bank'
          ? 'Menyesuaikan terjemahan dengan kepingan kata yang ada di layar...'
          : data.type === 'fill_blank'
          ? 'Mengekstrak hanya kata yang perlu diketik...'
          : 'Kalimat baru terdeteksi — sedang meminta Fallback AI...';
    } else if (opts.aiError) {
      noteEl.className = 'note note-err';
      noteEl.textContent = opts.aiError;
    } else if (data.confidenceLevel === 'low') {
      noteEl.className = 'note note-err';
      noteEl.textContent =
        'Keyakinan rendah — periksa sebelum klik Check. ' + (data.note || '');
    } else if (state.showGrammar && data.note) {
      noteEl.textContent = data.note;
    } else {
      noteEl.remove();
    }

    const hasDisplayedSuggestion = Boolean(data.answer || data.storyHintSummary);
    const shouldShowFeedbackBar =
      Boolean(feedbackEl) &&
      (hasDisplayedSuggestion || session.showCorrectionBox || retryAttempt > 0 || Boolean(session.userCorrectAnswer));
    if (shouldShowFeedbackBar) {
      feedbackEl.style.display = 'flex';
      const labelSpan = document.createElement('span');
      labelSpan.className = activeVote === 'like' ? 'feedback-label ok' : 'feedback-label';
      labelSpan.textContent =
        opts.feedbackMsg ||
        (opts.loadingAi && retryAttempt > 0
          ? 'Mencari saran baru… (bisa isi koreksi di bawah)'
          : activeVote === 'like'
          ? 'Ditandai benar · Tersimpan'
          : 'Jawaban tepat?');

      const btnWrap = document.createElement('div');
      btnWrap.className = 'feedback-btns';

      const likeBtn = document.createElement('button');
      likeBtn.type = 'button';
      likeBtn.id = 'pd-like';
      likeBtn.className = activeVote === 'like' ? 'btn-vote like-active' : 'btn-vote';
      likeBtn.setAttribute('aria-label', 'Suka — jawaban benar');
      likeBtn.setAttribute('aria-pressed', activeVote === 'like' ? 'true' : 'false');
      likeBtn.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg><span>Like</span>';
      likeBtn.addEventListener('click', () => handleLikeFeedback(data));

      const dislikeBtn = document.createElement('button');
      dislikeBtn.type = 'button';
      dislikeBtn.id = 'pd-dislike';
      dislikeBtn.className = activeVote === 'dislike' ? 'btn-vote dislike-active' : 'btn-vote';
      dislikeBtn.setAttribute(
        'aria-label',
        'Tidak suka — jawaban salah, evaluasi ulang'
      );
      dislikeBtn.setAttribute('aria-pressed', activeVote === 'dislike' ? 'true' : 'false');
      if (session.reevaluating) {
        dislikeBtn.style.opacity = '0.65';
      }
      dislikeBtn.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg><span>Dislike</span>';
      dislikeBtn.addEventListener('click', () => handleDislikeFeedback(data));

      btnWrap.appendChild(likeBtn);
      btnWrap.appendChild(dislikeBtn);

      if (!session.userCorrectAnswer) {
        const correctOpenBtn = document.createElement('button');
        correctOpenBtn.type = 'button';
        correctOpenBtn.id = 'pd-open-correct';
        correctOpenBtn.className = 'btn-correct-open';
        correctOpenBtn.title = 'Buka panel terpisah untuk mengisi jawaban benar';
        correctOpenBtn.textContent = 'Isi Benar';
        correctOpenBtn.addEventListener('click', () => {
          openFeedbackPortal('correction', data);
        });
        btnWrap.appendChild(correctOpenBtn);
      }

      feedbackEl.appendChild(labelSpan);
      feedbackEl.appendChild(btnWrap);
      mountCorrectionUi(false);
    }

    if (canInsertAnswerForData(data)) {
      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.id = 'pd-insert-answer';
      fillBtn.className = 'btn-fill';
      fillBtn.textContent = 'Masukkan Jawaban';
      fillBtn.title = 'Ketik atau pilih jawaban secara alami (tanpa menekan Periksa/Check)';
      fillBtn.addEventListener('click', async () => {
        if (isFillingAnswer) {
          cancelActiveFill();
          fillBtn.className = 'btn-fill';
          fillBtn.textContent = 'Dibatalkan';
          setTimeout(() => {
            if (fillBtn.isConnected) fillBtn.textContent = 'Masukkan Jawaban';
          }, 1200);
          return;
        }
        const runId = ++activeFillRunId;
        isFillingAnswer = true;
        fillBtn.className = 'btn-fill btn-fill-busy';
        fillBtn.textContent = 'Mengisi… (Batal)';
        try {
          const outcome = await insertAnswerIntoDuolingo(data, blankParts, runId);
          if (runId !== activeFillRunId) return;
          isFillingAnswer = false;
          fillBtn.className = 'btn-fill';
          fillBtn.textContent = outcome && outcome.message ? outcome.message : 'Selesai';
          setTimeout(() => {
            if (fillBtn.isConnected && !isFillingAnswer) {
              fillBtn.textContent = 'Masukkan Jawaban';
            }
          }, 1900);
        } catch {
          if (runId !== activeFillRunId) return;
          isFillingAnswer = false;
          fillBtn.className = 'btn-fill';
          fillBtn.textContent = 'Gagal mengisi';
          setTimeout(() => {
            if (fillBtn.isConnected && !isFillingAnswer) {
              fillBtn.textContent = 'Masukkan Jawaban';
            }
          }, 1800);
        }
      });
      actions.appendChild(fillBtn);
    }

    if (data.isTextInput && data.answer) {
      if (data.type === 'fill_blank' && blankParts.length > 1) {
        blankParts.forEach((part, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-copy';
          const defaultLabel = 'Salin #' + (idx + 1) + ' (' + part + ')';
          btn.textContent = defaultLabel;
          btn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(part);
              btn.textContent = 'Tersalin!';
              setTimeout(() => { btn.textContent = defaultLabel; }, 1600);
            } catch {
              btn.textContent = 'Gagal menyalin';
            }
          });
          actions.appendChild(btn);
        });
      } else {
        const copyTarget =
          data.type === 'fill_blank' && blankParts.length === 1 ? blankParts[0] : data.answer;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn-copy';
        copyBtn.textContent = 'Salin Jawaban';
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(copyTarget);
            copyBtn.textContent = 'Tersalin!';
            setTimeout(() => { copyBtn.textContent = 'Salin Jawaban'; }, 1800);
          } catch {
            copyBtn.textContent = 'Gagal menyalin';
          }
        });
        actions.appendChild(copyBtn);
      }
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

    // Recompute exact dynamic coordinates once the rendered card height is known
    window.requestAnimationFrame(() => applyOverlayPosition());
  }

  const aiCache = new Map();
  let scanTimer = null;

  function makeCacheKey(detected) {
    return [
      detected.type,
      detected.resolvedDirection || 'en-it',
      detected.promptText,
      detected.blankTemplate || '',
      Array.isArray(detected.choices) ? detected.choices.join(';') : '',
      Array.isArray(detected.wordBank) ? [...detected.wordBank].sort().join(';') : '',
      Array.isArray(detected.leftColumn) ? detected.leftColumn.join(';') : '',
      Array.isArray(detected.rightColumn) ? detected.rightColumn.join(';') : '',
      Array.isArray(detected.storyContext) ? detected.storyContext.slice(-4).join(';') : '',
    ].join('|');
  }

  function isAnswerTooShortForPrompt(promptText, answerText) {
    const pWords = String(promptText || '').trim().split(/\\s+/).filter(Boolean).length;
    const aWords = String(answerText || '').trim().split(/\\s+/).filter(Boolean).length;
    return (pWords >= 3 && aWords <= 1) || (pWords >= 4 && aWords <= 2);
  }

  async function triggerAiSolve(detected, sig, forceRefresh, retryOpts) {
    const opts = retryOpts || {};
    const fbKey = makeFeedbackKey(detected);
    const session = ensureChallengeSession(fbKey);
    if (session.gaveUp) {
      renderPopup(detected, { gaveUp: true });
      return;
    }

    const startCorrectionEpoch = session.correctionEpoch || 0;
    const rejectedAnswers =
      Array.isArray(opts.rejectedAnswers) && opts.rejectedAnswers.length > 0
        ? opts.rejectedAnswers
        : getCombinedRejectedForKey(fbKey);
    const retryAttempt =
      typeof opts.retryAttempt === 'number' ? opts.retryAttempt : session.dislikeCount;

    const cacheKey = makeCacheKey(detected);
    if (!forceRefresh && rejectedAnswers.length === 0 && aiCache.has(cacheKey)) {
      const cached = aiCache.get(cacheKey);
      if (state.lastSignature === sig) {
        renderPopup({ ...detected, ...cached });
      }
      return;
    }

    renderPopup(detected, { loadingAi: true, retryAttempt });
    let resp = await queryAiFallback(detected, {
      rejectedAnswers,
      retryAttempt,
      domSummary: opts.domSummary,
    });

    // Jika pengguna sudah menyimpan koreksi manual selama AI sedang berpikir, abaikan respons AI yang terlambat!
    if (
      (session.correctionEpoch || 0) !== startCorrectionEpoch ||
      (retryAttempt > 0 && Boolean(session.userCorrectAnswer))
    ) {
      return;
    }

    // Pada Dislike ke-2 dalam mode Otomatis, jika masih gagal atau mengulang jawaban ditolak,
    // coba evaluasi ulang dengan arah bahasa alternatif sebagai langkah pemulihan.
    const repeatedRejected =
      resp &&
      resp.ok &&
      resp.data &&
      rejectedAnswers.length > 0 &&
      window.JuniorsHintsDict.isRejectedAnswer(resp.data.primaryAnswer, rejectedAnswers);

    // Pada Dislike ke-2 dalam mode Otomatis, hanya balik arah bahasa jika judul instruksi Duolingo
    // TIDAK secara eksplisit menyebutkan bahasa target (mis. "Write this in English" / "Write this in Italian").
    const headerNode = document.querySelector('h1, [data-test="challenge-header"]');
    const currentHeaderText = headerNode ? String(headerNode.textContent || '') : '';
    const headerLocksDirection =
      /\\b(write this in|translate.*to|traduci in|scrivi in)\\s+(english|italian|inglese|italiano)\\b/i.test(
        currentHeaderText
      );

    if (
      (!resp || !resp.ok || repeatedRejected) &&
      retryAttempt >= 2 &&
      state.direction === 'auto' &&
      !headerLocksDirection
    ) {
      const flippedDir = detected.resolvedDirection === 'it-en' ? 'en-it' : 'it-en';
      const flippedResp = await queryAiFallback(
        { ...detected, resolvedDirection: flippedDir },
        { rejectedAnswers, retryAttempt, domSummary: opts.domSummary }
      );
      if (
        flippedResp &&
        flippedResp.ok &&
        flippedResp.data &&
        !window.JuniorsHintsDict.isRejectedAnswer(flippedResp.data.primaryAnswer, rejectedAnswers)
      ) {
        resp = flippedResp;
        detected = { ...detected, resolvedDirection: flippedDir };
      }
    }

    if (
      state.lastSignature !== sig ||
      session.gaveUp ||
      (session.correctionEpoch || 0) !== startCorrectionEpoch ||
      (retryAttempt > 0 && Boolean(session.userCorrectAnswer))
    ) {
      return;
    }

    if (resp && resp.ok && resp.data) {
      const hasChoices =
        (detected.type === 'multiple_choice' || detected.type === 'story_mode') &&
        Array.isArray(detected.choices) &&
        detected.choices.length > 0;
      const matchedChoiceIndex =
        typeof resp.data.choiceIndex === 'number' ? resp.data.choiceIndex : undefined;

      let savedAutoLearn = false;
      const isRejectedFinal = window.JuniorsHintsDict.isRejectedAnswer(
        resp.data.primaryAnswer,
        rejectedAnswers
      );
      // Auto-Learn Verified-Only: hanya simpan langsung jika berasal dari Gemini AI berkeyakinan tinggi.
      // Hasil Google Translate ("Terjemahan Daring") tidak langsung disimpan sampai terverifikasi via
      // banner Check Duolingo, tombol Like, atau koreksi pengguna agar tidak meracuni kamus.
      const isVerifiedAiHit =
        resp.data.source === 'Fallback AI' && resp.data.confidenceLevel !== 'low';
      const isTapCompleteDetected =
        Boolean(detected.isTapComplete) ||
        (detected.type === 'fill_blank' && !detected.isTextInput && Boolean(detected.blankTemplate));
      if (
        state.autoLearn &&
        isVerifiedAiHit &&
        !isRejectedFinal &&
        !isTapCompleteDetected &&
        detected.type !== 'speaking_hint' &&
        detected.type !== 'story_mode'
      ) {
        if (
          (detected.type === 'match_pairs' || detected.type === 'listen_match') &&
          Array.isArray(resp.data.matchedPairs) &&
          resp.data.matchedPairs.length > 0
        ) {
          for (const pair of resp.data.matchedPairs) {
            if (pair && pair.left && pair.right && pair.right !== '?') {
              if (
                persistLearnedEntry(
                  pair.left,
                  pair.right,
                  'Pasangan kata terverifikasi AI (Auto-Learn).',
                  detected.resolvedDirection
                )
              ) {
                savedAutoLearn = true;
              }
            }
          }
        } else if (detected.type === 'fill_blank' && detected.blankTemplate) {
          const fullToSave =
            resp.data.fullSentence ||
            (Array.isArray(resp.data.blankParts) && resp.data.blankParts.length > 0
              ? window.JuniorsHintsDict.fillBlankTemplate(
                  detected.blankTemplate,
                  resp.data.blankParts
                )
              : '');
          if (fullToSave && !isAnswerTooShortForPrompt(detected.promptText, fullToSave)) {
            savedAutoLearn = persistLearnedEntry(
              detected.promptText,
              fullToSave,
              resp.data.grammarNote,
              detected.resolvedDirection
            );
          }
        } else if (detected.type === 'word_bank') {
          if (
            resp.data.choiceMatched !== false &&
            !isAnswerTooShortForPrompt(detected.promptText, resp.data.primaryAnswer)
          ) {
            savedAutoLearn = persistLearnedEntry(
              detected.promptText,
              resp.data.primaryAnswer,
              resp.data.grammarNote,
              detected.resolvedDirection
            );
          }
        } else if (!hasChoices || typeof matchedChoiceIndex === 'number') {
          const skipShort =
            detected.type === 'translate_text' &&
            isAnswerTooShortForPrompt(detected.promptText, resp.data.primaryAnswer);
          if (!skipShort) {
            savedAutoLearn = persistLearnedEntry(
              detected.promptText,
              resp.data.primaryAnswer,
              resp.data.grammarNote,
              detected.resolvedDirection
            );
          }
        }
      }

      const baseSource = resp.data.source || 'Fallback AI';
      const resolved = {
        answer: resp.data.primaryAnswer,
        choiceIndex: matchedChoiceIndex,
        wordOrder: Array.isArray(resp.data.wordOrder) ? resp.data.wordOrder : undefined,
        blankParts: Array.isArray(resp.data.blankParts) ? resp.data.blankParts : undefined,
        fullSentence: typeof resp.data.fullSentence === 'string' ? resp.data.fullSentence : undefined,
        matchedPairs: Array.isArray(resp.data.matchedPairs) ? resp.data.matchedPairs : undefined,
        storyHintSummary:
          typeof resp.data.storyHintSummary === 'string' ? resp.data.storyHintSummary : undefined,
        storyContextHint:
          typeof resp.data.storyContextHint === 'string'
            ? resp.data.storyContextHint
            : detected.storyContextHint,
        aiStatus: resp.data.aiStatus || (baseSource === 'Fallback AI' ? 'ok' : 'network_error'),
        rawCandidates: Array.isArray(resp.data.rawCandidates) ? resp.data.rawCandidates : undefined,
        confidenceLevel:
          resp.data.confidenceLevel || (resp.data.choiceMatched === false ? 'low' : 'medium'),
        note:
          retryAttempt > 0 && isRejectedFinal
            ? 'Belum ditemukan alternatif berbeda dari jawaban sebelumnya. Klik Dislike lagi jika masih belum tepat.'
            : resp.data.grammarNote,
        exact: hasChoices
          ? typeof matchedChoiceIndex === 'number' ||
            (Array.isArray(resp.data.blankParts) && resp.data.blankParts.length >= 2)
          : true,
        source: savedAutoLearn ? baseSource + ' · Auto-Learn' : baseSource,
      };
      if (rejectedAnswers.length === 0) {
        aiCache.set(cacheKey, resolved);
      }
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

  function isNodeShown(el) {
    if (!el) return false;
    try {
      if (el.hasAttribute && el.hasAttribute('hidden')) return false;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest && el.closest('[hidden], [aria-hidden="true"]')) return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (
        style &&
        (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05)
      ) {
        return false;
      }
      const hasLayout = Boolean(
        document.body &&
          document.body.getBoundingClientRect &&
          document.body.getBoundingClientRect().width > 0
      );
      if (hasLayout && el.getBoundingClientRect) {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }
      return true;
    } catch {
      return true;
    }
  }

  function isCheckBannerVisible() {
    try {
      const nodes = document.querySelectorAll(
        '[data-test="blame blame-correct"], [data-test*="blame-correct"], [data-test="blame blame-incorrect"], [data-test*="blame-incorrect"]'
      );
      for (let i = 0; i < nodes.length; i++) {
        if (isNodeShown(nodes[i])) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function hasVisibleLessonDom() {
    try {
      const nodes = document.querySelectorAll(
        '[data-test*="challenge"], [data-test="stories-element"]'
      );
      for (let i = 0; i < nodes.length; i++) {
        if (isNodeShown(nodes[i])) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function isNonLessonDuolingoRoute() {
    try {
      const path = String((window.location && window.location.pathname) || '').toLowerCase();
      // Rute latihan aktif Duolingo
      if (
        /^\\/(lesson|practice|skill|stories|alphabets|mistakes-review|placement|checkpoint|test)\\b/.test(
          path
        )
      ) {
        return false;
      }
      // Di luar rute latihan (mis. /learn, /shop, /profile, /leaderboard, /quests, /practice-hub, dll.)
      // Jika tidak ada elemen challenge/story yang tampil di layar, pastikan popup segera ditutup!
      return !hasVisibleLessonDom();
    } catch {
      return false;
    }
  }

  function isUserTypingCorrection() {
    return false;
  }

  let lastObservedHref = '';
  try {
    lastObservedHref = String((window.location && window.location.href) || '');
  } catch {}

  async function scanAndRender() {
    try {
      lastObservedHref = String((window.location && window.location.href) || '');
    } catch {}

    // 0. Jika pengguna sudah keluar dari halaman latihan ke halaman non-latihan (mis. /learn, /shop, /profile),
    // segera flush log sesi dan tutup kartu hint utama (panel terpisah koreksi/bug tetap dibiarkan utuh bila sedang dibuka).
    if (isNonLessonDuolingoRoute()) {
      checkLessonCompletionAndFlush(null);
      blurExtensionHost();
      cancelActiveFill();
      state.lastSignature = '';
      state.lastRenderedData = null;
      state.pendingAiPayload = null;
      removeOverlay();
      return;
    }

    const checkBannerVisible = isCheckBannerVisible();

    if (isFillingAnswer) {
      return;
    }
    if (!state.enabled) {
      removeOverlay();
      if (state.autoLearn) {
        // Tetap pelajari kursus secara pasif & ringan (tanpa UI, tanpa panggilan AI/jaringan)
        captureCurrentUserAnswerSnapshot();
        scanDuolingoCheckBanner();
        const passiveDetected = detectChallenge();
        if (passiveDetected && passiveDetected.type === 'unsupported_course') {
          return;
        }
        checkLessonCompletionAndFlush(passiveDetected);
        if (passiveDetected && !checkBannerVisible) {
          state.lastRenderedData = passiveDetected;
          captureCurrentUserAnswerSnapshot(passiveDetected);
        }
      } else {
        checkLessonCompletionAndFlush(null);
      }
      return;
    }
    captureCurrentUserAnswerSnapshot();
    scanDuolingoCheckBanner();
    // Saat banner hasil Check Duolingo masih tampil di layar, jangan timpa state soal aktif dengan pembacaan ulang DOM pasca-Check
    if (checkBannerVisible && state.lastRenderedData) {
      return;
    }
    const detected = detectChallenge();
    // Mode Story: saat pengguna baru saja menjawab soal interaktif (tombol Continue berubah aktif, jumlah blok cerita belum bertambah),
    // TAHAN kartu soal beserta tombol Like/Dislike/Koreksi agar tidak mendadak kembali ke Mode Story · Siaga!
    if (
      state.lastRenderedData &&
      ((state.lastRenderedData.storySubtype && state.lastRenderedData.type !== 'story_standby') ||
        state.lastRenderedData.type === 'story_line') &&
      detected &&
      detected.type === 'story_standby' &&
      typeof state.lastRenderedData.storyElementCount === 'number' &&
      typeof detected.storyElementCount === 'number' &&
      detected.storyElementCount <= state.lastRenderedData.storyElementCount
    ) {
      return;
    }
    if (detected && detected.type === 'unsupported_course') {
      const unsupportedSig = JSON.stringify([
        'unsupported_course',
        detected.detectedLangCode || '',
        detected.unsupportedLanguage || '',
        state.popupCollapsed,
      ]);
      if (unsupportedSig !== state.lastSignature) {
        cancelActiveFill();
        state.lastSignature = unsupportedSig;
        state.pendingAiPayload = null;
        renderPopup(detected);
      } else {
        applyThemeToHost();
      }
      return;
    }
    checkLessonCompletionAndFlush(detected);
    if (detected) {
      captureCurrentUserAnswerSnapshot(detected);
    }
    const fbKey = makeFeedbackKey(detected);
    if (detected && fbKey) {
      const session = ensureChallengeSession(fbKey);
      if (session.gaveUp) {
        const host = document.getElementById(HOST_ID);
        const alreadyMountedGiveUp = Boolean(
          host && host.shadowRoot && host.shadowRoot.getElementById('pd-open-correct-panel')
        );
        if (!alreadyMountedGiveUp) {
          renderPopup(detected, { gaveUp: true });
        }
        return;
      }
      if (session.reevaluating) {
        return;
      }
    }

    const sig = detected
      ? JSON.stringify([
          detected.type,
          detected.storySubtype || '',
          detected.promptText,
          detected.blankTemplate || '',
          detected.storyLineCount || 0,
          detected.resolvedDirection,
          Array.isArray(detected.choices) ? detected.choices : [],
          Array.isArray(detected.wordBank) ? [...detected.wordBank].sort() : [],
          Array.isArray(detected.leftColumn) ? detected.leftColumn : [],
          Array.isArray(detected.rightColumn) ? detected.rightColumn : [],
          Array.isArray(detected.storyContext) ? detected.storyContext.slice(-4) : [],
          state.direction,
          state.showGrammar,
          state.aiFallback,
          state.autoLearn,
          state.apiEndpoint,
          state.customEntries.length,
          state.learnedEntries.length,
        ])
      : '';
    if (sig === state.lastSignature) {
      applyThemeToHost();
      return;
    }
    if (state.lastSignature && state.lastSignature !== sig) {
      cancelActiveFill();
    }
    state.lastSignature = sig;

    // Jika Mode Belajar Mandiri aktif, otomatis lipat kembali ke ikon setiap kali soal/baris baru muncul
    if (state.studyModeAutoCollapse && detected) {
      state.popupCollapsed = true;
    }

    if (
      detected &&
      detected.type !== 'story_standby' &&
      !detected.exact &&
      state.aiFallback &&
      state.popupCollapsed
    ) {
      // Hemat kuota Gemini & jaga bebas spoiler: tunda panggilan AI sampai pengguna klik ikon hint,
      // namun tetap simpan state soal lokal agar evaluasi pasif & Auto-Learn tetap berjalan saat CHECK!
      state.pendingAiPayload = { detected, sig };
      renderPopup(detected);
      return;
    }

    state.pendingAiPayload = null;
    renderPopup(detected);

    if (detected && detected.type !== 'story_standby' && !detected.exact && state.aiFallback) {
      await triggerAiSolve(detected, sig, false);
    }
  }

  let storyFollowupTimer = null;
  function scheduleScan(delayMs) {
    if (scanTimer) clearTimeout(scanTimer);
    const defaultDelay = isStoryPage() ? 380 : 220;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanAndRender();
    }, typeof delayMs === 'number' ? delayMs : defaultDelay);
  }

  function scheduleStoryFollowupScan() {
    if (!isStoryPage()) return;
    if (storyFollowupTimer) clearTimeout(storyFollowupTimer);
    storyFollowupTimer = setTimeout(() => {
      storyFollowupTimer = null;
      scanAndRender();
    }, 680);
  }

  const observer = new MutationObserver((mutations) => {
    const isOwnOverlayOnly = mutations.every((m) => isInsideExtensionUi(m.target));
    if (isOwnOverlayOnly) return;
    scheduleScan();
    if (isStoryPage()) {
      scheduleStoryFollowupScan();
    }
    if (state.popupPosition === 'near-challenge') {
      scheduleReposition();
    }
  });

  const themeObserver = new MutationObserver(() => {
    applyThemeToHost();
  });

  loadSettings(() => {
    scanAndRender();
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
      attributeFilter: [
        'class',
        'style',
        'disabled',
        'readonly',
        'aria-hidden',
        'aria-disabled',
        'aria-checked',
        'aria-pressed',
        'aria-selected',
        'hidden',
        'data-test',
      ],
    });
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'],
      });
    }
    if (document.body) {
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'],
      });
    }
    const appRootEl = document.getElementById('root');
    if (appRootEl) {
      themeObserver.observe(appRootEl, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'],
      });
    }
    document.addEventListener(
      'click',
      (ev) => {
        if (isInsideExtensionUi(ev.target)) return;
        captureCurrentUserAnswerSnapshot();
        scheduleScan(180);
        scheduleStoryFollowupScan();
      },
      true
    );
    document.addEventListener(
      'input',
      (ev) => {
        if (isInsideExtensionUi(ev.target)) return;
        captureCurrentUserAnswerSnapshot();
      },
      true
    );
    document.addEventListener(
      'keydown',
      (ev) => {
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
        const inExt = isInsideExtensionUi(ev.target) || path.some((n) => isInsideExtensionUi(n));
        if (inExt) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          captureCurrentUserAnswerSnapshot();
          scheduleScan(220);
          scheduleStoryFollowupScan();
        }
      },
      true
    );
    window.addEventListener('popstate', () => scheduleScan(100), { passive: true });
    window.addEventListener('hashchange', () => scheduleScan(100), { passive: true });
    // Heartbeat ringan: pantau perpindahan rute SPA (mis. /lesson -> /learn) agar popup segera tertutup,
    // serta pantau baris bertahap di halaman Mode Story.
    setInterval(() => {
      if (state.isDragging || state.isResizing) return;
      let currentHref = '';
      try {
        currentHref = String((window.location && window.location.href) || '');
      } catch {}
      const routeChanged = Boolean(currentHref && currentHref !== lastObservedHref);
      const staleHostOnNonLesson = Boolean(
        document.getElementById(HOST_ID) && isNonLessonDuolingoRoute()
      );
      if (routeChanged || staleHostOnNonLesson) {
        scanAndRender();
        return;
      }
      if (state.enabled && isStoryPage() && !isUserTypingCorrection()) {
        scanAndRender();
      }
    }, 1000);
    window.addEventListener('resize', scheduleReposition, { passive: true });
    window.addEventListener('scroll', scheduleReposition, { passive: true });
    window.addEventListener(
      'pagehide',
      () => {
        if (lessonSessionActive) {
          flushBackgroundLogSyncNow('pagehide');
        }
      },
      { passive: true }
    );
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && lessonSessionActive) {
        flushBackgroundLogSyncNow('tab_hidden');
      }
    });
    if (window.matchMedia) {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      if (mql && typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', applyThemeToHost);
      }
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes) => {
      const changedKeys = changes ? Object.keys(changes) : [];
      const onlyFeedbackChanged =
        changedKeys.length > 0 &&
        changedKeys.every(
          (k) =>
            k === 'feedbackLogs' ||
            k === 'dislikedAnswers' ||
            k === 'autoUploadLogs' ||
            k === 'syncToken' ||
            k === 'deviceId' ||
            k === 'syncedLogHashes' ||
            k === 'syncedLearnedHashes' ||
            k === 'lastLogSyncStatus'
        );
      if (onlyFeedbackChanged) {
        if (changes.feedbackLogs && Array.isArray(changes.feedbackLogs.newValue)) {
          state.feedbackLogs = changes.feedbackLogs.newValue;
        }
        if (changes.dislikedAnswers && typeof changes.dislikedAnswers.newValue === 'object') {
          state.dislikedAnswers = changes.dislikedAnswers.newValue || {};
        }
        if (changes.autoUploadLogs) {
          state.autoUploadLogs = changes.autoUploadLogs.newValue !== false;
        }
        return;
      }

      const onlyUiLayoutChanged =
        changedKeys.length > 0 &&
        changedKeys.every(
          (k) =>
            k === 'popupPosition' ||
            k === 'customPosition' ||
            k === 'popupWidth' ||
            k === 'popupHeight' ||
            k === 'themeMode' ||
            k === 'captureScreenshotOnDislike' ||
            k === 'popupCollapsed' ||
            k === 'studyModeAutoCollapse' ||
            k === 'enableAnswerInsert'
        );
      if (onlyUiLayoutChanged) {
        let collapseChanged = false;
        let sizeChanged = false;
        if (changes.popupPosition && VALID_POSITIONS.has(changes.popupPosition.newValue)) {
          state.popupPosition = changes.popupPosition.newValue;
        }
        if (changes.customPosition) {
          const cp = changes.customPosition.newValue;
          state.customPosition =
            cp && typeof cp.left === 'number' && typeof cp.top === 'number'
              ? { left: cp.left, top: cp.top }
              : null;
        }
        if (changes.popupWidth) {
          state.popupWidth = sanitizePopupDim(
            changes.popupWidth.newValue,
            POPUP_MIN_WIDTH,
            POPUP_MAX_WIDTH
          );
          sizeChanged = true;
        }
        if (changes.popupHeight) {
          state.popupHeight = sanitizePopupDim(
            changes.popupHeight.newValue,
            POPUP_MIN_HEIGHT,
            POPUP_MAX_HEIGHT
          );
          sizeChanged = true;
        }
        if (
          changes.themeMode &&
          (changes.themeMode.newValue === 'auto' ||
            changes.themeMode.newValue === 'light' ||
            changes.themeMode.newValue === 'dark')
        ) {
          state.themeMode = changes.themeMode.newValue;
        }
        if (changes.captureScreenshotOnDislike) {
          state.captureScreenshotOnDislike = changes.captureScreenshotOnDislike.newValue !== false;
        }
        if (changes.enableAnswerInsert) {
          state.enableAnswerInsert = changes.enableAnswerInsert.newValue !== false;
          collapseChanged = true;
        }
        if (changes.studyModeAutoCollapse) {
          state.studyModeAutoCollapse = Boolean(changes.studyModeAutoCollapse.newValue);
          if (state.studyModeAutoCollapse) {
            state.popupCollapsed = true;
          }
          collapseChanged = true;
        }
        if (changes.popupCollapsed) {
          state.popupCollapsed = Boolean(changes.popupCollapsed.newValue);
          collapseChanged = true;
        }
        if ((collapseChanged || sizeChanged) && state.lastRenderedData) {
          renderPopup(state.lastRenderedData);
        } else {
          applyOverlayPosition();
          applyThemeToHost();
        }
        return;
      }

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
        <p class="subtitle">Don't tell Duo · EN ↔ IT · v${APP_VERSION}</p>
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
        <label class="row">
          <span>Screenshot Otomatis saat Dislike</span>
          <input type="checkbox" id="toggle-screenshot" checked />
        </label>
        <label class="row">
          <span>Mode Belajar Mandiri (Lipat jadi Ikon tiap soal)</span>
          <input type="checkbox" id="toggle-study-mode" />
        </label>
        <label class="row">
          <span>Upload Log Ringkas Otomatis ke Server</span>
          <input type="checkbox" id="toggle-auto-upload" checked />
        </label>
        <label class="row">
          <span>Tombol "Masukkan Jawaban" (ketik / pilih tanpa klik Periksa)</span>
          <input type="checkbox" id="toggle-answer-insert" checked />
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
        <label class="label" for="popup-position">Posisi Popup Hints di Duolingo</label>
        <select id="popup-position" aria-label="Posisi Popup Hints di Duolingo">
          <option value="near-challenge">Dinamis (Dekat Materi Latihan)</option>
          <option value="bottom-right" selected>Pojok Kanan Bawah</option>
          <option value="bottom-left">Pojok Kiri Bawah</option>
          <option value="top-right">Pojok Kanan Atas</option>
          <option value="top-left">Pojok Kiri Atas</option>
          <option value="custom">Posisi Bebas (Hasil Geser)</option>
        </select>
        <span class="label">Tema Popup Hints</span>
        <div class="segmented segmented-3" role="group" aria-label="Tema Popup Hints">
          <button type="button" id="theme-auto" class="seg-btn active">Ikuti Duolingo</button>
          <button type="button" id="theme-light" class="seg-btn">Terang</button>
          <button type="button" id="theme-dark" class="seg-btn">Gelap</button>
        </div>
        <div class="panel-head">
          <span id="popup-size-info" class="hint">Ukuran popup: Otomatis</span>
          <button type="button" id="popup-layout-reset" class="link-btn">Reset Ukuran &amp; Posisi</button>
        </div>
        <p class="hint">Seret judul untuk memindahkan, atau seret tepi/sudut popup untuk mengatur lebar &amp; tinggi secara otomatis.</p>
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
        <summary class="label summary-toggle">Sinkronisasi Log Otomatis (Opsional)</summary>
        <div class="btn-row">
          <button type="button" id="sync-test" class="btn-secondary">Tes Koneksi</button>
          <button type="button" id="sync-now" class="btn-primary">Sinkronkan Sekarang</button>
        </div>
        <p id="sync-status-msg" class="hint">Aktif otomatis tanpa token (bisa dimatikan lewat centang di atas). Hanya teks ringkas &amp; Auto-Learn (jawaban benar &amp; salah, versi ekstensi, ID acak — tanpa screenshot &amp; akun pribadi).</p>
      </details>

      <details class="panel">
        <summary class="label summary-toggle">Pengaturan Server Fallback AI</summary>
        <input
          id="ai-endpoint"
          type="url"
          placeholder="https://juniors-hints.ai.studio/api/solve"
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
  return `:root {
  --jh-scroll-track: #f8fafc;
  --jh-scroll-thumb: rgba(14, 116, 144, 0.36);
  --jh-scroll-thumb-hover: rgba(3, 105, 161, 0.62);
  --jh-scroll-thumb-active: rgba(3, 105, 161, 0.82);
}
* { box-sizing: border-box; }
html::-webkit-scrollbar,
body::-webkit-scrollbar,
*::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
html::-webkit-scrollbar-track,
body::-webkit-scrollbar-track,
*::-webkit-scrollbar-track {
  background: #f8fafc;
}
html::-webkit-scrollbar-thumb,
body::-webkit-scrollbar-thumb,
*::-webkit-scrollbar-thumb {
  background-color: rgba(14, 116, 144, 0.36);
  border-radius: 9999px;
  border: 2px solid transparent;
  background-clip: content-box;
}
html::-webkit-scrollbar-thumb:hover,
body::-webkit-scrollbar-thumb:hover,
*::-webkit-scrollbar-thumb:hover {
  background-color: rgba(3, 105, 161, 0.62);
}
html::-webkit-scrollbar-thumb:active,
body::-webkit-scrollbar-thumb:active,
*::-webkit-scrollbar-thumb:active {
  background-color: rgba(3, 105, 161, 0.82);
}
html::-webkit-scrollbar-button,
body::-webkit-scrollbar-button,
*::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}
html::-webkit-scrollbar-corner,
body::-webkit-scrollbar-corner,
*::-webkit-scrollbar-corner {
  background: transparent;
}
@supports not selector(::-webkit-scrollbar) {
  html, body {
    scrollbar-width: thin;
    scrollbar-color: var(--jh-scroll-thumb) var(--jh-scroll-track);
  }
}
html, body {
  margin: 0;
  padding: 0;
  width: 360px;
  min-width: 360px;
  overflow-x: hidden;
}
body {
  font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
  background: #f8fafc;
  color: #0f172a;
}
.shell { padding: 14px; display: flex; flex-direction: column; gap: 10px; width: 100%; min-width: 0; overflow-x: hidden; }
.header-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; min-width: 0; }
.header h1 { margin: 0; font-size: 17px; font-weight: 700; color: #0369a1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.settings-link {
  font-size: 12px;
  font-weight: 600;
  color: #0369a1;
  text-decoration: none;
  padding: 4px 8px;
  border-radius: 6px;
  background: #e0f2fe;
  white-space: nowrap;
  flex-shrink: 0;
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
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}
.summary-toggle { cursor: pointer; user-select: none; }
details.panel[open] .summary-toggle { margin-bottom: 4px; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 13px; cursor: pointer; min-width: 0; }
.row span { min-width: 0; line-height: 1.35; overflow-wrap: break-word; }
.row input[type="checkbox"] { accent-color: #0369a1; flex-shrink: 0; }
.label { font-size: 12px; font-weight: 600; color: #475569; min-width: 0; }
.hint { margin: 0; font-size: 11px; color: #64748b; line-height: 1.4; min-width: 0; overflow-wrap: break-word; word-break: break-word; }
.segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  background: #f0f9ff;
  border: 1px solid #e0f2fe;
  padding: 4px;
  border-radius: 8px;
  min-width: 0;
  max-width: 100%;
}
.segmented-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.seg-btn {
  border: none;
  background: transparent;
  padding: 7px 6px;
  font-size: 11.5px;
  font-weight: 600;
  border-radius: 6px;
  color: #475569;
  cursor: pointer;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.seg-btn.active {
  background: #ffffff;
  color: #0369a1;
  box-shadow: 0 1px 2px rgba(2, 106, 167, 0.12);
}
input[type="text"], input[type="url"], input[type="password"], select {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-size: 12px;
  background: #ffffff;
  color: #0f172a;
}
.result {
  background: #f0f9ff;
  border: 1px solid #bae6fd;
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}
.result.hidden { display: none; }
.result-text { font-size: 14px; font-weight: 600; min-width: 0; overflow-wrap: break-word; word-break: break-word; }
.btn-row { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; max-width: 100%; }
.btn-primary {
  flex: 1 1 auto;
  min-width: 0;
  background: #0369a1;
  color: #ffffff;
  border: none;
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.btn-primary:hover { background: #075985; }
.btn-secondary {
  flex: 0 1 auto;
  min-width: 0;
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.btn-secondary:hover { background: #ffedd5; }
.panel-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px 6px; min-width: 0; }
.link-btn {
  background: transparent;
  border: none;
  padding: 0;
  font-size: 11px;
  font-weight: 600;
  color: #c2410c;
  cursor: pointer;
  flex-shrink: 0;
  white-space: nowrap;
}
.link-btn:hover { text-decoration: underline; }
.hidden { display: none; }

/* Dark Mode for Extension Action Popup (manual 'dark' or OS prefers-color-scheme when 'auto') */
html[data-theme="dark"] {
  color-scheme: dark;
  --jh-scroll-track: #131f24;
  --jh-scroll-thumb: rgba(125, 211, 252, 0.32);
  --jh-scroll-thumb-hover: rgba(56, 189, 248, 0.58);
  --jh-scroll-thumb-active: rgba(56, 189, 248, 0.82);
}
html[data-theme="dark"]::-webkit-scrollbar-track,
html[data-theme="dark"] ::-webkit-scrollbar-track {
  background: #131f24;
}
html[data-theme="dark"]::-webkit-scrollbar-thumb,
html[data-theme="dark"] ::-webkit-scrollbar-thumb {
  background-color: rgba(125, 211, 252, 0.32);
}
html[data-theme="dark"]::-webkit-scrollbar-thumb:hover,
html[data-theme="dark"] ::-webkit-scrollbar-thumb:hover {
  background-color: rgba(56, 189, 248, 0.58);
}
html[data-theme="dark"]::-webkit-scrollbar-thumb:active,
html[data-theme="dark"] ::-webkit-scrollbar-thumb:active {
  background-color: rgba(56, 189, 248, 0.82);
}
html[data-theme="dark"] body { background: #131f24; color: #f1f5f9; }
html[data-theme="dark"] .header h1 { color: #38bdf8; }
html[data-theme="dark"] .settings-link { background: #20333e; color: #7dd3fc; border: 1px solid #365364; }
html[data-theme="dark"] .settings-link:hover { background: #29414f; color: #bae6fd; }
html[data-theme="dark"] .subtitle { color: #fb923c; }
html[data-theme="dark"] .panel { background: #1a2830; border-color: #2f4858; }
html[data-theme="dark"] .row input[type="checkbox"] { accent-color: #38bdf8; }
html[data-theme="dark"] .label { color: #cbd5e1; }
html[data-theme="dark"] .hint { color: #94a3b8; }
html[data-theme="dark"] .segmented { background: #132028; border-color: #274a5f; }
html[data-theme="dark"] .seg-btn { color: #94a3b8; }
html[data-theme="dark"] .seg-btn:hover { color: #e2e8f0; }
html[data-theme="dark"] .seg-btn.active { background: #223540; color: #7dd3fc; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); }
html[data-theme="dark"] input[type="text"],
html[data-theme="dark"] input[type="url"],
html[data-theme="dark"] input[type="password"],
html[data-theme="dark"] select {
  background: #132028;
  border-color: #365364;
  color: #f8fafc;
}
html[data-theme="dark"] input::placeholder { color: #64748b; }
html[data-theme="dark"] .result { background: #132028; border-color: #274a5f; }
html[data-theme="dark"] .result-text { color: #f8fafc; }
html[data-theme="dark"] .btn-primary { background: #0284c7; color: #ffffff; }
html[data-theme="dark"] .btn-primary:hover { background: #0369a1; }
html[data-theme="dark"] .btn-secondary { background: #332012; color: #fdba74; border-color: #9a3412; }
html[data-theme="dark"] .btn-secondary:hover { background: #432815; }
html[data-theme="dark"] .link-btn { color: #fdba74; }

@media (prefers-color-scheme: dark) {
  html:not([data-theme="light"]) {
    color-scheme: dark;
    --jh-scroll-track: #131f24;
    --jh-scroll-thumb: rgba(125, 211, 252, 0.32);
    --jh-scroll-thumb-hover: rgba(56, 189, 248, 0.58);
    --jh-scroll-thumb-active: rgba(56, 189, 248, 0.82);
  }
  html:not([data-theme="light"])::-webkit-scrollbar-track,
  html:not([data-theme="light"]) ::-webkit-scrollbar-track {
    background: #131f24;
  }
  html:not([data-theme="light"])::-webkit-scrollbar-thumb,
  html:not([data-theme="light"]) ::-webkit-scrollbar-thumb {
    background-color: rgba(125, 211, 252, 0.32);
  }
  html:not([data-theme="light"])::-webkit-scrollbar-thumb:hover,
  html:not([data-theme="light"]) ::-webkit-scrollbar-thumb:hover {
    background-color: rgba(56, 189, 248, 0.58);
  }
  html:not([data-theme="light"])::-webkit-scrollbar-thumb:active,
  html:not([data-theme="light"]) ::-webkit-scrollbar-thumb:active {
    background-color: rgba(56, 189, 248, 0.82);
  }
  html:not([data-theme="light"]) body { background: #131f24; color: #f1f5f9; }
  html:not([data-theme="light"]) .header h1 { color: #38bdf8; }
  html:not([data-theme="light"]) .settings-link { background: #20333e; color: #7dd3fc; border: 1px solid #365364; }
  html:not([data-theme="light"]) .settings-link:hover { background: #29414f; color: #bae6fd; }
  html:not([data-theme="light"]) .subtitle { color: #fb923c; }
  html:not([data-theme="light"]) .panel { background: #1a2830; border-color: #2f4858; }
  html:not([data-theme="light"]) .row input[type="checkbox"] { accent-color: #38bdf8; }
  html:not([data-theme="light"]) .label { color: #cbd5e1; }
  html:not([data-theme="light"]) .hint { color: #94a3b8; }
  html:not([data-theme="light"]) .segmented { background: #132028; border-color: #274a5f; }
  html:not([data-theme="light"]) .seg-btn { color: #94a3b8; }
  html:not([data-theme="light"]) .seg-btn:hover { color: #e2e8f0; }
  html:not([data-theme="light"]) .seg-btn.active { background: #223540; color: #7dd3fc; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); }
  html:not([data-theme="light"]) input[type="text"],
  html:not([data-theme="light"]) input[type="url"],
  html:not([data-theme="light"]) input[type="password"],
  html:not([data-theme="light"]) select {
    background: #132028;
    border-color: #365364;
    color: #f8fafc;
  }
  html:not([data-theme="light"]) input::placeholder { color: #64748b; }
  html:not([data-theme="light"]) .result { background: #132028; border-color: #274a5f; }
  html:not([data-theme="light"]) .result-text { color: #f8fafc; }
  html:not([data-theme="light"]) .btn-primary { background: #0284c7; color: #ffffff; }
  html:not([data-theme="light"]) .btn-primary:hover { background: #0369a1; }
  html:not([data-theme="light"]) .btn-secondary { background: #332012; color: #fdba74; border-color: #9a3412; }
  html:not([data-theme="light"]) .btn-secondary:hover { background: #432815; }
  html:not([data-theme="light"]) .link-btn { color: #fdba74; }
}
`;
}

function buildPopupJs(defaultApiEndpoint: string): string {
  return `const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
const MAX_BACKUP_BYTES = 8000000;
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
  const toggleScreenshot = document.getElementById('toggle-screenshot');
  const toggleStudyMode = document.getElementById('toggle-study-mode');
  const toggleAutoUpload = document.getElementById('toggle-auto-upload');
  const toggleAnswerInsert = document.getElementById('toggle-answer-insert');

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
  const popupPosSelect = document.getElementById('popup-position');
  const popupSizeInfo = document.getElementById('popup-size-info');
  const popupLayoutReset = document.getElementById('popup-layout-reset');
  const themeAutoBtn = document.getElementById('theme-auto');
  const themeLightBtn = document.getElementById('theme-light');
  const themeDarkBtn = document.getElementById('theme-dark');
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
  const syncTestBtn = document.getElementById('sync-test');
  const syncNowBtn = document.getElementById('sync-now');
  const syncStatusMsg = document.getElementById('sync-status-msg');

  let currentDirection = 'auto';
  let currentPopupPosition = 'bottom-right';
  let currentCustomPosition = null;
  let currentPopupWidth = null;
  let currentPopupHeight = null;
  let currentThemeMode = 'auto';
  let customEntries = [];
  let learnedEntries = [];
  let currentEndpoint = DEFAULT_API_ENDPOINT;

  function sanitizeDim(val, min, max) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    return Math.round(Math.max(min, Math.min(max, val)));
  }

  function renderPopupSizeInfo() {
    if (!popupSizeInfo) return;
    const wLabel = currentPopupWidth ? currentPopupWidth + 'px' : 'Auto';
    const hLabel = currentPopupHeight ? currentPopupHeight + 'px' : 'Auto';
    popupSizeInfo.textContent =
      !currentPopupWidth && !currentPopupHeight
        ? 'Ukuran popup: Otomatis'
        : 'Ukuran popup: ' + wLabel + ' × ' + hLabel;
  }

  function renderCounts() {
    customCount.textContent = customEntries.length + ' entri tersimpan di kamus kustom.';
    learnedCount.textContent =
      learnedEntries.length + ' frasa tersimpan otomatis (Auto-Learn).';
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

  function updatePopupPositionUI(pos) {
    const valid = ['near-challenge', 'bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom'];
    currentPopupPosition = valid.includes(pos) ? pos : 'bottom-right';
    if (popupPosSelect) popupPosSelect.value = currentPopupPosition;
  }

  function applyPopupPageTheme() {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolved =
      currentThemeMode === 'dark'
        ? 'dark'
        : currentThemeMode === 'light'
        ? 'light'
        : prefersDark
        ? 'dark'
        : 'light';
    document.documentElement.dataset.theme = resolved;
  }

  function updateThemeModeUI(mode) {
    currentThemeMode = mode === 'light' || mode === 'dark' || mode === 'auto' ? mode : 'auto';
    if (themeAutoBtn) themeAutoBtn.classList.toggle('active', currentThemeMode === 'auto');
    if (themeLightBtn) themeLightBtn.classList.toggle('active', currentThemeMode === 'light');
    if (themeDarkBtn) themeDarkBtn.classList.toggle('active', currentThemeMode === 'dark');
    applyPopupPageTheme();
  }

  if (typeof window !== 'undefined' && window.matchMedia) {
    const schemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof schemeQuery.addEventListener === 'function') {
      schemeQuery.addEventListener('change', () => applyPopupPageTheme());
    }
  }
  applyPopupPageTheme();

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
        autoUploadLogs: true,
        enableAnswerInsert: true,
        captureScreenshotOnDislike: true,
        studyModeAutoCollapse: false,
        popupPosition: 'bottom-right',
        customPosition: null,
        popupWidth: null,
        popupHeight: null,
        themeMode: 'auto',
        apiEndpoint: DEFAULT_API_ENDPOINT,
        customEntries: [],
      },
      (res) => {
        toggleEnabled.checked = Boolean(res.enabled);
        toggleGrammar.checked = Boolean(res.showGrammar);
        toggleAi.checked = Boolean(res.aiFallback);
        toggleAutoLearn.checked = res.autoLearn !== false;
        if (toggleAutoUpload) toggleAutoUpload.checked = res.autoUploadLogs !== false;
        if (toggleAnswerInsert) toggleAnswerInsert.checked = res.enableAnswerInsert !== false;
        if (toggleScreenshot) toggleScreenshot.checked = res.captureScreenshotOnDislike !== false;
        if (toggleStudyMode) toggleStudyMode.checked = Boolean(res.studyModeAutoCollapse);
        currentEndpoint =
          typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
            ? res.apiEndpoint.trim()
            : DEFAULT_API_ENDPOINT;
        aiEndpointInput.value = currentEndpoint;
        customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
        currentCustomPosition =
          res.customPosition &&
          typeof res.customPosition.left === 'number' &&
          typeof res.customPosition.top === 'number'
            ? { left: Math.round(res.customPosition.left), top: Math.round(res.customPosition.top) }
            : null;
        currentPopupWidth = sanitizeDim(res.popupWidth, 260, 640);
        currentPopupHeight = sanitizeDim(res.popupHeight, 150, 560);
        renderCounts();
        renderPopupSizeInfo();
        updateDirectionUI(res.direction);
        updatePopupPositionUI(res.popupPosition);
        updateThemeModeUI(res.themeMode);
      }
    );
  } else {
    aiEndpointInput.value = DEFAULT_API_ENDPOINT;
    renderCounts();
    renderPopupSizeInfo();
    updateThemeModeUI(currentThemeMode);
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ learnedEntries: [], lastLogSyncStatus: null }, (res) => {
      learnedEntries = Array.isArray(res.learnedEntries) ? res.learnedEntries : [];
      if (syncStatusMsg && res.lastLogSyncStatus && res.lastLogSyncStatus.message) {
        syncStatusMsg.textContent = res.lastLogSyncStatus.message;
      }
      renderCounts();
      runQuickLookup();
    });
  }

  toggleEnabled.addEventListener('change', () => saveSync({ enabled: toggleEnabled.checked }));
  toggleGrammar.addEventListener('change', () => saveSync({ showGrammar: toggleGrammar.checked }));
  toggleAi.addEventListener('change', () => saveSync({ aiFallback: toggleAi.checked }));
  toggleAutoLearn.addEventListener('change', () => saveSync({ autoLearn: toggleAutoLearn.checked }));
  if (toggleScreenshot) {
    toggleScreenshot.addEventListener('change', () =>
      saveSync({ captureScreenshotOnDislike: toggleScreenshot.checked })
    );
  }
  if (toggleStudyMode) {
    toggleStudyMode.addEventListener('change', () =>
      saveSync({
        studyModeAutoCollapse: toggleStudyMode.checked,
        popupCollapsed: toggleStudyMode.checked,
      })
    );
  }
  if (toggleAutoUpload) {
    toggleAutoUpload.addEventListener('change', () => {
      saveSync({ autoUploadLogs: toggleAutoUpload.checked });
      if (syncStatusMsg) {
        syncStatusMsg.textContent = toggleAutoUpload.checked
          ? 'Upload log otomatis diaktifkan (teks ringkas, tanpa screenshot).'
          : 'Upload log otomatis dimatikan. Log tetap tersimpan lokal.';
      }
    });
  }
  if (toggleAnswerInsert) {
    toggleAnswerInsert.addEventListener('change', () => {
      saveSync({ enableAnswerInsert: toggleAnswerInsert.checked });
    });
  }
  if (syncTestBtn) {
    syncTestBtn.addEventListener('click', () => {
      if (syncStatusMsg) syncStatusMsg.textContent = 'Menguji koneksi ke server log…';
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(
          { type: 'TEST_LOG_SYNC_SERVER', apiEndpoint: currentEndpoint },
          (resp) => {
            if (syncStatusMsg) {
              syncStatusMsg.textContent =
                (resp && resp.message) || 'Gagal menghubungi server sinkronisasi.';
            }
          }
        );
      }
    });
  }
  if (syncNowBtn) {
    syncNowBtn.addEventListener('click', () => {
      if (syncStatusMsg) syncStatusMsg.textContent = 'Menyinkronkan log ringkas & Auto-Learn…';
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'SYNC_LOGS_NOW' }, (resp) => {
          if (syncStatusMsg) {
            syncStatusMsg.textContent =
              (resp && resp.message) || 'Gagal menyinkronkan log.';
          }
        });
      }
    });
  }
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
  if (popupPosSelect) {
    popupPosSelect.addEventListener('change', () => {
      updatePopupPositionUI(popupPosSelect.value);
      saveSync({ popupPosition: currentPopupPosition });
    });
  }
  if (popupLayoutReset) {
    popupLayoutReset.addEventListener('click', () => {
      currentPopupWidth = null;
      currentPopupHeight = null;
      currentCustomPosition = null;
      updatePopupPositionUI('bottom-right');
      renderPopupSizeInfo();
      saveSync({
        popupPosition: 'bottom-right',
        customPosition: null,
        popupWidth: null,
        popupHeight: null,
      });
    });
  }
  if (themeAutoBtn) {
    themeAutoBtn.addEventListener('click', () => {
      updateThemeModeUI('auto');
      saveSync({ themeMode: 'auto' });
    });
  }
  if (themeLightBtn) {
    themeLightBtn.addEventListener('click', () => {
      updateThemeModeUI('light');
      saveSync({ themeMode: 'light' });
    });
  }
  if (themeDarkBtn) {
    themeDarkBtn.addEventListener('click', () => {
      updateThemeModeUI('dark');
      saveSync({ themeMode: 'dark' });
    });
  }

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
    const runtimeVer =
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.getManifest === 'function' &&
      chrome.runtime.getManifest()?.version
        ? chrome.runtime.getManifest().version
        : ${JSON.stringify(APP_VERSION)};
    const payload = {
      app: "Junior's Hints",
      version: runtimeVer,
      extensionVersion: runtimeVer,
      exportedAt: new Date().toISOString(),
      preferences: {
        autoSuggest: toggleEnabled.checked,
        showGrammar: toggleGrammar.checked,
        compactMode: false,
        aiFallback: toggleAi.checked,
        autoLearn: toggleAutoLearn.checked,
        autoUploadLogs: toggleAutoUpload ? toggleAutoUpload.checked : true,
        enableAnswerInsert: toggleAnswerInsert ? toggleAnswerInsert.checked : true,
        captureScreenshotOnDislike: toggleScreenshot ? toggleScreenshot.checked : true,
        direction: currentDirection,
        popupPosition: currentPopupPosition,
        customPosition: currentCustomPosition,
        popupWidth: currentPopupWidth,
        popupHeight: currentPopupHeight,
        themeMode: currentThemeMode,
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
      backupMsg.textContent = 'Ukuran file melebihi batas 8 MB.';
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
        if (typeof p.autoUploadLogs === 'boolean') {
          if (toggleAutoUpload) toggleAutoUpload.checked = p.autoUploadLogs;
          syncPatch.autoUploadLogs = p.autoUploadLogs;
        }
        if (typeof p.enableAnswerInsert === 'boolean') {
          if (toggleAnswerInsert) toggleAnswerInsert.checked = p.enableAnswerInsert;
          syncPatch.enableAnswerInsert = p.enableAnswerInsert;
        }
        if (typeof p.captureScreenshotOnDislike === 'boolean') {
          if (toggleScreenshot) toggleScreenshot.checked = p.captureScreenshotOnDislike;
          syncPatch.captureScreenshotOnDislike = p.captureScreenshotOnDislike;
        }
        if (p.direction === 'auto' || p.direction === 'en-it' || p.direction === 'it-en') {
          updateDirectionUI(p.direction);
          syncPatch.direction = p.direction;
        }
        if (typeof p.popupPosition === 'string') {
          updatePopupPositionUI(p.popupPosition);
          syncPatch.popupPosition = currentPopupPosition;
        }
        if (
          p.customPosition &&
          typeof p.customPosition.left === 'number' &&
          typeof p.customPosition.top === 'number'
        ) {
          currentCustomPosition = {
            left: Math.round(p.customPosition.left),
            top: Math.round(p.customPosition.top),
          };
          syncPatch.customPosition = currentCustomPosition;
        } else if (p.customPosition === null) {
          currentCustomPosition = null;
          syncPatch.customPosition = null;
        }
        if (typeof p.popupWidth === 'number' || p.popupWidth === null) {
          currentPopupWidth = sanitizeDim(p.popupWidth, 260, 640);
          syncPatch.popupWidth = currentPopupWidth;
          renderPopupSizeInfo();
        }
        if (typeof p.popupHeight === 'number' || p.popupHeight === null) {
          currentPopupHeight = sanitizeDim(p.popupHeight, 150, 560);
          syncPatch.popupHeight = currentPopupHeight;
          renderPopupSizeInfo();
        }
        if (p.themeMode === 'auto' || p.themeMode === 'light' || p.themeMode === 'dark') {
          updateThemeModeUI(p.themeMode);
          syncPatch.themeMode = p.themeMode;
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
          <p class="tagline">Don't tell Duo · Study Helper for Duolingo (EN ↔ IT) · v${APP_VERSION}</p>
        </div>
        <div class="hero-actions">
          <button type="button" id="opt-export" class="btn-primary">Ekspor JSON</button>
          <button type="button" id="opt-import-btn" class="btn-secondary">Impor JSON</button>
          <input id="opt-import-file" type="file" accept=".json,application/json" class="hidden" />
        </div>
      </header>
      <p id="opt-status" class="status" role="status" aria-live="polite"></p>

      <nav class="options-nav" role="tablist" aria-label="Navigasi Pengaturan Ekstensi">
        <button
          type="button"
          id="opt-tab-settings"
          class="tab-btn active"
          role="tab"
          aria-selected="true"
          aria-controls="view-settings"
          data-view="settings"
        >
          <span>Pengaturan Umum</span>
        </button>
        <button
          type="button"
          id="opt-tab-feedback"
          class="tab-btn"
          role="tab"
          aria-selected="false"
          aria-controls="view-feedback"
          data-view="feedback"
        >
          <span>Laporan Umpan Balik</span>
          <span class="tab-badge" id="nav-fb-count">0</span>
        </button>
        <button
          type="button"
          id="opt-tab-custom"
          class="tab-btn"
          role="tab"
          aria-selected="false"
          aria-controls="view-custom"
          data-view="custom"
        >
          <span>Kamus Kustom</span>
          <span class="tab-badge" id="nav-custom-count">0</span>
        </button>
        <button
          type="button"
          id="opt-tab-learned"
          class="tab-btn"
          role="tab"
          aria-selected="false"
          aria-controls="view-learned"
          data-view="learned"
        >
          <span>Auto-Learn</span>
          <span class="tab-badge" id="nav-learned-count">0</span>
        </button>
      </nav>

      <div id="view-settings" class="view-panel" role="tabpanel" aria-labelledby="opt-tab-settings" data-view-panel="settings">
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
              <span>Auto-Learn Permanen (simpan hasil belajar &amp; kirim bersama log)</span>
              <input type="checkbox" id="opt-autolearn" checked />
            </label>
            <label class="row">
              <span>Ambil Screenshot Layar Otomatis saat Klik Dislike (maks. 15 terbaru)</span>
              <input type="checkbox" id="opt-screenshot" checked />
            </label>
            <label class="row">
              <span>Mode Belajar Mandiri (Mulai terlipat jadi ikon — klik ikon jika butuh hint)</span>
              <input type="checkbox" id="opt-study-mode" />
            </label>
            <label class="row">
              <span>Upload Log Ringkas Otomatis ke Server (tanpa screenshot berat)</span>
              <input type="checkbox" id="opt-auto-upload" checked />
            </label>
            <label class="row">
              <span>Tampilkan Tombol "Masukkan Jawaban" di Popup (ketik / pilih manual, tidak klik Periksa)</span>
              <input type="checkbox" id="opt-answer-insert" checked />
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
              <label class="label" for="opt-popup-position">Posisi Popup Hints di Duolingo</label>
              <select id="opt-popup-position">
                <option value="near-challenge">Dinamis (Dekat Materi Latihan)</option>
                <option value="bottom-right" selected>Pojok Kanan Bawah</option>
                <option value="bottom-left">Pojok Kiri Bawah</option>
                <option value="top-right">Pojok Kanan Atas</option>
                <option value="top-left">Pojok Kiri Atas</option>
                <option value="custom">Posisi Bebas (Hasil Geser)</option>
              </select>
            </div>

            <div class="field">
              <span class="label">Tema Popup Hints (Light / Dark Mode)</span>
              <div class="segmented segmented-3" role="group" aria-label="Tema popup hints">
                <button type="button" id="opt-theme-auto" class="seg-btn active">Ikuti Duolingo</button>
                <button type="button" id="opt-theme-light" class="seg-btn">Terang</button>
                <button type="button" id="opt-theme-dark" class="seg-btn">Gelap</button>
              </div>
            </div>

            <div class="field">
              <div class="card-head">
                <span id="opt-popup-size-info" class="label">Ukuran Popup Tersimpan: Otomatis</span>
                <button type="button" id="opt-popup-layout-reset" class="btn-subtle">Reset Ukuran &amp; Posisi</button>
              </div>
              <p class="hint">Seret tepi/sudut popup di halaman Duolingo untuk mengatur lebar &amp; tinggi. Preferensi posisi dan ukuran otomatis tersimpan.</p>
            </div>

            <div class="field">
              <label class="label" for="opt-endpoint">URL Server Fallback AI (/api/solve)</label>
              <input id="opt-endpoint" type="url" placeholder="https://juniors-hints.ai.studio/api/solve" />
              <div class="btn-row">
                <button type="button" id="opt-endpoint-save" class="btn-primary">Simpan URL</button>
                <button type="button" id="opt-endpoint-test" class="btn-secondary">Tes Koneksi AI</button>
                <button type="button" id="opt-endpoint-open" class="btn-subtle">Buka Server</button>
                <button type="button" id="opt-endpoint-reset" class="btn-subtle">Reset Bawaan</button>
              </div>
              <p id="opt-endpoint-status" class="hint" role="status"></p>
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
            <h2>Sinkronisasi Log Otomatis (Tanpa Token · Bisa Dimatikan)</h2>
            <span id="opt-sync-device-id" class="hint"></span>
          </div>
          <p class="hint">
            Secara bawaan menyala agar semua perangkat dapat ikut membantu menyempurnakan akurasi Junior's Hints tanpa perlu login atau menempel token. Hanya <strong>data teks ringkas</strong> (jawaban benar &amp; salah, koreksi, versi ekstensi, dan ID perangkat acak — <strong>tanpa screenshot</strong> dan tanpa akun pribadi) yang diunggah. Anda dapat mematikannya kapan saja lewat centang <strong>Upload Log Ringkas Otomatis</strong> di atas.
          </p>
          <div class="btn-row">
            <button type="button" id="opt-sync-test" class="btn-secondary">Tes Koneksi Log</button>
            <button type="button" id="opt-sync-now" class="btn-primary">Sinkronkan Sekarang</button>
          </div>
          <p id="opt-sync-status" class="hint" role="status"></p>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>Data, Riwayat &amp; Kamus Tersimpan</h2>
            <span class="hint">Dibuka di halaman terpisah dengan pencarian &amp; paginasi</span>
          </div>
          <div class="data-hub-grid">
            <div class="data-hub-card">
              <div class="data-hub-meta">
                <span class="data-hub-label">Laporan Umpan Balik</span>
                <strong class="data-hub-count" id="hub-fb-count">0</strong>
              </div>
              <p class="hint">Ringkasan akurasi, log Like/Dislike, belajar pasif, &amp; ekspor JSON.</p>
              <button type="button" class="btn-subtle data-hub-btn" data-open-view="feedback">Buka Laporan →</button>
            </div>
            <div class="data-hub-card">
              <div class="data-hub-meta">
                <span class="data-hub-label">Kamus Kustom</span>
                <strong class="data-hub-count" id="hub-custom-count">0</strong>
              </div>
              <p class="hint">Daftar frasa EN ↔ IT buatan Anda yang tersinkronisasi di browser.</p>
              <button type="button" class="btn-subtle data-hub-btn" data-open-view="custom">Buka Kamus Kustom →</button>
            </div>
            <div class="data-hub-card">
              <div class="data-hub-meta">
                <span class="data-hub-label">Auto-Learn</span>
                <strong class="data-hub-count" id="hub-learned-count">0</strong>
              </div>
              <p class="hint">Terjemahan hasil Fallback AI &amp; Duolingo yang dipelajari otomatis dan ikut dikirim bersama log.</p>
              <button type="button" class="btn-subtle data-hub-btn" data-open-view="learned">Buka Auto-Learn →</button>
            </div>
          </div>
        </section>
      </div>

      <div id="view-feedback" class="view-panel hidden" role="tabpanel" aria-labelledby="opt-tab-feedback" data-view-panel="feedback">
        <div class="view-back-bar">
          <button type="button" class="btn-subtle" data-open-view="settings">← Kembali ke Pengaturan</button>
        </div>
        <section class="card">
          <div class="card-head">
            <h2>Laporan Umpan Balik &amp; Analisis (<span id="opt-fb-total">0</span>)</h2>
            <div class="btn-row">
              <button type="button" id="opt-fb-export-compact" class="btn-primary">Ekspor Ringkas (Cepat)</button>
              <button type="button" id="opt-fb-export" class="btn-secondary">Ekspor Lengkap (+Screenshot)</button>
              <button type="button" id="opt-fb-copy" class="btn-secondary">Salin JSON Ringkas</button>
              <button type="button" id="opt-fb-clear" class="link-btn hidden">Bersihkan</button>
            </div>
          </div>
          <p class="hint">
            Setiap klik <strong>Like</strong>, <strong>Dislike</strong>, <strong>solusi resmi Duolingo</strong>, serta <strong>pembelajaran &amp; evaluasi pasif saat popup terlipat</strong> direkam bersama versi ekstensi, status AI, dan akar masalah. Gunakan <strong>Ekspor Ringkas</strong> untuk analisis cepat.
          </p>
          <div class="stats-grid" id="opt-fb-stats">
            <div class="stat-box"><span class="stat-label">Like (Benar)</span><strong id="opt-fb-likes">0</strong></div>
            <div class="stat-box"><span class="stat-label">Dislike (Salah)</span><strong id="opt-fb-dislikes">0</strong></div>
            <div class="stat-box"><span class="stat-label">Menyerah (3x)</span><strong id="opt-fb-gaveup">0</strong></div>
            <div class="stat-box"><span class="stat-label">Solusi Resmi</span><strong id="opt-fb-official">0</strong></div>
            <div class="stat-box"><span class="stat-label">Belajar Pasif</span><strong id="opt-fb-passive">0</strong></div>
            <div class="stat-box"><span class="stat-label">Koreksi Benar</span><strong id="opt-fb-corrections">0</strong></div>
            <div class="stat-box"><span class="stat-label">Server AI</span><strong id="opt-fb-aihits">0</strong></div>
            <div class="stat-box"><span class="stat-label">Screenshot</span><strong id="opt-fb-shots">0</strong></div>
            <div class="stat-box"><span class="stat-label">Akurasi</span><strong id="opt-fb-rate">-</strong></div>
          </div>
          <div class="list-toolbar">
            <input
              id="opt-fb-search"
              type="search"
              class="toolbar-search"
              placeholder="Cari prompt, saran, solusi resmi, tipe soal, atau versi…"
              aria-label="Cari laporan umpan balik"
            />
            <select id="opt-fb-filter" class="toolbar-select" aria-label="Filter kategori laporan">
              <option value="all" selected>Semua Kategori</option>
              <option value="like">Like (Benar)</option>
              <option value="dislike">Dislike (Salah)</option>
              <option value="passive">Belajar Pasif</option>
              <option value="mismatch">Pasif · Usulan Salah</option>
              <option value="missed">Pasif · Belajar Baru</option>
              <option value="gaveup">Menyerah (3x)</option>
              <option value="correction">Ada Koreksi / Solusi Resmi</option>
              <option value="screenshot">Ada Screenshot</option>
            </select>
            <select id="opt-fb-page-size" class="toolbar-select toolbar-size" aria-label="Jumlah laporan per halaman">
              <option value="10" selected>10 / halaman</option>
              <option value="20">20 / halaman</option>
              <option value="50">50 / halaman</option>
            </select>
          </div>
          <ul id="opt-fb-list" class="entry-list"></ul>
          <div id="opt-fb-pagination" class="pagination-bar hidden">
            <span id="opt-fb-page-info" class="pagination-info"></span>
            <div class="pagination-controls">
              <button type="button" id="opt-fb-prev" class="page-btn">← Sebelumnya</button>
              <span id="opt-fb-page-num" class="pagination-page"></span>
              <button type="button" id="opt-fb-next" class="page-btn">Berikutnya →</button>
            </div>
          </div>
        </section>
      </div>

      <div id="view-custom" class="view-panel hidden" role="tabpanel" aria-labelledby="opt-tab-custom" data-view-panel="custom">
        <div class="view-back-bar">
          <button type="button" class="btn-subtle" data-open-view="settings">← Kembali ke Pengaturan</button>
          <button type="button" id="opt-custom-jump-add" class="btn-primary">+ Tambah Entri Baru</button>
        </div>
        <section class="card">
          <div class="card-head">
            <h2>Kamus Kustom (<span id="opt-custom-total">0</span>)</h2>
          </div>
          <div class="list-toolbar">
            <input
              id="opt-custom-search"
              type="search"
              class="toolbar-search"
              placeholder="Cari frasa Inggris, Italia, atau catatan…"
              aria-label="Cari entri Kamus Kustom"
            />
            <select id="opt-custom-page-size" class="toolbar-select toolbar-size" aria-label="Jumlah entri Kamus Kustom per halaman">
              <option value="10">10 / halaman</option>
              <option value="15" selected>15 / halaman</option>
              <option value="30">30 / halaman</option>
              <option value="50">50 / halaman</option>
            </select>
          </div>
          <ul id="opt-custom-list" class="entry-list"></ul>
          <div id="opt-custom-pagination" class="pagination-bar hidden">
            <span id="opt-custom-page-info" class="pagination-info"></span>
            <div class="pagination-controls">
              <button type="button" id="opt-custom-prev" class="page-btn">← Sebelumnya</button>
              <span id="opt-custom-page-num" class="pagination-page"></span>
              <button type="button" id="opt-custom-next" class="page-btn">Berikutnya →</button>
            </div>
          </div>
        </section>
      </div>

      <div id="view-learned" class="view-panel hidden" role="tabpanel" aria-labelledby="opt-tab-learned" data-view-panel="learned">
        <div class="view-back-bar">
          <button type="button" class="btn-subtle" data-open-view="settings">← Kembali ke Pengaturan</button>
        </div>
        <section class="card">
          <div class="card-head">
            <h2>Kamus Auto-Learn (<span id="opt-learned-total">0</span>)</h2>
            <button type="button" id="opt-learned-clear" class="link-btn hidden">Bersihkan Semua</button>
          </div>
          <div class="list-toolbar">
            <input
              id="opt-learned-search"
              type="search"
              class="toolbar-search"
              placeholder="Cari frasa Inggris, Italia, atau catatan Auto-Learn…"
              aria-label="Cari entri Auto-Learn"
            />
            <select id="opt-learned-page-size" class="toolbar-select toolbar-size" aria-label="Jumlah entri Auto-Learn per halaman">
              <option value="10">10 / halaman</option>
              <option value="15" selected>15 / halaman</option>
              <option value="30">30 / halaman</option>
              <option value="50">50 / halaman</option>
            </select>
          </div>
          <ul id="opt-learned-list" class="entry-list"></ul>
          <div id="opt-learned-pagination" class="pagination-bar hidden">
            <span id="opt-learned-page-info" class="pagination-info"></span>
            <div class="pagination-controls">
              <button type="button" id="opt-learned-prev" class="page-btn">← Sebelumnya</button>
              <span id="opt-learned-page-num" class="pagination-page"></span>
              <button type="button" id="opt-learned-next" class="page-btn">Berikutnya →</button>
            </div>
          </div>
        </section>
      </div>

      <div id="opt-shot-modal" class="shot-modal hidden" role="dialog" aria-modal="true" aria-label="Pratinjau Screenshot Dislike">
        <div class="shot-modal-card">
          <div class="card-head">
            <strong id="opt-shot-title">Screenshot Situasi Layar</strong>
            <div class="btn-row">
              <a id="opt-shot-download" class="btn-primary" download="dislike-screenshot.jpg" href="#">Unduh JPG</a>
              <button type="button" id="opt-shot-close" class="btn-secondary">Tutup</button>
            </div>
          </div>
          <img id="opt-shot-img" class="shot-modal-img" alt="Screenshot situasi layar Duolingo saat Dislike" />
        </div>
      </div>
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
.hero-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.status { margin: 0; font-size: 13px; font-weight: 600; color: #0369a1; min-height: 18px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; }
.card {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  overflow: hidden;
}
.card h2 { margin: 0; font-size: 15px; color: #0f172a; }
.card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 13px; cursor: pointer; }
.row input[type="checkbox"] { accent-color: #0369a1; width: 16px; height: 16px; flex-shrink: 0; }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.label { font-size: 12px; font-weight: 600; color: #475569; }
.hint { margin: 0; font-size: 12px; color: #64748b; line-height: 1.5; overflow-wrap: anywhere; }
input[type="text"], input[type="url"], input[type="password"], input[type="search"], select {
  width: 100%;
  padding: 9px 11px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  font-size: 13px;
  background: #ffffff;
  color: #0f172a;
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
.btn-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.btn-primary {
  background: #0369a1;
  color: #ffffff;
  border: 1px solid #0369a1;
  border-radius: 8px;
  padding: 8px 13px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.btn-primary:hover { background: #075985; border-color: #075985; }
.btn-secondary {
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
  border-radius: 8px;
  padding: 8px 13px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.btn-secondary:hover { background: #ffedd5; }
.btn-subtle {
  background: #f8fafc;
  color: #334155;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.btn-subtle:hover { background: #f1f5f9; color: #0f172a; }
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
.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
}
.stat-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.stat-label { font-size: 11px; color: #64748b; }
.stat-box strong { font-size: 18px; color: #0f172a; }
.fb-vote { font-size: 11px; font-weight: 700; margin-right: 6px; }
.fb-like { color: #047857; }
.fb-dislike { color: #b91c1c; }
.fb-correction {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #065f46;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  border-radius: 6px;
  padding: 4px 8px;
  display: inline-block;
}
.fb-shot-btn {
  border: 1px solid #bae6fd;
  background: #f0f9ff;
  color: #0369a1;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}
.fb-shot-btn:hover { background: #e0f2fe; }
.shot-modal {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: 9999;
}
.shot-modal-card {
  background: #ffffff;
  border-radius: 12px;
  padding: 16px;
  max-width: 920px;
  width: 100%;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.shot-modal-img {
  width: 100%;
  max-height: 74vh;
  object-fit: contain;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
  background: #0f172a;
}
.options-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
}
.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: #475569;
  padding: 8px 13px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.tab-btn:hover {
  background: #f1f5f9;
  color: #0f172a;
}
.tab-btn.active {
  background: #f0f9ff;
  color: #0369a1;
  border-color: #bae6fd;
}
.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: #e2e8f0;
  color: #334155;
}
.tab-btn.active .tab-badge {
  background: #0369a1;
  color: #ffffff;
}
.view-panel {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.view-back-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}
.data-hub-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}
.data-hub-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
}
.data-hub-meta {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
}
.data-hub-label {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
}
.data-hub-count {
  font-size: 20px;
  font-weight: 800;
  color: #0369a1;
}
.data-hub-btn {
  align-self: flex-start;
}
.list-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.toolbar-search {
  flex: 1 1 240px;
  min-width: 180px;
}
.toolbar-select {
  width: auto !important;
  flex: 0 0 auto;
  min-width: 150px;
}
.toolbar-size {
  min-width: 126px;
}
.pagination-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid #e2e8f0;
}
.pagination-info {
  font-size: 12px;
  color: #475569;
  font-weight: 500;
}
.pagination-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pagination-page {
  font-size: 12px;
  font-weight: 700;
  color: #0f172a;
  padding: 0 4px;
}
.page-btn {
  background: #f8fafc;
  color: #0f172a;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
  padding: 6px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.page-btn:hover:not(:disabled) {
  background: #f0f9ff;
  border-color: #7dd3fc;
  color: #0369a1;
}
.page-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.empty { font-size: 12px; color: #64748b; padding: 6px 0; }
.hidden { display: none !important; }
.status-ok { color: #047857; }
.status-warn { color: #b45309; }
.status-info { color: #0369a1; }
.status-muted { color: #475569; }

/* Custom scrollbar matching popup & options themes */
:root {
  --jh-scroll-track: #f8fafc;
  --jh-scroll-thumb: rgba(14, 116, 144, 0.36);
  --jh-scroll-thumb-hover: rgba(3, 105, 161, 0.62);
  --jh-scroll-thumb-active: rgba(3, 105, 161, 0.82);
}
html::-webkit-scrollbar,
body::-webkit-scrollbar,
*::-webkit-scrollbar {
  width: 9px;
  height: 9px;
}
html::-webkit-scrollbar-track,
body::-webkit-scrollbar-track,
*::-webkit-scrollbar-track {
  background: #f8fafc;
}
html::-webkit-scrollbar-thumb,
body::-webkit-scrollbar-thumb,
*::-webkit-scrollbar-thumb {
  background-color: rgba(14, 116, 144, 0.36);
  border-radius: 9999px;
  border: 2px solid transparent;
  background-clip: content-box;
}
html::-webkit-scrollbar-thumb:hover,
body::-webkit-scrollbar-thumb:hover,
*::-webkit-scrollbar-thumb:hover {
  background-color: rgba(3, 105, 161, 0.62);
}
html::-webkit-scrollbar-thumb:active,
body::-webkit-scrollbar-thumb:active,
*::-webkit-scrollbar-thumb:active {
  background-color: rgba(3, 105, 161, 0.82);
}
html::-webkit-scrollbar-button,
body::-webkit-scrollbar-button,
*::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}
html::-webkit-scrollbar-corner,
body::-webkit-scrollbar-corner,
*::-webkit-scrollbar-corner {
  background: transparent;
}
@supports not selector(::-webkit-scrollbar) {
  html, body {
    scrollbar-width: thin;
    scrollbar-color: var(--jh-scroll-thumb) var(--jh-scroll-track);
  }
}

/* Dark Mode for Extension Options Page (manual 'dark' or OS prefers-color-scheme when 'auto') */
html[data-theme="dark"] {
  color-scheme: dark;
  --jh-scroll-track: #131f24;
  --jh-scroll-thumb: rgba(125, 211, 252, 0.32);
  --jh-scroll-thumb-hover: rgba(56, 189, 248, 0.58);
  --jh-scroll-thumb-active: rgba(56, 189, 248, 0.82);
}
html[data-theme="dark"]::-webkit-scrollbar-track,
html[data-theme="dark"] ::-webkit-scrollbar-track {
  background: #131f24;
}
html[data-theme="dark"]::-webkit-scrollbar-thumb,
html[data-theme="dark"] ::-webkit-scrollbar-thumb {
  background-color: rgba(125, 211, 252, 0.32);
}
html[data-theme="dark"]::-webkit-scrollbar-thumb:hover,
html[data-theme="dark"] ::-webkit-scrollbar-thumb:hover {
  background-color: rgba(56, 189, 248, 0.58);
}
html[data-theme="dark"]::-webkit-scrollbar-thumb:active,
html[data-theme="dark"] ::-webkit-scrollbar-thumb:active {
  background-color: rgba(56, 189, 248, 0.82);
}
html[data-theme="dark"] body { background: #131f24; color: #f1f5f9; }
html[data-theme="dark"] .hero { border-bottom-color: #293e4a; }
html[data-theme="dark"] .hero h1 { color: #38bdf8; }
html[data-theme="dark"] .tagline { color: #fb923c; }
html[data-theme="dark"] .status { color: #7dd3fc; }
html[data-theme="dark"] .card { background: #1a2830; border-color: #2f4858; }
html[data-theme="dark"] .card h2 { color: #f8fafc; }
html[data-theme="dark"] .row input[type="checkbox"] { accent-color: #38bdf8; }
html[data-theme="dark"] .label { color: #cbd5e1; }
html[data-theme="dark"] .hint { color: #94a3b8; }
html[data-theme="dark"] input[type="text"],
html[data-theme="dark"] input[type="url"],
html[data-theme="dark"] input[type="password"],
html[data-theme="dark"] input[type="search"],
html[data-theme="dark"] select {
  background: #132028;
  border-color: #365364;
  color: #f8fafc;
}
html[data-theme="dark"] input::placeholder { color: #64748b; }
html[data-theme="dark"] .segmented { background: #132028; border-color: #274a5f; }
html[data-theme="dark"] .seg-btn { color: #94a3b8; }
html[data-theme="dark"] .seg-btn:hover { color: #e2e8f0; }
html[data-theme="dark"] .seg-btn.active { background: #223540; color: #7dd3fc; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); }
html[data-theme="dark"] .btn-primary { background: #0284c7; border-color: #0284c7; color: #ffffff; }
html[data-theme="dark"] .btn-primary:hover { background: #0369a1; border-color: #0369a1; }
html[data-theme="dark"] .btn-secondary { background: #332012; color: #fdba74; border-color: #9a3412; }
html[data-theme="dark"] .btn-secondary:hover { background: #432815; }
html[data-theme="dark"] .btn-subtle { background: #223540; color: #e2e8f0; border-color: #385261; }
html[data-theme="dark"] .btn-subtle:hover { background: #2c4351; color: #ffffff; }
html[data-theme="dark"] .link-btn { color: #fdba74; }
html[data-theme="dark"] .entry-item { background: #132028; border-color: #2b4250; }
html[data-theme="dark"] .entry-main { color: #f8fafc; }
html[data-theme="dark"] .entry-it { color: #7dd3fc; }
html[data-theme="dark"] .entry-note { color: #94a3b8; }
html[data-theme="dark"] .entry-del { background: #1f323d; border-color: #365364; color: #cbd5e1; }
html[data-theme="dark"] .entry-del:hover { color: #fecdd3; border-color: #be123c; background: #45121d; }
html[data-theme="dark"] .stat-box { background: #132028; border-color: #2b4250; }
html[data-theme="dark"] .stat-label { color: #94a3b8; }
html[data-theme="dark"] .stat-box strong { color: #f8fafc; }
html[data-theme="dark"] .fb-like { color: #34d399; }
html[data-theme="dark"] .fb-dislike { color: #fb7185; }
html[data-theme="dark"] .fb-correction { color: #a7f3d0; background: #0b3b2c; border-color: #34d399; }
html[data-theme="dark"] .fb-shot-btn { background: #1e3340; border-color: #385261; color: #7dd3fc; }
html[data-theme="dark"] .fb-shot-btn:hover { background: #264252; }
html[data-theme="dark"] .shot-modal-card { background: #1a2830; border: 1px solid #2f4858; color: #f1f5f9; }
html[data-theme="dark"] .shot-modal-img { border-color: #2f4858; }
html[data-theme="dark"] .options-nav { background: #1a2830; border-color: #2f4858; }
html[data-theme="dark"] .tab-btn { color: #94a3b8; }
html[data-theme="dark"] .tab-btn:hover { background: #223540; color: #f1f5f9; }
html[data-theme="dark"] .tab-btn.active { background: #103246; color: #7dd3fc; border-color: #0369a1; }
html[data-theme="dark"] .tab-badge { background: #223540; color: #cbd5e1; }
html[data-theme="dark"] .tab-btn.active .tab-badge { background: #0284c7; color: #ffffff; }
html[data-theme="dark"] .data-hub-card { background: #132028; border-color: #2b4250; }
html[data-theme="dark"] .data-hub-label { color: #f8fafc; }
html[data-theme="dark"] .data-hub-count { color: #38bdf8; }
html[data-theme="dark"] .pagination-bar { border-top-color: #2b4250; }
html[data-theme="dark"] .pagination-info { color: #94a3b8; }
html[data-theme="dark"] .pagination-page { color: #f1f5f9; }
html[data-theme="dark"] .page-btn { background: #1f323d; color: #e2e8f0; border-color: #365364; }
html[data-theme="dark"] .page-btn:hover:not(:disabled) { background: #103246; border-color: #0284c7; color: #7dd3fc; }
html[data-theme="dark"] .empty { color: #94a3b8; }
html[data-theme="dark"] .status-ok { color: #34d399; }
html[data-theme="dark"] .status-warn { color: #fbbf24; }
html[data-theme="dark"] .status-info { color: #7dd3fc; }
html[data-theme="dark"] .status-muted { color: #94a3b8; }

@media (prefers-color-scheme: dark) {
  html:not([data-theme="light"]) {
    color-scheme: dark;
    --jh-scroll-track: #131f24;
    --jh-scroll-thumb: rgba(125, 211, 252, 0.32);
    --jh-scroll-thumb-hover: rgba(56, 189, 248, 0.58);
    --jh-scroll-thumb-active: rgba(56, 189, 248, 0.82);
  }
  html:not([data-theme="light"])::-webkit-scrollbar-track,
  html:not([data-theme="light"]) ::-webkit-scrollbar-track {
    background: #131f24;
  }
  html:not([data-theme="light"])::-webkit-scrollbar-thumb,
  html:not([data-theme="light"]) ::-webkit-scrollbar-thumb {
    background-color: rgba(125, 211, 252, 0.32);
  }
  html:not([data-theme="light"])::-webkit-scrollbar-thumb:hover,
  html:not([data-theme="light"]) ::-webkit-scrollbar-thumb:hover {
    background-color: rgba(56, 189, 248, 0.58);
  }
  html:not([data-theme="light"])::-webkit-scrollbar-thumb:active,
  html:not([data-theme="light"]) ::-webkit-scrollbar-thumb:active {
    background-color: rgba(56, 189, 248, 0.82);
  }
  html:not([data-theme="light"]) body { background: #131f24; color: #f1f5f9; }
  html:not([data-theme="light"]) .hero { border-bottom-color: #293e4a; }
  html:not([data-theme="light"]) .hero h1 { color: #38bdf8; }
  html:not([data-theme="light"]) .tagline { color: #fb923c; }
  html:not([data-theme="light"]) .status { color: #7dd3fc; }
  html:not([data-theme="light"]) .card { background: #1a2830; border-color: #2f4858; }
  html:not([data-theme="light"]) .card h2 { color: #f8fafc; }
  html:not([data-theme="light"]) .row input[type="checkbox"] { accent-color: #38bdf8; }
  html:not([data-theme="light"]) .label { color: #cbd5e1; }
  html:not([data-theme="light"]) .hint { color: #94a3b8; }
  html:not([data-theme="light"]) input[type="text"],
  html:not([data-theme="light"]) input[type="url"],
  html:not([data-theme="light"]) input[type="password"],
  html:not([data-theme="light"]) input[type="search"],
  html:not([data-theme="light"]) select {
    background: #132028;
    border-color: #365364;
    color: #f8fafc;
  }
  html:not([data-theme="light"]) input::placeholder { color: #64748b; }
  html:not([data-theme="light"]) .segmented { background: #132028; border-color: #274a5f; }
  html:not([data-theme="light"]) .seg-btn { color: #94a3b8; }
  html:not([data-theme="light"]) .seg-btn:hover { color: #e2e8f0; }
  html:not([data-theme="light"]) .seg-btn.active { background: #223540; color: #7dd3fc; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); }
  html:not([data-theme="light"]) .btn-primary { background: #0284c7; border-color: #0284c7; color: #ffffff; }
  html:not([data-theme="light"]) .btn-primary:hover { background: #0369a1; border-color: #0369a1; }
  html:not([data-theme="light"]) .btn-secondary { background: #332012; color: #fdba74; border-color: #9a3412; }
  html:not([data-theme="light"]) .btn-secondary:hover { background: #432815; }
  html:not([data-theme="light"]) .btn-subtle { background: #223540; color: #e2e8f0; border-color: #385261; }
  html:not([data-theme="light"]) .btn-subtle:hover { background: #2c4351; color: #ffffff; }
  html:not([data-theme="light"]) .link-btn { color: #fdba74; }
  html:not([data-theme="light"]) .entry-item { background: #132028; border-color: #2b4250; }
  html:not([data-theme="light"]) .entry-main { color: #f8fafc; }
  html:not([data-theme="light"]) .entry-it { color: #7dd3fc; }
  html:not([data-theme="light"]) .entry-note { color: #94a3b8; }
  html:not([data-theme="light"]) .entry-del { background: #1f323d; border-color: #365364; color: #cbd5e1; }
  html:not([data-theme="light"]) .entry-del:hover { color: #fecdd3; border-color: #be123c; background: #45121d; }
  html:not([data-theme="light"]) .stat-box { background: #132028; border-color: #2b4250; }
  html:not([data-theme="light"]) .stat-label { color: #94a3b8; }
  html:not([data-theme="light"]) .stat-box strong { color: #f8fafc; }
  html:not([data-theme="light"]) .fb-like { color: #34d399; }
  html:not([data-theme="light"]) .fb-dislike { color: #fb7185; }
  html:not([data-theme="light"]) .fb-correction { color: #a7f3d0; background: #0b3b2c; border-color: #34d399; }
  html:not([data-theme="light"]) .fb-shot-btn { background: #1e3340; border-color: #385261; color: #7dd3fc; }
  html:not([data-theme="light"]) .fb-shot-btn:hover { background: #264252; }
  html:not([data-theme="light"]) .shot-modal-card { background: #1a2830; border: 1px solid #2f4858; color: #f1f5f9; }
  html:not([data-theme="light"]) .shot-modal-img { border-color: #2f4858; }
  html:not([data-theme="light"]) .options-nav { background: #1a2830; border-color: #2f4858; }
  html:not([data-theme="light"]) .tab-btn { color: #94a3b8; }
  html:not([data-theme="light"]) .tab-btn:hover { background: #223540; color: #f1f5f9; }
  html:not([data-theme="light"]) .tab-btn.active { background: #103246; color: #7dd3fc; border-color: #0369a1; }
  html:not([data-theme="light"]) .tab-badge { background: #223540; color: #cbd5e1; }
  html:not([data-theme="light"]) .tab-btn.active .tab-badge { background: #0284c7; color: #ffffff; }
  html:not([data-theme="light"]) .data-hub-card { background: #132028; border-color: #2b4250; }
  html:not([data-theme="light"]) .data-hub-label { color: #f8fafc; }
  html:not([data-theme="light"]) .data-hub-count { color: #38bdf8; }
  html:not([data-theme="light"]) .pagination-bar { border-top-color: #2b4250; }
  html:not([data-theme="light"]) .pagination-info { color: #94a3b8; }
  html:not([data-theme="light"]) .pagination-page { color: #f1f5f9; }
  html:not([data-theme="light"]) .page-btn { background: #1f323d; color: #e2e8f0; border-color: #365364; }
  html:not([data-theme="light"]) .page-btn:hover:not(:disabled) { background: #103246; border-color: #0284c7; color: #7dd3fc; }
  html:not([data-theme="light"]) .empty { color: #94a3b8; }
  html:not([data-theme="light"]) .status-ok { color: #34d399; }
  html:not([data-theme="light"]) .status-warn { color: #fbbf24; }
  html:not([data-theme="light"]) .status-info { color: #7dd3fc; }
  html:not([data-theme="light"]) .status-muted { color: #94a3b8; }
}
`;
}

function buildOptionsJs(defaultApiEndpoint: string): string {
  return `const DEFAULT_API_ENDPOINT = ${JSON.stringify(defaultApiEndpoint)};
const MAX_BACKUP_BYTES = 8000000;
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
  const optScreenshot = document.getElementById('opt-screenshot');
  const optStudyMode = document.getElementById('opt-study-mode');
  const optAutoUpload = document.getElementById('opt-auto-upload');
  const optAnswerInsert = document.getElementById('opt-answer-insert');
  const optSyncDeviceId = document.getElementById('opt-sync-device-id');
  const optSyncTest = document.getElementById('opt-sync-test');
  const optSyncNow = document.getElementById('opt-sync-now');
  const optSyncStatus = document.getElementById('opt-sync-status');
  const optDirAuto = document.getElementById('opt-dir-auto');
  const optDirEnIt = document.getElementById('opt-dir-en-it');
  const optDirItEn = document.getElementById('opt-dir-it-en');
  const optPopupPos = document.getElementById('opt-popup-position');
  const optPopupSizeInfo = document.getElementById('opt-popup-size-info');
  const optPopupLayoutReset = document.getElementById('opt-popup-layout-reset');
  const optThemeAuto = document.getElementById('opt-theme-auto');
  const optThemeLight = document.getElementById('opt-theme-light');
  const optThemeDark = document.getElementById('opt-theme-dark');
  const optEndpoint = document.getElementById('opt-endpoint');
  const optEndpointSave = document.getElementById('opt-endpoint-save');
  const optEndpointTest = document.getElementById('opt-endpoint-test');
  const optEndpointOpen = document.getElementById('opt-endpoint-open');
  const optEndpointReset = document.getElementById('opt-endpoint-reset');
  const optEndpointStatus = document.getElementById('opt-endpoint-status');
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
  const optFbTotal = document.getElementById('opt-fb-total');
  const optFbLikes = document.getElementById('opt-fb-likes');
  const optFbDislikes = document.getElementById('opt-fb-dislikes');
  const optFbGaveUp = document.getElementById('opt-fb-gaveup');
  const optFbOfficial = document.getElementById('opt-fb-official');
  const optFbPassive = document.getElementById('opt-fb-passive');
  const optFbCorrections = document.getElementById('opt-fb-corrections');
  const optFbAiHits = document.getElementById('opt-fb-aihits');
  const optFbShots = document.getElementById('opt-fb-shots');
  const optFbRate = document.getElementById('opt-fb-rate');
  const optFbList = document.getElementById('opt-fb-list');
  const optFbExportCompact = document.getElementById('opt-fb-export-compact');
  const optFbExport = document.getElementById('opt-fb-export');
  const optFbCopy = document.getElementById('opt-fb-copy');
  const optFbClear = document.getElementById('opt-fb-clear');
  const optShotModal = document.getElementById('opt-shot-modal');
  const optShotImg = document.getElementById('opt-shot-img');
  const optShotTitle = document.getElementById('opt-shot-title');
  const optShotDownload = document.getElementById('opt-shot-download');
  const optShotClose = document.getElementById('opt-shot-close');

  const navButtons = Array.from(document.querySelectorAll('.options-nav [data-view]'));
  const viewPanels = Array.from(document.querySelectorAll('[data-view-panel]'));
  const openViewButtons = Array.from(document.querySelectorAll('[data-open-view]'));
  const navFbCount = document.getElementById('nav-fb-count');
  const navCustomCount = document.getElementById('nav-custom-count');
  const navLearnedCount = document.getElementById('nav-learned-count');
  const hubFbCount = document.getElementById('hub-fb-count');
  const hubCustomCount = document.getElementById('hub-custom-count');
  const hubLearnedCount = document.getElementById('hub-learned-count');
  const optCustomJumpAdd = document.getElementById('opt-custom-jump-add');

  const optFbSearch = document.getElementById('opt-fb-search');
  const optFbFilter = document.getElementById('opt-fb-filter');
  const optFbPageSize = document.getElementById('opt-fb-page-size');
  const optFbPagination = document.getElementById('opt-fb-pagination');
  const optFbPageInfo = document.getElementById('opt-fb-page-info');
  const optFbPageNum = document.getElementById('opt-fb-page-num');
  const optFbPrev = document.getElementById('opt-fb-prev');
  const optFbNext = document.getElementById('opt-fb-next');

  const optCustomSearch = document.getElementById('opt-custom-search');
  const optCustomPageSize = document.getElementById('opt-custom-page-size');
  const optCustomPagination = document.getElementById('opt-custom-pagination');
  const optCustomPageInfo = document.getElementById('opt-custom-page-info');
  const optCustomPageNum = document.getElementById('opt-custom-page-num');
  const optCustomPrev = document.getElementById('opt-custom-prev');
  const optCustomNext = document.getElementById('opt-custom-next');

  const optLearnedSearch = document.getElementById('opt-learned-search');
  const optLearnedPageSize = document.getElementById('opt-learned-page-size');
  const optLearnedPagination = document.getElementById('opt-learned-pagination');
  const optLearnedPageInfo = document.getElementById('opt-learned-page-info');
  const optLearnedPageNum = document.getElementById('opt-learned-page-num');
  const optLearnedPrev = document.getElementById('opt-learned-prev');
  const optLearnedNext = document.getElementById('opt-learned-next');

  if (optShotClose && optShotModal) {
    optShotClose.addEventListener('click', () => optShotModal.classList.add('hidden'));
    optShotModal.addEventListener('click', (ev) => {
      if (ev.target === optShotModal) optShotModal.classList.add('hidden');
    });
  }

  let direction = 'auto';
  let popupPosition = 'bottom-right';
  let customPosition = null;
  let popupWidth = null;
  let popupHeight = null;
  let themeMode = 'auto';
  let currentEndpoint = DEFAULT_API_ENDPOINT;
  let customEntries = [];
  let learnedEntries = [];
  let feedbackLogs = [];
  let dislikedAnswers = {};

  const VALID_VIEWS = ['settings', 'feedback', 'custom', 'learned'];
  let activeView = 'settings';
  let fbPage = 1;
  let fbPageSize = 10;
  let fbQuery = '';
  let fbFilter = 'all';
  let customPage = 1;
  let customPageSize = 15;
  let customQuery = '';
  let learnedPage = 1;
  let learnedPageSize = 15;
  let learnedQuery = '';

  function parseHashView() {
    const raw = String((window.location && window.location.hash) || '').replace(/^#/, '').trim().toLowerCase();
    return VALID_VIEWS.includes(raw) ? raw : 'settings';
  }

  function setActiveView(view, updateHash) {
    const nextView = VALID_VIEWS.includes(view) ? view : 'settings';
    activeView = nextView;
    navButtons.forEach((btn) => {
      const isMatch = btn.getAttribute('data-view') === nextView;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
    viewPanels.forEach((panel) => {
      const isMatch = panel.getAttribute('data-view-panel') === nextView;
      panel.classList.toggle('hidden', !isMatch);
    });
    if (updateHash !== false) {
      const targetHash = '#' + nextView;
      if (window.location && window.location.hash !== targetHash) {
        try {
          window.history.replaceState(null, '', targetHash);
        } catch {
          window.location.hash = targetHash;
        }
      }
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveView(btn.getAttribute('data-view') || 'settings', true);
    });
  });

  openViewButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveView(btn.getAttribute('data-open-view') || 'settings', true);
    });
  });

  if (optCustomJumpAdd) {
    optCustomJumpAdd.addEventListener('click', () => {
      setActiveView('settings', true);
      if (optCustomEn && typeof optCustomEn.focus === 'function') {
        optCustomEn.focus();
      }
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', () => {
      setActiveView(parseHashView(), false);
    });
  }
  setActiveView(parseHashView(), false);

  function sanitizeDim(val, min, max) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return null;
    return Math.round(Math.max(min, Math.min(max, val)));
  }

  function renderPopupSizeInfo() {
    if (!optPopupSizeInfo) return;
    const wLabel = popupWidth ? popupWidth + 'px' : 'Auto';
    const hLabel = popupHeight ? popupHeight + 'px' : 'Auto';
    optPopupSizeInfo.textContent =
      !popupWidth && !popupHeight
        ? 'Ukuran Popup Tersimpan: Otomatis'
        : 'Ukuran Popup Tersimpan: ' + wLabel + ' × ' + hLabel;
  }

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

  function renderPopupPosition(pos) {
    const valid = ['near-challenge', 'bottom-right', 'bottom-left', 'top-right', 'top-left', 'custom'];
    popupPosition = valid.includes(pos) ? pos : 'bottom-right';
    if (optPopupPos) optPopupPos.value = popupPosition;
  }

  function setToneClass(el, tone) {
    if (!el) return;
    el.classList.remove('status-ok', 'status-warn', 'status-info', 'status-muted');
    el.style.color = '';
    if (tone) el.classList.add('status-' + tone);
  }

  function applyOptionsPageTheme() {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolved =
      themeMode === 'dark'
        ? 'dark'
        : themeMode === 'light'
        ? 'light'
        : prefersDark
        ? 'dark'
        : 'light';
    document.documentElement.dataset.theme = resolved;
  }

  function renderThemeMode(mode) {
    themeMode = mode === 'light' || mode === 'dark' || mode === 'auto' ? mode : 'auto';
    if (optThemeAuto) optThemeAuto.classList.toggle('active', themeMode === 'auto');
    if (optThemeLight) optThemeLight.classList.toggle('active', themeMode === 'light');
    if (optThemeDark) optThemeDark.classList.toggle('active', themeMode === 'dark');
    applyOptionsPageTheme();
  }

  if (typeof window !== 'undefined' && window.matchMedia) {
    const schemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof schemeQuery.addEventListener === 'function') {
      schemeQuery.addEventListener('change', () => applyOptionsPageTheme());
    }
  }
  applyOptionsPageTheme();

  function getRuntimeExtensionVersion() {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
        const manifest = chrome.runtime.getManifest();
        if (manifest && typeof manifest.version === 'string' && manifest.version.trim()) {
          return manifest.version.trim();
        }
      }
    } catch {}
    return ${JSON.stringify(APP_VERSION)};
  }

  function buildAnalysisReport(options) {
    const includeScreenshots = !options || options.includeScreenshots !== false;
    const runtimeVersion = getRuntimeExtensionVersion();
    let totalLikes = 0;
    let totalDislikes = 0;
    let totalGaveUp = 0;
    let totalWithCorrection = 0;
    let totalOfficialCaptured = 0;
    let totalPassiveCaptures = 0;
    let totalPassiveCollapsed = 0;
    let totalPassiveMatches = 0;
    let totalPassiveMismatches = 0;
    let totalPassiveMisses = 0;
    let totalLearnedFromPassive = 0;
    let totalAiServerHits = 0;
    let totalWithScreenshot = 0;
    const byVersion = {};
    const byType = {};
    const bySource = {};
    const byAiStatus = {};
    const byFailureCategory = {};
    for (const log of feedbackLogs) {
      if (log.vote === 'like') totalLikes += 1;
      else totalDislikes += 1;
      if (log.gaveUp) totalGaveUp += 1;
      if (log.userCorrectAnswer && String(log.userCorrectAnswer).trim()) totalWithCorrection += 1;
      if (log.duolingoOfficialAnswer && String(log.duolingoOfficialAnswer).trim()) totalOfficialCaptured += 1;
      if (log.aiStatus === 'ok' || /fallback ai/i.test(log.source || '')) totalAiServerHits += 1;
      if (log.screenshotDataUrl) totalWithScreenshot += 1;

      const isPassive =
        log.captureMode === 'passive_collapsed' ||
        log.captureMode === 'passive_expanded' ||
        Boolean(log.passiveOutcome);
      if (isPassive) totalPassiveCaptures += 1;
      if (log.captureMode === 'passive_collapsed' || (isPassive && log.popupCollapsed)) {
        totalPassiveCollapsed += 1;
      }
      if (log.passiveOutcome === 'eval_match') totalPassiveMatches += 1;
      if (log.passiveOutcome === 'eval_mismatch') totalPassiveMismatches += 1;
      if (log.passiveOutcome === 'eval_missed') totalPassiveMisses += 1;
      if (log.learnedToDictionary) totalLearnedFromPassive += 1;

      const verKey =
        typeof log.extensionVersion === 'string' && log.extensionVersion.trim()
          ? log.extensionVersion.trim()
          : 'unknown';
      if (!byVersion[verKey]) {
        byVersion[verKey] = {
          version: verKey,
          total: 0,
          likes: 0,
          dislikes: 0,
          passiveCaptures: 0,
          passiveMatches: 0,
          passiveMismatches: 0,
          passiveMisses: 0,
        };
      }
      byVersion[verKey].total += 1;
      if (log.vote === 'like') byVersion[verKey].likes += 1;
      else byVersion[verKey].dislikes += 1;
      if (isPassive) byVersion[verKey].passiveCaptures += 1;
      if (log.passiveOutcome === 'eval_match') byVersion[verKey].passiveMatches += 1;
      if (log.passiveOutcome === 'eval_mismatch') byVersion[verKey].passiveMismatches += 1;
      if (log.passiveOutcome === 'eval_missed') byVersion[verKey].passiveMisses += 1;

      const t = log.challengeType || 'unknown';
      if (!byType[t]) byType[t] = { challengeType: t, likes: 0, dislikes: 0, gaveUps: 0 };
      if (log.vote === 'like') byType[t].likes += 1;
      else byType[t].dislikes += 1;
      if (log.gaveUp) byType[t].gaveUps += 1;
      const s = log.source || 'Tidak diketahui';
      if (!bySource[s]) bySource[s] = { source: s, likes: 0, dislikes: 0 };
      if (log.vote === 'like') bySource[s].likes += 1;
      else bySource[s].dislikes += 1;
      const st = log.aiStatus || (/fallback ai/i.test(s) ? 'ok' : 'local_only');
      byAiStatus[st] = (byAiStatus[st] || 0) + 1;
      if (log.vote === 'dislike') {
        const fc = log.failureCategory || 'translator_miss';
        byFailureCategory[fc] = (byFailureCategory[fc] || 0) + 1;
      }
    }
    const outputLogs = feedbackLogs.slice(0, 500).map((rec) => {
      const copy = Object.assign({}, rec);
      if (!copy.extensionVersion) copy.extensionVersion = 'unknown';
      if (!includeScreenshots && copy.screenshotDataUrl) {
        delete copy.screenshotDataUrl;
      }
      return copy;
    });
    const byExtensionVersion = Object.values(byVersion).sort(
      (a, b) => b.total - a.total || b.version.localeCompare(a.version)
    );
    const versionsPresent = byExtensionVersion.map((v) => v.version);
    const isPassiveRecord = (l) =>
      l.captureMode === 'passive_collapsed' ||
      l.captureMode === 'passive_expanded' ||
      Boolean(l.passiveOutcome);
    const totalVotes = totalLikes + totalDislikes;
    return {
      app: "Junior's Hints",
      reportType: 'feedback-analysis',
      schemaVersion: '1.2.0',
      extensionVersion: runtimeVersion,
      versionsPresent,
      exportedAt: new Date().toISOString(),
      ...(!includeScreenshots ? { compactExport: true } : {}),
      summary: {
        totalVotes,
        totalLikes,
        totalDislikes,
        totalGaveUp,
        totalWithCorrection,
        totalOfficialCaptured,
        totalPassiveCaptures,
        totalPassiveCollapsed,
        totalPassiveMatches,
        totalPassiveMismatches,
        totalPassiveMisses,
        totalLearnedFromPassive,
        totalAiServerHits,
        totalWithScreenshot,
        likeRatePercent: totalVotes > 0 ? Math.round((totalLikes / totalVotes) * 100) : null,
        uniqueDislikedChallenges: Object.keys(dislikedAnswers || {}).length,
        byExtensionVersion,
        byChallengeType: Object.values(byType).sort((a, b) => b.dislikes - a.dislikes),
        bySource: Object.values(bySource).sort((a, b) => b.dislikes - a.dislikes),
        byAiStatus: Object.entries(byAiStatus).map(([status, count]) => ({ status, count })),
        byFailureCategory: Object.entries(byFailureCategory).map(([category, count]) => ({ category, count })),
      },
      dislikedAnswers,
      recentGaveUpCases: outputLogs.filter((l) => l.gaveUp).slice(0, 50),
      recentCorrectionCases: outputLogs
        .filter((l) => Boolean(l.userCorrectAnswer && String(l.userCorrectAnswer).trim()))
        .slice(0, 50),
      recentOfficialCaptureCases: outputLogs
        .filter((l) => Boolean(l.duolingoOfficialAnswer && String(l.duolingoOfficialAnswer).trim()))
        .slice(0, 50),
      recentPassiveLessons: outputLogs.filter(isPassiveRecord).slice(0, 80),
      recentPassiveMismatchCases: outputLogs
        .filter((l) => l.passiveOutcome === 'eval_mismatch')
        .slice(0, 50),
      recentPassiveMissCases: outputLogs
        .filter((l) => l.passiveOutcome === 'eval_missed')
        .slice(0, 50),
      feedbackLogs: outputLogs,
    };
  }

  function updatePaginationBar(barEl, infoEl, pageNumEl, prevBtn, nextBtn, totalItems, page, pageSize) {
    if (!barEl) return { safePage: 1, totalPages: 1, startIdx: 0, endIdx: 0 };
    if (totalItems <= 0) {
      barEl.classList.add('hidden');
      return { safePage: 1, totalPages: 1, startIdx: 0, endIdx: 0 };
    }
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safePage = Math.max(1, Math.min(page, totalPages));
    const startIdx = (safePage - 1) * pageSize;
    const endIdx = Math.min(totalItems, startIdx + pageSize);
    barEl.classList.remove('hidden');
    if (infoEl) {
      infoEl.textContent =
        'Menampilkan ' + (startIdx + 1) + '–' + endIdx + ' dari ' + totalItems + ' item';
    }
    if (pageNumEl) {
      pageNumEl.textContent = 'Halaman ' + safePage + ' / ' + totalPages;
    }
    if (prevBtn) prevBtn.disabled = safePage <= 1;
    if (nextBtn) nextBtn.disabled = safePage >= totalPages;
    return { safePage, totalPages, startIdx, endIdx };
  }

  function matchesFeedbackFilter(item, filterKey) {
    if (!item || typeof item !== 'object') return false;
    if (filterKey === 'all') return true;
    if (filterKey === 'like') return item.vote === 'like';
    if (filterKey === 'dislike') return item.vote === 'dislike';
    if (filterKey === 'passive') {
      return (
        item.captureMode === 'passive_collapsed' ||
        item.captureMode === 'passive_expanded' ||
        Boolean(item.passiveOutcome)
      );
    }
    if (filterKey === 'mismatch') return item.passiveOutcome === 'eval_mismatch';
    if (filterKey === 'missed') return item.passiveOutcome === 'eval_missed';
    if (filterKey === 'gaveup') return Boolean(item.gaveUp);
    if (filterKey === 'correction') {
      return Boolean(
        (item.userCorrectAnswer && String(item.userCorrectAnswer).trim()) ||
          (item.duolingoOfficialAnswer && String(item.duolingoOfficialAnswer).trim())
      );
    }
    if (filterKey === 'screenshot') return Boolean(item.screenshotDataUrl);
    return true;
  }

  function matchesFeedbackQuery(item, q) {
    if (!q) return true;
    const hay = [
      item.promptText,
      item.suggestedAnswer,
      item.duolingoOfficialAnswer,
      item.userCorrectAnswer,
      item.challengeType,
      item.source,
      item.extensionVersion,
      item.failureCategory,
      item.aiStatus,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  }

  function renderFeedbackSection() {
    const report = buildAnalysisReport({ includeScreenshots: true });
    if (optFbTotal) optFbTotal.textContent = String(report.summary.totalVotes);
    if (navFbCount) navFbCount.textContent = String(feedbackLogs.length);
    if (hubFbCount) hubFbCount.textContent = String(feedbackLogs.length);
    if (optFbLikes) optFbLikes.textContent = String(report.summary.totalLikes);
    if (optFbDislikes) optFbDislikes.textContent = String(report.summary.totalDislikes);
    if (optFbGaveUp) optFbGaveUp.textContent = String(report.summary.totalGaveUp);
    if (optFbOfficial) optFbOfficial.textContent = String(report.summary.totalOfficialCaptured);
    if (optFbPassive) optFbPassive.textContent = String(report.summary.totalPassiveCaptures);
    if (optFbCorrections) optFbCorrections.textContent = String(report.summary.totalWithCorrection);
    if (optFbAiHits) optFbAiHits.textContent = String(report.summary.totalAiServerHits);
    if (optFbShots) optFbShots.textContent = String(report.summary.totalWithScreenshot);
    if (optFbRate) {
      optFbRate.textContent =
        report.summary.likeRatePercent === null ? '-' : report.summary.likeRatePercent + '%';
    }
    if (optFbClear) {
      optFbClear.classList.toggle(
        'hidden',
        feedbackLogs.length === 0 && Object.keys(dislikedAnswers || {}).length === 0
      );
    }
    if (!optFbList) return;
    optFbList.textContent = '';
    if (!feedbackLogs.length) {
      updatePaginationBar(optFbPagination, optFbPageInfo, optFbPageNum, optFbPrev, optFbNext, 0, 1, fbPageSize);
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent =
        'Belum ada data log. Klik Like/Dislike di popup atau selesaikan soal di Duolingo (termasuk saat popup terlipat) untuk merekam pembelajaran otomatis.';
      optFbList.appendChild(li);
      return;
    }

    const q = fbQuery.trim().toLowerCase();
    const filtered = feedbackLogs.filter(
      (item) => matchesFeedbackFilter(item, fbFilter) && matchesFeedbackQuery(item, q)
    );
    if (!filtered.length) {
      updatePaginationBar(optFbPagination, optFbPageInfo, optFbPageNum, optFbPrev, optFbNext, 0, 1, fbPageSize);
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Tidak ada log yang cocok dengan pencarian atau filter saat ini.';
      optFbList.appendChild(li);
      return;
    }

    const pageState = updatePaginationBar(
      optFbPagination,
      optFbPageInfo,
      optFbPageNum,
      optFbPrev,
      optFbNext,
      filtered.length,
      fbPage,
      fbPageSize
    );
    fbPage = pageState.safePage;

    filtered.slice(pageState.startIdx, pageState.endIdx).forEach((item) => {
      const li = document.createElement('li');
      li.className = 'entry-item';

      const body = document.createElement('div');
      const main = document.createElement('div');
      main.className = 'entry-main';

      const voteTag = document.createElement('span');
      voteTag.className = item.vote === 'like' ? 'fb-vote fb-like' : 'fb-vote fb-dislike';
      voteTag.textContent = item.gaveUp
        ? '[MENYERAH 3x]'
        : item.passiveOutcome === 'eval_mismatch'
        ? '[PASIF · USULAN SALAH]'
        : item.passiveOutcome === 'eval_missed'
        ? '[PASIF · BELAJAR BARU]'
        : item.passiveOutcome === 'eval_match'
        ? '[PASIF · COCOK]'
        : item.vote === 'like'
        ? '[LIKE]'
        : '[DISLIKE #' + (item.attemptNumber || 1) + ']';
      main.appendChild(voteTag);

      const promptSpan = document.createElement('span');
      promptSpan.textContent = (item.promptText || '(tanpa prompt)') + ' → ';
      main.appendChild(promptSpan);

      const ansSpan = document.createElement('span');
      ansSpan.className = 'entry-it';
      ansSpan.textContent = item.suggestedAnswer || '(belum ada usulan lokal)';
      main.appendChild(ansSpan);
      body.appendChild(main);

      if (item.duolingoOfficialAnswer) {
        const offEl = document.createElement('div');
        offEl.className = 'fb-correction';
        offEl.textContent = 'Jawaban benar Duolingo: ' + item.duolingoOfficialAnswer;
        body.appendChild(offEl);
      }

      if (item.userCorrectAnswer) {
        const corrEl = document.createElement('div');
        corrEl.className = 'fb-correction';
        corrEl.textContent = 'Koreksi benar: ' + item.userCorrectAnswer;
        body.appendChild(corrEl);
      }

      if (item.userNote) {
        const noteBugEl = document.createElement('div');
        noteBugEl.className = 'fb-correction';
        noteBugEl.textContent = 'Catatan bug: ' + item.userNote;
        body.appendChild(noteBugEl);
      }

      const meta = document.createElement('div');
      meta.className = 'entry-note';
      const traceParts = [
        'v' + (item.extensionVersion || 'unknown'),
        item.captureMode === 'passive_collapsed'
          ? 'Terlipat'
          : item.captureMode === 'passive_expanded'
          ? 'Pasif'
          : '',
        item.challengeType || 'unknown',
        item.resolvedDirection || 'en-it',
        item.source || '',
      ];
      if (item.aiStatus) traceParts.push('AI: ' + item.aiStatus);
      if (item.failureCategory) traceParts.push('Kategori: ' + item.failureCategory);
      if (item.domSnapshot && item.domSnapshot.challengeTestAttr) {
        traceParts.push('DOM: ' + item.domSnapshot.challengeTestAttr);
      }
      meta.textContent = traceParts.filter(Boolean).join(' · ');
      body.appendChild(meta);

      li.appendChild(body);

      if (item.screenshotDataUrl && optShotModal && optShotImg) {
        const shotBtn = document.createElement('button');
        shotBtn.type = 'button';
        shotBtn.className = 'fb-shot-btn';
        shotBtn.textContent = 'Screenshot';
        shotBtn.addEventListener('click', () => {
          optShotImg.src = item.screenshotDataUrl;
          if (optShotTitle) {
            optShotTitle.textContent = 'Screenshot: ' + (item.promptText || item.challengeType);
          }
          if (optShotDownload) {
            optShotDownload.href = item.screenshotDataUrl;
            optShotDownload.download = (item.id || 'dislike') + '.jpg';
          }
          optShotModal.classList.remove('hidden');
        });
        li.appendChild(shotBtn);
      }

      optFbList.appendChild(li);
    });
  }

  function renderPaginatedEntryList(config) {
    const {
      container,
      entries,
      query,
      page,
      pageSize,
      setPage,
      emptyText,
      noMatchText,
      paginationBar,
      pageInfo,
      pageNum,
      prevBtn,
      nextBtn,
      onRemove,
    } = config;
    if (!container) return;
    container.textContent = '';
    if (!entries.length) {
      updatePaginationBar(paginationBar, pageInfo, pageNum, prevBtn, nextBtn, 0, 1, pageSize);
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = emptyText;
      container.appendChild(li);
      return;
    }

    const q = String(query || '').trim().toLowerCase();
    const indexed = [];
    for (let i = 0; i < entries.length; i++) {
      const item = entries[i];
      if (!item) continue;
      if (q) {
        const hay = ((item.en || '') + ' ' + (item.it || '') + ' ' + (item.note || '')).toLowerCase();
        if (!hay.includes(q)) continue;
      }
      indexed.push({ item, originalIndex: i });
    }

    if (!indexed.length) {
      updatePaginationBar(paginationBar, pageInfo, pageNum, prevBtn, nextBtn, 0, 1, pageSize);
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = noMatchText;
      container.appendChild(li);
      return;
    }

    const pageState = updatePaginationBar(
      paginationBar,
      pageInfo,
      pageNum,
      prevBtn,
      nextBtn,
      indexed.length,
      page,
      pageSize
    );
    setPage(pageState.safePage);

    indexed.slice(pageState.startIdx, pageState.endIdx).forEach(({ item, originalIndex }) => {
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
      delBtn.setAttribute('aria-label', 'Hapus ' + item.en);
      delBtn.addEventListener('click', () => onRemove(originalIndex));

      li.appendChild(body);
      li.appendChild(delBtn);
      container.appendChild(li);
    });
  }

  function renderCustomSection() {
    if (optCustomTotal) optCustomTotal.textContent = String(customEntries.length);
    if (navCustomCount) navCustomCount.textContent = String(customEntries.length);
    if (hubCustomCount) hubCustomCount.textContent = String(customEntries.length);
    renderPaginatedEntryList({
      container: optCustomList,
      entries: customEntries,
      query: customQuery,
      page: customPage,
      pageSize: customPageSize,
      setPage: (p) => {
        customPage = p;
      },
      emptyText: 'Belum ada entri Kamus Kustom. Tambahkan lewat tab Pengaturan Umum.',
      noMatchText: 'Tidak ada entri Kamus Kustom yang cocok dengan pencarian Anda.',
      paginationBar: optCustomPagination,
      pageInfo: optCustomPageInfo,
      pageNum: optCustomPageNum,
      prevBtn: optCustomPrev,
      nextBtn: optCustomNext,
      onRemove: (idx) => {
        customEntries = customEntries.filter((_, i) => i !== idx);
        saveSync({ customEntries });
        renderCustomSection();
        setStatus('Entri dihapus dari Kamus Kustom.');
      },
    });
  }

  function renderLearnedSection() {
    if (optLearnedTotal) optLearnedTotal.textContent = String(learnedEntries.length);
    if (navLearnedCount) navLearnedCount.textContent = String(learnedEntries.length);
    if (hubLearnedCount) hubLearnedCount.textContent = String(learnedEntries.length);
    if (optLearnedClear) optLearnedClear.classList.toggle('hidden', learnedEntries.length === 0);
    renderPaginatedEntryList({
      container: optLearnedList,
      entries: learnedEntries,
      query: learnedQuery,
      page: learnedPage,
      pageSize: learnedPageSize,
      setPage: (p) => {
        learnedPage = p;
      },
      emptyText: 'Belum ada frasa Auto-Learn. Hasil Fallback AI di Duolingo akan tersimpan otomatis di sini.',
      noMatchText: 'Tidak ada frasa Auto-Learn yang cocok dengan pencarian Anda.',
      paginationBar: optLearnedPagination,
      pageInfo: optLearnedPageInfo,
      pageNum: optLearnedPageNum,
      prevBtn: optLearnedPrev,
      nextBtn: optLearnedNext,
      onRemove: (idx) => {
        learnedEntries = learnedEntries.filter((_, i) => i !== idx);
        saveLocal({ learnedEntries });
        renderLearnedSection();
        setStatus('Entri dihapus dari Kamus Auto-Learn.');
      },
    });
  }

  function renderAllLists() {
    renderFeedbackSection();
    renderCustomSection();
    renderLearnedSection();
  }

  if (optFbSearch) {
    optFbSearch.addEventListener('input', () => {
      fbQuery = optFbSearch.value || '';
      fbPage = 1;
      renderFeedbackSection();
    });
  }
  if (optFbFilter) {
    optFbFilter.addEventListener('change', () => {
      fbFilter = optFbFilter.value || 'all';
      fbPage = 1;
      renderFeedbackSection();
    });
  }
  if (optFbPageSize) {
    optFbPageSize.addEventListener('change', () => {
      const n = parseInt(optFbPageSize.value, 10);
      fbPageSize = Number.isFinite(n) && n > 0 ? n : 10;
      fbPage = 1;
      renderFeedbackSection();
    });
  }
  if (optFbPrev) {
    optFbPrev.addEventListener('click', () => {
      if (fbPage > 1) {
        fbPage -= 1;
        renderFeedbackSection();
      }
    });
  }
  if (optFbNext) {
    optFbNext.addEventListener('click', () => {
      fbPage += 1;
      renderFeedbackSection();
    });
  }

  if (optCustomSearch) {
    optCustomSearch.addEventListener('input', () => {
      customQuery = optCustomSearch.value || '';
      customPage = 1;
      renderCustomSection();
    });
  }
  if (optCustomPageSize) {
    optCustomPageSize.addEventListener('change', () => {
      const n = parseInt(optCustomPageSize.value, 10);
      customPageSize = Number.isFinite(n) && n > 0 ? n : 15;
      customPage = 1;
      renderCustomSection();
    });
  }
  if (optCustomPrev) {
    optCustomPrev.addEventListener('click', () => {
      if (customPage > 1) {
        customPage -= 1;
        renderCustomSection();
      }
    });
  }
  if (optCustomNext) {
    optCustomNext.addEventListener('click', () => {
      customPage += 1;
      renderCustomSection();
    });
  }

  if (optLearnedSearch) {
    optLearnedSearch.addEventListener('input', () => {
      learnedQuery = optLearnedSearch.value || '';
      learnedPage = 1;
      renderLearnedSection();
    });
  }
  if (optLearnedPageSize) {
    optLearnedPageSize.addEventListener('change', () => {
      const n = parseInt(optLearnedPageSize.value, 10);
      learnedPageSize = Number.isFinite(n) && n > 0 ? n : 15;
      learnedPage = 1;
      renderLearnedSection();
    });
  }
  if (optLearnedPrev) {
    optLearnedPrev.addEventListener('click', () => {
      if (learnedPage > 1) {
        learnedPage -= 1;
        renderLearnedSection();
      }
    });
  }
  if (optLearnedNext) {
    optLearnedNext.addEventListener('click', () => {
      learnedPage += 1;
      renderLearnedSection();
    });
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
          autoUploadLogs: true,
          enableAnswerInsert: true,
          captureScreenshotOnDislike: true,
          studyModeAutoCollapse: false,
          popupPosition: 'bottom-right',
          customPosition: null,
          popupWidth: null,
          popupHeight: null,
          themeMode: 'auto',
          apiEndpoint: DEFAULT_API_ENDPOINT,
          customEntries: [],
        },
        (res) => {
          optEnabled.checked = Boolean(res.enabled);
          optGrammar.checked = Boolean(res.showGrammar);
          optAi.checked = Boolean(res.aiFallback);
          optAutoLearn.checked = res.autoLearn !== false;
          if (optAutoUpload) optAutoUpload.checked = res.autoUploadLogs !== false;
          if (optAnswerInsert) optAnswerInsert.checked = res.enableAnswerInsert !== false;
          if (optScreenshot) optScreenshot.checked = res.captureScreenshotOnDislike !== false;
          if (optStudyMode) optStudyMode.checked = Boolean(res.studyModeAutoCollapse);
          currentEndpoint =
            typeof res.apiEndpoint === 'string' && res.apiEndpoint.trim()
              ? res.apiEndpoint.trim()
              : DEFAULT_API_ENDPOINT;
          optEndpoint.value = currentEndpoint;
          customEntries = Array.isArray(res.customEntries) ? res.customEntries : [];
          customPosition =
            res.customPosition &&
            typeof res.customPosition.left === 'number' &&
            typeof res.customPosition.top === 'number'
              ? { left: Math.round(res.customPosition.left), top: Math.round(res.customPosition.top) }
              : null;
          popupWidth = sanitizeDim(res.popupWidth, 260, 640);
          popupHeight = sanitizeDim(res.popupHeight, 150, 560);
          renderDirection(res.direction);
          renderPopupPosition(res.popupPosition);
          renderPopupSizeInfo();
          renderThemeMode(res.themeMode);
          renderAllLists();
        }
      );
    } else {
      optEndpoint.value = DEFAULT_API_ENDPOINT;
      renderPopupSizeInfo();
      renderThemeMode(themeMode);
      renderAllLists();
    }

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(
        {
          learnedEntries: [],
          feedbackLogs: [],
          dislikedAnswers: {},
          deviceId: '',
          lastLogSyncStatus: null,
        },
        (res) => {
          learnedEntries = Array.isArray(res.learnedEntries) ? res.learnedEntries : [];
          feedbackLogs = Array.isArray(res.feedbackLogs) ? res.feedbackLogs : [];
          dislikedAnswers =
            res.dislikedAnswers && typeof res.dislikedAnswers === 'object'
              ? res.dislikedAnswers
              : {};
          if (optSyncDeviceId && res.deviceId) {
            optSyncDeviceId.textContent = 'ID Perangkat: ' + res.deviceId;
          }
          if (optSyncStatus && res.lastLogSyncStatus && res.lastLogSyncStatus.message) {
            optSyncStatus.textContent = res.lastLogSyncStatus.message;
            setToneClass(optSyncStatus, res.lastLogSyncStatus.ok ? 'ok' : 'warn');
          }
          renderAllLists();
        }
      );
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
  if (optScreenshot) {
    optScreenshot.addEventListener('change', () => {
      saveSync({ captureScreenshotOnDislike: optScreenshot.checked });
      setStatus('Preferensi Screenshot saat Dislike disimpan.');
    });
  }
  if (optStudyMode) {
    optStudyMode.addEventListener('change', () => {
      saveSync({
        studyModeAutoCollapse: optStudyMode.checked,
        popupCollapsed: optStudyMode.checked,
      });
      setStatus(
        optStudyMode.checked
          ? 'Mode Belajar Mandiri aktif — popup otomatis terlipat jadi ikon di setiap soal baru.'
          : 'Mode Belajar Mandiri dimatikan — popup tampil penuh otomatis.'
      );
    });
  }
  if (optAutoUpload) {
    optAutoUpload.addEventListener('change', () => {
      saveSync({ autoUploadLogs: optAutoUpload.checked });
      setStatus(
        optAutoUpload.checked
          ? 'Upload log ringkas otomatis ke server diaktifkan.'
          : 'Upload log otomatis dimatikan. Semua log tetap disimpan lokal di perangkat ini.'
      );
    });
  }
  if (optAnswerInsert) {
    optAnswerInsert.addEventListener('change', () => {
      saveSync({ enableAnswerInsert: optAnswerInsert.checked });
      setStatus(
        optAnswerInsert.checked
          ? 'Tombol "Masukkan Jawaban" di popup Duolingo diaktifkan.'
          : 'Tombol "Masukkan Jawaban" disembunyikan.'
      );
    });
  }
  if (optSyncTest) {
    optSyncTest.addEventListener('click', () => {
      const candidate = optEndpoint.value.trim() || currentEndpoint;
      if (optSyncStatus) {
        optSyncStatus.textContent = 'Menguji koneksi ke server log…';
        setToneClass(optSyncStatus, 'muted');
      }
      ensureHostPermissionForEndpoint(candidate).then(() => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage(
            { type: 'TEST_LOG_SYNC_SERVER', apiEndpoint: candidate },
            (resp) => {
              if (optSyncStatus) {
                optSyncStatus.textContent =
                  (resp && resp.message) || 'Gagal menghubungi server sinkronisasi.';
                setToneClass(optSyncStatus, resp && resp.ok ? 'ok' : 'warn');
              }
            }
          );
        }
      });
    });
  }
  if (optSyncNow) {
    optSyncNow.addEventListener('click', () => {
      const candidate = optEndpoint.value.trim() || currentEndpoint;
      if (optSyncStatus) {
        optSyncStatus.textContent = 'Mengunggah log ringkas & Auto-Learn (tanpa screenshot)…';
        setToneClass(optSyncStatus, 'muted');
      }
      ensureHostPermissionForEndpoint(candidate).then(() => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'SYNC_LOGS_NOW' }, (resp) => {
            if (optSyncStatus) {
              optSyncStatus.textContent =
                (resp && resp.message) || 'Gagal menyinkronkan log.';
              setToneClass(optSyncStatus, resp && resp.ok ? 'ok' : 'warn');
            }
          });
        }
      });
    });
  }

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
  if (optPopupPos) {
    optPopupPos.addEventListener('change', () => {
      renderPopupPosition(optPopupPos.value);
      saveSync({ popupPosition });
      setStatus('Posisi popup hints disimpan.');
    });
  }
  if (optPopupLayoutReset) {
    optPopupLayoutReset.addEventListener('click', () => {
      popupWidth = null;
      popupHeight = null;
      customPosition = null;
      renderPopupPosition('bottom-right');
      renderPopupSizeInfo();
      saveSync({
        popupPosition: 'bottom-right',
        customPosition: null,
        popupWidth: null,
        popupHeight: null,
      });
      setStatus('Ukuran dan posisi popup dikembalikan ke bawaan otomatis.');
    });
  }
  if (optThemeAuto) {
    optThemeAuto.addEventListener('click', () => {
      renderThemeMode('auto');
      saveSync({ themeMode: 'auto' });
      setStatus('Tema popup mengikuti mode terang/gelap web Duolingo.');
    });
  }
  if (optThemeLight) {
    optThemeLight.addEventListener('click', () => {
      renderThemeMode('light');
      saveSync({ themeMode: 'light' });
      setStatus('Tema popup dikunci ke mode Terang.');
    });
  }
  if (optThemeDark) {
    optThemeDark.addEventListener('click', () => {
      renderThemeMode('dark');
      saveSync({ themeMode: 'dark' });
      setStatus('Tema popup dikunci ke mode Gelap.');
    });
  }

  function ensureHostPermissionForEndpoint(urlStr) {
    return new Promise((resolve) => {
      try {
        const parsed = new URL(urlStr);
        const originPattern = parsed.origin + '/*';
        if (
          typeof chrome === 'undefined' ||
          !chrome.permissions ||
          typeof chrome.permissions.contains !== 'function'
        ) {
          resolve(true);
          return;
        }
        chrome.permissions.contains({ origins: [originPattern] }, (hasPerm) => {
          if (hasPerm || typeof chrome.permissions.request !== 'function') {
            resolve(true);
            return;
          }
          chrome.permissions.request({ origins: [originPattern] }, (granted) => {
            resolve(Boolean(granted));
          });
        });
      } catch {
        resolve(false);
      }
    });
  }

  optEndpointSave.addEventListener('click', () => {
    const candidate = optEndpoint.value.trim();
    if (!isValidEndpointUrl(candidate)) {
      setStatus('URL harus diawali https:// (atau http://localhost).');
      return;
    }
    ensureHostPermissionForEndpoint(candidate).then(() => {
      currentEndpoint = candidate;
      saveSync({ apiEndpoint: candidate });
      setStatus('URL server Fallback AI tersimpan.');
    });
  });

  optEndpointReset.addEventListener('click', () => {
    currentEndpoint = DEFAULT_API_ENDPOINT;
    optEndpoint.value = DEFAULT_API_ENDPOINT;
    saveSync({ apiEndpoint: DEFAULT_API_ENDPOINT });
    setStatus('URL server dikembalikan ke bawaan.');
  });

  if (optEndpointOpen) {
    optEndpointOpen.addEventListener('click', () => {
      const candidate = optEndpoint.value.trim() || currentEndpoint;
      if (!isValidEndpointUrl(candidate)) {
        setStatus('Masukkan URL server yang valid terlebih dahulu.');
        return;
      }
      try {
        const parsed = new URL(candidate);
        if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.create === 'function') {
          chrome.tabs.create({ url: parsed.origin });
        }
      } catch {
        setStatus('Format URL server tidak valid.');
      }
    });
  }

  if (optEndpointTest) {
    optEndpointTest.addEventListener('click', () => {
      const candidate = optEndpoint.value.trim() || currentEndpoint;
      if (!isValidEndpointUrl(candidate)) {
        if (optEndpointStatus) {
          optEndpointStatus.textContent = 'URL tidak valid. Harus diawali https:// atau http://localhost.';
          setToneClass(optEndpointStatus, 'warn');
        }
        return;
      }
      if (optEndpointStatus) {
        optEndpointStatus.textContent = 'Menguji koneksi ke server AI…';
        setToneClass(optEndpointStatus, 'muted');
      }
      ensureHostPermissionForEndpoint(candidate).then(() => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage(
            { type: 'TEST_AI_SERVER', apiEndpoint: candidate },
            (resp) => {
              if (chrome.runtime.lastError || !resp) {
                if (optEndpointStatus) {
                  optEndpointStatus.textContent = 'Gagal menguji server AI dari service worker.';
                  setToneClass(optEndpointStatus, 'warn');
                }
                return;
              }
              if (optEndpointStatus) {
                optEndpointStatus.textContent = resp.message || 'Status: ' + resp.status;
                setToneClass(optEndpointStatus, resp.aiReady ? 'ok' : 'warn');
              }
            }
          );
        }
      });
    });
  }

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
    learnedPage = 1;
    saveLocal({ learnedEntries: [] });
    renderAllLists();
    setStatus('Semua entri Auto-Learn dibersihkan.');
  });

  function downloadAnalysisFile(includeScreenshots) {
    const report = buildAnalysisReport({ includeScreenshots });
    const ver = report.extensionVersion || getRuntimeExtensionVersion();
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = includeScreenshots
      ? 'juniors-hints-feedback-full-v' + ver + '.json'
      : 'juniors-hints-feedback-analysis-v' + ver + '.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(
      (includeScreenshots ? 'Laporan lengkap (+screenshot)' : 'Laporan ringkas (cepat)') +
        ' v' +
        ver +
        ' diekspor (' +
        report.summary.totalVotes +
        ' catatan).'
    );
  }

  if (optFbExportCompact) {
    optFbExportCompact.addEventListener('click', () => downloadAnalysisFile(false));
  }

  if (optFbExport) {
    optFbExport.addEventListener('click', () => downloadAnalysisFile(true));
  }

  if (optFbCopy) {
    optFbCopy.addEventListener('click', async () => {
      try {
        const report = buildAnalysisReport({ includeScreenshots: false });
        await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
        setStatus('JSON laporan ringkas v' + report.extensionVersion + ' tersalin ke papan klip — siap ditempel untuk dianalisis.');
      } catch {
        setStatus('Gagal menyalin JSON. Gunakan tombol Ekspor Ringkas.');
      }
    });
  }

  if (optFbClear) {
    optFbClear.addEventListener('click', () => {
      feedbackLogs = [];
      fbPage = 1;
      dislikedAnswers = {};
      saveLocal({ feedbackLogs: [], dislikedAnswers: {} });
      renderAllLists();
      setStatus('Riwayat laporan umpan balik & daftar jawaban ditolak dibersihkan.');
    });
  }

  optExport.addEventListener('click', () => {
    const runtimeVer = getRuntimeExtensionVersion();
    const payload = {
      app: "Junior's Hints",
      version: runtimeVer,
      extensionVersion: runtimeVer,
      exportedAt: new Date().toISOString(),
      preferences: {
        autoSuggest: optEnabled.checked,
        showGrammar: optGrammar.checked,
        compactMode: false,
        aiFallback: optAi.checked,
        autoLearn: optAutoLearn.checked,
        autoUploadLogs: optAutoUpload ? optAutoUpload.checked : true,
        enableAnswerInsert: optAnswerInsert ? optAnswerInsert.checked : true,
        captureScreenshotOnDislike: optScreenshot ? optScreenshot.checked : true,
        direction,
        popupPosition,
        customPosition,
        popupWidth,
        popupHeight,
        themeMode,
        ...(isValidEndpointUrl(currentEndpoint) ? { apiEndpoint: currentEndpoint } : {}),
      },
      customEntries: customEntries.slice(0, MAX_CUSTOM_ENTRIES),
      learnedEntries: learnedEntries.slice(0, MAX_LEARNED_ENTRIES),
      feedbackLogs: feedbackLogs.slice(0, 500),
      dislikedAnswers,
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
      setStatus('Ukuran file melebihi batas 8 MB.');
      return;
    }
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setStatus('Format file cadangan tidak valid.');
        return;
      }
      const hasSection =
        'preferences' in parsed ||
        'customEntries' in parsed ||
        'learnedEntries' in parsed ||
        'feedbackLogs' in parsed;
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
        if (typeof p.autoUploadLogs === 'boolean') {
          if (optAutoUpload) optAutoUpload.checked = p.autoUploadLogs;
          syncPatch.autoUploadLogs = p.autoUploadLogs;
        }
        if (typeof p.enableAnswerInsert === 'boolean') {
          if (optAnswerInsert) optAnswerInsert.checked = p.enableAnswerInsert;
          syncPatch.enableAnswerInsert = p.enableAnswerInsert;
        }
        if (typeof p.captureScreenshotOnDislike === 'boolean') {
          if (optScreenshot) optScreenshot.checked = p.captureScreenshotOnDislike;
          syncPatch.captureScreenshotOnDislike = p.captureScreenshotOnDislike;
        }
        if (p.direction === 'auto' || p.direction === 'en-it' || p.direction === 'it-en') {
          renderDirection(p.direction);
          syncPatch.direction = p.direction;
        }
        if (typeof p.popupPosition === 'string') {
          renderPopupPosition(p.popupPosition);
          syncPatch.popupPosition = popupPosition;
        }
        if (
          p.customPosition &&
          typeof p.customPosition.left === 'number' &&
          typeof p.customPosition.top === 'number'
        ) {
          customPosition = {
            left: Math.round(p.customPosition.left),
            top: Math.round(p.customPosition.top),
          };
          syncPatch.customPosition = customPosition;
        } else if (p.customPosition === null) {
          customPosition = null;
          syncPatch.customPosition = null;
        }
        if (typeof p.popupWidth === 'number' || p.popupWidth === null) {
          popupWidth = sanitizeDim(p.popupWidth, 260, 640);
          syncPatch.popupWidth = popupWidth;
          renderPopupSizeInfo();
        }
        if (typeof p.popupHeight === 'number' || p.popupHeight === null) {
          popupHeight = sanitizeDim(p.popupHeight, 150, 560);
          syncPatch.popupHeight = popupHeight;
          renderPopupSizeInfo();
        }
        if (p.themeMode === 'auto' || p.themeMode === 'light' || p.themeMode === 'dark') {
          renderThemeMode(p.themeMode);
          syncPatch.themeMode = p.themeMode;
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
      if (Array.isArray(parsed.feedbackLogs)) {
        const seenIds = new Set();
        const combined = [...parsed.feedbackLogs, ...feedbackLogs].filter((item) => {
          if (!item || typeof item !== 'object' || !item.id || seenIds.has(item.id)) return false;
          seenIds.add(item.id);
          return true;
        });
        feedbackLogs = combined.slice(0, 500);
      }
      if (parsed.dislikedAnswers && typeof parsed.dislikedAnswers === 'object') {
        dislikedAnswers = Object.assign({}, dislikedAnswers, parsed.dislikedAnswers);
      }
      syncPatch.customEntries = customEntries;
      saveSync(syncPatch);
      saveLocal({ learnedEntries, feedbackLogs, dislikedAnswers });
      renderAllLists();
      setStatus(
        'Pulih: ' +
          importedCustom.length +
          ' kustom, ' +
          importedLearned.length +
          ' auto-learn, & ' +
          feedbackLogs.length +
          ' log umpan balik.'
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
  return `Junior's Hints — Study Helper for Duolingo (v${APP_VERSION})
Tagline: Don't tell Duo
==================================================================

Fitur Utama:
- Ukuran & Posisi Popup Fleksibel: seret judul untuk memindahkan, atau seret tepi/sudut popup untuk mengatur lebar & tinggi secara otomatis; preferensi posisi dan ukuran tersimpan permanen.
- Mode Belajar Mandiri (Lipat jadi Ikon): lipat popup menjadi ikon kecil agar bebas spoiler dan buka hint hanya saat dibutuhkan.
- Mode Story Lengkap (termasuk Isian Ganda aaa ... bbb ... ccc): deteksi progresif dialog bertahap, lengkapi kalimat tunggal maupun ganda, pemahaman konteks, dan pasangkan kata.
- Input Koreksi Jawaban Benar & Screenshot Otomatis saat Dislike: koreksi jawaban langsung di popup untuk memperkaya log analisis & Auto-Learn terverifikasi.
- Kamus frasa & glosarium EN <-> IT lokal, Kamus Kustom (chrome.storage.sync), Auto-Learn Permanen Multi-Sinonim (chrome.storage.local), & Cadangan Ekspor/Impor JSON.
- Mode Fallback AI aktif secara default melalui background service worker (${defaultApiEndpoint || 'dapat diatur di popup/pengaturan'}).

Cara Memasang di Google Chrome atau Brave Browser:
1. Ekstrak file ZIP ini ke sebuah folder di komputer Anda.
2. Buka chrome://extensions (Chrome) atau brave://extensions (Brave).
3. Aktifkan "Mode pengembang" (Developer mode) di sudut kanan atas.
4. Klik "Muat yang belum dibuka" (Load unpacked) lalu pilih folder hasil ekstrak.
5. Buka https://www.duolingo.com dan mulai lesson atau Mode Story EN <-> IT.
`;
}

function buildFeedbackModalHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Koreksi &amp; Lapor Bug — Junior's Hints v${APP_VERSION}</title>
  <link rel="stylesheet" href="feedback-modal.css" />
</head>
<body>
  <div class="fm-shell" id="fm-shell" data-theme="light">
    <header class="fm-header" id="fm-drag-handle" title="Seret untuk memindahkan panel">
      <div class="fm-title-wrap">
        <span class="fm-dot" aria-hidden="true"></span>
        <span class="fm-title">Panel Terpisah · Koreksi &amp; Bug</span>
      </div>
      <button type="button" id="fm-close" class="fm-close" aria-label="Tutup panel" title="Tutup (Esc)">×</button>
    </header>

    <div class="fm-tabs" role="tablist" aria-label="Pilih mode isian">
      <button type="button" id="fm-tab-correction" class="fm-tab active" role="tab" aria-selected="true" aria-controls="fm-panel-correction">
        Isi Jawaban Benar
      </button>
      <button type="button" id="fm-tab-bug" class="fm-tab" role="tab" aria-selected="false" aria-controls="fm-panel-bug">
        Lapor Bug / Catatan
      </button>
    </div>

    <div class="fm-context" id="fm-context">
      <div class="fm-context-label" id="fm-context-type">Soal Terkunci</div>
      <div class="fm-context-prompt" id="fm-context-prompt">Memuat konteks soal...</div>
      <div class="fm-context-sub" id="fm-context-sub"></div>
    </div>

    <div class="fm-body">
      <section id="fm-panel-correction" class="fm-panel" role="tabpanel" aria-labelledby="fm-tab-correction">
        <div id="fm-choice-chips" class="fm-chips" hidden></div>
        <label for="fm-correct-input" class="fm-label">Jawaban benar dari Duolingo:</label>
        <input
          type="text"
          id="fm-correct-input"
          class="fm-input"
          autocomplete="off"
          spellcheck="false"
          placeholder="Ketik jawaban yang benar di sini..."
        />
        <p class="fm-hint">Masuk ke log analisis &amp; Auto-Learn · Tekan Enter untuk simpan.</p>
        <div class="fm-actions">
          <button type="button" id="fm-correct-cancel" class="fm-btn fm-btn-ghost">Batal</button>
          <button type="button" id="fm-correct-save" class="fm-btn fm-btn-primary">Simpan Koreksi</button>
        </div>
      </section>

      <section id="fm-panel-bug" class="fm-panel" role="tabpanel" aria-labelledby="fm-tab-bug" hidden>
        <label for="fm-bug-input" class="fm-label">Catatan atau laporan bug:</label>
        <textarea
          id="fm-bug-input"
          class="fm-textarea"
          rows="4"
          placeholder="Jelaskan masalah yang terjadi di halaman ini..."
        ></textarea>
        <p class="fm-hint">Hanya masuk ke log debugging — tidak pernah mengubah Auto-Learn · Ctrl+Enter untuk kirim.</p>
        <div class="fm-actions">
          <button type="button" id="fm-bug-cancel" class="fm-btn fm-btn-ghost">Batal</button>
          <button type="button" id="fm-bug-save" class="fm-btn fm-btn-warn">Kirim Catatan</button>
        </div>
      </section>

      <div id="fm-status" class="fm-status" role="status" aria-live="polite" hidden></div>
    </div>
  </div>
  <script src="feedback-modal.js"></script>
</body>
</html>
`;
}

function buildFeedbackModalCss(): string {
  return `*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent;
  font-family: 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.fm-shell {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #0f172a;
  border: 1.5px solid #cbd5e1;
  border-radius: 16px;
  overflow: hidden;
}
.fm-shell[data-theme="dark"] {
  background: #131f24;
  color: #f1f5f9;
  border-color: #334155;
}
.fm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: #0369a1;
  color: #ffffff;
  cursor: move;
  user-select: none;
}
.fm-shell[data-theme="dark"] .fm-header {
  background: #0c4a6e;
}
.fm-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.fm-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #fb923c;
  flex-shrink: 0;
}
.fm-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fm-close {
  border: 0;
  background: rgba(255, 255, 255, 0.18);
  color: #ffffff;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.fm-close:hover {
  background: rgba(255, 255, 255, 0.3);
}
.fm-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  padding: 8px 12px 0;
}
.fm-tab {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #475569;
  font-size: 11.5px;
  font-weight: 600;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
}
.fm-tab.active {
  background: #e0f2fe;
  border-color: #0284c7;
  color: #0369a1;
}
.fm-shell[data-theme="dark"] .fm-tab {
  background: #1e293b;
  border-color: #334155;
  color: #cbd5e1;
}
.fm-shell[data-theme="dark"] .fm-tab.active {
  background: #0c4a6e;
  border-color: #38bdf8;
  color: #e0f2fe;
}
.fm-context {
  margin: 8px 12px 0;
  padding: 8px 10px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 11.5px;
}
.fm-shell[data-theme="dark"] .fm-context {
  background: #1b2a32;
  border-color: #334155;
}
.fm-context-label {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #64748b;
  margin-bottom: 2px;
}
.fm-shell[data-theme="dark"] .fm-context-label {
  color: #94a3b8;
}
.fm-context-prompt {
  font-weight: 600;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fm-shell[data-theme="dark"] .fm-context-prompt {
  color: #f8fafc;
}
.fm-context-sub {
  margin-top: 2px;
  font-size: 11px;
  color: #475569;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fm-shell[data-theme="dark"] .fm-context-sub {
  color: #cbd5e1;
}
.fm-body {
  flex: 1;
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}
.fm-panel {
  display: flex;
  flex-direction: column;
  gap: 7px;
  flex: 1;
}
.fm-panel[hidden] {
  display: none;
}
.fm-label {
  font-size: 12px;
  font-weight: 600;
  color: #1e293b;
}
.fm-shell[data-theme="dark"] .fm-label {
  color: #e2e8f0;
}
.fm-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.fm-chip {
  border: 1px solid #cbd5e1;
  background: #f1f5f9;
  color: #0f172a;
  border-radius: 7px;
  padding: 4px 8px;
  font-size: 11px;
  cursor: pointer;
}
.fm-chip:hover {
  border-color: #0284c7;
  background: #e0f2fe;
}
.fm-shell[data-theme="dark"] .fm-chip {
  background: #1e293b;
  border-color: #475569;
  color: #f1f5f9;
}
.fm-input,
.fm-textarea {
  width: 100%;
  border: 1.5px solid #94a3b8;
  border-radius: 9px;
  padding: 8px 10px;
  font-size: 13px;
  font-family: inherit;
  background: #ffffff;
  color: #0f172a;
  outline: none;
}
.fm-textarea {
  resize: none;
  min-height: 82px;
  line-height: 1.4;
}
.fm-input:focus,
.fm-textarea:focus {
  border-color: #0284c7;
  box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.18);
}
.fm-shell[data-theme="dark"] .fm-input,
.fm-shell[data-theme="dark"] .fm-textarea {
  background: #0f172a;
  border-color: #475569;
  color: #f8fafc;
}
.fm-shell[data-theme="dark"] .fm-input:focus,
.fm-shell[data-theme="dark"] .fm-textarea:focus {
  border-color: #38bdf8;
  box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.22);
}
.fm-hint {
  margin: 0;
  font-size: 11px;
  color: #64748b;
  line-height: 1.35;
}
.fm-shell[data-theme="dark"] .fm-hint {
  color: #94a3b8;
}
.fm-actions {
  margin-top: auto;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}
.fm-btn {
  border: 0;
  border-radius: 8px;
  padding: 7px 13px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.fm-btn-ghost {
  background: #e2e8f0;
  color: #334155;
}
.fm-btn-ghost:hover {
  background: #cbd5e1;
}
.fm-shell[data-theme="dark"] .fm-btn-ghost {
  background: #1e293b;
  color: #cbd5e1;
}
.fm-btn-primary {
  background: #0284c7;
  color: #ffffff;
}
.fm-btn-primary:hover {
  background: #0369a1;
}
.fm-btn-warn {
  background: #ea580c;
  color: #ffffff;
}
.fm-btn-warn:hover {
  background: #c2410c;
}
.fm-status {
  margin-top: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 600;
  background: #dcfce7;
  color: #166534;
  border: 1px solid #86efac;
}
.fm-shell[data-theme="dark"] .fm-status {
  background: #14532d;
  color: #dcfce7;
  border-color: #22c55e;
}
`;
}

function buildFeedbackModalJs(): string {
  return `// Junior's Hints — Isolated Feedback & Bug Report Panel v${APP_VERSION}
// Berjalan di dokumen chrome-extension:// terpisah (100% terisolasi dari DOM & keyboard Duolingo).
(() => {
  const params = new URLSearchParams(window.location.search || '');
  let instanceId = params.get('id') || '';
  let activeMode = 'correction';

  const shellEl = document.getElementById('fm-shell');
  const dragHandleEl = document.getElementById('fm-drag-handle');
  const closeBtn = document.getElementById('fm-close');
  const tabCorrection = document.getElementById('fm-tab-correction');
  const tabBug = document.getElementById('fm-tab-bug');
  const panelCorrection = document.getElementById('fm-panel-correction');
  const panelBug = document.getElementById('fm-panel-bug');
  const ctxTypeEl = document.getElementById('fm-context-type');
  const ctxPromptEl = document.getElementById('fm-context-prompt');
  const ctxSubEl = document.getElementById('fm-context-sub');
  const choiceChipsEl = document.getElementById('fm-choice-chips');
  const correctInput = document.getElementById('fm-correct-input');
  const correctSaveBtn = document.getElementById('fm-correct-save');
  const correctCancelBtn = document.getElementById('fm-correct-cancel');
  const bugInput = document.getElementById('fm-bug-input');
  const bugSaveBtn = document.getElementById('fm-bug-save');
  const bugCancelBtn = document.getElementById('fm-bug-cancel');
  const statusEl = document.getElementById('fm-status');

  function postToParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(Object.assign({ instanceId }, payload), '*');
      }
    } catch {}
  }

  function focusActiveInput() {
    const target = activeMode === 'bug' ? bugInput : correctInput;
    if (!target) return;
    target.focus();
    const len = String(target.value || '').length;
    try {
      target.setSelectionRange(len, len);
    } catch {}
  }

  function setMode(mode) {
    activeMode = mode === 'bug' ? 'bug' : 'correction';
    const isBug = activeMode === 'bug';
    if (tabCorrection) {
      tabCorrection.classList.toggle('active', !isBug);
      tabCorrection.setAttribute('aria-selected', !isBug ? 'true' : 'false');
    }
    if (tabBug) {
      tabBug.classList.toggle('active', isBug);
      tabBug.setAttribute('aria-selected', isBug ? 'true' : 'false');
    }
    if (panelCorrection) panelCorrection.hidden = isBug;
    if (panelBug) panelBug.hidden = !isBug;
    window.requestAnimationFrame(focusActiveInput);
  }

  function submitCurrent(modeOverride, valueOverride) {
    const submitMode = modeOverride === 'bug' ? 'bug' : 'correction';
    const raw =
      typeof valueOverride === 'string'
        ? valueOverride
        : submitMode === 'bug'
          ? bugInput && bugInput.value
          : correctInput && correctInput.value;
    const clean = String(raw || '').trim();
    if (!clean) {
      focusActiveInput();
      return;
    }
    postToParent({
      type: 'JH_MODAL_SUBMIT',
      mode: submitMode,
      text: clean,
    });
  }

  function renderSnapshot(snapshot) {
    const snap = snapshot || {};
    if (ctxTypeEl) {
      ctxTypeEl.textContent = snap.typeLabel || 'Soal Terkunci';
    }
    if (ctxPromptEl) {
      ctxPromptEl.textContent = snap.promptText || '(Halaman aktif)';
    }
    if (ctxSubEl) {
      if (snap.officialAnswer) {
        ctxSubEl.textContent = 'Resmi Duolingo: ' + snap.officialAnswer;
      } else if (snap.suggestedAnswer) {
        ctxSubEl.textContent = 'Saran ekstensi: ' + snap.suggestedAnswer;
      } else {
        ctxSubEl.textContent = '';
      }
    }
    if (choiceChipsEl) {
      choiceChipsEl.textContent = '';
      const choices = Array.isArray(snap.choices) ? snap.choices : [];
      if (choices.length > 0) {
        choiceChipsEl.hidden = false;
        choices.slice(0, 5).forEach((ch) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fm-chip';
          btn.textContent = ch;
          btn.addEventListener('click', () => submitCurrent('correction', ch));
          choiceChipsEl.appendChild(btn);
        });
      } else {
        choiceChipsEl.hidden = true;
      }
    }
  }

  if (tabCorrection) tabCorrection.addEventListener('click', () => setMode('correction'));
  if (tabBug) tabBug.addEventListener('click', () => setMode('bug'));
  if (closeBtn) closeBtn.addEventListener('click', () => postToParent({ type: 'JH_MODAL_CLOSE' }));
  if (correctCancelBtn) correctCancelBtn.addEventListener('click', () => postToParent({ type: 'JH_MODAL_CLOSE' }));
  if (bugCancelBtn) bugCancelBtn.addEventListener('click', () => postToParent({ type: 'JH_MODAL_CLOSE' }));
  if (correctSaveBtn) correctSaveBtn.addEventListener('click', () => submitCurrent('correction'));
  if (bugSaveBtn) bugSaveBtn.addEventListener('click', () => submitCurrent('bug'));

  if (correctInput) {
    correctInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && correctInput.value.trim()) {
        ev.preventDefault();
        submitCurrent('correction');
      }
    });
  }
  if (bugInput) {
    bugInput.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && bugInput.value.trim()) {
        ev.preventDefault();
        submitCurrent('bug');
      }
    });
  }

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      postToParent({ type: 'JH_MODAL_CLOSE' });
    }
  });

  if (dragHandleEl) {
    dragHandleEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || (ev.target && ev.target.closest && ev.target.closest('button'))) return;
      let lastX = ev.screenX;
      let lastY = ev.screenY;
      const onMove = (moveEv) => {
        const dx = moveEv.screenX - lastX;
        const dy = moveEv.screenY - lastY;
        lastX = moveEv.screenX;
        lastY = moveEv.screenY;
        if (dx !== 0 || dy !== 0) {
          postToParent({ type: 'JH_MODAL_DRAG', dx, dy });
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  window.addEventListener('message', (ev) => {
    const msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (instanceId && msg.instanceId && msg.instanceId !== instanceId) return;
    if (!instanceId && msg.instanceId) instanceId = msg.instanceId;

    if (msg.type === 'JH_MODAL_INIT') {
      if (shellEl) {
        shellEl.setAttribute('data-theme', msg.theme === 'dark' ? 'dark' : 'light');
      }
      if (statusEl) statusEl.hidden = true;
      renderSnapshot(msg.snapshot);
      setMode(msg.mode === 'bug' ? 'bug' : 'correction');
      return;
    }

    if (msg.type === 'JH_MODAL_SAVED') {
      if (statusEl) {
        statusEl.textContent = msg.message || 'Tersimpan!';
        statusEl.hidden = false;
      }
      if (msg.mode === 'bug' && bugInput) bugInput.value = '';
      if (msg.mode === 'correction' && correctInput) correctInput.value = '';
    }
  });

  postToParent({ type: 'JH_MODAL_READY' });
})();
`;
}

export function getExtensionSourceFiles(explicitApiOrigin?: string): ExtensionSourceFile[] {
  const apiOrigin = sanitizeApiOrigin(explicitApiOrigin);
  const defaultApiEndpoint = resolveDefaultAiEndpoint(apiOrigin);

  return [
    {
      path: 'manifest.json',
      language: 'json',
      summary: `Konfigurasi Manifest V3 v${APP_VERSION} dengan izin tabs (screenshot saat Dislike), panel koreksi terisolasi, posisi & ukuran popup tersimpan, Dark Mode otomatis, & halaman Pengaturan`,
      content: buildManifestJson(apiOrigin),
    },
    {
      path: 'background.js',
      language: 'javascript',
      summary: `Service worker MV3 v${APP_VERSION} dengan tangkap screenshot tab, Mode Story isian ganda, penyelarasan Susun Kata lanjutan, & cadangan neural daring`,
      content: buildBackgroundJs(defaultApiEndpoint),
    },
    {
      path: 'content.js',
      language: 'javascript',
      summary: `Detektor DOM Duolingo v${APP_VERSION} dengan popup resizable tersimpan, mode terlipat ikon, Mode Story, panel koreksi/bug terisolasi, & Dark Mode otomatis`,
      content: buildContentJs(defaultApiEndpoint),
    },
    {
      path: 'dictionary.js',
      language: 'javascript',
      summary: `Kamus frasa multi-sinonim, detektor bahasa & Pasangkan Kata EN ↔ IT, filter jawaban ditolak, & analisis Mode Story v${APP_VERSION}`,
      content: buildDictionaryJs(),
    },
    {
      path: 'feedback-modal.html',
      language: 'html',
      summary: `Panel terpisah (isolated iframe) v${APP_VERSION} untuk mengetik Koreksi Jawaban Benar & Lapor Bug bebas gangguan Duolingo`,
      content: buildFeedbackModalHtml(),
    },
    {
      path: 'feedback-modal.js',
      language: 'javascript',
      summary: `Logika panel terpisah Koreksi Jawaban & Lapor Bug v${APP_VERSION} melalui postMessage tervalidasi`,
      content: buildFeedbackModalJs(),
    },
    {
      path: 'feedback-modal.css',
      language: 'css',
      summary: 'Gaya visual panel terpisah Koreksi Jawaban & Lapor Bug (Light & Dark Mode)',
      content: buildFeedbackModalCss(),
    },
    {
      path: 'popup.html',
      language: 'html',
      summary: `Antarmuka popup toolbar v${APP_VERSION} dengan sakelar Mode Belajar Mandiri, reset ukuran & posisi popup, tema, arah EN ↔ IT, & Ekspor/Impor JSON`,
      content: buildPopupHtml(),
    },
    {
      path: 'popup.js',
      language: 'javascript',
      summary: `Sinkronisasi preferensi v${APP_VERSION}, ukuran & posisi popup, screenshot Dislike, tema light/dark, Auto-Learn, & Ekspor/Impor JSON`,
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
      summary: `Halaman Pengaturan Ekstensi v${APP_VERSION} dengan reset ukuran/posisi, pratinjau Screenshot Dislike, Laporan Analisis JSON, Kamus Kustom, & Auto-Learn`,
      content: buildOptionsHtml(),
    },
    {
      path: 'options.js',
      language: 'javascript',
      summary: `Logika pengelolaan preferensi v${APP_VERSION}, ukuran & posisi popup, pratinjau Screenshot Dislike, analitik laporan JSON, & cadangan JSON`,
      content: buildOptionsJs(defaultApiEndpoint),
    },
    {
      path: 'options.css',
      language: 'css',
      summary: 'Gaya visual halaman Pengaturan Ekstensi, lencana koreksi benar, & modal pratinjau Screenshot bertema Junior',
      content: buildOptionsCss(),
    },
    {
      path: 'README.txt',
      language: 'text',
      summary: `Panduan pemasangan Load Unpacked & fitur v${APP_VERSION} di Chrome & Brave`,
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
