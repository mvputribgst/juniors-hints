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
    // Leading shortcut digit followed by newline (e.g. "2\ncura")
    .replace(/^[1-9]\s*\n+\s*/, '')
    // Leading shortcut digit with punctuation (e.g. "2. cura", "2) cura")
    .replace(/^[1-9]\s*[.)]\s+/, '')
    // Leading shortcut digit glued directly onto a letter (e.g. "2cura" from <span>2</span><span>cura</span>)
    .replace(/^[1-9](?=[A-Za-zÀ-ÿ])/, '')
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
}

export async function fetchAiFallbackSuggestion(
  challenge: LessonChallenge,
  signal?: AbortSignal
): Promise<SolverSuggestion> {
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
      challenge.type === 'multiple_choice' && typeof data.choiceIndex === 'number'
        ? data.choiceIndex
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

  if (challenge.type === 'multiple_choice') {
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
