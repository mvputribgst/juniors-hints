import { CourseDirection } from './bilingualData';
import { FeedbackRecord, normalizeFeedbackText } from './feedbackStore';
import {
  alignWordBankToTiles,
  detectMatchPairsDirection,
  extractMissingBlankParts,
  pickBestChoiceByReverseTranslations,
  pickBestChoiceFromCandidates,
  scoreStoryChoiceAgainstContext,
} from './solverEngine';

export interface ReplayBenchmarkCase {
  id: string;
  label: string;
  challengeType: 'word_bank' | 'match_pairs' | 'multiple_choice' | 'story_mode' | 'fill_blank';
  prompt: string;
  expectedDirection?: CourseDirection;
  rawCandidate?: string;
  wordBank?: string[];
  choices?: string[];
  choiceReverseHints?: string[][];
  leftColumn?: string[];
  rightColumn?: string[];
  storyContext?: string[];
  blankTemplate?: string;
  expectedAnswer: string;
}

export interface ReplayCaseResult {
  id: string;
  label: string;
  challengeType: ReplayBenchmarkCase['challengeType'];
  passed: boolean;
  actual: string;
  expected: string;
}

export interface ReplayBenchmarkSummary {
  total: number;
  passed: number;
  failed: number;
  accuracyPercent: number;
  results: ReplayCaseResult[];
}

/**
 * Golden Regression Replay Suite constructed from real Duolingo session logs.
 * Every fix added for a real-world failure stays locked here to prevent regressions.
 */
export const GOLDEN_REPLAY_CASES: ReplayBenchmarkCase[] = [
  {
    id: 'wb-sviluppano',
    label: 'Word Bank: present progressive auxiliary insertion (Sviluppano nuovi dispositivi.)',
    challengeType: 'word_bank',
    prompt: 'Sviluppano nuovi dispositivi.',
    rawCandidate: 'They develop new devices.',
    wordBank: ['are', 'developing', 'new', 'devices', 'They', 'very', 'computer', 'old'],
    expectedAnswer: 'They are developing new devices',
  },
  {
    id: 'wb-passato-prossimo',
    label: 'Word Bank: passato prossimo has/have insertion (Ha sviluppato un nuovo tipo di computer.)',
    challengeType: 'word_bank',
    prompt: 'Ha sviluppato un nuovo tipo di computer.',
    rawCandidate: 'He developed a new type of computer.',
    wordBank: ['a', 'He', 'has', 'developed', 'new', 'type', 'of', 'computer', 'the', 'laptop'],
    expectedAnswer: 'He has developed a new type of computer',
  },
  {
    id: 'wb-secondo-te',
    label: 'Word Bank: idiom rewrite + clause de-inversion (Secondo te, la grafica è moderna?)',
    challengeType: 'word_bank',
    prompt: 'Secondo te, la grafica è moderna?',
    rawCandidate: 'In your opinion, are the graphics modern?',
    wordBank: ['Do', 'you', 'think', 'the', 'graphics', 'are', 'modern', 'very', 'good'],
    expectedAnswer: 'Do you think the graphics are modern',
  },
  {
    id: 'wb-dati-registrazione',
    label: 'Word Bank: leading definite article "the" (i dati di registrazione)',
    challengeType: 'word_bank',
    prompt: 'i dati di registrazione',
    rawCandidate: 'registration data',
    wordBank: ['the', 'registration', 'data', 'password', 'screen'],
    expectedAnswer: 'the registration data',
  },
  {
    id: 'wb-hai-gia-completato',
    label: 'Word Bank: "the" before registration (Hai già completato la registrazione?)',
    challengeType: 'word_bank',
    prompt: 'Hai già completato la registrazione?',
    rawCandidate: 'Have you already completed the registration?',
    wordBank: ['Have', 'you', 'already', 'completed', 'the', 'registration', 'data', 'login'],
    expectedAnswer: 'Have you already completed the registration',
  },
  {
    id: 'wb-plants-grow',
    label: 'Word Bank: EN -> IT full tile sequence (Plants grow faster with light.)',
    challengeType: 'word_bank',
    prompt: 'Plants grow faster with light.',
    rawCandidate: 'Le piante crescono più velocemente con la luce.',
    wordBank: ['luce', 'più', 'con', 'piante', 'la', 'sceglie', 'velocemente', 'crescono', 'per favore', 'inviate', 'Le'],
    expectedAnswer: 'Le piante crescono più velocemente con la luce',
  },
  {
    id: 'mp-graphic-contest-dir',
    label: 'Match Pairs: EN left vs IT right direction detection',
    challengeType: 'match_pairs',
    prompt: 'Cocokkan pasangan kata',
    leftColumn: ['graphic', 'contest', 'expense', 'exterior', 'global'],
    rightColumn: ['esterno', 'mondiale', 'concorso', 'spesa', 'grafica'],
    expectedDirection: 'en-it',
    expectedAnswer: 'en-it',
  },
  {
    id: 'mc-astonished',
    label: 'Multiple Choice: reverse translation + cognate match (astonished -> stupefatto)',
    challengeType: 'multiple_choice',
    prompt: 'astonished',
    rawCandidate: 'stupito',
    choices: ['stupefatto', 'arrabbiato', 'stanco'],
    choiceReverseHints: [
      ['astonished', 'amazed'],
      ['angry'],
      ['tired'],
    ],
    expectedAnswer: 'stupefatto',
  },
  {
    id: 'story-bea-tablet',
    label: 'Story Mode: final-line tablet -> usare un suo oggetto (Bea & Junior)',
    challengeType: 'story_mode',
    prompt: 'Da Bea, Junior voleva soltanto',
    choices: ['fare un video con lei', 'leggere un piano lungo', 'usare un suo oggetto'],
    storyContext: [
      'Bea: Ho già preparato un piano di quaranta pagine!',
      'Junior: Quaranta? Io pensavo solo di usare il tuo tablet.',
    ],
    expectedAnswer: 'usare un suo oggetto',
  },
  {
    id: 'story-junior-lin-bici',
    label: 'Story Mode: negation + bilingual synonym (Junior chiede a Lin di)',
    challengeType: 'story_mode',
    prompt: 'Junior chiede a Lin di',
    choices: ['comprargli una bici nuova', 'parlare con suo padre', 'aggiustare la sua bici'],
    storyContext: [
      'Lin, ho un lavoro per te. Sono cresciuto. Guarda, le ginocchia toccano il manubrio.',
      'Wow. Sembri un ragno su un triciclo.',
      'Esatto. Quindi tu, da esperta, dici a papà che questa bici non si può più riparare.',
    ],
    expectedAnswer: 'parlare con suo padre',
  },
  {
    id: 'fb-smart-copy',
    label: 'Fill Blank: extract only missing word from full sentence',
    challengeType: 'fill_blank',
    prompt: 'Io bevo l\'acqua',
    blankTemplate: 'Io ___ l\'acqua',
    rawCandidate: 'Io bevo l\'acqua',
    expectedAnswer: 'bevo',
  },
];

export function buildReplayCasesFromFeedbackLogs(
  logs: FeedbackRecord[]
): ReplayBenchmarkCase[] {
  const out: ReplayBenchmarkCase[] = [];
  const seen = new Set<string>();

  for (const log of logs) {
    const truth = (log.duolingoOfficialAnswer || log.userCorrectAnswer || '').trim();
    if (!truth || !log.promptText) continue;

    if (
      log.challengeType !== 'word_bank' &&
      log.challengeType !== 'story_mode' &&
      log.challengeType !== 'fill_blank'
    ) {
      continue;
    }

    const key = `${log.challengeType}|${normalizeFeedbackText(log.promptText)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (log.challengeType === 'word_bank' && Array.isArray(log.wordBank) && log.wordBank.length > 0) {
      out.push({
        id: `log-${log.id}`,
        label: `Log Replay (word_bank): ${log.promptText.slice(0, 60)}`,
        challengeType: 'word_bank',
        prompt: log.promptText,
        rawCandidate: (log.rawCandidates && log.rawCandidates[0]) || truth,
        wordBank: log.wordBank,
        expectedAnswer: truth,
      });
    } else if (
      log.challengeType === 'story_mode' &&
      Array.isArray(log.choices) &&
      log.choices.length > 0 &&
      Array.isArray(log.storyContext) &&
      log.storyContext.length > 0
    ) {
      out.push({
        id: `log-${log.id}`,
        label: `Log Replay (story_mode): ${log.promptText.slice(0, 60)}`,
        challengeType: 'story_mode',
        prompt: log.promptText,
        choices: log.choices,
        storyContext: log.storyContext,
        expectedAnswer: truth,
      });
    } else if (log.challengeType === 'fill_blank' && log.blankTemplate) {
      out.push({
        id: `log-${log.id}`,
        label: `Log Replay (fill_blank): ${log.promptText.slice(0, 60)}`,
        challengeType: 'fill_blank',
        prompt: log.promptText,
        blankTemplate: log.blankTemplate,
        rawCandidate: (log.rawCandidates && log.rawCandidates[0]) || truth,
        expectedAnswer: truth,
      });
    }
  }

  return out;
}

export function runReplayBenchmark(
  cases: ReplayBenchmarkCase[] = GOLDEN_REPLAY_CASES
): ReplayBenchmarkSummary {
  const results: ReplayCaseResult[] = cases.map((tc) => {
    let actual = '';

    if (tc.challengeType === 'word_bank' && tc.wordBank && tc.rawCandidate) {
      const aligned = alignWordBankToTiles(tc.rawCandidate, tc.wordBank, tc.prompt);
      actual = aligned.wordOrder.join(' ');
    } else if (tc.challengeType === 'match_pairs' && tc.leftColumn && tc.rightColumn) {
      actual = detectMatchPairsDirection(tc.leftColumn, tc.rightColumn) ?? 'unknown';
    } else if (tc.challengeType === 'multiple_choice' && tc.choices) {
      const direct = tc.rawCandidate
        ? pickBestChoiceFromCandidates([tc.rawCandidate], tc.choices)
        : null;
      if (direct) {
        actual = direct.text;
      } else if (tc.choiceReverseHints) {
        const rev = pickBestChoiceByReverseTranslations(
          tc.prompt,
          tc.choices,
          tc.choiceReverseHints
        );
        actual = rev ? rev.text : '';
      }
    } else if (tc.challengeType === 'story_mode' && tc.choices && tc.storyContext) {
      const picked = scoreStoryChoiceAgainstContext(tc.prompt, tc.choices, tc.storyContext);
      actual = picked ? picked.text : '';
    } else if (tc.challengeType === 'fill_blank' && tc.blankTemplate && tc.rawCandidate) {
      const extracted = extractMissingBlankParts(tc.rawCandidate, tc.blankTemplate);
      actual = extracted ? extracted.copyText : '';
    }

    const passed =
      normalizeFeedbackText(actual) === normalizeFeedbackText(tc.expectedAnswer);

    return {
      id: tc.id,
      label: tc.label,
      challengeType: tc.challengeType,
      passed,
      actual,
      expected: tc.expectedAnswer,
    };
  });

  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const failed = total - passed;
  const accuracyPercent = total > 0 ? Math.round((passed / total) * 100) : 100;

  return { total, passed, failed, accuracyPercent, results };
}
