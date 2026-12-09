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

function lookupInList(
  prompt: string,
  direction: CourseDirection,
  list: LexiconEntry[]
) {
  const norm = normalizeText(prompt);

  for (const entry of list) {
    if (direction === 'en-it') {
      const candidates = [entry.en, ...(entry.alternativesEn ?? [])];
      if (candidates.some((c) => normalizeText(c) === norm)) {
        return {
          answer: entry.it,
          alternatives: entry.alternativesIt ?? [],
          grammarNote: entry.grammarNote,
          isCustom: Boolean(entry.isCustom),
        };
      }
    } else {
      const candidates = [entry.it, ...(entry.alternativesIt ?? [])];
      if (candidates.some((c) => normalizeText(c) === norm)) {
        return {
          answer: entry.en,
          alternatives: entry.alternativesEn ?? [],
          grammarNote: entry.grammarNote,
          isCustom: Boolean(entry.isCustom),
        };
      }
    }
  }

  return null;
}

function lookupLexicon(
  prompt: string,
  direction: CourseDirection,
  customEntries: LexiconEntry[] = [],
  learnedEntries: LexiconEntry[] = []
) {
  // 1. Custom manual user dictionary always has top priority
  const customHit = lookupInList(prompt, direction, customEntries);
  if (customHit) {
    return { ...customHit, tier: 'custom' as const };
  }
  // 2. Permanently auto-learned entries from previous Fallback AI / online translations
  const learnedHit = lookupInList(prompt, direction, learnedEntries);
  if (learnedHit) {
    return { ...learnedHit, tier: 'learned' as const };
  }
  // 3. Built-in expanded EN <-> IT phrasebook
  const builtinHit = lookupInList(prompt, direction, BILINGUAL_LEXICON);
  if (builtinHit) {
    return { ...builtinHit, tier: 'exact' as const };
  }
  return null;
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

function solveWordBankFromTiles(targetSentence: string, tiles: string[]): string[] {
  const targetTokens = targetSentence
    .replace(/[.,!?;:]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const pool = [...tiles];
  const ordered: string[] = [];

  for (const token of targetTokens) {
    const exactIdx = pool.findIndex((t) => normalizeText(t) === normalizeText(token));
    if (exactIdx !== -1) {
      ordered.push(pool[exactIdx]);
      pool.splice(exactIdx, 1);
    }
  }

  return ordered.length > 0 ? ordered : targetTokens;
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
            (isLooseMatch(r, lookup.answer) ||
              lookup.alternatives.some((alt) => isLooseMatch(r, alt)))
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
    const wordOrder = solveWordBankFromTiles(primaryAnswer, challenge.wordBank ?? []);
    return {
      primaryAnswer: wordOrder.join(' '),
      alternatives,
      showCopyButton: false,
      wordOrder,
      grammarNote,
      sourceLabel: found
        ? found.tier === 'custom'
          ? 'Kamus Kustom + Urutan Kata'
          : found.tier === 'learned'
          ? 'Auto-Learn (Offline) + Urutan Kata'
          : 'Kamus Frasa + Urutan Kata'
        : 'Susun Kata Lokal (Disarankan AI)',
      confidence,
      needsAiFallback: !found,
    };
  }

  if (challenge.type === 'multiple_choice') {
    const choices = challenge.choices ?? [];
    const choiceIndex = choices.findIndex(
      (c) =>
        isLooseMatch(c, primaryAnswer) ||
        alternatives.some((alt) => isLooseMatch(c, alt))
    );
    const resolvedIdx = choiceIndex >= 0 ? choiceIndex : 0;
    return {
      primaryAnswer: choices[resolvedIdx] ?? primaryAnswer,
      alternatives,
      showCopyButton: false,
      choiceIndex: resolvedIdx,
      grammarNote,
      sourceLabel:
        choiceIndex >= 0
          ? found?.tier === 'learned'
            ? 'Auto-Learn (Offline) · Pilihan Ganda'
            : 'Deteksi Pilihan Ganda'
          : 'Perkiraan Lokal (Disarankan AI)',
      confidence: choiceIndex >= 0 ? confidence : 'composed',
      needsAiFallback: choiceIndex < 0,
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
