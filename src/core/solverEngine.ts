import {
  BILINGUAL_LEXICON,
  type CourseDirection,
  type LessonChallenge,
  type LexiconEntry,
  WORD_GLOSSARY_EN_TO_IT,
  WORD_GLOSSARY_IT_TO_EN,
} from './bilingualData.ts';

export interface SuggestedPair {
  left: string;
  right: string;
}

export interface SolverSuggestion {
  primaryAnswer: string;
  alternatives: string[];
  /** Whether the extension popup should highlight the Copy button for text input */
  showCopyButton: boolean;
  /** Ordered tokens for word_bank */
  wordOrder?: string[];
  /** 0-based index of the correct option for multiple_choice */
  choiceIndex?: number;
  /** Matched left -> right pairs for match_pairs */
  matchedPairs?: SuggestedPair[];
  /** Individual missing words/phrases when solving fill-in-the-blank templates */
  blankParts?: string[];
  /** Full translated sentence shown as context for fill-in-the-blank challenges */
  fullSentence?: string;
  grammarNote: string;
  sourceLabel: string;
  confidence: 'custom' | 'learned' | 'exact' | 'composed' | 'ai';
  /** Granular confidence level from Confidence Gate */
  confidenceLevel?: 'high' | 'medium' | 'low';
  /** Raw candidate strings before word-bank/choice alignment */
  rawCandidates?: string[];
  /** True when local, custom, & auto-learn dictionaries had no exact phrase match and AI fallback is recommended */
  needsAiFallback: boolean;
}

export function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, '')
    .replace(/\s+/g, ' ');
}

function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function isLooseMatch(a: string, b: string): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (na === nb) return true;
  return stripAccents(na) === stripAccents(nb);
}

export function cleanDuolingoChoiceText(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed
    // Leading shortcut digit 0-9 followed by newline (e.g. "2\ncura", "0\nmemoria")
    .replace(/^[0-9]\s*\n+\s*/, '')
    // Trailing shortcut digit 0-9 after newline (e.g. "pera\n1", "termosifone\n3")
    .replace(/\s*\n+\s*[0-9]$/, '')
    // Leading shortcut digit with punctuation (e.g. "2. cura", "2) cura")
    .replace(/^[0-9]\s*[.)]\s+/, '')
    // Leading shortcut digit glued directly onto a letter (e.g. "2cura", "1expense", "0memoria")
    .replace(/^[0-9](?=[A-Za-zÀ-ÿ])/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const MATCH_STOPWORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'is', 'are',
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'di', 'da', 'in', 'su', 'per',
]);

function extractContentTokens(text: string): string[] {
  return stripAccents(normalizeText(text))
    .split(/\s+/)
    .filter((t) => t.length > 0 && !MATCH_STOPWORDS.has(t));
}

export function scoreTranslationMatch(candidate: string, target: string): number {
  const nc = stripAccents(normalizeText(candidate));
  const nt = stripAccents(normalizeText(target));
  if (!nc || !nt) return 0;
  if (nc === nt) return 100;

  const cTokens = extractContentTokens(candidate);
  const tTokens = extractContentTokens(target);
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

export function pickBestChoiceFromCandidates(
  candidates: string[],
  choices: string[]
): { index: number; text: string; score: number } | null {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const cleanCandidates = candidates.map((c) => c.trim()).filter(Boolean);
  if (cleanCandidates.length === 0) return null;

  let best: { index: number; text: string; score: number } | null = null;
  for (let i = 0; i < choices.length; i++) {
    const cleanedChoice = cleanDuolingoChoiceText(choices[i]);
    if (!cleanedChoice) continue;
    for (const cand of cleanCandidates) {
      const score = scoreTranslationMatch(cand, cleanedChoice);
      if (score >= 60 && (!best || score > best.score)) {
        best = { index: i, text: cleanedChoice, score };
      }
    }
  }
  return best;
}

export function pickBestChoiceByReverseTranslations(
  prompt: string,
  choices: string[],
  reverseCandidatesPerChoice: string[][]
): { index: number; text: string; score: number } | null {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  let best: { index: number; text: string; score: number } | null = null;

  for (let i = 0; i < choices.length; i++) {
    const cleanedChoice = cleanDuolingoChoiceText(choices[i]);
    const revList = reverseCandidatesPerChoice[i] ?? [];
    for (const rev of revList) {
      const score = scoreTranslationMatch(rev, prompt);
      if (score >= 55 && (!best || score > best.score)) {
        best = { index: i, text: cleanedChoice, score };
      }
    }
  }
  return best;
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

const STORY_SYNONYM_GROUPS: Record<string, string[]> = {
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

const STORY_WORD_TO_CONCEPTS = new Map<string, string[]>();
for (const [concept, words] of Object.entries(STORY_SYNONYM_GROUPS)) {
  for (const w of words) {
    const existing = STORY_WORD_TO_CONCEPTS.get(w) ?? [];
    existing.push(concept);
    STORY_WORD_TO_CONCEPTS.set(w, existing);
  }
}

function expandStoryWord(w: string): string[] {
  const out = [w];
  const direct = STORY_WORD_TO_CONCEPTS.get(w);
  if (direct) {
    out.push(...direct);
    return out;
  }
  // Handle Italian enclitic infinitives like "comprargli" -> "comprare", "parlargli" -> "parlare"
  if (/(?:gli|le|lo|la|li|ci|mi|ti|si|ne)$/.test(w) && w.length >= 6) {
    const stripped = w.replace(/(?:gli|le|lo|la|li|ci|mi|ti|si|ne)$/, '');
    const withE = stripped.endsWith('r') ? `${stripped}e` : stripped;
    const hit = STORY_WORD_TO_CONCEPTS.get(withE) ?? STORY_WORD_TO_CONCEPTS.get(stripped);
    if (hit) out.push(...hit);
  }
  return out;
}

function extractStoryFeaturesWithNegation(text: string): {
  positive: string[];
  negated: string[];
} {
  const rawTokens = stripAccents(normalizeText(text))
    .split(/\s+/)
    .filter(Boolean);

  const positive: string[] = [];
  const negated: string[] = [];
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

function extractStoryKeywords(text: string): string[] {
  const { positive, negated } = extractStoryFeaturesWithNegation(text);
  return [...positive, ...negated];
}

/**
 * Scores Duolingo Story comprehension choices against the dialogue context (and optional translations).
 * Uses recency weighting, choice-IDF (discounts words repeated across choices like "bici"),
 * bilingual semantic synonym concepts (e.g. "dici a papà" <-> "parlare con suo padre"),
 * and negation awareness (e.g. "non si può più riparare" penalizes "aggiustare la sua bici").
 */
export function scoreStoryChoiceAgainstContext(
  question: string,
  choices: string[],
  contextLines: string[],
  extraChoiceTexts?: string[][]
): { index: number; text: string; score: number } | null {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const cleanChoices = choices.map(cleanDuolingoChoiceText).filter(Boolean);
  if (cleanChoices.length === 0) return null;

  // Skip lexical/semantic overlap heuristic on pure Yes/No true-false prompts (let AI handle reasoning)
  const isYesNoOnly = cleanChoices.every((c) =>
    /^(yes|no|sì|si|true|false|vero|falso)\b/i.test(c.trim())
  );
  if (isYesNoOnly) return null;

  const cleanContext = (contextLines || []).map((l) => String(l || '').trim()).filter(Boolean);
  if (cleanContext.length === 0) return null;

  // Build weighted positive and negated concept maps from dialogue lines (final line weighted 3x, 2nd-to-last 1.8x)
  const posContextWeights = new Map<string, number>();
  const negContextWeights = new Map<string, number>();
  const lastLinePosFeatures = new Set<string>();
  cleanContext.forEach((line, idx) => {
    const isLast = idx === cleanContext.length - 1;
    const isSecondLast = idx === cleanContext.length - 2;
    const recencyWeight = isLast ? 3.0 : isSecondLast ? 1.8 : 1.0;
    const { positive, negated } = extractStoryFeaturesWithNegation(line);
    for (const feat of positive) {
      posContextWeights.set(feat, Math.max(posContextWeights.get(feat) ?? 0, recencyWeight));
      if (isLast) lastLinePosFeatures.add(feat);
    }
    for (const feat of negated) {
      negContextWeights.set(feat, Math.max(negContextWeights.get(feat) ?? 0, recencyWeight));
    }
  });

  const questionFeatures = new Set(extractStoryKeywords(question));

  // Extract features per choice (including any translated variants) & compute choice document frequency (IDF)
  const choiceFeatureLists = cleanChoices.map((choiceText, idx) => {
    const texts = [choiceText, ...(extraChoiceTexts?.[idx] ?? [])].filter(Boolean);
    const posSet = new Set<string>();
    const negSet = new Set<string>();
    for (const t of texts) {
      const { positive, negated } = extractStoryFeaturesWithNegation(t);
      positive.forEach((f) => posSet.add(f));
      negated.forEach((f) => negSet.add(f));
    }
    return { pos: Array.from(posSet), neg: Array.from(negSet) };
  });

  const featureDf = new Map<string, number>();
  for (const cf of choiceFeatureLists) {
    const allInChoice = new Set([...cf.pos, ...cf.neg]);
    for (const f of allInChoice) {
      featureDf.set(f, (featureDf.get(f) ?? 0) + 1);
    }
  }

  const lookupFeatureWeight = (feat: string, map: Map<string, number>): number => {
    const exact = map.get(feat) ?? 0;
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
  };

  const scored: Array<{ index: number; text: string; score: number }> = [];

  for (let i = 0; i < cleanChoices.length; i++) {
    const { pos, neg } = choiceFeatureLists[i];
    if (pos.length === 0 && neg.length === 0) {
      scored.push({ index: i, text: cleanChoices[i], score: 0 });
      continue;
    }

    let score = 0;
    let lastLineHits = 0;
    const matchedLastConcepts = new Set<string>();
    for (const feat of pos) {
      const df = featureDf.get(feat) ?? 1;
      const idfFactor = df >= 2 ? 0.35 : 1;
      const qFactor = questionFeatures.has(feat) ? 0.35 : 1;
      const conceptBoost = feat.startsWith('__') ? 1.3 : 1;

      const posW = lookupFeatureWeight(feat, posContextWeights);
      const negW = lookupFeatureWeight(feat, negContextWeights);

      if (negW > 0 && posW === 0) {
        // Dialogue explicitly negated this concept ("non si può più riparare") while choice asserts it!
        score -= negW * 1.4 * idfFactor * conceptBoost;
      } else if (posW > 0) {
        score += posW * 1.5 * idfFactor * qFactor * conceptBoost;
        if (lastLinePosFeatures.has(feat)) {
          const baseKey = feat.startsWith('__') ? feat : `w:${feat}`;
          if (!matchedLastConcepts.has(baseKey)) {
            matchedLastConcepts.add(baseKey);
            lastLineHits += 1;
          }
        }
      }
    }

    // Synergy bonus when a choice captures >= 2 distinct concepts from the final dialogue turn
    // (e.g. "usare" + "oggetto/tablet" from "Io pensavo solo di usare il tuo tablet")
    if (lastLineHits >= 2) {
      score += 2.2 * (lastLineHits - 1);
    }

    for (const feat of neg) {
      const df = featureDf.get(feat) ?? 1;
      const idfFactor = df >= 2 ? 0.35 : 1;
      const conceptBoost = feat.startsWith('__') ? 1.25 : 1;
      const negW = lookupFeatureWeight(feat, negContextWeights);
      const posW = lookupFeatureWeight(feat, posContextWeights);

      if (negW > 0) {
        // Both dialogue and choice negate this concept -> genuine match!
        score += negW * 1.6 * idfFactor * conceptBoost;
      } else if (posW > 0) {
        // Dialogue asserts it affirmatively, choice negates it -> contradiction!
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

export interface BlankExtractionResult {
  missingParts: string[];
  copyText: string;
  filledSentence: string;
}

function splitWordTokens(text: string): string[] {
  return String(text || '')
    .replace(/[’‘`]/g, "'")
    // Separate elided Italian articles/particles like "l'acqua" -> "l'" + "acqua", "dov'è" -> "dov'" + "è"
    .replace(/\b([A-Za-zÀ-ÿ]+')([A-Za-zÀ-ÿ]+)/g, '$1 $2')
    .replace(/[.,!?;:"()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function normTokenKey(tok: string): string {
  return stripAccents(tok.toLowerCase().replace(/[’‘`]/g, "'")).trim();
}

export function fillBlankTemplate(blankTemplate: string, parts: string[]): string {
  let idx = 0;
  return blankTemplate
    .replace(/___+/g, () => {
      const part = parts[idx] ?? '';
      idx += 1;
      return part;
    })
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/'\s+/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBlankTemplateEllipses(template: string | undefined | null): string {
  if (!template) return '';
  let str = String(template)
    .replace(/\u00a0/g, ' ')
    .replace(/_{2,}/g, '___')
    .replace(/\s+/g, ' ')
    .trim();

  // Convert standalone / space-preceded ellipsis blanks ("aaa ... bbb ...", "aaa ___ bbb ...", "aaa word1 bbb ...?")
  // while ignoring dramatic pause ellipses attached directly to words like "Aspetta..."
  str = str.replace(
    /(^|[\s"'«(])(?:\.{3,}|…|\.(?:\s+\.){2,})(?=\s|[.,!?;:"'»)]|$)/g,
    '$1 ___ '
  );

  // Fallback for legacy unspaced multi-ellipsis templates only when no underscore blank exists yet
  if (!/___+/.test(str)) {
    const ellipsisMatches = str.match(/(?:\.{3,}|…)/g);
    if (ellipsisMatches && ellipsisMatches.length >= 2) {
      str = str.replace(/(?:\.{3,}|…)/g, ' ___ ');
    }
  }

  return str
    .replace(/_{2,}/g, '___')
    .replace(/\s*___\s*/g, ' ___ ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countTemplateBlanks(template: string | undefined | null): number {
  if (!template) return 0;
  const str = String(template);
  const underscoreMatches = str.match(/___+/g) || [];
  const spacedEllipsisMatches =
    str.match(/(?:^|[\s"'«(])(?:\.{3,}|…|\.(?:\s+\.){2,})(?=\s|[.,!?;:"'»)]|$)/g) || [];
  if (underscoreMatches.length > 0 || spacedEllipsisMatches.length > 0) {
    return underscoreMatches.length + spacedEllipsisMatches.length;
  }
  const ellipsisMatches = str.match(/(?:\.{3,}|…)/g);
  if (ellipsisMatches && ellipsisMatches.length >= 2) return ellipsisMatches.length;
  if (ellipsisMatches && ellipsisMatches.length === 1 && /\S\s+(?:\.{3,}|…)\s+\S/.test(str)) {
    return 1;
  }
  return 0;
}

export function formatMultiBlankDisplay(parts: string[]): string {
  const clean = parts.map((p) => String(p || '').trim()).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  return clean.map((p, i) => `${i + 1}. ${p}`).join(' · ');
}

export function splitMultiBlankAnswerParts(
  rawAnswer: string,
  blankCount: number
): string[] | null {
  const raw = String(rawAnswer || '').trim();
  if (!raw || blankCount < 2) return null;

  const cleanPart = (p: string) =>
    p
      .replace(/^\s*(?:#?\d+[.)]\s*|\(\d+\)\s*)/, '')
      .replace(/^[.,!?;:"()\s]+|[.,!?;:"()\s]+$/g, '')
      .trim();

  // Pattern 1: explicit multi-blank delimiters ("...", "…", "·", "|", "/", ";", "—", "–", newlines)
  const delimPatterns = [
    /\s*(?:\.{2,}|…)\s*/,
    /\s*[·•|]\s*/,
    /\s*\/\s*/,
    /\s*[;—–]\s*/,
    /\s*\n+\s*/,
  ];
  for (const pat of delimPatterns) {
    if (pat.test(raw)) {
      const split = raw.split(pat).map(cleanPart).filter(Boolean);
      if (split.length === blankCount) return split;
    }
  }

  // Pattern 2: numbered inline format ("1. bevo 2. mangio")
  const numberedMatches = Array.from(
    raw.matchAll(/(?:^|\s)\d+[.)]\s*([^0-9]+?)(?=(?:\s+\d+[.)]\s)|$)/g)
  )
    .map((m) => cleanPart(m[1] || ''))
    .filter(Boolean);
  if (numberedMatches.length === blankCount) {
    return numberedMatches;
  }

  // Pattern 3: comma-separated short words ("bevo, mangio")
  if (raw.includes(',')) {
    const commaParts = raw.split(/\s*,\s*/).map(cleanPart).filter(Boolean);
    if (
      commaParts.length === blankCount &&
      commaParts.every((p) => p.split(/\s+/).length <= 4)
    ) {
      return commaParts;
    }
  }

  return null;
}

export function choicesLookLikePairedBlanks(
  choices: string[] | undefined,
  blankCount: number
): boolean {
  if (!Array.isArray(choices) || choices.length === 0 || blankCount < 2) return false;
  let pairedCount = 0;
  for (const ch of choices) {
    if (splitMultiBlankAnswerParts(ch, blankCount)) {
      pairedCount += 1;
    }
  }
  return pairedCount >= Math.max(2, Math.ceil(choices.length * 0.5));
}

export function extractMissingBlankParts(
  fullTranslation: string,
  blankTemplate: string
): BlankExtractionResult | null {
  const cleanFull = String(fullTranslation || '').trim();
  const cleanTemplate = normalizeBlankTemplateEllipses(blankTemplate);
  if (!cleanFull || !cleanTemplate || !/___+/.test(cleanTemplate)) {
    return null;
  }

  const segments = cleanTemplate.split(/___+/);
  const blankCount = segments.length - 1;
  if (blankCount <= 0) return null;

  const fullTokens = splitWordTokens(cleanFull);
  if (fullTokens.length === 0) return null;

  const segmentTokenLists = segments.map(splitWordTokens);
  const fixedTokens = segmentTokenLists.flat();
  if (fixedTokens.length === 0) return null;

  // If the candidate already looks like ONLY the missing word(s) (e.g. direct AI output "scorsa")
  const fixedSet = new Set(fixedTokens.map(normTokenKey));
  const overlapWithFixed = fullTokens.filter((t) => fixedSet.has(normTokenKey(t))).length;
  if (
    blankCount === 1 &&
    fixedTokens.length >= 2 &&
    fullTokens.length <= 3 &&
    overlapWithFixed === 0
  ) {
    const cleanWord = cleanFull.replace(/^[.,!?;:"()\s]+|[.,!?;:"()\s]+$/g, '');
    return {
      missingParts: [cleanWord],
      copyText: cleanWord,
      filledSentence: fillBlankTemplate(cleanTemplate, [cleanWord]),
    };
  }

  // Case 1: Single blank
  if (blankCount === 1) {
    const prefixTokens = segmentTokenLists[0];
    const suffixTokens = segmentTokenLists[1];

    // Strategy 1: Direct anchor slice when word order matches template exactly
    const prefixMatches =
      prefixTokens.length <= fullTokens.length &&
      prefixTokens.every(
        (pt, i) => normTokenKey(pt) === normTokenKey(fullTokens[i])
      );
    const suffixMatches =
      suffixTokens.length <= fullTokens.length &&
      suffixTokens.every(
        (st, i) =>
          normTokenKey(st) ===
          normTokenKey(fullTokens[fullTokens.length - suffixTokens.length + i])
      );

    if (
      prefixMatches &&
      suffixMatches &&
      prefixTokens.length + suffixTokens.length < fullTokens.length
    ) {
      const slice = fullTokens.slice(
        prefixTokens.length,
        fullTokens.length - suffixTokens.length
      );
      const missing = slice.join(' ').replace(/'\s+/g, "'").trim();
      if (missing) {
        return {
          missingParts: [missing],
          copyText: missing,
          filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
        };
      }
    }

    // Strategy 1.5: Boundary-Anchor Span Extraction
    // Handles sentences where optional pronouns/possessives or connectors differ (e.g. "Uso la sedia come meglio posso." vs "Io uso la mia sedia ___ che posso.")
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
      if (
        sIdx === -1 &&
        suffixTokens.length >= 2 &&
        SHORT_CONNECTOR_RE.test(suffixTokens[0])
      ) {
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
      const missing = slice.join(' ').replace(/'\s+/g, "'").trim();
      if (missing) {
        return {
          missingParts: [missing],
          copyText: missing,
          filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
        };
      }
    }

    // Strategy 2: Order-insensitive multiset token diff
    // Handles Italian/English word-order shifts like "La scorsa settimana..." vs "La settimana ___..."
    const fixedCounts = new Map<string, number>();
    for (const ft of fixedTokens) {
      const k = normTokenKey(ft);
      fixedCounts.set(k, (fixedCounts.get(k) ?? 0) + 1);
    }

    const leftover: string[] = [];
    let matchedFixed = 0;
    for (const tok of fullTokens) {
      const k = normTokenKey(tok);
      const remaining = fixedCounts.get(k) ?? 0;
      if (remaining > 0) {
        fixedCounts.set(k, remaining - 1);
        matchedFixed += 1;
      } else {
        leftover.push(tok);
      }
    }

    if (
      leftover.length > 0 &&
      leftover.length < fullTokens.length &&
      (matchedFixed >= Math.ceil(fixedTokens.length * 0.5) ||
        (matchedFixed >= 3 && leftover.length <= 3))
    ) {
      const missing = leftover.join(' ').replace(/'\s+/g, "'").trim();
      if (missing) {
        return {
          missingParts: [missing],
          copyText: missing,
          filledSentence: fillBlankTemplate(cleanTemplate, [missing]),
        };
      }
    }

    return null;
  }

  // Case 2: Multiple blanks (sequential anchor alignment)
  const anchors: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  let allAnchored = true;

  for (let s = 0; s < segmentTokenLists.length; s++) {
    const seg = segmentTokenLists[s];
    if (seg.length === 0) {
      anchors.push(
        s === 0
          ? { start: 0, end: 0 }
          : { start: fullTokens.length, end: fullTokens.length }
      );
      continue;
    }

    let foundAt = -1;
    const minStart = s > 0 && segmentTokenLists[s - 1].length > 0 ? cursor + 1 : cursor;
    for (let i = minStart; i <= fullTokens.length - seg.length; i++) {
      let ok = true;
      for (let j = 0; j < seg.length; j++) {
        if (normTokenKey(fullTokens[i + j]) !== normTokenKey(seg[j])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        foundAt = i;
        break;
      }
    }

    if (foundAt === -1) {
      allAnchored = false;
      break;
    }
    anchors.push({ start: foundAt, end: foundAt + seg.length });
    cursor = foundAt + seg.length;
  }

  // If the candidate already looks like direct multi-blank parts (e.g. "bevo ... mangio" or "1. bevo · 2. mangio")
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

  if (allAnchored && anchors.length === blankCount + 1) {
    const parts: string[] = [];
    for (let b = 0; b < blankCount; b++) {
      const slice = fullTokens.slice(anchors[b].end, anchors[b + 1].start);
      parts.push(slice.join(' ').replace(/'\s+/g, "'").trim());
    }
    if (parts.every((p) => p.length > 0)) {
      return {
        missingParts: parts,
        copyText: formatMultiBlankDisplay(parts),
        filledSentence: fillBlankTemplate(cleanTemplate, parts),
      };
    }
  }

  return null;
}

function normalizeCognateSkeleton(word: string): string {
  return stripAccents(normalizeText(word))
    .replace(/ph/g, 'f')
    .replace(/^ex/, 'es')
    .replace(/tion$/g, 'zion')
    .replace(/th/g, 't')
    .replace(/y/g, 'i')
    .replace(/([a-z])\1+/g, '$1');
}

function cognateSimilarityScore(a: string, b: string): number {
  const na = stripAccents(normalizeText(a));
  const nb = stripAccents(normalizeText(b));
  if (na.length < 4 || nb.length < 4 || na.includes(' ') || nb.includes(' ')) {
    return 0;
  }
  const pairs: Array<[string, string]> = [
    [na, nb],
    [normalizeCognateSkeleton(na), normalizeCognateSkeleton(nb)],
  ];
  let best = 0;
  for (const [sa, sb] of pairs) {
    let prefix = 0;
    const minLen = Math.min(sa.length, sb.length);
    while (prefix < minLen && sa[prefix] === sb[prefix]) {
      prefix += 1;
    }
    const maxLen = Math.max(sa.length, sb.length);
    if (prefix >= 4 && prefix / maxLen >= 0.5) {
      best = Math.max(best, Math.round(36 + (prefix / maxLen) * 24));
    }
  }
  return best;
}

function scoreColumnLanguage(words: string[]): { en: number; it: number } {
  let en = 0;
  let it = 0;

  for (const raw of words) {
    const clean = cleanDuolingoChoiceText(raw);
    if (!clean) continue;
    const norm = normalizeText(clean);
    if (!norm) continue;

    // 1. Direct glossary lookup (strongest signal)
    const inEnGlossary =
      Boolean(WORD_GLOSSARY_EN_TO_IT[norm]) ||
      BILINGUAL_LEXICON.some((e) => normalizeText(e.en) === norm);
    const inItGlossary =
      Boolean(WORD_GLOSSARY_IT_TO_EN[norm]) ||
      BILINGUAL_LEXICON.some((e) => normalizeText(e.it) === norm);
    if (inEnGlossary && !inItGlossary) en += 4;
    if (inItGlossary && !inEnGlossary) it += 4;

    // 2. Diacritics & orthographic signals
    if (/[àèéìòù]/.test(clean.toLowerCase())) it += 4;
    if (/\b(the|to|of|with|for|from|and|or|in|my|your|our|their)\b/.test(norm)) en += 3;
    if (/\b(il|lo|la|i|gli|le|un|una|uno|di|del|della|per|con|che|non)\b/.test(norm)) it += 3;
    if (/[kwxyj]/.test(norm)) en += 2.5;
    if (/(th|sh|wh|gh|ph|ck|ight|ough)/.test(norm)) en += 2.5;
    if (/(gli|gn|zz|sc[ei]|cch|ggh)/.test(norm)) it += 2.5;

    // 3. Morphological suffix heuristics on single/primary words
    const tokens = norm.split(/\s+/);
    for (const tok of tokens) {
      if (tok.length < 3) continue;
      if (/(zione|zioni|mente|aggio|ezza|ismo|ista|abile|ibile|erno|erna|orso|orsa|ale|ali|ica|ico|iche|ichi|ato|ata|ati|ate|uto|uta|ito|ita|ore|ori|are|ere|ire|esa|eso|esi)$/.test(tok)) {
        it += 2.2;
      }
      if (/(ing|ed|tion|sion|ment|ness|less|ship|able|ible|ous|ful|ic|al|ex|st|nt|nd|er|or|ry|ly|se|ce)$/.test(tok)) {
        en += 1.6;
      }
      // Italian nouns/adjectives overwhelmingly end in vowels (a/e/i/o)
      if (tok.length >= 5 && /[aio]$/.test(tok)) {
        it += 0.8;
      } else if (tok.length >= 5 && /[bcdfghklmnpqrstvwxyz]$/.test(tok)) {
        en += 1.1;
      }
    }
  }

  return { en, it };
}

export function detectMatchPairsDirection(
  leftColumn: string[],
  rightColumn: string[]
): CourseDirection {
  const left = scoreColumnLanguage(leftColumn || []);
  const right = scoreColumnLanguage(rightColumn || []);
  const enToItScore = left.en - left.it + (right.it - right.en);
  const itToEnScore = left.it - left.en + (right.en - right.it);
  return enToItScore >= itToEnScore ? 'en-it' : 'it-en';
}

export interface UnsupportedCourseDetection {
  unsupported: boolean;
  langCode?: string;
  languageName?: string;
  reason?: string;
}

const UNSUPPORTED_LANG_NAMES: Record<string, string> = {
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

const INSTRUCTION_TARGET_LANG_MAP: Record<string, { code: string; name: string }> = {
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

export function detectUnsupportedCourse(params: {
  langAttrs?: Array<string | null | undefined>;
  instruction?: string;
  samples?: Array<string | null | undefined>;
  pathname?: string;
}): UnsupportedCourseDetection {
  // 1. Explicit HTML lang attributes inside the active Duolingo challenge/story DOM
  for (const rawAttr of params.langAttrs ?? []) {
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
        reason: `lang_attr:${base}`,
      };
    }
    if (/^[a-z]{2,3}$/.test(base)) {
      return {
        unsupported: true,
        langCode: base,
        languageName: `Bahasa (${base.toUpperCase()})`,
        reason: `lang_attr:${base}`,
      };
    }
  }

  // 2. Non-Latin writing systems in challenge text, choices, wordBank, or story dialogue
  const joinedSamples = (params.samples ?? []).filter(Boolean).join(' ');
  if (joinedSamples) {
    if (/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'ko', languageName: 'Bahasa Korea', reason: 'script:hangul' };
    }
    if (/[\u3040-\u309F\u30A0-\u30FF]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'ja', languageName: 'Bahasa Jepang', reason: 'script:kana' };
    }
    if (/[\u4E00-\u9FFF]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'zh', languageName: 'Bahasa Mandarin / Jepang', reason: 'script:cjk' };
    }
    if (/[\u0400-\u04FF]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'ru', languageName: 'Bahasa Rusia / Sirilik', reason: 'script:cyrillic' };
    }
    if (/[\u0600-\u06FF]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'ar', languageName: 'Bahasa Arab', reason: 'script:arabic' };
    }
    if (/[\u0900-\u097F]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'hi', languageName: 'Bahasa Hindi', reason: 'script:devanagari' };
    }
    if (/[\u0E00-\u0E7F]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'th', languageName: 'Bahasa Thailand', reason: 'script:thai' };
    }
    if (/[\u0370-\u03FF]/.test(joinedSamples)) {
      return { unsupported: true, langCode: 'el', languageName: 'Bahasa Yunani', reason: 'script:greek' };
    }
    if (/[\u0590-\u05FF]/.test(joinedSamples)) {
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

  // 3. Explicit Duolingo challenge header asking to write/translate into a non-EN/IT target language
  const instruction = String(params.instruction || '').trim();
  if (instruction) {
    const headerMatch = instruction.match(
      /\b(?:write|translate|type|speak|say|traduci|scrivi|tulis|terjemahkan|escribe|écris|schreibe)\b[^"'“”]{0,36}\b(?:in|into|to|ke|dalam(?:\s+bahasa)?|en|auf)\s+([a-z]+)\b/i
    );
    if (headerMatch && headerMatch[1]) {
      const targetKey = headerMatch[1].toLowerCase();
      const mapped = INSTRUCTION_TARGET_LANG_MAP[targetKey];
      if (mapped) {
        return {
          unsupported: true,
          langCode: mapped.code,
          languageName: mapped.name,
          reason: `instruction:${mapped.code}`,
        };
      }
    }
  }

  // 4. Story URL pair hint (e.g. /stories/en-es-... or /stories/es-en-...)
  const pathname = String(params.pathname || '').trim().toLowerCase();
  if (pathname) {
    const storyPair = pathname.match(/\/stories\/([a-z]{2})-([a-z]{2})-/);
    if (storyPair) {
      const pair = [storyPair[1], storyPair[2]];
      const foreign = pair.find((c) => c !== 'en' && c !== 'it');
      if (foreign) {
        return {
          unsupported: true,
          langCode: foreign,
          languageName: UNSUPPORTED_LANG_NAMES[foreign] || `Bahasa (${foreign.toUpperCase()})`,
          reason: `story_url:${foreign}`,
        };
      }
    }
  }

  return { unsupported: false };
}

export function stripGluedWordBankSlotFromPrompt(
  promptText: string,
  wordBank: string[]
): string {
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

  function canDecomposeIntoTiles(glued: string): boolean {
    const clean = glued.toLowerCase().replace(/[^a-zà-ÿ0-9']/gi, '');
    if (clean.length < 4) return false;
    // Must use at least 2 distinct tiles covering the entire glued token
    const memo = new Map<string, boolean>();
    const dfs = (pos: number, count: number, usedMask: number): boolean => {
      if (pos === clean.length) return count >= 2;
      const key = `${pos}:${Math.min(count, 2)}:${usedMask}`;
      if (memo.has(key)) return memo.get(key)!;
      for (let i = 0; i < tileNorms.length; i++) {
        const t = tileNorms[i];
        if (clean.startsWith(t, pos)) {
          const bit = i < 30 ? 1 << i : 0;
          if (dfs(pos + t.length, count + 1, usedMask | bit)) {
            memo.set(key, true);
            return true;
          }
        }
      }
      memo.set(key, false);
      return false;
    };
    // Guard: never replace a word that equals a single tile verbatim
    if (tileNorms.includes(clean)) return false;
    return dfs(0, 0, 0);
  }

  return raw
    .replace(/[A-Za-zÀ-ÿ0-9']{4,}/g, (token) => (canDecomposeIntoTiles(token) ? '___' : token))
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function matchPairsBipartite(
  leftColumn: string[],
  rightColumn: string[],
  forwardCandidatesPerLeft: string[][],
  reverseCandidatesPerRight: string[][] = []
): SuggestedPair[] {
  const cleanLefts = leftColumn.map(cleanDuolingoChoiceText);
  const cleanRights = rightColumn.map(cleanDuolingoChoiceText);

  interface Edge {
    li: number;
    ri: number;
    score: number;
  }
  const edges: Edge[] = [];

  for (let li = 0; li < cleanLefts.length; li++) {
    const leftWord = cleanLefts[li];
    if (!leftWord) continue;
    const fwdList = forwardCandidatesPerLeft[li] ?? [];

    for (let ri = 0; ri < cleanRights.length; ri++) {
      const rightWord = cleanRights[ri];
      if (!rightWord) continue;
      let bestScore = 0;

      for (const cand of fwdList) {
        bestScore = Math.max(bestScore, scoreTranslationMatch(cand, rightWord));
      }
      const revList = reverseCandidatesPerRight[ri] ?? [];
      for (const rev of revList) {
        bestScore = Math.max(bestScore, scoreTranslationMatch(rev, leftWord));
      }
      if (bestScore === 0) {
        bestScore = cognateSimilarityScore(leftWord, rightWord);
      }

      if (bestScore > 0) {
        edges.push({ li, ri, score: bestScore });
      }
    }
  }

  edges.sort((a, b) => b.score - a.score);

  const assignedRightForLeft = new Map<number, number>();
  const usedRights = new Set<number>();

  for (const edge of edges) {
    if (assignedRightForLeft.has(edge.li) || usedRights.has(edge.ri)) continue;
    assignedRightForLeft.set(edge.li, edge.ri);
    usedRights.add(edge.ri);
  }

  // If exactly 1 left and 1 right remain unmatched, pair them by elimination
  const remainingLefts = cleanLefts
    .map((_, idx) => idx)
    .filter((idx) => cleanLefts[idx] && !assignedRightForLeft.has(idx));
  const remainingRights = cleanRights
    .map((_, idx) => idx)
    .filter((idx) => cleanRights[idx] && !usedRights.has(idx));
  if (remainingLefts.length === 1 && remainingRights.length === 1) {
    assignedRightForLeft.set(remainingLefts[0], remainingRights[0]);
    usedRights.add(remainingRights[0]);
  }

  const pairs: SuggestedPair[] = [];
  for (let li = 0; li < cleanLefts.length; li++) {
    const ri = assignedRightForLeft.get(li);
    if (ri !== undefined) {
      pairs.push({ left: cleanLefts[li], right: cleanRights[ri] });
    }
  }
  return pairs;
}

function isEnglishVerbInflectionOf(baseToken: string, tileToken: string): 'ing' | 'ed' | 's' | null {
  const base = normTokenKey(baseToken);
  const tile = normTokenKey(tileToken);
  if (base.length < 3 || tile.length < 4 || base === tile) return null;

  const baseNoE = base.endsWith('e') ? base.slice(0, -1) : base;
  const doubled = `${base}${base[base.length - 1]}`;

  if (
    tile === `${base}ing` ||
    (baseNoE.length >= 3 && tile === `${baseNoE}ing`) ||
    tile === `${doubled}ing`
  ) {
    return 'ing';
  }
  if (
    tile === `${base}ed` ||
    tile === `${base}d` ||
    (baseNoE.length >= 3 && tile === `${baseNoE}ed`) ||
    tile === `${doubled}ed` ||
    (base.endsWith('y') && tile === `${base.slice(0, -1)}ied`)
  ) {
    return 'ed';
  }
  if (tile === `${base}s` || tile === `${base}es`) {
    return 's';
  }
  return null;
}

function chooseAuxiliaryForSubject(
  prevToken: string,
  kind: 'be' | 'have'
): string[] {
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

function preprocessWordBankCandidate(
  candidateSentence: string,
  cleanTiles: string[],
  sourcePrompt: string
): string {
  const tileKeys = new Set(cleanTiles.map((t) => normTokenKey(t)));
  let working = candidateSentence.trim();

  // 1. "Secondo te, ..." -> "Do you think ..." when wordBank has Do/you/think instead of "opinion"
  const isSecondoTe =
    /\bsecondo\s+te\b/i.test(sourcePrompt) || /^in\s+your\s+opinion\b/i.test(working);
  if (
    isSecondoTe &&
    !tileKeys.has('opinion') &&
    tileKeys.has('do') &&
    tileKeys.has('you') &&
    tileKeys.has('think')
  ) {
    working = working.replace(/^in\s+your\s+opinion\s*,?\s*/i, 'Do you think ');
    // De-invert following question clause: "Do you think are the graphics modern" -> "Do you think the graphics are modern"
    working = working.replace(
      /^(Do you think)\s+(are|is|am|was|were|can|will|should)\s+((?:the|a|an|this|that|these|those|my|your|his|her|our|their)\s+[A-Za-zÀ-ÿ'-]+|[A-Za-zÀ-ÿ'-]+)\s+/i,
      '$1 $3 $2 '
    );
  }

  // 2. "Secondo me, ..." -> "I think ..." when wordBank has I/think instead of "opinion"
  const isSecondoMe =
    /\bsecondo\s+me\b/i.test(sourcePrompt) || /^in\s+my\s+opinion\b/i.test(working);
  if (
    isSecondoMe &&
    !tileKeys.has('opinion') &&
    tileKeys.has('i') &&
    tileKeys.has('think')
  ) {
    working = working.replace(/^in\s+my\s+opinion\s*,?\s*/i, 'I think ');
  }

  // 3. "Did you already complete ..." -> "Have you already completed ..." when "did" is absent and "have"/"has" is in tiles
  if (
    /^\s*did\s+(i|you|we|they|he|she|it)\b/i.test(working) &&
    !tileKeys.has('did') &&
    (tileKeys.has('have') || tileKeys.has('has'))
  ) {
    working = working.replace(/^\s*did\s+(he|she|it)\b/i, 'Has $1');
    working = working.replace(/^\s*did\s+(i|you|we|they)\b/i, 'Have $1');
  }

  // 4. "non penso" / "non credo" -> "penso di no" when "non" tile is absent and "penso"+"di"+"no" tiles exist
  if (
    /\bnon\s+(?:penso|credo)\b/i.test(working) &&
    !tileKeys.has('non') &&
    tileKeys.has('penso') &&
    tileKeys.has('di') &&
    tileKeys.has('no')
  ) {
    working = working.replace(/\bnon\s+(?:penso|credo)\b/gi, 'penso di no');
  }

  // 5. "so much" -> "a lot" when "much" tile is absent and "a"+"lot" tiles exist
  if (
    /\bso\s+much\b/i.test(working) &&
    !tileKeys.has('much') &&
    tileKeys.has('a') &&
    tileKeys.has('lot')
  ) {
    working = working.replace(/\bso\s+much\b/gi, 'a lot');
  }

  // 6. "As to ... to ..." -> "As for ... to ..." when "for" tile exists and "to" occurs fewer times in tiles than in sentence
  if (/\bas\s+to\b/i.test(working) && tileKeys.has('for')) {
    const toTileCount = cleanTiles.filter((t) => normTokenKey(t) === 'to').length;
    const toInSentence = (working.match(/\bto\b/gi) || []).length;
    if (toInSentence > toTileCount) {
      working = working.replace(/\bas\s+to\b/i, (m) => (m[0] === 'A' ? 'As for' : 'as for'));
    }
  }

  // 7. Italian collective noun "famiglia" requires definite article "la" before singular possessive ("con la tua famiglia")
  if (
    /\b(con|per|a|da|di|in)\s+(mia|tua|sua|nostra|vostra|loro)\s+famiglia\b/i.test(working) &&
    tileKeys.has('la')
  ) {
    working = working.replace(
      /\b(con|per|a|da|di|in)\s+(mia|tua|sua|nostra|vostra|loro)\s+famiglia\b/gi,
      '$1 la $2 famiglia'
    );
  }

  return working;
}

export function alignWordBankToTiles(
  candidateSentence: string,
  wordBank: string[],
  sourcePrompt = '',
  reverseTranslationsPerTile: string[][] = []
): { wordOrder: string[]; fullyMatched: boolean } {
  const cleanTiles = wordBank.map((t) => String(t || '').trim()).filter(Boolean);
  if (cleanTiles.length === 0) {
    return { wordOrder: [], fullyMatched: false };
  }

  const preparedSentence = preprocessWordBankCandidate(
    candidateSentence,
    cleanTiles,
    sourcePrompt
  );

  const rawTokens = preparedSentence
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return { wordOrder: [], fullyMatched: false };
  }

  const usedIndices = new Set<number>();
  const slots: Array<{ tileIdx: number | null; origToken: string; inflectedAs?: 'ing' | 'ed' | 's' }> = [];

  const findBestCaseTileIndex = (targetTok: string, tokenPos: number): number => {
    const matches: number[] = [];
    for (let idx = 0; idx < cleanTiles.length; idx++) {
      if (!usedIndices.has(idx) && isLooseMatch(cleanTiles[idx], targetTok)) {
        matches.push(idx);
      }
    }
    if (matches.length <= 1) return matches.length === 1 ? matches[0] : -1;
    // 1. Prefer exact case match when available (unless start-of-sentence needs capitalization and target was lowercase)
    if (tokenPos === 0) {
      const capIdx = matches.find((idx) => /^[A-ZÀ-ÖØ-Þ]/.test(cleanTiles[idx]));
      if (capIdx !== undefined) return capIdx;
    } else {
      const exactIdx = matches.find((idx) => cleanTiles[idx].trim() === targetTok.trim());
      if (exactIdx !== undefined) return exactIdx;
      const expectsUpper = targetTok === 'I' || /^[A-ZÀ-ÖØ-Þ]/.test(targetTok);
      if (!expectsUpper) {
        const lowerIdx = matches.find((idx) => /^[a-zà-öø-ÿ]/.test(cleanTiles[idx]));
        if (lowerIdx !== undefined) return lowerIdx;
      }
    }
    return matches[0];
  };

  for (let t = 0; t < rawTokens.length; t++) {
    const tok = rawTokens[t];
    // 1. Direct tile match (capitalization-aware)
    let matchedIdx = findBestCaseTileIndex(tok, t);
    let inflectedAs: 'ing' | 'ed' | 's' | undefined;

    // 2. Merged elision tile (e.g. "Una" + "idea" or "Un" + "idea" -> tile "Un'idea")
    if (matchedIdx === -1 && t + 1 < rawTokens.length) {
      const merged = `${tok}'${rawTokens[t + 1]}`;
      matchedIdx = findBestCaseTileIndex(merged, t);
      if (matchedIdx !== -1) {
        usedIndices.add(matchedIdx);
        slots.push({ tileIdx: matchedIdx, origToken: `${tok} ${rawTokens[t + 1]}` });
        t += 1;
        continue;
      }
    }

    // 3. Elided tile containing current noun when preceding article was skipped (e.g. "Una" + ... + "idea" -> "Un'idea")
    if (matchedIdx === -1) {
      const normTok = normTokenKey(tok);
      if (normTok.length >= 3) {
        matchedIdx = cleanTiles.findIndex((tile, idx) => {
          if (usedIndices.has(idx)) return false;
          const parts = splitWordTokens(tile).map(normTokenKey);
          return parts.length === 2 && parts[0].endsWith("'") && parts[1] === normTok;
        });
      }
    }

    // 4. English verb inflection match (e.g. "develop" -> "developing" / "developed" / "develops")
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

    // 4.5. Curated high-confidence EN/IT word-bank synonym match (e.g. "interpreter"/"artist" -> tile "performer")
    if (matchedIdx === -1) {
      const WB_SYNONYMS: Record<string, string[]> = {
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
        for (const syn of syns) {
          matchedIdx = findBestCaseTileIndex(syn, t);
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

  // Insert matching auxiliary ("are"/"is"/"am") before an inflected "-ing" verb when unused in wordBank
  // e.g. "They develop new devices" + tiles ["They","are","developing","new","devices"] -> "They are developing new devices"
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

  // Insert matching "has"/"have" before a past participle when sourcePrompt uses Italian passato prossimo
  // e.g. "Ha sviluppato un nuovo tipo di computer." + candidate "He developed..." + tiles ["He","has","developed",...]
  const promptHasPassatoProssimo =
    /\b(ho|hai|ha|abbiamo|avete|hanno)\s+(?:gi[aà]\s+)?[a-zà-ÿ]{3,}(to|ta|ti|te|so|sa|si|se|tto|sto|nto)\b/i.test(
      sourcePrompt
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

  // Preserve definite article "the" when Italian sourcePrompt starts with definite article (il/lo/la/i/gli/le/l')
  // and candidate omitted it while "the" is an unused tile in wordBank (e.g. "i dati di registrazione" -> "the registration data")
  const promptStartsWithItDefinite = /^\s*(il|lo|la|i|gli|le|l')\b/i.test(sourcePrompt);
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

  // Preserve indefinite article "a"/"an" when Italian sourcePrompt starts with un/una/un'/uno
  // and candidate omitted it while "a"/"an" is an unused tile in wordBank (e.g. "un'agenzia di viaggi" -> "a travel agency")
  const promptStartsWithItIndefinite = /^\s*(un'|un|una|uno)\b/i.test(sourcePrompt);
  if (promptStartsWithItIndefinite && slots.length > 0 && slots[0].tileIdx !== null) {
    const firstNorm = normTokenKey(cleanTiles[slots[0].tileIdx]);
    if (!['the', 'a', 'an', 'one', 'my', 'your', 'his', 'her', 'our', 'their', 'this', 'that'].includes(firstNorm)) {
      const preferredIndef = /^[aeiou]/i.test(firstNorm) ? ['an', 'a'] : ['a', 'an'];
      for (const art of preferredIndef) {
        const artIdx = findBestCaseTileIndex(art, 0);
        if (artIdx !== -1) {
          usedIndices.add(artIdx);
          slots.unshift({ tileIdx: artIdx, origToken: cleanTiles[artIdx] });
          break;
        }
      }
    }
  }

  // If an elided article+noun tile ("Un'idea") matched later after an unmatched standalone article ("Una")
  // separated by a pre-nominal adjective ("Una vecchia idea"), move "Un'idea" to the article's slot so
  // the final Italian order becomes "Un'idea passata" instead of "passata Un'idea".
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
      const [elidedSlot] = slots.splice(elidedSlotIdx, 1);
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

  // Try to fill any remaining unmatched slots using reverse translations of unused tiles against sourcePrompt
  const promptTokens = extractContentTokens(sourcePrompt);
  const usedPromptTokens = new Set<string>();
  for (const idx of usedIndices) {
    const revList = reverseTranslationsPerTile[idx] ?? [];
    for (const rev of revList) {
      for (const pt of extractContentTokens(rev)) {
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
      const revList = reverseTranslationsPerTile[idx] ?? [];
      for (const rev of revList) {
        for (const mp of missingPromptWords) {
          const s = scoreTranslationMatch(rev, mp);
          if (s > bestScore) {
            bestScore = s;
            bestTile = idx;
          }
        }
        // Also check direct semantic match against full sourcePrompt tokens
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

  const wordOrder = filteredSlots
    .filter((s): s is { tileIdx: number; origToken: string } => s.tileIdx !== null)
    .map((s) => cleanTiles[s.tileIdx]);
  const fullyMatched =
    wordOrder.length > 0 && filteredSlots.every((s) => s.tileIdx !== null);

  return { wordOrder, fullyMatched };
}

interface LookupAllResult {
  answer: string;
  alternatives: string[];
  allAnswers: string[];
  grammarNote: string;
  tier: 'custom' | 'learned' | 'exact';
}

function collectMatchesInList(
  prompt: string,
  direction: CourseDirection,
  list: LexiconEntry[]
): Array<{ answers: string[]; grammarNote: string }> {
  const norm = normalizeText(prompt);
  if (!norm) return [];
  const hits: Array<{ answers: string[]; grammarNote: string }> = [];

  for (const entry of list) {
    if (direction === 'en-it') {
      const candidates = [entry.en, ...(entry.alternativesEn ?? [])];
      if (candidates.some((c) => normalizeText(c) === norm)) {
        hits.push({
          answers: [entry.it, ...(entry.alternativesIt ?? [])].filter(Boolean),
          grammarNote: entry.grammarNote,
        });
      }
    } else {
      const candidates = [entry.it, ...(entry.alternativesIt ?? [])];
      if (candidates.some((c) => normalizeText(c) === norm)) {
        hits.push({
          answers: [entry.en, ...(entry.alternativesEn ?? [])].filter(Boolean),
          grammarNote: entry.grammarNote,
        });
      }
    }
  }
  return hits;
}

function lookupLexicon(
  prompt: string,
  direction: CourseDirection,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
): LookupAllResult | null {
  const tiers: Array<{
    tier: 'custom' | 'learned' | 'exact';
    hits: Array<{ answers: string[]; grammarNote: string }>;
  }> = [
    { tier: 'custom', hits: collectMatchesInList(prompt, direction, customEntries) },
    { tier: 'learned', hits: collectMatchesInList(prompt, direction, learnedEntries) },
    { tier: 'exact', hits: collectMatchesInList(prompt, direction, BILINGUAL_LEXICON) },
  ];

  const allAnswers: string[] = [];
  const seen = new Set<string>();
  let topTier: 'custom' | 'learned' | 'exact' | null = null;
  let topNote = '';

  for (const group of tiers) {
    if (group.hits.length === 0) continue;
    if (!topTier) {
      topTier = group.tier;
      topNote = group.hits[0].grammarNote;
    }
    for (const hit of group.hits) {
      for (const ans of hit.answers) {
        const key = normalizeText(ans);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        allAnswers.push(ans);
      }
    }
  }

  if (!topTier || allAnswers.length === 0) return null;

  return {
    answer: allAnswers[0],
    alternatives: allAnswers.slice(1),
    allAnswers,
    grammarNote: topNote,
    tier: topTier,
  };
}

function lookupFillBlank(
  prompt: string,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
) {
  const norm = normalizeText(prompt);
  const customMatch = customEntries.find(
    (entry) => normalizeText(entry.en) === norm || normalizeText(entry.it) === norm
  );
  if (customMatch) {
    return {
      answer: normalizeText(customMatch.en) === norm ? customMatch.it : customMatch.en,
      grammarNote: customMatch.grammarNote,
      tier: 'custom' as const,
    };
  }

  const learnedMatch = learnedEntries.find(
    (entry) => normalizeText(entry.en) === norm || normalizeText(entry.it) === norm
  );
  if (learnedMatch) {
    return {
      answer: normalizeText(learnedMatch.en) === norm ? learnedMatch.it : learnedMatch.en,
      grammarNote: learnedMatch.grammarNote,
      tier: 'learned' as const,
    };
  }

  const match = BILINGUAL_LEXICON.find(
    (entry) =>
      (entry.category === 'Kata Kerja' || entry.category === 'Tata Bahasa') &&
      normalizeText(entry.en) === norm
  );
  if (match) {
    return {
      answer: match.it,
      grammarNote: match.grammarNote,
      tier: 'exact' as const,
    };
  }
  return null;
}

function composeWordByWord(
  prompt: string,
  direction: CourseDirection,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
): { text: string; unknownWords: string[] } {
  const glossary: Record<string, string> = {
    ...(direction === 'en-it' ? WORD_GLOSSARY_EN_TO_IT : WORD_GLOSSARY_IT_TO_EN),
  };

  // Merge single-word learned then custom entries into glossary (custom overrides learned)
  for (const entry of [...learnedEntries, ...customEntries]) {
    const src = normalizeText(direction === 'en-it' ? entry.en : entry.it);
    const dst = (direction === 'en-it' ? entry.it : entry.en).trim();
    if (src && !src.includes(' ') && dst) {
      glossary[src] = dst;
    }
  }

  const rawTokens = prompt
    .trim()
    .replace(/[’‘]/g, "'")
    .split(/\s+/)
    .filter(Boolean);

  if (rawTokens.length === 0) return { text: '', unknownWords: [] };

  const unknownWords: string[] = [];

  const translated = rawTokens.map((raw, idx) => {
    const clean = raw.replace(/[.,!?;:]/g, '').toLowerCase();
    const punct = raw.match(/[.,!?;:]+$/)?.[0] ?? '';
    const mapped = glossary[clean];
    if (!mapped) {
      unknownWords.push(clean);
    }
    const wordOut = mapped ?? clean;
    const formatted =
      idx === 0 ? wordOut.charAt(0).toUpperCase() + wordOut.slice(1) : wordOut;
    return `${formatted}${punct}`;
  });

  return { text: translated.join(' '), unknownWords };
}

function solveWordBankFromTiles(
  targetSentences: string[],
  tiles: string[]
): { wordOrder: string[]; fullyMatched: boolean } {
  let bestOrder: string[] = [];
  let bestCoverage = -1;

  for (const sentence of targetSentences) {
    const targetTokens = sentence
      .replace(/[.,!?;:]/g, '')
      .split(/\s+/)
      .filter(Boolean);
    if (targetTokens.length === 0) continue;

    const pool = [...tiles];
    const ordered: string[] = [];
    let matchedCount = 0;

    for (const token of targetTokens) {
      const exactIdx = pool.findIndex((t) => isLooseMatch(t, token));
      if (exactIdx !== -1) {
        ordered.push(pool[exactIdx]);
        pool.splice(exactIdx, 1);
        matchedCount += 1;
      }
    }

    if (matchedCount === targetTokens.length) {
      return { wordOrder: ordered, fullyMatched: true };
    }
    const coverage = matchedCount / targetTokens.length;
    if (coverage > bestCoverage) {
      bestCoverage = coverage;
      bestOrder = ordered.length > 0 ? ordered : targetTokens;
    }
  }

  return {
    wordOrder: bestOrder,
    fullyMatched: false,
  };
}

function matchChoiceLocally(
  prompt: string,
  direction: CourseDirection,
  choices: string[],
  forwardCandidates: string[],
  customEntries: LexiconEntry[],
  learnedEntries: LexiconEntry[]
): { index: number; text: string; viaReverse: boolean } | null {
  const direct = pickBestChoiceFromCandidates(forwardCandidates, choices);
  if (direct) {
    return { index: direct.index, text: direct.text, viaReverse: false };
  }

  // Reverse lookup: translate each choice back to prompt language using local/custom/learned/glossary
  const reverseDir: CourseDirection = direction === 'en-it' ? 'it-en' : 'en-it';
  const reverseGlossary =
    reverseDir === 'en-it' ? WORD_GLOSSARY_EN_TO_IT : WORD_GLOSSARY_IT_TO_EN;

  const reverseCandidatesPerChoice = choices.map((choice) => {
    const clean = cleanDuolingoChoiceText(choice);
    const revHits: string[] = [];
    const lex = lookupLexicon(clean, reverseDir, customEntries, learnedEntries);
    if (lex) {
      revHits.push(...lex.allAnswers);
    }
    const gHit = reverseGlossary[normalizeText(clean)];
    if (gHit) {
      revHits.push(gHit);
    }
    return revHits;
  });

  const revMatch = pickBestChoiceByReverseTranslations(
    prompt,
    choices,
    reverseCandidatesPerChoice
  );
  if (revMatch) {
    return { index: revMatch.index, text: revMatch.text, viaReverse: true };
  }
  return null;
}

export function solveChallenge(
  challenge: LessonChallenge,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
): SolverSuggestion {
  // 1. Listening challenge
  if (challenge.type === 'listening_text') {
    const answer = challenge.audioText ?? challenge.prompt;
    const lex =
      [...customEntries, ...learnedEntries, ...BILINGUAL_LEXICON].find(
        (e) =>
          normalizeText(e.it) === normalizeText(answer) ||
          normalizeText(e.en) === normalizeText(answer)
      ) ?? null;

    return {
      primaryAnswer: answer,
      alternatives: [],
      showCopyButton: true,
      grammarNote:
        lex?.grammarNote ??
        'Perhatikan tanda baca, apostrof, dan huruf beraksen saat mengetik transkripsi audio.',
      sourceLabel: 'Deteksi Audio Transkripsi',
      confidence: 'exact',
      needsAiFallback: false,
    };
  }

  // 2. Fill in the blank challenge
  if (challenge.type === 'fill_blank') {
    const blankMatch = lookupFillBlank(challenge.prompt, customEntries, learnedEntries);
    if (blankMatch) {
      return {
        primaryAnswer: blankMatch.answer,
        alternatives: [],
        showCopyButton: challenge.isTextInput,
        grammarNote: blankMatch.grammarNote,
        sourceLabel:
          blankMatch.tier === 'custom'
            ? 'Kamus Kustom Anda'
            : blankMatch.tier === 'learned'
            ? 'Auto-Learn (Offline)'
            : 'Aturan Tata Bahasa & Konjugasi',
        confidence: blankMatch.tier,
        needsAiFallback: false,
      };
    }
    return {
      primaryAnswer: '',
      alternatives: [],
      showCopyButton: challenge.isTextInput,
      grammarNote:
        'Pola kalimat ini belum ada di kamus lokal. Gunakan Fallback AI untuk melengkapi kata kerja/artikel secara akurat.',
      sourceLabel: 'Belum ada di kamus lokal',
      confidence: 'composed',
      needsAiFallback: true,
    };
  }

  // 3. Match pairs challenge
  if (challenge.type === 'match_pairs') {
    const lefts = challenge.leftColumn ?? [];
    const rights = challenge.rightColumn ?? [];
    const matchedPairs: SuggestedPair[] = [];
    let unresolved = false;

    for (const leftWord of lefts) {
      const lookup = lookupLexicon(leftWord, challenge.direction, customEntries, learnedEntries);
      const matchedRight =
        rights.find(
          (r) =>
            lookup &&
            lookup.allAnswers.some((ans) => isLooseMatch(r, ans))
        ) ?? null;

      if (matchedRight) {
        matchedPairs.push({ left: leftWord, right: matchedRight });
      } else if (rights[0]) {
        unresolved = true;
        matchedPairs.push({ left: leftWord, right: rights[0] });
      }
    }

    return {
      primaryAnswer: matchedPairs.map((p) => `${p.left} = ${p.right}`).join(' · '),
      alternatives: [],
      showCopyButton: false,
      matchedPairs,
      grammarNote:
        'Cocokkan setiap kata dengan pasangannya pada kolom kanan berdasarkan kamus EN ↔ IT.',
      sourceLabel: 'Pencocokan Kamus EN ↔ IT',
      confidence: unresolved ? 'composed' : 'exact',
      needsAiFallback: unresolved,
    };
  }

  // 4. Lookup phrase / sentence for translate_text, word_bank, multiple_choice, unknown_or_custom
  const found = lookupLexicon(
    challenge.prompt,
    challenge.direction,
    customEntries,
    learnedEntries
  );
  const composed = found
    ? null
    : composeWordByWord(
        challenge.prompt,
        challenge.direction,
        customEntries,
        learnedEntries
      );

  const primaryAnswer = found ? found.answer : composed?.text ?? '';
  const allCandidates = found
    ? found.allAnswers
    : composed?.text
    ? [composed.text]
    : [];
  const alternatives = found?.alternatives ?? [];
  const grammarNote = found
    ? found.grammarNote
    : composed && composed.unknownWords.length > 0
    ? `Kalimat belum ada di kamus frasa (kata belum dikenal: ${composed.unknownWords.slice(0, 4).join(', ')}). Gunakan Fallback AI untuk terjemahan alami atau simpan ke Kamus Kustom.`
    : 'Disusun kata per kata dari glosarium lokal. Aktifkan Fallback AI untuk tata bahasa kalimat lengkap.';

  const confidence: SolverSuggestion['confidence'] = found
    ? found.tier
    : 'composed';

  if (challenge.type === 'word_bank') {
    const tiles = challenge.wordBank ?? [];
    const { wordOrder, fullyMatched } = solveWordBankFromTiles(
      allCandidates.length > 0 ? allCandidates : [primaryAnswer],
      tiles
    );
    return {
      primaryAnswer: wordOrder.join(' '),
      alternatives,
      showCopyButton: false,
      wordOrder,
      grammarNote: fullyMatched
        ? grammarNote
        : 'Sebagian kata tidak cocok dengan bank kata yang tersedia. Gunakan Fallback AI untuk menyusun ulang dari opsi layar.',
      sourceLabel:
        found && fullyMatched
          ? found.tier === 'custom'
            ? 'Kamus Kustom + Urutan Kata'
            : found.tier === 'learned'
            ? 'Auto-Learn (Offline) + Urutan Kata'
            : 'Kamus Frasa + Urutan Kata'
          : 'Susun Kata Lokal (Disarankan AI)',
      confidence: found && fullyMatched ? confidence : 'composed',
      needsAiFallback: !found || !fullyMatched,
    };
  }

  if (challenge.type === 'story_mode') {
    const choices = challenge.choices ?? [];
    const contextLines = (challenge.storyLines ?? []).flatMap((line) =>
      [line.text, line.translation].filter((s): s is string => Boolean(s && s.trim()))
    );
    const contextMatch = scoreStoryChoiceAgainstContext(
      challenge.prompt,
      choices,
      contextLines
    );
    if (contextMatch) {
      return {
        primaryAnswer: contextMatch.text,
        alternatives: [],
        showCopyButton: false,
        choiceIndex: contextMatch.index,
        grammarNote: `Cocok dengan Opsi ${contextMatch.index + 1} berdasarkan konteks dialog Story di atas.`,
        sourceLabel: 'Mode Story · Analisis Konteks',
        confidence: 'exact',
        needsAiFallback: false,
      };
    }

    return {
      primaryAnswer: '',
      alternatives: [],
      showCopyButton: false,
      choiceIndex: undefined,
      grammarNote:
        'Pertanyaan pemahaman Story memerlukan analisis konteks dialog — meminta bantuan Fallback AI...',
      sourceLabel: 'Mode Story (Disarankan AI)',
      confidence: 'composed',
      needsAiFallback: true,
    };
  }

  if (challenge.type === 'multiple_choice') {
    const choices = challenge.choices ?? [];
    const matched = matchChoiceLocally(
      challenge.prompt,
      challenge.direction,
      choices,
      allCandidates,
      customEntries,
      learnedEntries
    );
    if (matched) {
      return {
        primaryAnswer: matched.text,
        alternatives: allCandidates.filter((c) => !isLooseMatch(c, matched.text)).slice(0, 2),
        showCopyButton: false,
        choiceIndex: matched.index,
        grammarNote: matched.viaReverse
          ? `Cocok dengan Opsi ${matched.index + 1} melalui pencocokan arti balik kamus lokal.`
          : grammarNote,
        sourceLabel:
          found?.tier === 'custom'
            ? 'Kamus Kustom · Pilihan Ganda'
            : found?.tier === 'learned'
            ? 'Auto-Learn (Offline) · Pilihan Ganda'
            : 'Deteksi Pilihan Ganda',
        confidence: found ? confidence : 'exact',
        needsAiFallback: false,
      };
    }

    // Strict guardrail: never falsely pick an option when none of the choices matched!
    return {
      primaryAnswer: primaryAnswer
        ? `Arti umum: ${primaryAnswer} (tidak ada di opsi)`
        : '',
      alternatives,
      showCopyButton: false,
      choiceIndex: undefined,
      grammarNote:
        'Jawaban kamus lokal tidak persis ada di daftar pilihan. Menggunakan Fallback AI / pencocokan arti balik untuk memilih opsi yang tepat.',
      sourceLabel: 'Belum cocok dengan opsi (Disarankan AI)',
      confidence: 'composed',
      needsAiFallback: true,
    };
  }

  // translate_text & unknown_or_custom (text input!)
  return {
    primaryAnswer,
    alternatives,
    showCopyButton: true,
    grammarNote,
    sourceLabel: found
      ? found.tier === 'custom'
        ? 'Kamus Kustom Anda'
        : found.tier === 'learned'
        ? 'Auto-Learn (Offline)'
        : 'Kamus Frasa Terverifikasi'
      : 'Perkiraan Glosarium Lokal',
    confidence,
    needsAiFallback: !found,
  };
}

export function solveCustomPrompt(
  prompt: string,
  direction: CourseDirection,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
): SolverSuggestion | null {
  const trimmed = prompt.trim();
  if (!trimmed) return null;

  const syntheticChallenge: LessonChallenge = {
    id: 'custom',
    direction,
    type: 'translate_text',
    typeLabel: 'Isian Teks',
    instruction: '',
    prompt: trimmed,
    promptLang: direction === 'en-it' ? 'en' : 'it',
    targetLang: direction === 'en-it' ? 'it' : 'en',
    isTextInput: true,
    unitLabel: 'Uji Cepat',
  };

  return solveChallenge(syntheticChallenge, customEntries, learnedEntries);
}

export interface AiSolveResponse {
  primaryAnswer: string;
  alternatives: string[];
  grammarNote: string;
  wordOrder?: string[];
  choiceIndex?: number;
  blankParts?: string[];
  fullSentence?: string;
  confidenceLevel?: 'high' | 'medium' | 'low';
  rawCandidates?: string[];
}

export async function fetchAiFallbackSuggestion(
  challenge: LessonChallenge,
  signal?: AbortSignal,
  options?: { rejectedAnswers?: string[]; retryAttempt?: number }
): Promise<SolverSuggestion> {
  const blankTemplate =
    challenge.type === 'fill_blank' && /___+/.test(challenge.prompt)
      ? challenge.prompt
      : undefined;

  const storyContext =
    Array.isArray(challenge.storyLines) && challenge.storyLines.length > 0
      ? challenge.storyLines.map((l) => (l.speaker ? `${l.speaker}: ${l.text}` : l.text))
      : undefined;

  const rejectedAnswers =
    options?.rejectedAnswers && options.rejectedAnswers.length > 0
      ? options.rejectedAnswers
      : undefined;
  const retryAttempt =
    typeof options?.retryAttempt === 'number' && options.retryAttempt > 0
      ? options.retryAttempt
      : undefined;

  const res = await fetch('/api/solve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      prompt: challenge.prompt,
      direction: challenge.direction,
      challengeType: challenge.type,
      choices: challenge.choices,
      wordBank: challenge.wordBank,
      leftColumn: challenge.leftColumn,
      rightColumn: challenge.rightColumn,
      blankTemplate,
      storyContext,
      rejectedAnswers,
      retryAttempt,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string'
        ? payload.error
        : 'Fallback AI gagal memproses soal saat ini.'
    );
  }

  const data = payload as AiSolveResponse;
  return {
    primaryAnswer: data.primaryAnswer,
    alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
    showCopyButton: challenge.isTextInput,
    wordOrder:
      challenge.type === 'word_bank' && Array.isArray(data.wordOrder)
        ? data.wordOrder
        : undefined,
    choiceIndex:
      (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
      typeof data.choiceIndex === 'number'
        ? data.choiceIndex
        : undefined,
    blankParts: Array.isArray(data.blankParts) ? data.blankParts : undefined,
    fullSentence:
      typeof data.fullSentence === 'string' && data.fullSentence.trim()
        ? data.fullSentence.trim()
        : undefined,
    grammarNote:
      data.grammarNote ||
      'Diselesaikan otomatis oleh Fallback AI untuk kalimat di luar kamus lokal.',
    sourceLabel: 'Fallback AI (Gemini)',
    confidence: 'ai',
    confidenceLevel:
      data.confidenceLevel === 'high' ||
      data.confidenceLevel === 'medium' ||
      data.confidenceLevel === 'low'
        ? data.confidenceLevel
        : 'high',
    rawCandidates: Array.isArray(data.rawCandidates) ? data.rawCandidates : undefined,
    needsAiFallback: false,
  };
}

export function evaluateAnswer(
  challenge: LessonChallenge,
  userResponse: {
    text?: string;
    selectedWords?: string[];
    selectedChoiceIndex?: number | null;
    matchedPairs?: Record<string, string>;
  },
  customEntries: LexiconEntry[] = [],
  overrideSuggestion?: SolverSuggestion | null
): { isCorrect: boolean; expected: string } {
  const suggestion = overrideSuggestion ?? solveChallenge(challenge, customEntries);
  const validTargets = [suggestion.primaryAnswer, ...suggestion.alternatives].filter(Boolean);

  if (
    challenge.type === 'translate_text' ||
    challenge.type === 'fill_blank' ||
    challenge.type === 'listening_text' ||
    challenge.type === 'unknown_or_custom'
  ) {
    const input = userResponse.text ?? '';
    const isCorrect =
      input.trim().length > 0 && validTargets.some((t) => isLooseMatch(input, t));
    return { isCorrect, expected: suggestion.primaryAnswer };
  }

  if (challenge.type === 'word_bank') {
    const joined = (userResponse.selectedWords ?? []).join(' ');
    const isCorrect =
      joined.trim().length > 0 && validTargets.some((t) => isLooseMatch(joined, t));
    return { isCorrect, expected: suggestion.primaryAnswer };
  }

  if (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') {
    const isCorrect =
      userResponse.selectedChoiceIndex !== null &&
      userResponse.selectedChoiceIndex !== undefined &&
      userResponse.selectedChoiceIndex === suggestion.choiceIndex;
    return { isCorrect, expected: suggestion.primaryAnswer };
  }

  if (challenge.type === 'match_pairs') {
    const expectedPairs = suggestion.matchedPairs ?? [];
    const userPairs = userResponse.matchedPairs ?? {};
    const allMatched =
      expectedPairs.length > 0 &&
      expectedPairs.every(
        (pair) =>
          userPairs[pair.left] && isLooseMatch(userPairs[pair.left], pair.right)
      );
    return { isCorrect: allMatched, expected: suggestion.primaryAnswer };
  }

  return { isCorrect: false, expected: suggestion.primaryAnswer };
}
