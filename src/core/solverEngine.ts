import {
  BILINGUAL_LEXICON,
  CourseDirection,
  LessonChallenge,
  LexiconEntry,
  WORD_GLOSSARY_EN_TO_IT,
  WORD_GLOSSARY_IT_TO_EN,
} from './bilingualData';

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

  // Build weighted positive and negated concept maps from dialogue lines (recent lines weighted 2x)
  const posContextWeights = new Map<string, number>();
  const negContextWeights = new Map<string, number>();
  cleanContext.forEach((line, idx) => {
    const recencyWeight = idx >= cleanContext.length - 2 ? 2 : 1;
    const { positive, negated } = extractStoryFeaturesWithNegation(line);
    for (const feat of positive) {
      posContextWeights.set(feat, Math.max(posContextWeights.get(feat) ?? 0, recencyWeight));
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
    for (const feat of pos) {
      const df = featureDf.get(feat) ?? 1;
      const idfFactor = df >= 2 ? 0.35 : 1;
      const qFactor = questionFeatures.has(feat) ? 0.35 : 1;
      const conceptBoost = feat.startsWith('__') ? 1.25 : 1;

      const posW = lookupFeatureWeight(feat, posContextWeights);
      const negW = lookupFeatureWeight(feat, negContextWeights);

      if (negW > 0 && posW === 0) {
        // Dialogue explicitly negated this concept ("non si può più riparare") while choice asserts it!
        score -= negW * 1.4 * idfFactor * conceptBoost;
      } else if (posW > 0) {
        score += posW * 1.5 * idfFactor * qFactor * conceptBoost;
      }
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

export function extractMissingBlankParts(
  fullTranslation: string,
  blankTemplate: string
): BlankExtractionResult | null {
  const cleanFull = String(fullTranslation || '').trim();
  const cleanTemplate = String(blankTemplate || '').trim();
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
      matchedFixed >= Math.ceil(fixedTokens.length * 0.5)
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
    for (let i = cursor; i <= fullTokens.length - seg.length; i++) {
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

  if (allAnchored && anchors.length === blankCount + 1) {
    const parts: string[] = [];
    for (let b = 0; b < blankCount; b++) {
      const slice = fullTokens.slice(anchors[b].end, anchors[b + 1].start);
      parts.push(slice.join(' ').replace(/'\s+/g, "'").trim());
    }
    if (parts.every((p) => p.length > 0)) {
      return {
        missingParts: parts,
        copyText: parts[0],
        filledSentence: fillBlankTemplate(cleanTemplate, parts),
      };
    }
  }

  return null;
}

function cognateSimilarityScore(a: string, b: string): number {
  const na = stripAccents(normalizeText(a));
  const nb = stripAccents(normalizeText(b));
  if (na.length < 4 || nb.length < 4 || na.includes(' ') || nb.includes(' ')) {
    return 0;
  }
  let prefix = 0;
  const minLen = Math.min(na.length, nb.length);
  while (prefix < minLen && na[prefix] === nb[prefix]) {
    prefix += 1;
  }
  const maxLen = Math.max(na.length, nb.length);
  if (prefix >= 4 && prefix / maxLen >= 0.5) {
    return Math.round(35 + (prefix / maxLen) * 20);
  }
  return 0;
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

  const rawTokens = candidateSentence
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return { wordOrder: [], fullyMatched: false };
  }

  const usedIndices = new Set<number>();
  const slots: Array<{ tileIdx: number | null; origToken: string }> = [];

  for (let t = 0; t < rawTokens.length; t++) {
    const tok = rawTokens[t];
    // 1. Direct tile match
    let matchedIdx = cleanTiles.findIndex(
      (tile, idx) => !usedIndices.has(idx) && isLooseMatch(tile, tok)
    );

    // 2. Merged elision tile (e.g. "Una" + "idea" or "Un" + "idea" -> tile "Un'idea")
    if (matchedIdx === -1 && t + 1 < rawTokens.length) {
      const merged = `${tok}'${rawTokens[t + 1]}`;
      matchedIdx = cleanTiles.findIndex(
        (tile, idx) => !usedIndices.has(idx) && isLooseMatch(tile, merged)
      );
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

    if (matchedIdx !== -1) {
      usedIndices.add(matchedIdx);
      slots.push({ tileIdx: matchedIdx, origToken: tok });
    } else {
      slots.push({ tileIdx: null, origToken: tok });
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
