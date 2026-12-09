import {
  BILINGUAL_LEXICON,
  CourseDirection,
  LexiconEntry,
  WORD_GLOSSARY_EN_TO_IT,
  WORD_GLOSSARY_IT_TO_EN,
} from './bilingualData';

export interface DirectionDetectionInput {
  prompt: string;
  instruction?: string;
  promptLangAttr?: string;
  inputLangAttr?: string;
  choicesLangAttr?: string;
  wordBankLangAttr?: string;
  choices?: string[];
  wordBank?: string[];
  customEntries?: LexiconEntry[];
  learnedEntries?: LexiconEntry[];
  fallbackDirection?: CourseDirection;
}

export interface DirectionDetectionResult {
  direction: CourseDirection;
  reason: 'lang-attr' | 'instruction' | 'dictionary' | 'heuristic' | 'choices' | 'fallback';
  confidence: 'high' | 'medium' | 'low';
}

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'am', 'was', 'were', 'be', 'been',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should', 'could', 'can',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
  'my', 'your', 'his', 'our', 'their', 'this', 'that', 'these', 'those',
  'and', 'or', 'but', 'with', 'without', 'for', 'from', 'to', 'of', 'at', 'on', 'in', 'into', 'about', 'near', 'before', 'after',
  'what', 'where', 'when', 'who', 'why', 'how', 'which',
  'not', 'yes', 'no', 'please', 'thank', 'thanks', 'sorry', 'excuse',
  'good', 'morning', 'evening', 'night', 'very', 'much', 'many', 'some', 'any',
  'like', 'want', 'need', 'know', 'think', 'go', 'going', 'went', 'come', 'eat', 'drink', 'speak', 'read', 'write', 'work', 'study', 'live', 'visit', 'visited',
  'water', 'apple', 'bread', 'coffee', 'milk', 'book', 'boy', 'girl', 'man', 'woman', 'train', 'station', 'tomorrow', 'today', 'yesterday', 'dinner', 'quiet', 'river',
]);

const IT_STOPWORDS = new Set([
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una',
  'sono', 'sei', 'e', 'è', 'siamo', 'siete', 'ero', 'era', 'erano',
  'ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno',
  'io', 'tu', 'lui', 'lei', 'noi', 'voi', 'loro', 'mi', 'ti', 'ci', 'vi', 'si',
  'mio', 'mia', 'miei', 'mie', 'tuo', 'tua', 'suo', 'sua', 'nostro', 'nostra', 'vostro',
  'questo', 'questa', 'questi', 'queste', 'quello', 'quella',
  'o', 'ma', 'con', 'senza', 'per', 'da', 'di', 'del', 'della', 'dello', 'dei', 'degli', 'delle',
  'al', 'alla', 'allo', 'ai', 'agli', 'alle', 'nel', 'nella', 'nello', 'nei', 'negli', 'nelle',
  'sul', 'sulla', 'sullo', 'su', 'tra', 'fra', 'vicino', 'prima', 'dopo',
  'che', 'chi', 'dove', 'quando', 'come', 'perche', 'perché', 'quale', 'quanti', 'quanto',
  'non', 'si', 'sì', 'grazie', 'prego', 'scusi', 'scusa', 'buongiorno', 'buonasera', 'buonanotte', 'ciao', 'arrivederci', 'molto', 'tutto', 'tutti',
  'vorrei', 'voglio', 'posso', 'devo', 'mangio', 'mangiamo', 'bevo', 'beviamo', 'parlo', 'parla', 'legge', 'leggo', 'scrivo', 'lavoro', 'studio', 'studia', 'vivo', 'parte',
  'acqua', 'mela', 'pane', 'caffe', 'caffè', 'latte', 'libro', 'ragazzo', 'ragazza', 'uomo', 'donna', 'stazione', 'treno', 'domani', 'oggi', 'ieri', 'cena', 'fiume', 'fresco', 'italiano', 'inglese',
]);

function normalizeKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, '')
    .replace(/\s+/g, ' ');
}

function normalizeLangTag(tag?: string): 'en' | 'it' | null {
  if (!tag) return null;
  const clean = tag.trim().toLowerCase();
  if (clean === 'it' || clean.startsWith('it-')) return 'it';
  if (clean === 'en' || clean.startsWith('en-')) return 'en';
  return null;
}

export function scoreTextLanguage(text: string): { en: number; it: number } {
  const raw = text.trim();
  if (!raw) return { en: 0, it: 0 };

  let en = 0;
  let it = 0;
  const lower = raw.toLowerCase().replace(/[’‘`]/g, "'");

  // 1. Italian diacritic vowels (strong Italian signal)
  const italianAccents = lower.match(/[àèéìòù]/g);
  if (italianAccents) {
    it += italianAccents.length * 3;
  }

  // 2. Italian elisions / apostrophe articles
  const italianElisions = lower.match(
    /\b(?:l|un|dell|all|nell|sull|d|c|dov|anch|quest)'[a-zàèéìòù]/g
  );
  if (italianElisions) {
    it += italianElisions.length * 3;
  }

  // 3. English contractions
  const englishContractions = lower.match(
    /\b(?:don't|doesn't|didn't|isn't|aren't|wasn't|weren't|can't|won't|wouldn't|shouldn't|couldn't|i'm|i've|i'll|i'd|you're|you've|you'll|we're|they're|he's|she's|it's|that's|what's|where's|who's|there's|let's)\b/g
  );
  if (englishContractions) {
    en += englishContractions.length * 3;
  }

  // 4. Token-level stopword, glossary, and orthographic scoring
  const tokens = lower
    .replace(/[^a-zàèéìòù'\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    const clean = token.replace(/^'+|'+$/g, '');
    if (!clean) continue;

    // Skip single-letter ambiguous 'a'/'i'/'e'/'o' unless strong context
    const isEnStop = clean.length > 1 && EN_STOPWORDS.has(clean);
    const isItStop = clean.length > 1 && IT_STOPWORDS.has(clean);

    if (isEnStop && !isItStop) en += 2.2;
    else if (isItStop && !isEnStop) it += 2.2;
    else if (clean === 'i' || clean === 'a') en += 0.6;
    else if (clean === 'è') it += 3;
    else if (clean === 'e' || clean === 'o') it += 0.6;

    const inEnGlossary = Object.prototype.hasOwnProperty.call(WORD_GLOSSARY_EN_TO_IT, clean);
    const inItGlossary = Object.prototype.hasOwnProperty.call(WORD_GLOSSARY_IT_TO_EN, clean);
    if (inEnGlossary && !inItGlossary) en += 1.6;
    else if (inItGlossary && !inEnGlossary) it += 1.6;

    // Morphological & orthographic cues
    if (/(?:zione|zioni|mente|iamo|iscono|ando|endo|cchi|gli|gn)/.test(clean)) {
      it += 1.3;
    }
    if (/(?:th|wh|sh|igh|ing$|tion$|ness$|ment$)/.test(clean) || /[wkyj]/.test(clean)) {
      en += 1.1;
    }
  }

  return { en, it };
}

function detectFromInstruction(instruction?: string): CourseDirection | null {
  if (!instruction) return null;
  const lower = instruction.toLowerCase();
  if (
    /\b(in italian|to italian|into italian|in italiano|ke bahasa italia|bahasa italia)\b/.test(
      lower
    )
  ) {
    return 'en-it';
  }
  if (
    /\b(in english|to english|into english|in inglese|ke bahasa inggris|bahasa inggris)\b/.test(
      lower
    )
  ) {
    return 'it-en';
  }
  return null;
}

function detectFromDictionaries(
  prompt: string,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
): CourseDirection | null {
  const norm = normalizeKey(prompt);
  if (!norm) return null;

  let matchedEn = false;
  let matchedIt = false;

  const allLists = [...customEntries, ...learnedEntries, ...BILINGUAL_LEXICON];
  for (const entry of allLists) {
    const enCandidates = [entry.en, ...(entry.alternativesEn ?? [])];
    const itCandidates = [entry.it, ...(entry.alternativesIt ?? [])];

    if (enCandidates.some((c) => normalizeKey(c) === norm)) {
      matchedEn = true;
    }
    if (itCandidates.some((c) => normalizeKey(c) === norm)) {
      matchedIt = true;
    }
    if (matchedEn && matchedIt) break;
  }

  if (matchedEn && !matchedIt) return 'en-it';
  if (matchedIt && !matchedEn) return 'it-en';
  return null;
}

export function extractQuotedPromptFromInstruction(instruction?: string): string | null {
  if (!instruction) return null;
  const raw = String(instruction).trim();
  if (!raw) return null;

  const patterns = [
    /[“"]([^”"]{1,140})[”"]/,
    /«([^»]{1,140})»/,
    /(?:^|\s)[‘']([^’']{1,140})[’'](?=[?!.,\s]|$)/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1] && m[1].trim()) {
      return m[1].trim();
    }
  }
  return null;
}

export function detectCourseDirection(
  input: DirectionDetectionInput
): DirectionDetectionResult {
  const fallback: CourseDirection = input.fallbackDirection ?? 'en-it';

  // 1. Explicit HTML lang attributes on Duolingo DOM input, choices, word bank, or prompt
  const inputLang = normalizeLangTag(input.inputLangAttr);
  if (inputLang === 'it') {
    return { direction: 'en-it', reason: 'lang-attr', confidence: 'high' };
  }
  if (inputLang === 'en') {
    return { direction: 'it-en', reason: 'lang-attr', confidence: 'high' };
  }

  const targetLang =
    normalizeLangTag(input.choicesLangAttr) || normalizeLangTag(input.wordBankLangAttr);
  if (targetLang === 'it') {
    return { direction: 'en-it', reason: 'lang-attr', confidence: 'high' };
  }
  if (targetLang === 'en') {
    return { direction: 'it-en', reason: 'lang-attr', confidence: 'high' };
  }

  const promptLang = normalizeLangTag(input.promptLangAttr);
  if (promptLang === 'it') {
    return { direction: 'it-en', reason: 'lang-attr', confidence: 'high' };
  }
  if (promptLang === 'en') {
    return { direction: 'en-it', reason: 'lang-attr', confidence: 'high' };
  }

  // 2. Explicit Duolingo instruction heading ("Write this in Italian", "Translate to English", etc.)
  const byInstruction = detectFromInstruction(input.instruction);
  if (byInstruction) {
    return { direction: byInstruction, reason: 'instruction', confidence: 'high' };
  }

  // 3. Exact match in Custom, Auto-Learn, or Built-in phrasebooks
  const byDict = detectFromDictionaries(
    input.prompt,
    input.customEntries,
    input.learnedEntries
  );
  if (byDict) {
    return { direction: byDict, reason: 'dictionary', confidence: 'high' };
  }

  // 4. Lexical & orthographic language scoring on prompt
  const promptScore = scoreTextLanguage(input.prompt);
  const promptDiff = Math.abs(promptScore.en - promptScore.it);
  if (promptDiff >= 1.5) {
    return {
      direction: promptScore.it > promptScore.en ? 'it-en' : 'en-it',
      reason: 'heuristic',
      confidence: promptDiff >= 3 ? 'high' : 'medium',
    };
  }

  // 5. Choices / Word Bank scoring (target language is opposite of prompt language)
  const targetSample = [
    ...(input.choices ?? []),
    ...(input.wordBank ?? []),
  ]
    .join(' ')
    .trim();
  if (targetSample) {
    const targetScore = scoreTextLanguage(targetSample);
    const targetDiff = Math.abs(targetScore.en - targetScore.it);
    if (targetDiff >= 1.5) {
      return {
        direction: targetScore.it > targetScore.en ? 'en-it' : 'it-en',
        reason: 'choices',
        confidence: targetDiff >= 3 ? 'high' : 'medium',
      };
    }
  }

  // 6. Mild tie-break on prompt score if non-zero
  if (promptScore.it > promptScore.en) {
    return { direction: 'it-en', reason: 'heuristic', confidence: 'low' };
  }
  if (promptScore.en > promptScore.it) {
    return { direction: 'en-it', reason: 'heuristic', confidence: 'low' };
  }

  return { direction: fallback, reason: 'fallback', confidence: 'low' };
}
