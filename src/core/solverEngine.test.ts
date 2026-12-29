import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BILINGUAL_LEXICON,
  getSimulatorLessons,
  SIMULATOR_LESSONS,
  WORD_GLOSSARY_EN_TO_IT,
} from './bilingualData';
import {
  buildBackupPayload,
  createCustomLexiconEntry,
  parseAndValidateBackupJson,
  upsertLearnedEntry,
  validateCustomEntry,
} from './customDictionary';
import {
  MAX_DISLIKES_BEFORE_GIVE_UP,
  addRejectedAnswer,
  applyOfficialDuolingoVerdictToLogs,
  applyUserCorrectionToLogs,
  buildFeedbackAnalysisReport,
  classifyFailureCategory,
  createFeedbackRecord,
  evaluatePassiveDuolingoOutcome,
  getRejectedAnswersForKey,
  isAnswerRejected,
  makeDirectionAgnosticSessionKey,
  makeFeedbackChallengeKey,
  mergeDislikedAnswersMaps,
  mergeFeedbackLogs,
  pruneOldScreenshots,
  sanitizeFeedbackLogs,
} from './feedbackStore';
import {
  GOLDEN_REPLAY_CASES,
  buildReplayCasesFromFeedbackLogs,
  runReplayBenchmark,
} from './replayBenchmark';
import {
  detectCourseDirection,
  extractQuotedPromptFromInstruction,
} from './languageDetector';
import {
  MAX_SYNC_BATCH_SIZE,
  MAX_SYNC_LEARNED_BATCH_SIZE,
  classifyLearningOutcome,
  computeAutoLearnSyncSignature,
  computeLogSyncSignature,
  normalizeAutoLearnPairKey,
  sanitizeCompactAutoLearnEntry,
  sanitizeCompactLogRecord,
  validateLogUploadBatch,
} from './logSyncPayload';
import {
  alignWordBankToTiles,
  choicesLookLikePairedBlanks,
  cleanDuolingoChoiceText,
  countTemplateBlanks,
  detectMatchPairsDirection,
  detectUnsupportedCourse,
  evaluateAnswer,
  extractMissingBlankParts,
  formatMultiBlankDisplay,
  matchPairsBipartite,
  normalizeBlankTemplateEllipses,
  pickBestChoiceByReverseTranslations,
  pickBestChoiceFromCandidates,
  scoreStoryChoiceAgainstContext,
  solveChallenge,
  stripGluedWordBankSlotFromPrompt,
  solveCustomPrompt,
  splitMultiBlankAnswerParts,
} from './solverEngine';
import {
  createExtensionZipBytes,
  getExtensionSourceFiles,
  resolveDefaultAiEndpoint,
  sanitizeApiOrigin,
} from './extensionGenerator';
import {
  computeDynamicPopupPosition,
  detectThemeFromSignals,
  getNextPopupPosition,
  parseRgbLuminance,
  resolveEffectiveTheme,
  sanitizeCustomPosition,
  sanitizePopupDimension,
  sanitizePopupPosition,
  sanitizeThemeMode,
} from './popupLayout';
import { generateExtensionIconPng } from './zipBuilder';
import {
  APP_VERSION,
  bumpSemver,
  compareSemver,
  extractLatestChangelogVersion,
  parseSemver,
  promoteChangelogRelease,
} from './version';

test('expanded EN-IT lexicon and glossary cover broad daily vocabulary', () => {
  assert.ok(BILINGUAL_LEXICON.length >= 60);
  assert.ok(Object.keys(WORD_GLOSSARY_EN_TO_IT).length >= 140);
});

test('solves all 8 lesson scenarios for EN -> IT including unknown AI fallback and Story Mode', () => {
  const lessons = SIMULATOR_LESSONS['en-it'];
  assert.equal(lessons.length, 8);

  // 1. translate_text -> must show Copy button
  const translate = solveChallenge(lessons[0]);
  assert.equal(translate.primaryAnswer, 'Io bevo acqua e mangio una mela');
  assert.equal(translate.showCopyButton, true);
  assert.equal(translate.needsAiFallback, false);

  // 2. word_bank
  const wordBank = solveChallenge(lessons[1]);
  assert.deepEqual(wordBank.wordOrder, ['Il', 'ragazzo', 'legge', 'un', 'libro']);
  assert.equal(wordBank.showCopyButton, false);

  // 3. multiple_choice
  const mc = solveChallenge(lessons[2]);
  assert.equal(mc.choiceIndex, 1);
  assert.equal(mc.primaryAnswer, "Scusi, dov'è la stazione?");

  // 4. match_pairs
  const pairs = solveChallenge(lessons[3]);
  assert.equal(pairs.matchedPairs?.length, 4);
  assert.deepEqual(pairs.matchedPairs?.[0], { left: 'water', right: 'acqua' });

  // 5. fill_blank
  const fill = solveChallenge(lessons[4]);
  assert.equal(fill.primaryAnswer, 'mangiamo');
  assert.equal(fill.showCopyButton, true);

  // 6. listening_text
  const listen = solveChallenge(lessons[5]);
  assert.equal(listen.primaryAnswer, 'Buongiorno, come stai?');
  assert.equal(listen.showCopyButton, true);

  // 7. unknown_or_custom -> flagged for AI fallback when not in local/custom dictionary
  const unknown = solveChallenge(lessons[6]);
  assert.equal(unknown.showCopyButton, true);
  assert.equal(unknown.needsAiFallback, true);
  assert.equal(unknown.confidence, 'composed');

  // 8. story_mode -> solves from story dialogue context
  const story = solveChallenge(lessons[7]);
  assert.equal(story.choiceIndex, 1);
  assert.equal(story.showCopyButton, false);
  assert.equal(story.needsAiFallback, false);
});

test('solves all 8 lesson scenarios for IT -> EN accurately including Story Mode', () => {
  const lessons = SIMULATOR_LESSONS['it-en'];
  assert.equal(lessons.length, 8);

  assert.equal(solveChallenge(lessons[0]).primaryAnswer, 'She speaks Italian and English');
  assert.deepEqual(solveChallenge(lessons[1]).wordOrder, ['The', 'train', 'leaves', 'at', 'eight']);
  assert.equal(solveChallenge(lessons[2]).choiceIndex, 1);
  assert.equal(solveChallenge(lessons[3]).matchedPairs?.length, 4);
  assert.equal(solveChallenge(lessons[4]).primaryAnswer, 'studies');
  assert.equal(solveChallenge(lessons[5]).primaryAnswer, 'Good morning, how are you?');
  assert.equal(solveChallenge(lessons[6]).needsAiFallback, true);
  assert.equal(solveChallenge(lessons[7]).choiceIndex, 2);
});

test('custom user dictionary takes top priority and clears AI fallback flag', () => {
  assert.equal(validateCustomEntry({ en: '', it: 'Ciao' }).valid, false);
  assert.equal(validateCustomEntry({ en: 'Good night', it: 'Buonanotte' }).valid, true);

  const customEntry = createCustomLexiconEntry({
    en: 'Yesterday we visited a quiet museum near the river before dinner',
    it: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
  });

  const unknownLesson = SIMULATOR_LESSONS['en-it'][6];
  const solvedWithCustom = solveChallenge(unknownLesson, [customEntry]);
  assert.equal(solvedWithCustom.confidence, 'custom');
  assert.equal(solvedWithCustom.needsAiFallback, false);
  assert.equal(
    solvedWithCustom.primaryAnswer,
    'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena'
  );
});

test('evaluates user answers and solves custom prompts in both directions', () => {
  const translateLesson = SIMULATOR_LESSONS['en-it'][0];
  assert.equal(
    evaluateAnswer(translateLesson, { text: 'bevo acqua e mangio una mela' }).isCorrect,
    true
  );

  const customEntry = createCustomLexiconEntry({
    en: 'Sweet dreams',
    it: "Sogni d'oro",
  });
  const customHit = solveCustomPrompt('Sweet dreams', 'en-it', [customEntry]);
  assert.equal(customHit?.primaryAnswer, "Sogni d'oro");
  assert.equal(customHit?.confidence, 'custom');
});

test('sanitizes extension Fallback AI server origins strictly', () => {
  assert.equal(sanitizeApiOrigin('https://juniors-hints.run.app/path'), 'https://juniors-hints.run.app');
  assert.equal(sanitizeApiOrigin('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(sanitizeApiOrigin('http://insecure.example.com'), '');
  assert.equal(sanitizeApiOrigin('javascript:alert(1)'), '');
  assert.equal(
    resolveDefaultAiEndpoint('https://juniors-hints.run.app'),
    'https://juniors-hints.run.app/api/solve'
  );
  assert.equal(
    resolveDefaultAiEndpoint('https://juniors-hints.ai.studio'),
    'https://juniors-hints.ai.studio/api/solve'
  );
  assert.equal(
    resolveDefaultAiEndpoint('https://ais-dev-abc123.asia-northeast1.run.app'),
    'https://juniors-hints.ai.studio/api/solve'
  );
  assert.equal(
    resolveDefaultAiEndpoint('https://ais-pre-abc123.asia-northeast1.run.app'),
    'https://juniors-hints.ai.studio/api/solve'
  );
  assert.equal(
    resolveDefaultAiEndpoint(''),
    'https://juniors-hints.ai.studio/api/solve'
  );
});

test('Auto-Learn stores AI translations offline with deduplication and respects custom > learned priority', () => {
  const unknownLesson = SIMULATOR_LESSONS['en-it'][6];
  let learned = upsertLearnedEntry([], {
    en: unknownLesson.prompt,
    it: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
    grammarNote: 'Dipelajari otomatis dari Fallback AI.',
  });
  // Upserting the same pair again should deduplicate
  learned = upsertLearnedEntry(learned, {
    en: unknownLesson.prompt.toUpperCase(),
    it: 'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena',
  });
  assert.equal(learned.length, 1);

  const solvedFromLearned = solveChallenge(unknownLesson, [], learned);
  assert.equal(solvedFromLearned.confidence, 'learned');
  assert.equal(solvedFromLearned.needsAiFallback, false);
  assert.equal(
    solvedFromLearned.primaryAnswer,
    'Ieri abbiamo visitato un museo tranquillo vicino al fiume prima di cena'
  );

  // Custom entry still wins over Auto-Learn
  const customOverride = createCustomLexiconEntry({
    en: unknownLesson.prompt,
    it: 'Versi kustom saya',
  });
  const solvedWithBoth = solveChallenge(unknownLesson, [customOverride], learned);
  assert.equal(solvedWithBoth.confidence, 'custom');
  assert.equal(solvedWithBoth.primaryAnswer, 'Versi kustom saya');
});

test('backup payload exports and validates JSON safely while rejecting unsafe URLs and malformed input', () => {
  const custom = [createCustomLexiconEntry({ en: 'Good night', it: 'Buonanotte' })];
  const learned = upsertLearnedEntry([], { en: 'Treatment', it: 'Trattamento' });

  const payload = buildBackupPayload({
    preferences: {
      autoSuggest: true,
      showGrammar: false,
      compactMode: true,
      aiFallback: true,
      autoLearn: true,
      direction: 'it-en',
      popupPosition: 'near-challenge',
      themeMode: 'dark',
      apiEndpoint: 'https://juniors-hints.run.app/api/solve',
    },
    customEntries: custom,
    learnedEntries: learned,
  });

  const roundtrip = parseAndValidateBackupJson(JSON.stringify(payload));
  assert.equal(roundtrip.valid, true);
  assert.equal(roundtrip.preferences?.direction, 'it-en');
  assert.equal(roundtrip.preferences?.autoLearn, true);
  assert.equal(roundtrip.preferences?.popupPosition, 'near-challenge');
  assert.equal(roundtrip.preferences?.themeMode, 'dark');
  assert.equal(
    roundtrip.preferences?.apiEndpoint,
    'https://juniors-hints.run.app/api/solve'
  );
  assert.equal(roundtrip.customEntries?.length, 1);
  assert.equal(roundtrip.learnedEntries?.length, 1);
  assert.equal(roundtrip.learnedEntries?.[0].it, 'Trattamento');

  // Unsafe endpoint should be silently stripped, not accepted
  const withUnsafeUrl = parseAndValidateBackupJson(
    JSON.stringify({
      preferences: { apiEndpoint: 'javascript:alert(1)', autoLearn: false },
      customEntries: [{ en: 'Hello', it: 'Ciao', grammarNote: 'Catatan' }],
    })
  );
  assert.equal(withUnsafeUrl.valid, true);
  assert.equal(withUnsafeUrl.preferences?.apiEndpoint, undefined);
  assert.equal(withUnsafeUrl.preferences?.autoLearn, false);
  assert.equal(withUnsafeUrl.customEntries?.[0].grammarNote, 'Catatan');

  assert.equal(parseAndValidateBackupJson('not json').valid, false);
  assert.equal(parseAndValidateBackupJson('{}').valid, false);
});

test('detectCourseDirection automatically distinguishes EN -> IT vs IT -> EN across all 5 layers', () => {
  // 1. HTML lang attributes
  const byInputLang = detectCourseDirection({
    prompt: 'Pizza',
    inputLangAttr: 'it-IT',
  });
  assert.equal(byInputLang.direction, 'en-it');
  assert.equal(byInputLang.reason, 'lang-attr');

  const byPromptLang = detectCourseDirection({
    prompt: 'Pizza',
    promptLangAttr: 'it',
  });
  assert.equal(byPromptLang.direction, 'it-en');
  assert.equal(byPromptLang.reason, 'lang-attr');

  // 2. Duolingo instruction headings
  assert.equal(
    detectCourseDirection({
      prompt: 'Ciao',
      instruction: 'Write this in English',
    }).direction,
    'it-en'
  );
  assert.equal(
    detectCourseDirection({
      prompt: 'Hello',
      instruction: 'Write this in Italian',
    }).direction,
    'en-it'
  );
  assert.equal(
    detectCourseDirection({
      prompt: 'Good morning',
      instruction: 'Traduci in italiano',
    }).direction,
    'en-it'
  );

  // 3. Dictionary exact hits (custom + local)
  const custom = [createCustomLexiconEntry({ en: 'Sweet dreams', it: "Sogni d'oro" })];
  const customHit = detectCourseDirection({
    prompt: "Sogni d'oro",
    customEntries: custom,
  });
  assert.equal(customHit.direction, 'it-en');
  assert.equal(customHit.reason, 'dictionary');

  const localHit = detectCourseDirection({ prompt: 'Il pane è fresco' });
  assert.equal(localHit.direction, 'it-en');

  // 4. Unseen sentences via lexical, contraction & diacritic scoring
  assert.equal(
    detectCourseDirection({
      prompt: 'Yesterday we visited a quiet museum near the river before dinner',
    }).direction,
    'en-it'
  );
  assert.equal(
    detectCourseDirection({
      prompt: "I don't know where the train is",
    }).direction,
    'en-it'
  );
  assert.equal(
    detectCourseDirection({
      prompt: "Dov'è il ristorante più vicino?",
    }).direction,
    'it-en'
  );
  assert.equal(
    detectCourseDirection({
      prompt: 'Vorrei un caffè, per favore',
    }).direction,
    'it-en'
  );

  // 5. Choices/wordBank disambiguation when prompt is ambiguous
  assert.equal(
    detectCourseDirection({
      prompt: 'Taxi',
      choices: ['Il treno parte alle otto', 'Dove si trova la stazione?'],
    }).direction,
    'en-it'
  );
  assert.equal(
    detectCourseDirection({
      prompt: 'Taxi',
      wordBank: ['The', 'train', 'leaves', 'at', 'eight'],
    }).direction,
    'it-en'
  );

  // Alternating simulator lessons in auto mode (including Story Mode #8)
  const autoLessons = getSimulatorLessons('auto');
  assert.equal(autoLessons.length, 8);
  assert.equal(autoLessons[0].direction, 'en-it');
  assert.equal(autoLessons[1].direction, 'it-en');
  assert.equal(autoLessons[2].direction, 'en-it');
  assert.equal(autoLessons[3].direction, 'it-en');
  assert.equal(autoLessons[7].type, 'story_mode');
});

test('strict multiple-choice validation, choice badge cleaning, reverse matching, and multi-synonym Auto-Learn (treatment -> cura case)', () => {
  // 1. Clean Duolingo shortcut badges without corrupting genuine numeric answers
  assert.equal(cleanDuolingoChoiceText('1dipendente'), 'dipendente');
  assert.equal(cleanDuolingoChoiceText('2\ncura'), 'cura');
  assert.equal(cleanDuolingoChoiceText('3. ingiustamente'), 'ingiustamente');
  assert.equal(cleanDuolingoChoiceText('2) cura'), 'cura');
  assert.equal(cleanDuolingoChoiceText('20 euros'), '20 euros');
  assert.equal(cleanDuolingoChoiceText('100'), '100');

  // 2. Even if Auto-Learn already knows "treatment -> trattamento", it MUST NOT suggest "trattamento"
  // or wrongly pick option 1 when choices are ["1dipendente", "2cura", "3ingiustamente"]
  const learnedTrattamento = upsertLearnedEntry([], {
    en: 'treatment',
    it: 'trattamento',
  });
  const treatmentChallenge = {
    id: 'mc-treatment',
    direction: 'en-it' as const,
    type: 'multiple_choice' as const,
    typeLabel: 'Pilihan Ganda',
    instruction: 'Select the correct meaning',
    prompt: 'treatment',
    promptLang: 'en' as const,
    targetLang: 'it' as const,
    isTextInput: false,
    unitLabel: 'Unit · Kesehatan',
    choices: ['1dipendente', '2cura', '3ingiustamente'],
  };

  const unmatched = solveChallenge(treatmentChallenge, [], learnedTrattamento);
  assert.equal(unmatched.choiceIndex, undefined);
  assert.equal(unmatched.needsAiFallback, true);

  // 3. Reverse-translation scoring picks Opsi 2 ("cura") when forward lookup only returned "trattamento"
  assert.equal(
    pickBestChoiceFromCandidates(['trattamento'], treatmentChallenge.choices),
    null
  );
  const reverseHit = pickBestChoiceByReverseTranslations(
    'treatment',
    treatmentChallenge.choices,
    [
      ['employee', 'dependent'],
      ['care', 'cure', 'treatment'],
      ['unfairly', 'unjustly'],
    ]
  );
  assert.deepEqual(reverseHit, { index: 1, text: 'cura', score: 100 });

  // 4. Multi-synonym Auto-Learn stores BOTH "trattamento" and "cura" without overwriting
  const learnedBoth = upsertLearnedEntry(learnedTrattamento, {
    en: 'treatment',
    it: 'cura',
  });
  assert.equal(learnedBoth.length, 2);

  // Now multiple choice matches "cura" offline immediately!
  const matchedOffline = solveChallenge(treatmentChallenge, [], learnedBoth);
  assert.equal(matchedOffline.choiceIndex, 1);
  assert.equal(matchedOffline.primaryAnswer, 'cura');
  assert.equal(matchedOffline.needsAiFallback, false);
});

test('v1.6.0 real-world Duolingo fixes: fill_blank smart copy, word_bank tile alignment, match_pairs 0-9 & bipartite, and quoted picture choice (radiator)', () => {
  // 1. Fill-in-the-Blank Smart Copy ("Was last week boring?" -> "La settimana ___ è stata noiosa?" -> ONLY "scorsa")
  const shiftedBlank = extractMissingBlankParts(
    'La scorsa settimana è stata noiosa?',
    'La settimana ___ è stata noiosa?'
  );
  assert.deepEqual(shiftedBlank?.missingParts, ['scorsa']);
  assert.equal(shiftedBlank?.copyText, 'scorsa');
  assert.equal(shiftedBlank?.filledSentence, 'La settimana scorsa è stata noiosa?');

  // Multi-blank extraction
  const multiBlank = extractMissingBlankParts(
    'Io bevo acqua e mangio una mela',
    'Io ___ acqua e ___ una mela'
  );
  assert.deepEqual(multiBlank?.missingParts, ['bevo', 'mangio']);
  assert.equal(multiBlank?.filledSentence, 'Io bevo acqua e mangio una mela');

  // Elision blank extraction
  const elisionBlank = extractMissingBlankParts(
    "Scusi, dov'è la stazione?",
    'Scusi, ___ la stazione?'
  );
  assert.deepEqual(elisionBlank?.missingParts, ["dov'è"]);

  // 2. Word Bank Strict Tile Alignment ("An old idea has changed their economy.")
  const wordBankTiles = [
    "Un'idea",
    'passata',
    'ha',
    'cambiato',
    'la',
    'loro',
    'economia',
    'prosciutto',
    'in',
    'mostrare',
  ];
  const reversePerTile = [
    ['an idea'],
    ['past', 'old', 'former'],
    ['has'],
    ['changed'],
    ['the'],
    ['their'],
    ['economy'],
    ['ham'],
    ['in'],
    ['to show'],
  ];
  const aligned = alignWordBankToTiles(
    'Una vecchia idea ha cambiato la loro economia.',
    wordBankTiles,
    'An old idea has changed their economy.',
    reversePerTile
  );
  assert.equal(aligned.fullyMatched, true);
  assert.deepEqual(aligned.wordOrder, [
    "Un'idea",
    'passata',
    'ha',
    'cambiato',
    'la',
    'loro',
    'economia',
  ]);

  // 3. Match Pairs 0-9 badge cleaning + 1-to-1 bipartite matching
  assert.equal(cleanDuolingoChoiceText('1expense'), 'expense');
  assert.equal(cleanDuolingoChoiceText('0memoria'), 'memoria');
  assert.equal(cleanDuolingoChoiceText('pera\n1'), 'pera');
  assert.equal(cleanDuolingoChoiceText('termosifone\n3'), 'termosifone');

  const pairs = matchPairsBipartite(
    ['1expense', '2memory', '3currency', '4passed', '5style'],
    ['6spesa', '7valuta', '8passato', '9stile', '0memoria'],
    [
      ['spesa', 'costo'],
      ['ricordo', 'memoria'],
      ['valuta', 'moneta'],
      ['passato'],
      ['stile'],
    ],
    [
      ['expense', 'cost'],
      ['currency'],
      ['passed', 'past'],
      ['style'],
      ['memory'],
    ]
  );
  assert.deepEqual(pairs, [
    { left: 'expense', right: 'spesa' },
    { left: 'memory', right: 'memoria' },
    { left: 'currency', right: 'valuta' },
    { left: 'passed', right: 'passato' },
    { left: 'style', right: 'stile' },
  ]);

  // 4. Quoted-Header Picture Choice ("Which one of these is “radiator”?" -> prompt "radiator", direction EN->IT, match "termosifone")
  assert.equal(
    extractQuotedPromptFromInstruction('Which one of these is “radiator”?'),
    'radiator'
  );
  assert.equal(
    extractQuotedPromptFromInstruction('How do you say "treatment"?'),
    'treatment'
  );
  assert.equal(
    extractQuotedPromptFromInstruction('Quale di questi è «mela»?'),
    'mela'
  );

  const radiatorDir = detectCourseDirection({
    prompt: 'radiator',
    instruction: 'Which one of these is “radiator”?',
    choices: ['pera', 'mela', 'termosifone'],
  });
  assert.equal(radiatorDir.direction, 'en-it');

  const radiatorDirByLangAttr = detectCourseDirection({
    prompt: 'radiator',
    instruction: 'Which one of these is “radiator”?',
    choicesLangAttr: 'it',
    choices: ['spazzolino', 'cacciavite', 'termosifone'],
  });
  assert.equal(radiatorDirByLangAttr.direction, 'en-it');
  assert.equal(radiatorDirByLangAttr.reason, 'lang-attr');

  const radiatorPick = pickBestChoiceFromCandidates(
    ['radiatore', 'termosifone', 'calorifero'],
    ['pera\n1', 'mela\n2', 'termosifone\n3']
  );
  assert.deepEqual(radiatorPick, { index: 2, text: 'termosifone', score: 100 });
});

test('v1.7.1 Story Mode solver handles IDF, bilingual synonyms, and negation (Junior chiede a Lin di screenshot case)', () => {
  const storyEnIt = SIMULATOR_LESSONS['en-it'][7];
  const suggestion = solveChallenge(storyEnIt);
  assert.equal(suggestion.choiceIndex, 1);
  assert.equal(
    evaluateAnswer(storyEnIt, { selectedChoiceIndex: 1 }, [], suggestion).isCorrect,
    true
  );
  assert.equal(
    evaluateAnswer(storyEnIt, { selectedChoiceIndex: 0 }, [], suggestion).isCorrect,
    false
  );

  // Pure Yes/No true-false prompts should return null locally so AI evaluates truth accurately
  const yesNo = scoreStoryChoiceAgainstContext(
    'Lin has enough money to pay for dinner.',
    ["Yes, that's right.", "No, that's not right."],
    ['Lin: Oh no! I forgot my wallet at home!']
  );
  assert.equal(yesNo, null);

  // Comprehension with explicit dialogue cues picks the right option
  const contextual = scoreStoryChoiceAgainstContext(
    'Where did Lin leave her wallet?',
    ['At the restaurant.', 'At home.', 'On the train.'],
    ['Nonna: Dove sono i soldi?', 'Lin: I left my wallet at home!']
  );
  assert.equal(contextual?.index, 1);

  // Exact real-world Duolingo Italian Story Mode screenshot case:
  // "dici a papà che questa bici non si può più riparare" -> "parlare con suo padre" (NOT "aggiustare la sua bici"!)
  const screenshotCase = scoreStoryChoiceAgainstContext(
    'Junior chiede a Lin di',
    [
      'comprargli una bici nuova',
      'parlare con suo padre',
      'aggiustare la sua bici',
    ],
    [
      'Lin, ho un lavoro per te. Sono cresciuto. Guarda, le ginocchia toccano il manubrio.',
      'Wow. Sembri un ragno su un triciclo.',
      'Esatto. Quindi tu, da esperta, dici a papà che questa bici non si può più riparare.',
    ]
  );
  assert.ok(screenshotCase);
  assert.equal(screenshotCase.index, 1);
  assert.equal(screenshotCase.text, 'parlare con suo padre');
  assert.ok(screenshotCase.score >= 35);
});

test('feedbackStore records Like/Dislike, tracks rejected answers, builds AI-ready analysis reports, and round-trips via backup/import JSON', () => {
  const key = makeFeedbackChallengeKey('multiple_choice', 'en-it', 'treatment');
  assert.equal(key, 'multiple_choice|en-it|treatment');

  let dislikedMap = addRejectedAnswer({}, key, 'dipendente');
  dislikedMap = addRejectedAnswer(dislikedMap, key, 'DIPENDENTE.'); // normalized duplicate skipped
  dislikedMap = addRejectedAnswer(dislikedMap, key, 'ingiustamente');
  const rejected = getRejectedAnswersForKey(dislikedMap, key);
  assert.deepEqual(rejected, ['dipendente', 'ingiustamente']);
  assert.equal(isAnswerRejected('Dipendente!', rejected), true);
  assert.equal(isAnswerRejected('cura', rejected), false);

  const likeRec = createFeedbackRecord({
    vote: 'like',
    attemptNumber: 1,
    gaveUp: false,
    challengeType: 'translate_text',
    directionMode: 'auto',
    resolvedDirection: 'en-it',
    promptText: 'I drink water',
    suggestedAnswer: 'Io bevo acqua',
    rejectedAnswers: [],
    source: 'Kamus Lokal',
  });
  const dislikeRec1 = createFeedbackRecord({
    vote: 'dislike',
    attemptNumber: 1,
    gaveUp: false,
    challengeType: 'multiple_choice',
    directionMode: 'auto',
    resolvedDirection: 'en-it',
    promptText: 'treatment',
    suggestedAnswer: 'dipendente',
    rejectedAnswers: ['dipendente'],
    source: 'Kamus Lokal',
  });
  const giveUpRec = createFeedbackRecord({
    vote: 'dislike',
    attemptNumber: MAX_DISLIKES_BEFORE_GIVE_UP,
    gaveUp: true,
    challengeType: 'listen_match',
    directionMode: 'auto',
    resolvedDirection: 'en-it',
    promptText: 'to grow, center',
    suggestedAnswer: 'to grow -> cloudy',
    rejectedAnswers: ['to grow -> cloudy', 'to grow -> centro', 'to grow -> bevanda'],
    source: 'Evaluasi Ulang',
    domSnapshot: {
      urlPath: '/lesson',
      challengeTestAttr: 'challenge challenge-listenMatch',
      headerText: 'Tap the matching pairs',
      inputKinds: ['audio-tokens', 'text-tokens'],
      elementCounts: { choices: 0, textTokens: 4, audioTokens: 4, textInputs: 0, storyLines: 0 },
      sampleDataTests: ['challenge-listenMatch', 'challenge-tap-token'],
    },
  });

  const logs = mergeFeedbackLogs([likeRec], [giveUpRec, dislikeRec1]);
  assert.equal(logs.length, 3);

  const report = buildFeedbackAnalysisReport(logs, dislikedMap);
  assert.equal(report.reportType, 'feedback-analysis');
  assert.equal(report.summary.totalVotes, 3);
  assert.equal(report.summary.totalLikes, 1);
  assert.equal(report.summary.totalDislikes, 2);
  assert.equal(report.summary.totalGaveUp, 1);
  assert.equal(report.summary.likeRatePercent, 33);
  assert.equal(report.recentGaveUpCases.length, 1);
  assert.equal(report.recentGaveUpCases[0].domSnapshot?.challengeTestAttr, 'challenge challenge-listenMatch');

  // Standalone feedback-analysis JSON can be imported directly via parseAndValidateBackupJson
  const importedStandalone = parseAndValidateBackupJson(JSON.stringify(report));
  assert.equal(importedStandalone.valid, true);
  assert.equal(importedStandalone.feedbackLogs?.length, 3);
  assert.deepEqual(importedStandalone.dislikedAnswers?.[key], ['dipendente', 'ingiustamente']);

  // Merging disliked maps combines keys safely without duplicates
  const mergedMap = mergeDislikedAnswersMaps(dislikedMap, { [key]: ['dipendente', 'trattamento'] });
  assert.deepEqual(mergedMap[key], ['dipendente', 'ingiustamente', 'trattamento']);

  // Full backup payload includes feedbackLogs & dislikedAnswers
  const fullBackup = buildBackupPayload({
    preferences: {
      autoSuggest: true,
      showGrammar: true,
      compactMode: false,
      aiFallback: true,
      autoLearn: true,
      direction: 'auto',
    },
    customEntries: [],
    learnedEntries: [],
    feedbackLogs: logs,
    dislikedAnswers: dislikedMap,
  });
  assert.equal(fullBackup.version, APP_VERSION);
  const parsedFull = parseAndValidateBackupJson(JSON.stringify(fullBackup));
  assert.equal(parsedFull.valid, true);
  assert.equal(parsedFull.feedbackLogs?.length, 3);
});

test('popupLayout detects Duolingo dark/light theme accurately and computes safe dynamic popup coordinates', () => {
  // Luminance parsing (Duolingo dark #131f24 vs light #ffffff vs transparent)
  const duoDarkLum = parseRgbLuminance('rgb(19, 31, 36)');
  assert.ok(duoDarkLum !== null && duoDarkLum < 0.2);
  const duoHexDarkLum = parseRgbLuminance('#131f24');
  assert.ok(duoHexDarkLum !== null && duoHexDarkLum < 0.2);
  const lightLum = parseRgbLuminance('rgb(255, 255, 255)');
  assert.ok(lightLum !== null && lightLum > 0.95);
  assert.equal(parseRgbLuminance('rgba(0, 0, 0, 0)'), null);

  // Theme signal detection prioritizes painted opaque backgrounds over class names
  assert.equal(
    detectThemeFromSignals({
      backgroundColors: ['rgba(0, 0, 0, 0)', 'rgb(19, 31, 36)'],
      prefersDark: false,
    }),
    'dark'
  );
  assert.equal(
    detectThemeFromSignals({
      backgroundColors: ['rgb(255, 255, 255)'],
      prefersDark: true,
    }),
    'light'
  );
  assert.equal(
    detectThemeFromSignals({
      backgroundColors: ['transparent'],
      dataTheme: 'dark',
    }),
    'dark'
  );
  assert.equal(
    detectThemeFromSignals({
      backgroundColors: [],
      prefersDark: true,
    }),
    'dark'
  );

  // Resolve effective theme
  assert.equal(resolveEffectiveTheme('auto', 'dark'), 'dark');
  assert.equal(resolveEffectiveTheme('auto', 'light'), 'light');
  assert.equal(resolveEffectiveTheme('light', 'dark'), 'light');
  assert.equal(resolveEffectiveTheme('dark', 'light'), 'dark');

  // Position sanitization & cycling
  assert.equal(sanitizePopupPosition('near-challenge'), 'near-challenge');
  assert.equal(sanitizePopupPosition('invalid-pos', 'bottom-left'), 'bottom-left');
  assert.equal(sanitizeThemeMode('auto'), 'auto');
  assert.equal(sanitizeThemeMode('invalid', 'dark'), 'dark');
  assert.equal(getNextPopupPosition('near-challenge'), 'bottom-right');
  assert.equal(getNextPopupPosition('top-left'), 'near-challenge');

  // Dynamic placement: prefers right of centered Duolingo exercise when space fits
  const rightCoords = computeDynamicPopupPosition({
    anchorRect: { top: 140, left: 360, right: 960, bottom: 520, width: 600, height: 380 },
    popupWidth: 340,
    popupHeight: 240,
    viewport: { width: 1440, height: 900 },
  });
  assert.equal(rightCoords.placement, 'right');
  assert.ok(rightCoords.left >= 976);
  assert.ok(rightCoords.left + 340 <= 1440 - 16);

  // Dynamic placement: falls back to left when exercise sits close to right edge
  const leftCoords = computeDynamicPopupPosition({
    anchorRect: { top: 140, left: 480, right: 1220, bottom: 520, width: 740, height: 380 },
    popupWidth: 340,
    popupHeight: 240,
    viewport: { width: 1440, height: 900 },
  });
  assert.equal(leftCoords.placement, 'left');
  assert.ok(leftCoords.left + 340 <= 480);

  // Dynamic placement: places below when horizontal margins are too narrow but vertical room exists above footer
  const belowCoords = computeDynamicPopupPosition({
    anchorRect: { top: 80, left: 80, right: 720, bottom: 380, width: 640, height: 300 },
    popupWidth: 340,
    popupHeight: 220,
    viewport: { width: 800, height: 800 },
  });
  assert.equal(belowCoords.placement, 'below');
  assert.ok(belowCoords.top >= 396);
  assert.ok(belowCoords.top + 220 <= 800 - 96);

  // Dynamic placement: safe fallback when anchor is null
  const fallbackCoords = computeDynamicPopupPosition({
    anchorRect: null,
    popupWidth: 340,
    popupHeight: 220,
    viewport: { width: 1280, height: 720 },
  });
  assert.equal(fallbackCoords.placement, 'fallback');
  assert.ok(fallbackCoords.left >= 16);
  assert.ok(fallbackCoords.top >= 16);
});

test('generates valid v2.1.0 Manifest V3 extension with Decision Trace, Official Ground-Truth Capture, Verified-Only Auto-Learn, Confidence Gate, and Server Health Tester', async () => {
  const testOrigin = 'https://juniors-hints.run.app';
  const files = getExtensionSourceFiles(testOrigin);
  const manifestFile = files.find((f) => f.path === 'manifest.json');
  const dictionaryFile = files.find((f) => f.path === 'dictionary.js');
  const backgroundFile = files.find((f) => f.path === 'background.js');
  const contentFile = files.find((f) => f.path === 'content.js');
  const popupHtmlFile = files.find((f) => f.path === 'popup.html');
  const popupJsFile = files.find((f) => f.path === 'popup.js');
  const popupCssFile = files.find((f) => f.path === 'popup.css');
  const optionsHtmlFile = files.find((f) => f.path === 'options.html');
  const optionsJsFile = files.find((f) => f.path === 'options.js');
  assert.ok(manifestFile);
  assert.ok(dictionaryFile);
  assert.ok(backgroundFile);
  assert.ok(contentFile);
  assert.ok(popupHtmlFile);
  assert.ok(popupJsFile);
  assert.ok(popupCssFile);
  assert.ok(optionsHtmlFile);
  assert.ok(optionsJsFile);

  // Verify every generated JS file parses with valid syntax
  for (const jsFile of [dictionaryFile, backgroundFile, contentFile, popupJsFile, optionsJsFile]) {
    assert.doesNotThrow(() => new Function(jsFile.content), `Syntax error in ${jsFile.path}`);
  }

  // Execute generated dictionary.js in a sandboxed window object and verify Story, Word Bank healing, Audio Match, and Rejected Answer Filtering!
  const fakeWindow: {
    JuniorsHintsDict?: {
      isRejectedAnswer: (answer: string, rejectedList?: string[]) => boolean;
      lookup: (...args: unknown[]) => { answer: string; source: string } | null;
      matchChoiceLocally: (...args: unknown[]) => { index: number; text: string } | null;
      scoreStoryChoiceAgainstContext: (...args: unknown[]) => { index: number; text: string; score: number } | null;
      matchWordBankLocally: (...args: unknown[]) => { answer: string; note: string; fullyMatched: boolean } | null;
      translateWordListLocally: (...args: unknown[]) => { pairs: Array<{ left: string; right: string }>; matchedCount: number; allMatched: boolean };
    };
  } = {};
  new Function('window', dictionaryFile.content)(fakeWindow);
  assert.ok(fakeWindow.JuniorsHintsDict);
  const extDictScore = fakeWindow.JuniorsHintsDict.scoreStoryChoiceAgainstContext(
    'Junior chiede a Lin di',
    ['comprargli una bici nuova', 'parlare con suo padre', 'aggiustare la sua bici'],
    [
      'Lin, ho un lavoro per te. Sono cresciuto. Guarda, le ginocchia toccano il manubrio.',
      'Wow. Sembri un ragno su un triciclo.',
      'Esatto. Quindi tu, da esperta, dici a papà che questa bici non si può più riparare.',
    ]
  );
  assert.ok(extDictScore);
  assert.equal(extDictScore.index, 1);
  assert.equal(extDictScore.text, 'parlare con suo padre');
  assert.ok(extDictScore.score >= 35);

  // Rejected answer filtering in generated dictionary.js
  assert.equal(fakeWindow.JuniorsHintsDict.isRejectedAnswer('Pera!', ['pera']), true);
  assert.equal(fakeWindow.JuniorsHintsDict.isRejectedAnswer('mela', ['pera']), false);
  const mcSkipRejected = fakeWindow.JuniorsHintsDict.matchChoiceLocally(
    'treatment',
    'en-it',
    ['trattamento', 'cura', 'pera'],
    [],
    [
      { en: 'treatment', it: 'trattamento' },
      { en: 'treatment', it: 'cura' },
    ],
    ['trattamento']
  );
  assert.ok(mcSkipRejected);
  assert.equal(mcSkipRejected.text, 'cura');
  // When all local matches are rejected, returns null so extension re-evaluates via AI/online
  const mcAllRejected = fakeWindow.JuniorsHintsDict.matchChoiceLocally(
    'treatment',
    'en-it',
    ['trattamento', 'cura', 'pera'],
    [],
    [
      { en: 'treatment', it: 'trattamento' },
      { en: 'treatment', it: 'cura' },
    ],
    ['trattamento', 'cura']
  );
  assert.equal(mcAllRejected, null);

  // Word Bank Auto-Learn healing: even if an older partial entry ("Le crescono velocemente con la luce")
  // appears first in learnedEntries, matchWordBankLocally picks the complete 8-word sentence!
  const wbHealed = fakeWindow.JuniorsHintsDict.matchWordBankLocally(
    'Plants grow faster with light.',
    'en-it',
    ['luce', 'più', 'con', 'piante', 'la', 'sceglie', 'velocemente', 'crescono', 'per favore', 'inviate', 'Le'],
    [],
    [
      {
        en: 'Plants grow faster with light.',
        it: 'Le crescono velocemente con la luce',
        note: 'Disusun dari kepingan kata layar terdekat (arti umum: Le piante crescono più velocemente con la luce.).',
      },
      {
        en: 'Plants grow faster with light.',
        it: 'Le piante crescono più velocemente con la luce',
        note: 'Disusun langsung dari kepingan kata yang tersedia di layar.',
      },
    ]
  );
  assert.ok(wbHealed);
  assert.equal(wbHealed.answer, 'Le piante crescono più velocemente con la luce');

  // Audio Match (listen_match) translates each text-column word individually instead of pairing them with each other!
  const audioList = fakeWindow.JuniorsHintsDict.translateWordListLocally(
    ['to grow', 'center', 'cloudy', 'beverage'],
    'en-it',
    [{ en: 'to grow', it: 'crescere' }, { en: 'center', it: 'centro' }],
    []
  );
  assert.equal(audioList.pairs.length, 4);
  assert.deepEqual(audioList.pairs[0], { left: 'to grow', right: 'crescere' });
  assert.deepEqual(audioList.pairs[1], { left: 'center', right: 'centro' });
  assert.equal(audioList.pairs[2].left, 'cloudy');
  assert.equal(audioList.pairs[3].left, 'beverage');

  const parsed = JSON.parse(manifestFile.content);
  assert.equal(parsed.manifest_version, 3);
  assert.equal(parsed.version, APP_VERSION);
  assert.ok(Array.isArray(parsed.permissions) && parsed.permissions.includes('tabs'));
  assert.equal(parsed.name, "Junior's Hints — Study Helper for Duolingo");
  assert.equal(parsed.background?.service_worker, 'background.js');
  assert.equal(parsed.options_ui?.page, 'options.html');
  assert.equal(parsed.options_ui?.open_in_tab, true);
  assert.deepEqual(parsed.host_permissions, [
    'https://*.duolingo.com/*',
    'https://translate.googleapis.com/*',
    'https://api.mymemory.translated.net/*',
    'https://*.ai.studio/*',
    'https://*.run.app/*',
    'https://juniors-hints.run.app/*',
  ]);
  assert.deepEqual(parsed.optional_host_permissions, [
    'https://*/*',
    'http://localhost/*',
  ]);
  assert.ok(parsed.description.includes("Don't tell Duo"));
  assert.ok(parsed.description.includes('Mode Story'));
  assert.ok(parsed.description.includes('Confidence Gate'));

  assert.ok(dictionaryFile.content.includes('detectDirection'));
  assert.ok(dictionaryFile.content.includes('isRejectedAnswer'));
  assert.ok(dictionaryFile.content.includes('extractQuotedPromptFromInstruction'));
  assert.ok(dictionaryFile.content.includes('extractMissingBlankParts'));
  assert.ok(dictionaryFile.content.includes('matchChoiceLocally'));
  assert.ok(dictionaryFile.content.includes('matchWordBankLocally'));
  assert.ok(dictionaryFile.content.includes('matchPairsLocally'));
  assert.ok(dictionaryFile.content.includes('translateWordListLocally'));
  assert.ok(dictionaryFile.content.includes('scoreStoryChoiceAgainstContext'));
  assert.ok(dictionaryFile.content.includes('STORY_SYNONYM_GROUPS'));
  assert.ok(dictionaryFile.content.includes('STORY_NEGATION_WORDS'));
  assert.ok(dictionaryFile.content.includes('cleanChoiceText'));
  assert.ok(backgroundFile.content.includes('https://juniors-hints.run.app/api/solve'));
  assert.ok(backgroundFile.content.includes('https://translate.googleapis.com/translate_a/single'));
  assert.ok(backgroundFile.content.includes('isRejectedAnswer'));
  assert.ok(backgroundFile.content.includes('rejectedAnswers'));
  assert.ok(backgroundFile.content.includes('retryAttempt'));
  assert.ok(backgroundFile.content.includes('domSummary'));
  assert.ok(backgroundFile.content.includes('fetchGoogleTranslateCandidates'));
  assert.ok(backgroundFile.content.includes('fetchFilteredMyMemoryCandidates'));
  assert.ok(backgroundFile.content.includes('extractMissingBlankParts'));
  assert.ok(backgroundFile.content.includes('alignWordBankToTiles'));
  assert.ok(backgroundFile.content.includes('matchPairsBipartite'));
  assert.ok(backgroundFile.content.includes("challengeType === 'listen_match'"));
  assert.ok(backgroundFile.content.includes('scoreStoryChoiceAgainstContext'));
  assert.ok(backgroundFile.content.includes('storyHintSummary'));
  assert.ok(backgroundFile.content.includes('storyContextHint'));
  assert.ok(backgroundFile.content.includes('storyContext'));
  assert.ok(backgroundFile.content.includes("challengeType === 'story_line'"));
  assert.ok(backgroundFile.content.includes("redirect: 'manual'"));
  assert.ok(backgroundFile.content.includes('Terjemahan Daring (Arti Balik)'));
  assert.ok(backgroundFile.content.includes("message.type === 'OPEN_OPTIONS'"));
  assert.ok(backgroundFile.content.includes("message.type !== 'AI_SOLVE'"));
  assert.ok(contentFile.content.includes('juniors-hints-shadow-host'));
  assert.ok(contentFile.content.includes('MAX_DISLIKES = 3'));
  assert.ok(contentFile.content.includes('handleLikeFeedback'));
  assert.ok(contentFile.content.includes('handleDislikeFeedback'));
  assert.ok(contentFile.content.includes('captureDomDiagnosticSnapshot'));
  assert.ok(contentFile.content.includes('answer-giveup'));
  assert.ok(contentFile.content.includes('pd-like'));
  assert.ok(contentFile.content.includes('pd-dislike'));
  assert.ok(contentFile.content.includes("direction: 'auto'"));
  assert.ok(contentFile.content.includes('resolveStableWordBank'));
  assert.ok(contentFile.content.includes('wordBankSnapshot'));
  assert.ok(contentFile.content.includes('getTapTokenButtonsClassified'));
  assert.ok(contentFile.content.includes('buildListenMatchResult'));
  assert.ok(contentFile.content.includes("type: 'listen_match'"));
  assert.ok(contentFile.content.includes('choiceMatched !== false'));
  assert.ok(contentFile.content.includes('detectStoryMode'));
  assert.ok(contentFile.content.includes('findActiveStoryChoiceGroup'));
  assert.ok(contentFile.content.includes('extractStoryOptionText'));
  assert.ok(contentFile.content.includes('stripNonTextUiControls'));
  assert.ok(contentFile.content.includes('extractReadableText'));
  assert.ok(contentFile.content.includes('storyHintSummary'));
  assert.ok(contentFile.content.includes('extractStoryContextLines'));
  assert.ok(contentFile.content.includes('Mode Story · Dialog'));
  assert.ok(contentFile.content.includes('Mode Story · Pilihan'));
  assert.ok(contentFile.content.includes('extractBlankTemplate'));
  assert.ok(contentFile.content.includes('extractTapTokenText'));
  assert.ok(contentFile.content.includes('findIsolatedPromptElement'));
  assert.ok(contentFile.content.includes('choicesLangAttr'));
  assert.ok(contentFile.content.includes('pd-context'));
  assert.ok(contentFile.content.includes('answer-pairs'));
  assert.ok(contentFile.content.includes('detectDirection'));
  assert.ok(contentFile.content.includes('extractChoiceText'));
  assert.ok(contentFile.content.includes('matchChoiceLocally'));
  assert.ok(contentFile.content.includes('answer-hint'));
  assert.ok(contentFile.content.includes('aiFallback: true'));
  assert.ok(contentFile.content.includes('autoLearn: true'));
  assert.ok(contentFile.content.includes('chrome.storage.local'));
  assert.ok(contentFile.content.includes('pd-open-options'));
  assert.ok(contentFile.content.includes('aiCache'));
  assert.ok(contentFile.content.includes('detectDuolingoTheme'));
  assert.ok(contentFile.content.includes('computeNearChallengePosition'));
  assert.ok(contentFile.content.includes('findChallengeAnchorRect'));
  assert.ok(contentFile.content.includes('initHeaderDrag'));
  assert.ok(contentFile.content.includes('pd-cycle-pos'));
  assert.ok(contentFile.content.includes('data-theme="dark"'));
  assert.ok(contentFile.content.includes("popupPosition: 'bottom-right'"));
  assert.ok(contentFile.content.includes("themeMode: 'auto'"));
  assert.ok(contentFile.content.includes('#0369a1'));
  assert.ok(popupHtmlFile.content.includes('id="dir-auto"'));
  assert.ok(popupHtmlFile.content.includes('id="popup-position"'));
  assert.ok(popupHtmlFile.content.includes('id="theme-auto"'));
  assert.ok(popupHtmlFile.content.includes('id="open-options"'));
  assert.ok(popupHtmlFile.content.includes('id="toggle-autolearn"'));
  assert.ok(popupJsFile.content.includes('juniors-hints-backup.json'));
  assert.ok(popupJsFile.content.includes('openOptionsPage'));
  assert.ok(optionsHtmlFile.content.includes('id="opt-dir-auto"'));
  assert.ok(optionsHtmlFile.content.includes('id="opt-popup-position"'));
  assert.ok(optionsHtmlFile.content.includes('id="opt-theme-auto"'));
  assert.ok(optionsHtmlFile.content.includes('id="opt-fb-export"'));
  assert.ok(optionsHtmlFile.content.includes('id="opt-fb-copy"'));
  assert.ok(optionsHtmlFile.content.includes('Pengaturan Junior'));
  assert.ok(optionsJsFile.content.includes('juniors-hints-backup.json'));
  assert.ok(optionsJsFile.content.includes('juniors-hints-feedback-analysis-v'));
  assert.ok(popupCssFile.content.includes('#ea580c'));

  const autoBackup = parseAndValidateBackupJson(
    JSON.stringify({ preferences: { direction: 'auto', autoLearn: true } })
  );
  assert.equal(autoBackup.valid, true);
  assert.equal(autoBackup.preferences?.direction, 'auto');

  for (const iconSize of [16, 48, 128]) {
    const png = generateExtensionIconPng(iconSize);
    assert.deepEqual(Array.from(png.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    assert.equal(view.getUint32(16, false), iconSize);
    assert.equal(view.getUint32(20, false), iconSize);
  }
  const parsedManifestJson = JSON.parse(manifestFile.content) as {
    web_accessible_resources?: Array<{ resources?: string[]; matches?: string[] }>;
  };
  assert.ok(Array.isArray(parsedManifestJson.web_accessible_resources));
  assert.ok(
    parsedManifestJson.web_accessible_resources.some(
      (r) =>
        Array.isArray(r.resources) &&
        r.resources.includes('icons/icon128.png') &&
        !r.resources.includes('icons/icon48.png')
    )
  );
  assert.ok(contentFile.content.includes("getExtensionIconUrl('icon128.png')"));
  assert.ok(contentFile.content.includes('class="fab-logo"'));
  assert.equal(contentFile.content.includes('class="brand-logo"'), false);
  assert.equal(popupHtmlFile.content.includes('src="icons/icon48.png"'), false);
  assert.equal(optionsHtmlFile.content.includes('src="icons/icon48.png"'), false);

  assert.ok(backgroundFile.content.includes('CAPTURE_TAB_SCREENSHOT'));
  assert.ok(backgroundFile.content.includes('TEST_AI_SERVER'));
  assert.ok(backgroundFile.content.includes('testAiServerHealth'));
  assert.ok(backgroundFile.content.includes('detectMatchPairsDirectionBg'));
  assert.ok(dictionaryFile.content.includes('detectMatchPairsDirection'));
  assert.ok(contentFile.content.includes('handleUserCorrectionSubmit'));
  assert.ok(contentFile.content.includes('captureDownscaledScreenshot'));
  assert.ok(contentFile.content.includes('scanDuolingoCheckBanner'));
  assert.ok(contentFile.content.includes('extractOfficialAnswerFromBlame'));
  assert.ok(contentFile.content.includes('isVerifiedAiHit'));
  assert.ok(contentFile.content.includes('pd-correct-box'));
  assert.ok(optionsHtmlFile.content.includes('opt-screenshot'));
  assert.ok(optionsHtmlFile.content.includes('opt-endpoint-test'));
  assert.ok(optionsHtmlFile.content.includes('opt-endpoint-open'));
  assert.ok(optionsHtmlFile.content.includes('opt-fb-export-compact'));
  assert.ok(popupHtmlFile.content.includes('toggle-screenshot'));

  // Strictly enforce no API key input UI anywhere in extension HTML
  assert.equal(/api[-_\s]?key/i.test(optionsHtmlFile.content), false);
  assert.equal(/api[-_\s]?key/i.test(popupHtmlFile.content), false);

  // Runtime execution test of background.js testAiServerHealth (catches ReferenceError / scoping bugs!)
  const bgHarness = new Function(
    'fetch',
    'chrome',
    `${backgroundFile.content}\nreturn { testAiServerHealth };`
  );
  const runHealthCheck = async (mockFetch: unknown) => {
    const { testAiServerHealth } = bgHarness(mockFetch, undefined) as {
      testAiServerHealth: (ep?: string) => Promise<{ ok: boolean; aiReady: boolean; status: string; serverOrigin?: string; message: string }>;
    };
    return testAiServerHealth('https://ais-pre-example.run.app/api/solve');
  };
  const okHealth = await runHealthCheck(async () => ({
    type: 'basic',
    status: 200,
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => ({ ok: true, aiReady: true }),
  }));
  assert.equal(okHealth.ok, true);
  assert.equal(okHealth.aiReady, true);
  assert.equal(okHealth.status, 'ok');
  assert.equal(okHealth.serverOrigin, 'https://ais-pre-example.run.app');

  const redirectHealth = await runHealthCheck(async () => ({
    type: 'opaqueredirect',
    status: 0,
    ok: false,
    headers: { get: () => '' },
  }));
  assert.equal(redirectHealth.ok, false);
  assert.equal(redirectHealth.status, 'auth_redirect');
  assert.equal(redirectHealth.serverOrigin, 'https://ais-pre-example.run.app');

  const netErrHealth = await runHealthCheck(async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.equal(netErrHealth.ok, false);
  assert.equal(netErrHealth.status, 'network_error');
  assert.equal(netErrHealth.serverOrigin, 'https://ais-pre-example.run.app');
  assert.ok(netErrHealth.message.includes('Failed to fetch'));

  const zip = createExtensionZipBytes(testOrigin);
  assert.deepEqual(Array.from(zip.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
  assert.ok(zip.length > 5000);
});

test('v2.0.0 fixes real-world word_bank alignment, match_pairs direction, story_mode tablet trap, user correction logs, and screenshot pruning', () => {
  // 1) Word Bank: verb inflection + auxiliary insertion ("Sviluppano nuovi dispositivi.")
  const wb1 = alignWordBankToTiles(
    'They develop new devices.',
    ['are', 'developing', 'new', 'devices', 'They', 'very', 'computer', 'old'],
    'Sviluppano nuovi dispositivi.'
  );
  assert.deepEqual(wb1.wordOrder, ['They', 'are', 'developing', 'new', 'devices']);
  assert.equal(wb1.fullyMatched, true);

  // 2) Word Bank: Italian passato prossimo ("Ha sviluppato un nuovo tipo di computer.")
  const wb2 = alignWordBankToTiles(
    'He developed a new type of computer.',
    ['a', 'He', 'has', 'developed', 'new', 'type', 'of', 'computer', 'the', 'laptop'],
    'Ha sviluppato un nuovo tipo di computer.'
  );
  assert.deepEqual(wb2.wordOrder, ['He', 'has', 'developed', 'a', 'new', 'type', 'of', 'computer']);
  assert.equal(wb2.fullyMatched, true);

  // 3) Word Bank: idiom rewrite ("Secondo te, la grafica è moderna?")
  const wb3 = alignWordBankToTiles(
    'In your opinion, are the graphics modern?',
    ['Do', 'you', 'think', 'the', 'graphics', 'are', 'modern', 'very', 'good'],
    'Secondo te, la grafica è moderna?'
  );
  assert.deepEqual(wb3.wordOrder, ['Do', 'you', 'think', 'the', 'graphics', 'are', 'modern']);
  assert.equal(wb3.fullyMatched, true);

  // 4) Word Bank: Italian definite article -> "the" ("i dati di registrazione")
  const wb4 = alignWordBankToTiles(
    'registration data',
    ['the', 'registration', 'data', 'password', 'screen'],
    'i dati di registrazione'
  );
  assert.deepEqual(wb4.wordOrder, ['the', 'registration', 'data']);
  assert.equal(wb4.fullyMatched, true);

  // 5) Match Pairs direction detection: English left -> Italian right
  const mpDir = detectMatchPairsDirection(
    ['graphic', 'contest', 'expense', 'exterior', 'global'],
    ['esterno', 'mondiale', 'concorso', 'spesa', 'grafica']
  );
  assert.equal(mpDir, 'en-it');

  // 6) Story Mode: Bea & Junior tablet trap ("usare un suo oggetto" over "leggere un piano lungo")
  const storyRes = scoreStoryChoiceAgainstContext(
    'Da Bea, Junior voleva soltanto',
    [
      'fare un video con lei',
      'leggere un piano lungo',
      'usare un suo oggetto',
    ],
    [
      'Bea: Ho già preparato un piano di quaranta pagine!',
      'Junior: Quaranta? Io pensavo solo di usare il tuo tablet.',
    ]
  );
  assert.ok(storyRes);
  assert.equal(storyRes.index, 2);
  assert.equal(storyRes.text, 'usare un suo oggetto');

  // 7) Direction-agnostic session key stays stable even if direction flips
  assert.equal(
    makeDirectionAgnosticSessionKey('word_bank', 'Sviluppano nuovi dispositivi.'),
    makeDirectionAgnosticSessionKey('word_bank', 'sviluppano nuovi dispositivi')
  );

  // 8) User correction updates latest matching log & report summary tracks corrections + screenshots
  const dummyShot = 'data:image/jpeg;base64,' + 'A'.repeat(120);
  const initialLog = createFeedbackRecord({
    vote: 'dislike',
    attemptNumber: 1,
    gaveUp: false,
    challengeType: 'word_bank',
    directionMode: 'auto',
    resolvedDirection: 'it-en',
    promptText: 'Sviluppano nuovi dispositivi.',
    suggestedAnswer: 'They new devices',
    rejectedAnswers: ['They new devices'],
    source: 'Terjemahan Daring',
    screenshotDataUrl: dummyShot,
    screenshotMeta: { width: 720, height: 405, sizeKB: 24, capturedAt: new Date().toISOString() },
  });

  const updatedLogs = applyUserCorrectionToLogs([initialLog], {
    challengeType: 'word_bank',
    resolvedDirection: 'en-it', // intentionally flipped direction to verify direction-agnostic match
    promptText: 'Sviluppano nuovi dispositivi.',
    correctAnswer: 'They are developing new devices',
  });
  assert.equal(updatedLogs.length, 1);
  assert.equal(updatedLogs[0].userCorrectAnswer, 'They are developing new devices');

  const report = buildFeedbackAnalysisReport(updatedLogs, {});
  assert.equal(report.summary.totalWithCorrection, 1);
  assert.equal(report.summary.totalWithScreenshot, 1);
  assert.equal(report.recentCorrectionCases.length, 1);

  // 9) Screenshot pruning caps stored screenshots to 15 newest
  const manyLogs = Array.from({ length: 18 }, (_, i) =>
    createFeedbackRecord({
      vote: 'dislike',
      attemptNumber: 1,
      challengeType: 'translate_text',
      directionMode: 'auto',
      resolvedDirection: 'en-it',
      promptText: `Prompt ${i}`,
      suggestedAnswer: `Wrong ${i}`,
      rejectedAnswers: [`Wrong ${i}`],
      source: 'Test',
      screenshotDataUrl: dummyShot,
      screenshotMeta: { width: 720, height: 405, sizeKB: 20, capturedAt: new Date().toISOString() },
    })
  );
  const pruned = pruneOldScreenshots(manyLogs);
  assert.equal(pruned.length, 18);
  assert.equal(pruned.filter((l) => Boolean(l.screenshotDataUrl)).length, 15);
  assert.equal(Boolean(pruned[0].screenshotDataUrl), true);
  assert.equal(Boolean(pruned[14].screenshotDataUrl), true);
  assert.equal(Boolean(pruned[15].screenshotDataUrl), false);
});

test('v2.1.0 Golden Replay Benchmark passes 100%, classifies failures, captures official Duolingo verdicts, and builds compact reports', () => {
  // 1) Golden Replay Benchmark must pass 100% across all real-world regression cases
  assert.ok(GOLDEN_REPLAY_CASES.length >= 11);
  const bench = runReplayBenchmark();
  assert.equal(bench.total, GOLDEN_REPLAY_CASES.length);
  assert.equal(bench.failed, 0, `Failed replay cases: ${JSON.stringify(bench.results.filter((r) => !r.passed))}`);
  assert.equal(bench.accuracyPercent, 100);

  // 2) Failure classification accurately categorizes root causes
  assert.equal(
    classifyFailureCategory({
      vote: 'dislike',
      challengeType: 'translate_text',
      resolvedDirection: 'en-it',
      promptText: 'Ciao',
      suggestedAnswer: 'Ciao',
      domSnapshot: {
        urlPath: '/lesson',
        challengeTestAttr: 'challenge-translate',
        headerText: 'Write this in English',
        inputKinds: ['textarea'],
        elementCounts: { choices: 0, textTokens: 0, audioTokens: 0, textInputs: 1, storyLines: 0 },
        sampleDataTests: [],
      },
    }),
    'direction_bug'
  );
  assert.equal(
    classifyFailureCategory({
      vote: 'dislike',
      challengeType: 'multiple_choice',
      resolvedDirection: 'en-it',
      promptText: 'astonished',
      suggestedAnswer: 'stupito',
      choices: ['stupefatto', 'arrabbiato', 'stanco'],
      choiceIndex: undefined,
    }),
    'choice_unmatched'
  );
  assert.equal(
    classifyFailureCategory({
      vote: 'dislike',
      challengeType: 'word_bank',
      resolvedDirection: 'it-en',
      promptText: 'Sviluppano nuovi dispositivi.',
      suggestedAnswer: 'They new devices',
      wordBank: ['They', 'are', 'developing', 'new', 'devices'],
      confidenceLevel: 'low',
    }),
    'tile_alignment_miss'
  );
  assert.equal(
    classifyFailureCategory({
      vote: 'dislike',
      challengeType: 'translate_text',
      resolvedDirection: 'en-it',
      promptText: 'A brand new phrase',
      suggestedAnswer: 'Una frase',
      aiStatus: 'auth_redirect',
      source: 'Terjemahan Daring',
    }),
    'ai_unreachable'
  );
  assert.equal(
    classifyFailureCategory({
      vote: 'dislike',
      challengeType: 'translate_text',
      resolvedDirection: 'en-it',
      promptText: 'A brand new phrase',
      suggestedAnswer: 'Una frase',
      aiStatus: 'local_only',
      source: 'Terjemahan Daring',
    }),
    'translator_miss'
  );

  // 3) Passive official Duolingo verdict capture updates existing log or creates new passive record on incorrect
  const dummyShot = 'data:image/jpeg;base64,' + 'B'.repeat(120);
  const withOfficial = applyOfficialDuolingoVerdictToLogs([], {
    challengeType: 'word_bank',
    directionMode: 'auto',
    resolvedDirection: 'it-en',
    promptText: 'Sviluppano nuovi dispositivi.',
    suggestedAnswer: 'They develop new devices',
    source: 'Terjemahan Daring',
    verdict: 'incorrect',
    officialAnswer: 'They are developing new devices',
    wordBank: ['are', 'developing', 'new', 'devices', 'They', 'very'],
    aiStatus: 'auth_redirect',
    rawCandidates: ['They develop new devices.'],
    confidenceLevel: 'low',
  });
  assert.equal(withOfficial.length, 1);
  assert.equal(withOfficial[0].duolingoVerdict, 'incorrect');
  assert.equal(withOfficial[0].duolingoOfficialAnswer, 'They are developing new devices');
  assert.equal(withOfficial[0].aiStatus, 'auth_redirect');
  assert.equal(withOfficial[0].failureCategory, 'tile_alignment_miss');

  // 4) Feedback logs with official answers convert directly into runnable Replay Benchmark cases
  const dynamicCases = buildReplayCasesFromFeedbackLogs(withOfficial);
  assert.equal(dynamicCases.length, 1);
  const dynamicBench = runReplayBenchmark(dynamicCases);
  assert.equal(dynamicBench.passed, 1);
  assert.equal(dynamicBench.accuracyPercent, 100);

  // 5) Compact feedback export strips screenshotDataUrl while preserving screenshotMeta & Decision Trace stats
  const logWithShot = createFeedbackRecord({
    vote: 'dislike',
    attemptNumber: 1,
    challengeType: 'translate_text',
    directionMode: 'auto',
    resolvedDirection: 'en-it',
    promptText: 'Test sentence',
    suggestedAnswer: 'Wrong output',
    rejectedAnswers: ['Wrong output'],
    source: 'Fallback AI (Gemini)',
    aiStatus: 'ok',
    duolingoVerdict: 'incorrect',
    duolingoOfficialAnswer: 'Frase di prova',
    screenshotDataUrl: dummyShot,
    screenshotMeta: { width: 720, height: 405, sizeKB: 18, capturedAt: new Date().toISOString() },
  });

  const compactReport = buildFeedbackAnalysisReport([logWithShot], {}, { includeScreenshots: false });
  assert.equal(compactReport.schemaVersion, '1.2.0');
  assert.equal(compactReport.compactExport, true);
  assert.equal(compactReport.summary.totalOfficialCaptured, 1);
  assert.equal(compactReport.summary.totalAiServerHits, 1);
  assert.equal(compactReport.summary.totalWithScreenshot, 1);
  assert.equal(compactReport.recentOfficialCaptureCases.length, 1);
  assert.equal(compactReport.feedbackLogs[0].screenshotDataUrl, undefined);
  assert.equal(compactReport.feedbackLogs[0].screenshotMeta?.sizeKB, 18);

  const fullReport = buildFeedbackAnalysisReport([logWithShot], {}, { includeScreenshots: true });
  assert.equal(fullReport.compactExport, undefined);
  assert.equal(fullReport.feedbackLogs[0].screenshotDataUrl, dummyShot);
});

test('Story Mode progressive reveal, fill-in-the-blank, collapsible icon mode, quota_exceeded, and JS syntax validity', () => {
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));

  // Verify every generated JS file parses with zero syntax errors
  for (const jsPath of ['background.js', 'content.js', 'dictionary.js', 'popup.js', 'options.js']) {
    const code = byPath.get(jsPath) || '';
    assert.ok(code.length > 200, `${jsPath} should be non-empty`);
    assert.doesNotThrow(() => new Function(code), `${jsPath} must have valid JavaScript syntax`);
  }

  const contentJs = byPath.get('content.js') || '';
  const backgroundJs = byPath.get('background.js') || '';
  const popupHtml = byPath.get('popup.html') || '';
  const optionsHtml = byPath.get('options.html') || '';

  // Story Mode progressive reveal & fill-in-the-blank
  assert.ok(contentJs.includes('extractStoryBlankTemplateFromElement'));
  assert.ok(contentJs.includes('hasActiveInteractiveControls'));
  assert.ok(contentJs.includes('Mode Story · Lengkapi Kalimat'));
  assert.ok(contentJs.includes('storyLineCount'));
  assert.ok(contentJs.includes('scheduleStoryFollowupScan'));
  assert.ok(contentJs.includes('attributes: true'));
  assert.ok(contentJs.includes('characterData: true'));

  // Collapsible icon-only popup & lazy AI solve on expand
  assert.ok(contentJs.includes('pd-collapse-btn'));
  assert.ok(contentJs.includes('pd-expand-fab'));
  assert.ok(contentJs.includes('collapsed-fab'));
  assert.ok(contentJs.includes('popupCollapsed'));
  assert.ok(contentJs.includes('studyModeAutoCollapse'));
  assert.ok(contentJs.includes('pendingAiPayload'));
  assert.ok(popupHtml.includes('toggle-study-mode'));
  assert.ok(optionsHtml.includes('opt-study-mode'));

  // 429 quota_exceeded telemetry
  assert.ok(backgroundJs.includes("resp.status === 429 ? 'quota_exceeded' : 'http_error'"));
  assert.equal(
    classifyFailureCategory({
      vote: 'dislike',
      challengeType: 'word_bank',
      resolvedDirection: 'it-en',
      promptText: 'un bancario gentile',
      suggestedAnswer: 'a kind bank',
      aiStatus: 'quota_exceeded',
      source: 'Terjemahan Daring',
    }),
    'ai_unreachable'
  );
});

test('Story Mode multi-blank (aaa ... bbb ... ccc) and resizable popup size/position persistence', () => {
  // 1. Multi-blank template & answer helpers
  assert.equal(countTemplateBlanks('Io ___ acqua e ___ una mela.'), 2);
  assert.equal(countTemplateBlanks('aaa ... bbb ... ccc'), 2);
  assert.equal(countTemplateBlanks('La settimana ___ è stata noiosa?'), 1);

  assert.deepEqual(splitMultiBlankAnswerParts('bevo ... mangio', 2), ['bevo', 'mangio']);
  assert.deepEqual(splitMultiBlankAnswerParts('1. bevo · 2. mangio', 2), ['bevo', 'mangio']);
  assert.deepEqual(splitMultiBlankAnswerParts('bevo / mangio', 2), ['bevo', 'mangio']);
  assert.equal(formatMultiBlankDisplay(['bevo', 'mangio']), '1. bevo · 2. mangio');

  assert.equal(choicesLookLikePairedBlanks(['bevo ... mangio', 'vedo ... prendo'], 2), true);
  assert.equal(choicesLookLikePairedBlanks(['bevo', 'mangio', 'dormo', 'leggo'], 2), false);

  // Direct multi-blank answer extraction (when AI returns "bevo ... mangio" instead of full sentence)
  const directMulti = extractMissingBlankParts('bevo ... mangio', 'Io ___ acqua e ___ una mela');
  assert.deepEqual(directMulti?.missingParts, ['bevo', 'mangio']);
  assert.equal(directMulti?.copyText, '1. bevo · 2. mangio');
  assert.equal(directMulti?.filledSentence, 'Io bevo acqua e mangio una mela');

  // 2. Resizable popup dimension & customPosition sanitization + backup JSON round-trip
  assert.equal(sanitizePopupDimension(420, 260, 640), 420);
  assert.equal(sanitizePopupDimension(120, 260, 640), 260);
  assert.equal(sanitizePopupDimension(999, 260, 640), 640);
  assert.equal(sanitizePopupDimension(null, 260, 640), null);
  assert.deepEqual(sanitizeCustomPosition({ left: 120.4, top: 88.6 }), { left: 120, top: 89 });
  assert.deepEqual(sanitizeCustomPosition({ left: -20, top: 10 }), { left: 0, top: 10 });
  assert.equal(sanitizeCustomPosition('invalid'), null);

  const backupPayload = buildBackupPayload({
    preferences: {
      autoSuggest: true,
      showGrammar: true,
      compactMode: false,
      aiFallback: true,
      autoLearn: true,
      direction: 'auto',
      popupPosition: 'custom',
      customPosition: { left: 140, top: 96 },
      popupWidth: 440,
      popupHeight: 280,
      themeMode: 'auto',
    },
    customEntries: [],
    learnedEntries: [],
  });
  const parsedBackup = parseAndValidateBackupJson(JSON.stringify(backupPayload));
  assert.equal(parsedBackup.valid, true);
  assert.deepEqual(parsedBackup.preferences?.customPosition, { left: 140, top: 96 });
  assert.equal(parsedBackup.preferences?.popupWidth, 440);
  assert.equal(parsedBackup.preferences?.popupHeight, 280);

  // 3. Generated extension bundle exposes multi-blank helpers & resizable popup handles
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const dictJs = byPath.get('dictionary.js') || '';
  const contentJs = byPath.get('content.js') || '';
  const popupHtml = byPath.get('popup.html') || '';
  const optionsHtml = byPath.get('options.html') || '';

  const sandbox: { JuniorsHintsDict?: Record<string, (...args: unknown[]) => unknown> } = {};
  new Function('window', dictJs)(sandbox);
  assert.ok(sandbox.JuniorsHintsDict);
  assert.equal(sandbox.JuniorsHintsDict.countTemplateBlanks('aaa ... bbb ... ccc'), 2);
  assert.deepEqual(
    sandbox.JuniorsHintsDict.splitMultiBlankAnswerParts('uno ... due', 2),
    ['uno', 'due']
  );

  assert.ok(contentJs.includes('initCardResize'));
  assert.ok(contentJs.includes('data-resize="se"'));
  assert.ok(contentJs.includes('isLiveUnderlinedBlankSlot'));
  assert.ok(contentJs.includes('popupWidth'));
  assert.ok(contentJs.includes('popupHeight'));
  assert.ok(contentJs.includes('overflow-x: hidden;'));
  assert.ok(contentJs.includes('overflow-wrap: anywhere;'));
  assert.ok(contentJs.includes('.actions > button'));
  assert.ok(contentJs.includes('right: 0; bottom: 14px; width: 7px;'));
  assert.ok((byPath.get('popup.css') || '').includes('overflow-x: hidden;'));
  assert.ok((byPath.get('popup.css') || '').includes('width: 360px;'));
  assert.ok((byPath.get('popup.css') || '').includes('min-width: 360px;'));
  assert.equal((byPath.get('popup.css') || '').includes('max-width: 100vw'), false);
  assert.ok((byPath.get('popup.css') || '').includes('repeat(3, minmax(0, 1fr))'));
  assert.ok(popupHtml.includes('popup-layout-reset'));
  assert.ok(optionsHtml.includes('opt-popup-layout-reset'));
});

test('Keep a Changelog 1.1.0 & SemVer 2.0.0 helpers keep CHANGELOG.md, package.json, manifest, and scripts synchronized', () => {
  assert.deepEqual(parseSemver('2.3.0'), { major: 2, minor: 3, patch: 0 });
  assert.deepEqual(parseSemver('2.3.0-beta.1'), { major: 2, minor: 3, patch: 0, prerelease: 'beta.1' });
  assert.equal(parseSemver('01.2.3'), null);
  assert.equal(parseSemver('invalid'), null);
  assert.equal(compareSemver('2.3.0', '2.2.9'), 1);
  assert.equal(compareSemver('2.3.0-beta.1', '2.3.0'), -1);
  assert.equal(compareSemver('2.3.0', '2.3.0'), 0);
  assert.equal(bumpSemver('2.3.0', 'patch'), '2.3.1');
  assert.equal(bumpSemver('2.3.5', 'minor'), '2.4.0');
  assert.equal(bumpSemver('2.3.5', 'major'), '3.0.0');

  // Keep a Changelog promotion moves [Unreleased] items into a dated SemVer heading
  const sampleChangelog = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '### Fixed',
    '- Fix double-blank detection edge case.',
    '',
    '## [2.3.0] - 2026-12-15',
    '',
    '### Added',
    '- Initial Keep a Changelog setup.',
    '',
  ].join('\n');
  const promoted = promoteChangelogRelease(sampleChangelog, '2.3.1', { date: '2026-12-16' });
  assert.equal(extractLatestChangelogVersion(promoted), '2.3.1');
  assert.ok(promoted.includes('## [Unreleased]\n\n## [2.3.1] - 2026-12-16\n\n### Fixed\n- Fix double-blank detection edge case.'));

  // Repository CHANGELOG.md, package.json, and generated extension stay in strict lockstep with APP_VERSION
  assert.ok(parseSemver(APP_VERSION), 'APP_VERSION must be valid SemVer 2.0.0');
  const changelogMd = fs.readFileSync(path.resolve(process.cwd(), 'CHANGELOG.md'), 'utf8');
  assert.ok(changelogMd.includes('Keep a Changelog'));
  assert.ok(changelogMd.includes('Semantic Versioning'));
  assert.ok(changelogMd.includes('## [Unreleased]'));
  assert.equal(extractLatestChangelogVersion(changelogMd), APP_VERSION);

  const pkgJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
    version?: string;
  };
  assert.equal(pkgJson.version, APP_VERSION);

  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const manifest = JSON.parse(byPath.get('manifest.json') || '{}') as { version?: string };
  assert.equal(manifest.version, APP_VERSION);
  assert.ok((byPath.get('content.js') || '').includes(`EXTENSION_VERSION = ${JSON.stringify(APP_VERSION)}`));
  assert.ok((byPath.get('popup.html') || '').includes(`v${APP_VERSION}`));
  assert.ok((byPath.get('options.html') || '').includes(`v${APP_VERSION}`));
  assert.ok((byPath.get('options.js') || '').includes(`return ${JSON.stringify(APP_VERSION)};`));
});

test('v2.4.0 versioned analysis logs, collapsed passive learning, and lightweight shadow self-evaluation', () => {
  // 1. Passive shadow evaluation compares local suggestion against Duolingo verified answer
  assert.equal(
    evaluatePassiveDuolingoOutcome({
      suggestedAnswer: 'A kind bank employee',
      verifiedAnswer: 'a kind bank employee.',
    }),
    'eval_match'
  );
  assert.equal(
    evaluatePassiveDuolingoOutcome({
      suggestedAnswer: 'a kind bank',
      verifiedAnswer: 'a kind bank employee',
    }),
    'eval_mismatch'
  );
  assert.equal(
    evaluatePassiveDuolingoOutcome({
      suggestedAnswer: '',
      verifiedAnswer: 'un bancario gentile',
    }),
    'eval_missed'
  );
  assert.equal(
    evaluatePassiveDuolingoOutcome({
      suggestedAnswer: 'scorsa',
      fullSentence: 'La settimana scorsa è stata noiosa?',
      verifiedAnswer: 'La settimana scorsa è stata noiosa?',
    }),
    'eval_match'
  );

  // 2. Passive capture logs BOTH collapsed correct verdicts (learned from user/Duolingo) and incorrect verdicts (mismatch / missed)
  let logs = applyOfficialDuolingoVerdictToLogs([], {
    challengeType: 'translate_text',
    resolvedDirection: 'it-en',
    promptText: 'un bancario gentile',
    suggestedAnswer: 'a kind bank',
    source: 'Glosarium Lokal',
    verdict: 'correct',
    userSubmittedAnswer: 'a kind bank employee',
    popupCollapsed: true,
    learnedToDictionary: true,
    extensionVersion: '2.4.0',
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].extensionVersion, '2.4.0');
  assert.equal(logs[0].captureMode, 'passive_collapsed');
  assert.equal(logs[0].popupCollapsed, true);
  assert.equal(logs[0].passiveOutcome, 'eval_mismatch');
  assert.equal(logs[0].vote, 'dislike');
  assert.equal(logs[0].duolingoOfficialAnswer, 'a kind bank employee');
  assert.equal(logs[0].userSubmittedAnswer, 'a kind bank employee');
  assert.equal(logs[0].learnedToDictionary, true);
  assert.deepEqual(logs[0].rejectedAnswers, ['a kind bank']);

  // Missed local answer while collapsed (empty suggestion) -> still logged as eval_missed + learned
  logs = applyOfficialDuolingoVerdictToLogs(logs, {
    challengeType: 'word_bank',
    resolvedDirection: 'en-it',
    promptText: 'The train arrives late',
    suggestedAnswer: '',
    source: 'Menyusun Kepingan Kata',
    verdict: 'incorrect',
    officialAnswer: 'Il treno arriva in ritardo',
    popupCollapsed: true,
    learnedToDictionary: true,
    extensionVersion: '2.4.0',
  });
  assert.equal(logs.length, 2);
  assert.equal(logs[0].passiveOutcome, 'eval_missed');
  assert.equal(logs[0].captureMode, 'passive_collapsed');
  assert.equal(logs[0].duolingoOfficialAnswer, 'Il treno arriva in ritardo');

  // Matching local suggestion while collapsed -> logged as eval_match (like)
  logs = applyOfficialDuolingoVerdictToLogs(logs, {
    challengeType: 'translate_text',
    resolvedDirection: 'en-it',
    promptText: 'Good morning',
    suggestedAnswer: 'Buongiorno',
    source: 'Kamus Lokal',
    verdict: 'correct',
    userSubmittedAnswer: 'Buongiorno',
    popupCollapsed: true,
    learnedToDictionary: true,
    extensionVersion: '2.3.0',
  });
  assert.equal(logs.length, 3);
  assert.equal(logs[0].passiveOutcome, 'eval_match');
  assert.equal(logs[0].vote, 'like');
  assert.equal(logs[0].extensionVersion, '2.3.0');

  // Legacy record without extensionVersion preserves 'unknown' instead of faking current version
  const sanitizedLegacy = sanitizeFeedbackLogs([
    {
      id: 'legacy-1',
      timestamp: '2026-12-01T00:00:00.000Z',
      vote: 'dislike',
      attemptNumber: 1,
      gaveUp: false,
      challengeType: 'word_bank',
      directionMode: 'auto',
      resolvedDirection: 'en-it',
      promptText: 'Hello',
      suggestedAnswer: 'Ciaoo',
      rejectedAnswers: ['Ciaoo'],
      source: 'Kamus Lokal',
    },
  ]);
  assert.equal(sanitizedLegacy[0].extensionVersion, 'unknown');

  // 3. Report schema v1.2.0 tracks extensionVersion, versionsPresent, byExtensionVersion, and passive buckets
  const report = buildFeedbackAnalysisReport([...logs, ...sanitizedLegacy], {}, { includeScreenshots: false });
  assert.equal(report.schemaVersion, '1.2.0');
  assert.equal(report.extensionVersion, APP_VERSION);
  assert.ok(report.versionsPresent.includes('2.4.0'));
  assert.ok(report.versionsPresent.includes('2.3.0'));
  assert.ok(report.versionsPresent.includes('unknown'));
  assert.equal(report.summary.totalPassiveCaptures, 3);
  assert.equal(report.summary.totalPassiveCollapsed, 3);
  assert.equal(report.summary.totalPassiveMatches, 1);
  assert.equal(report.summary.totalPassiveMismatches, 1);
  assert.equal(report.summary.totalPassiveMisses, 1);
  assert.equal(report.summary.totalLearnedFromPassive, 3);
  assert.equal(report.recentPassiveLessons.length, 3);
  assert.equal(report.recentPassiveMismatchCases.length, 1);
  assert.equal(report.recentPassiveMissCases.length, 1);

  const v240Stats = report.summary.byExtensionVersion.find((v) => v.version === '2.4.0');
  assert.ok(v240Stats);
  assert.equal(v240Stats.total, 2);
  assert.equal(v240Stats.passiveMismatches, 1);
  assert.equal(v240Stats.passiveMisses, 1);

  // 4. Generated extension includes passive learning/evaluation and versioned log exports
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const contentJs = byPath.get('content.js') || '';
  const optionsJs = byPath.get('options.js') || '';

  assert.ok(contentJs.includes('getRuntimeExtensionVersion'));
  assert.ok(contentJs.includes('extractUserSubmittedAnswerFromDom'));
  assert.ok(contentJs.includes('evaluatePassiveShadowOutcome'));
  assert.ok(contentJs.includes('passive_collapsed'));
  assert.ok(optionsJs.includes("schemaVersion: '1.2.0'"));
  assert.ok(optionsJs.includes('versionsPresent'));
  assert.ok(optionsJs.includes('byExtensionVersion'));
  assert.ok(optionsJs.includes("'juniors-hints-feedback-analysis-v' + ver + '.json'"));
  assert.ok(optionsJs.includes("'juniors-hints-feedback-full-v' + ver + '.json'"));
});

test('v2.5.0 Cloud SQL compact log sync: strips screenshots, preserves mixed versions & correct/incorrect outcomes, detects updates, and keeps syncToken out of backups', () => {
  // 1. Batch validation preserves per-record extensionVersion alongside uploaderVersion and strips heavy screenshots
  const rawBatch = {
    deviceId: 'dev-laptop-001',
    deviceLabel: 'Laptop Kerja',
    uploaderVersion: '2.5.0',
    logs: [
      {
        id: 'fb-old-correct',
        timestamp: '2026-12-16T10:00:00.000Z',
        extensionVersion: '2.4.0',
        vote: 'like',
        captureMode: 'passive_collapsed',
        popupCollapsed: true,
        passiveOutcome: 'eval_match',
        learnedToDictionary: true,
        duolingoVerdict: 'correct',
        duolingoOfficialAnswer: 'Buongiorno',
        userSubmittedAnswer: 'Buongiorno',
        challengeType: 'translate_text',
        directionMode: 'auto',
        resolvedDirection: 'en-it',
        promptText: 'Good morning',
        suggestedAnswer: 'Buongiorno',
        source: 'Kamus Lokal',
        screenshotDataUrl: 'data:image/jpeg;base64,HUGE_FAKE_IMAGE_DATA',
        screenshotMeta: { width: 1280, height: 720, sizeKB: 420 },
      },
      {
        id: 'fb-new-mismatch',
        timestamp: '2026-12-18T11:30:00.000Z',
        extensionVersion: '2.5.0',
        vote: 'dislike',
        captureMode: 'manual',
        popupCollapsed: false,
        passiveOutcome: 'eval_mismatch',
        learnedToDictionary: true,
        duolingoVerdict: 'incorrect',
        duolingoOfficialAnswer: 'a bank employee',
        userCorrectAnswer: 'a bank employee',
        challengeType: 'word_bank',
        directionMode: 'auto',
        resolvedDirection: 'it-en',
        promptText: 'un bancario',
        suggestedAnswer: 'a bank',
        source: 'Glosarium Lokal',
        failureCategory: 'translator_miss',
        screenshotDataUrl: 'data:image/jpeg;base64,ANOTHER_HEAVY_IMAGE',
      },
      {
        id: 'fb-legacy-no-version',
        timestamp: '2026-12-01T08:00:00.000Z',
        vote: 'dislike',
        captureMode: 'passive_collapsed',
        passiveOutcome: 'eval_missed',
        challengeType: 'translate_text',
        directionMode: 'auto',
        resolvedDirection: 'en-it',
        promptText: 'The train arrives late',
        suggestedAnswer: '',
        duolingoOfficialAnswer: 'Il treno arriva in ritardo',
        source: 'Belum diketahui',
      },
    ],
  };

  const validated = validateLogUploadBatch(rawBatch);
  assert.equal(validated.ok, true);
  if (!validated.ok) return;

  assert.equal(validated.data.deviceId, 'dev-laptop-001');
  assert.equal(validated.data.deviceLabel, 'Laptop Kerja');
  assert.equal(validated.data.uploaderVersion, '2.5.0');
  assert.equal(validated.data.logs.length, 3);

  // Per-record versions remain intact (even when uploaded together from a newer version)
  assert.equal(validated.data.logs[0].extensionVersion, '2.4.0');
  assert.equal(validated.data.logs[1].extensionVersion, '2.5.0');
  assert.equal(validated.data.logs[2].extensionVersion, 'unknown');

  // Heavy screenshot fields are completely absent from sanitized records
  for (const log of validated.data.logs) {
    assert.equal('screenshotDataUrl' in (log as unknown as Record<string, unknown>), false);
    assert.equal('screenshotMeta' in (log as unknown as Record<string, unknown>), false);
  }

  // Both correct, incorrect, and missed outcomes are accurately classified
  assert.equal(classifyLearningOutcome(validated.data.logs[0]), 'correct');
  assert.equal(classifyLearningOutcome(validated.data.logs[1]), 'incorrect');
  assert.equal(classifyLearningOutcome(validated.data.logs[2]), 'missed');

  // 2. Sync signature detects updates (e.g., adding userCorrectAnswer) so updated logs re-upload idempotently
  const beforeCorrection = sanitizeCompactLogRecord({
    id: 'fb-sig-1',
    extensionVersion: '2.5.0',
    vote: 'dislike',
    promptText: 'radiator',
    suggestedAnswer: 'radiatore',
  });
  const afterCorrection = sanitizeCompactLogRecord({
    id: 'fb-sig-1',
    extensionVersion: '2.5.0',
    vote: 'dislike',
    promptText: 'radiator',
    suggestedAnswer: 'radiatore',
    userCorrectAnswer: 'termosifone',
  });
  assert.ok(beforeCorrection && afterCorrection);
  assert.notEqual(
    computeLogSyncSignature(beforeCorrection),
    computeLogSyncSignature(afterCorrection)
  );

  // 3. Rejects oversized batches and missing deviceId
  const tooMany = validateLogUploadBatch({
    deviceId: 'dev-12345',
    logs: Array.from({ length: MAX_SYNC_BATCH_SIZE + 1 }, (_, i) => ({
      id: `log-${i}`,
      promptText: 'Hello',
    })),
  });
  assert.equal(tooMany.ok, false);

  const missingDevice = validateLogUploadBatch({
    deviceId: '',
    logs: [{ id: 'log-1', promptText: 'Hello' }],
  });
  assert.equal(missingDevice.ok, false);

  // 4. Generated extension bundle enables zero-config default opt-out auto-upload (no user token required), sends X-Juniors-Client header, and never leaks secrets in backups
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const bgJs = byPath.get('background.js') || '';
  const contentJs = byPath.get('content.js') || '';
  const popupHtml = byPath.get('popup.html') || '';
  const popupJs = byPath.get('popup.js') || '';
  const optionsHtml = byPath.get('options.html') || '';
  const optionsJs = byPath.get('options.js') || '';

  assert.ok(bgJs.includes('/api/logs/upload'));
  assert.ok(bgJs.includes('/api/logs/ping'));
  assert.ok(bgJs.includes('X-Juniors-Client'));
  assert.ok(bgJs.includes('juniors-hints-ext'));
  assert.ok(bgJs.includes('getOrCreateDeviceId'));
  assert.ok(bgJs.includes('buildCompactLogForUpload'));
  assert.equal(bgJs.includes("reason: 'missing_token'"), false);
  assert.ok(contentJs.includes('autoUploadLogs: true'));
  assert.ok(contentJs.includes('notifyBackgroundLogSync'));
  assert.ok(popupHtml.includes('id="toggle-auto-upload" checked'));
  assert.equal(popupHtml.includes('id="sync-token"'), false);
  assert.ok(optionsHtml.includes('id="opt-auto-upload" checked'));
  assert.equal(optionsHtml.includes('id="opt-sync-token"'), false);

  // Verify backup export payload in popup.js and options.js never leaks syncToken
  const popupExportMatch = popupJs.match(/backupExport\.addEventListener[\s\S]{0,1400}/);
  const optionsExportMatch = optionsJs.match(/optExport\.addEventListener[\s\S]{0,1400}/);
  assert.ok(popupExportMatch && !popupExportMatch[0].includes('syncToken'));
  assert.ok(optionsExportMatch && !optionsExportMatch[0].includes('syncToken'));
});

test('dark mode regression checks: color(srgb), light dark colorScheme, Shadow DOM classes, and extension popup/options dark theme', () => {
  // 1. parseRgbLuminance supports modern CSS Color 4 color(srgb ...)
  const srgbDark = parseRgbLuminance('color(srgb 0.075 0.122 0.141)');
  assert.ok(srgbDark !== null && srgbDark < 0.2);
  const srgbLight = parseRgbLuminance('color(srgb 1 1 1 / 1)');
  assert.ok(srgbLight !== null && srgbLight > 0.95);
  assert.equal(parseRgbLuminance('color(srgb 0 0 0 / 0)'), null);

  // 2. detectThemeFromSignals must NOT false-positive dark when colorScheme is 'light dark'
  assert.equal(
    detectThemeFromSignals({
      backgroundColors: ['transparent'],
      colorScheme: 'light dark',
      prefersDark: false,
    }),
    'light'
  );
  assert.equal(
    detectThemeFromSignals({
      backgroundColors: ['transparent'],
      colorScheme: 'only dark',
      prefersDark: false,
    }),
    'dark'
  );

  // 3. Generated extension bundle fixes dark mode regressions across content.js, popup, and options
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const contentJs = byPath.get('content.js') || '';
  const popupCss = byPath.get('popup.css') || '';
  const popupJs = byPath.get('popup.js') || '';
  const optionsCss = byPath.get('options.css') || '';
  const optionsJs = byPath.get('options.js') || '';

  // content.js inspects challenge/root containers BEFORE body/documentElement and supports color(srgb)
  const challengeIdx = contentJs.indexOf("document.querySelector('[data-test*=\"challenge\"]')");
  const bodyIdx = contentJs.indexOf('document.body,', challengeIdx);
  assert.ok(challengeIdx > 0 && bodyIdx > challengeIdx);
  assert.ok(contentJs.includes('color\\(\\s*srgb'));
  assert.ok(contentJs.includes("colorSchemeRaw === 'dark' || colorSchemeRaw === 'only dark'"));

  // content.js uses theme-aware classes instead of hardcoded inline styles for low-confidence and official answers
  assert.ok(contentJs.includes("answerEl.classList.add('answer-low-confidence')"));
  assert.ok(contentJs.includes("contextEl.classList.add('context-official')"));
  assert.equal(contentJs.includes('answerEl.style.background'), false);
  assert.equal(contentJs.includes('contextEl.style.color'), false);
  assert.ok(contentJs.includes('.card[data-theme="dark"] {\n          color-scheme: dark;'));

  // popup.css preserves 360px popup width fix AND includes full dark mode
  assert.ok(popupCss.includes('width: 360px;'));
  assert.ok(popupCss.includes('min-width: 360px;'));
  assert.ok(popupCss.includes('html[data-theme="dark"]'));
  assert.ok(popupCss.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(popupJs.includes('document.documentElement.dataset.theme = resolved;'));

  // options.css & options.js include full dark mode and class-based status tones (no hardcoded light inline colors)
  assert.ok(optionsCss.includes('html[data-theme="dark"]'));
  assert.ok(optionsCss.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(optionsCss.includes('.status-ok'));
  assert.ok(optionsJs.includes('document.documentElement.dataset.theme = resolved;'));
  assert.ok(optionsJs.includes('setToneClass(optSyncStatus'));
  assert.ok(optionsJs.includes('setToneClass(optEndpointStatus'));
  assert.equal(optionsJs.includes("optSyncStatus.style.color = '#"), false);
  assert.equal(optionsJs.includes("optEndpointStatus.style.color = '#"), false);
});

test('Story Mode multi-blank (aaa ... bbb ...) fixes: mixed slots, trailing ellipsis, filled-slot preservation, and progressive blank #2', () => {
  // 1. countTemplateBlanks & normalizeBlankTemplateEllipses handle trailing & mixed ellipses without false positives
  assert.equal(countTemplateBlanks('aaa ... bbb ...'), 2);
  assert.equal(countTemplateBlanks('aaa ___ bbb ...'), 2);
  assert.equal(countTemplateBlanks('aaa ___ bbb ...?'), 2);
  assert.equal(countTemplateBlanks('aaa word1 bbb ...'), 1);
  assert.equal(countTemplateBlanks('aaa word1 bbb ...?'), 1);
  assert.equal(countTemplateBlanks('... bbb ...'), 2);
  assert.equal(countTemplateBlanks('aaa . . . bbb . . .'), 2);
  // Dramatic pause ellipses attached directly to a word must NOT be treated as blanks
  assert.equal(countTemplateBlanks('Aspetta...'), 0);
  assert.equal(countTemplateBlanks('Aspetta... non lo so.'), 0);
  assert.equal(countTemplateBlanks('Aspetta... io ___ qui'), 1);

  assert.equal(normalizeBlankTemplateEllipses('aaa ... bbb ...'), 'aaa ___ bbb ___');
  assert.equal(normalizeBlankTemplateEllipses('aaa ___ bbb ...'), 'aaa ___ bbb ___');
  assert.equal(normalizeBlankTemplateEllipses('aaa word1 bbb ...?'), 'aaa word1 bbb ___?');
  assert.equal(normalizeBlankTemplateEllipses('Aspetta... io ___ qui'), 'Aspetta... io ___ qui');

  // 2. extractMissingBlankParts solves trailing 2nd blank AND progressive post-fill blank #2
  const trailingTwo = extractMissingBlankParts(
    'Io bevo acqua e mangio pane',
    'Io ... acqua e mangio ...'
  );
  assert.ok(trailingTwo);
  assert.deepEqual(trailingTwo.missingParts, ['bevo', 'pane']);
  assert.equal(trailingTwo.copyText, '1. bevo · 2. pane');
  assert.equal(trailingTwo.filledSentence, 'Io bevo acqua e mangio pane');

  const mixedTwo = extractMissingBlankParts(
    'Io bevo acqua e mangio pane',
    'Io ___ acqua e mangio ...'
  );
  assert.ok(mixedTwo);
  assert.deepEqual(mixedTwo.missingParts, ['bevo', 'pane']);

  const progressiveSecond = extractMissingBlankParts(
    'Io bevo acqua e mangio pane',
    'Io bevo acqua e mangio ...'
  );
  assert.ok(progressiveSecond);
  assert.deepEqual(progressiveSecond.missingParts, ['pane']);
  assert.equal(progressiveSecond.copyText, 'pane');

  // Repeated token guard: blank #1 between non-empty segments must never collapse to 0 tokens
  const repeatedWord = extractMissingBlankParts(
    'Io voglio voglio pane e mangio pane',
    'Io ___ voglio pane e ___ pane'
  );
  assert.ok(repeatedWord);
  assert.deepEqual(repeatedWord.missingParts, ['voglio', 'mangio']);

  // 3. Generated extension bundle (dictionary.js, background.js, content.js) includes all Story Mode multi-blank fixes
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const dictJs = byPath.get('dictionary.js') || '';
  const bgJs = byPath.get('background.js') || '';
  const contentJs = byPath.get('content.js') || '';

  // Execute dictionary.js in sandbox to confirm runtime parity
  const sandbox: { JuniorsHintsDict?: Record<string, (...args: unknown[]) => unknown> } = {};
  new Function('window', dictJs)(sandbox);
  assert.ok(sandbox.JuniorsHintsDict);
  assert.equal(sandbox.JuniorsHintsDict.countTemplateBlanks('aaa ... bbb ...'), 2);
  assert.equal(sandbox.JuniorsHintsDict.countTemplateBlanks('aaa ___ bbb ...'), 2);
  assert.equal(sandbox.JuniorsHintsDict.countTemplateBlanks('aaa word1 bbb ...'), 1);
  assert.equal(sandbox.JuniorsHintsDict.countTemplateBlanks('Aspetta...'), 0);
  assert.equal(
    sandbox.JuniorsHintsDict.normalizeBlankTemplateEllipses('aaa word1 bbb ...?'),
    'aaa word1 bbb ___?'
  );
  const extSecond = sandbox.JuniorsHintsDict.extractMissingBlankParts(
    'Io bevo acqua e mangio pane',
    'Io bevo acqua e mangio ...'
  ) as { missingParts: string[]; copyText: string } | null;
  assert.ok(extSecond);
  assert.deepEqual(extSecond.missingParts, ['pane']);

  // Verify content.js Story Mode slot inspection, filled-slot preservation, tap-token exclusion, and observer filters
  assert.ok(contentJs.includes('function inspectStoryBlankSlot(node)'));
  assert.ok(contentJs.includes("return { state: 'filled', text: visibleTxt };"));
  assert.ok(contentJs.includes('function isNodeTextVisiblyHidden(node)'));
  assert.ok(contentJs.includes('function collectVisibleText(node)'));
  assert.ok(contentJs.includes('function extractStoryBlankTemplateFromElement(el, excludeNodes)'));
  assert.ok(contentJs.includes('button[data-test*="challenge-tap-token"]'));
  assert.ok(contentJs.includes("'aria-checked'"));
  assert.ok(contentJs.includes("'aria-pressed'"));
  assert.ok(contentJs.includes("'aria-selected'"));

  // Verify background.js supports single-active-blank fallback inside multi-blank individual choice handling
  assert.ok(bgJs.includes('function normalizeBlankTemplateEllipses(template)'));
  assert.ok(bgJs.includes('const singleSnapped = pickBestChoice('));

  // Verify syntax validity of all modified extension scripts
  for (const scriptName of ['dictionary.js', 'background.js', 'content.js']) {
    const src = byPath.get(scriptName) || '';
    assert.doesNotThrow(() => new Function(src), `${scriptName} must be valid JavaScript`);
  }
});

test('custom themed scrollbars are applied consistently across floating popup, extension action popup, and options page', () => {
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const contentJs = byPath.get('content.js') || '';
  const popupCss = byPath.get('popup.css') || '';
  const optionsCss = byPath.get('options.css') || '';

  for (const [label, css] of [
    ['content.js', contentJs],
    ['popup.css', popupCss],
    ['options.css', optionsCss],
  ] as const) {
    assert.ok(css.includes('--jh-scroll-thumb:'), `${label} should define --jh-scroll-thumb`);
    assert.ok(css.includes('--jh-scroll-thumb-hover:'), `${label} should define --jh-scroll-thumb-hover`);
    assert.ok(css.includes('::-webkit-scrollbar'), `${label} should style ::-webkit-scrollbar`);
    assert.ok(css.includes('::-webkit-scrollbar-thumb'), `${label} should style ::-webkit-scrollbar-thumb`);
    assert.ok(css.includes('::-webkit-scrollbar-button'), `${label} should hide native scrollbar arrows`);
    assert.ok(
      css.includes('@supports not selector(::-webkit-scrollbar)'),
      `${label} must gate scrollbar-width/scrollbar-color for Firefox so Chromium keeps custom ::-webkit-scrollbar`
    );
  }

  // Ensure popup.css still preserves 360px fixed action popup width alongside custom scrollbars
  assert.ok(popupCss.includes('width: 360px;'));
  assert.ok(popupCss.includes('min-width: 360px;'));
});

test('extension options page separates Feedback, Custom Dictionary, and Auto-Learn into dedicated tabbed views with search and pagination', () => {
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const optionsHtml = byPath.get('options.html') || '';
  const optionsCss = byPath.get('options.css') || '';
  const optionsJs = byPath.get('options.js') || '';

  // Dedicated tabs & panels
  for (const id of [
    'opt-tab-settings',
    'opt-tab-feedback',
    'opt-tab-custom',
    'opt-tab-learned',
    'view-settings',
    'view-feedback',
    'view-custom',
    'view-learned',
    'nav-fb-count',
    'nav-custom-count',
    'nav-learned-count',
    'hub-fb-count',
    'hub-custom-count',
    'hub-learned-count',
    'opt-fb-search',
    'opt-fb-filter',
    'opt-fb-page-size',
    'opt-fb-pagination',
    'opt-fb-prev',
    'opt-fb-next',
    'opt-custom-search',
    'opt-custom-page-size',
    'opt-custom-pagination',
    'opt-learned-search',
    'opt-learned-page-size',
    'opt-learned-pagination',
    'opt-shot-modal',
  ]) {
    assert.ok(optionsHtml.includes(`id="${id}"`), `options.html missing #${id}`);
  }

  // Dark mode styles cover new navigation, summary cards, and pagination controls
  assert.ok(optionsCss.includes('html[data-theme="dark"] .options-nav'));
  assert.ok(optionsCss.includes('html[data-theme="dark"] .data-hub-card'));
  assert.ok(optionsCss.includes('html[data-theme="dark"] .page-btn'));
  assert.ok(optionsCss.includes('html:not([data-theme="light"]) .options-nav'));
  assert.ok(optionsCss.includes('html:not([data-theme="light"]) .pagination-bar'));

  // JS supports hash routing, pagination bar updates, original-index deletion, and no hardcoded 30-item feedback cap
  assert.ok(optionsJs.includes("const VALID_VIEWS = ['settings', 'feedback', 'custom', 'learned']"));
  assert.ok(optionsJs.includes("addEventListener('hashchange'"));
  assert.ok(optionsJs.includes('function updatePaginationBar('));
  assert.ok(optionsJs.includes('function renderPaginatedEntryList('));
  assert.ok(optionsJs.includes('onRemove(originalIndex)'));
  assert.ok(!optionsJs.includes('feedbackLogs.slice(0, 30)'));
  assert.doesNotThrow(() => new Function(optionsJs), 'options.js must be valid JavaScript');
});

test('non-intrusive Masukkan Jawaban feature types natively, uses keyboard shortcuts, excludes speaking/check, and wires toggles', () => {
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const contentJs = byPath.get('content.js') || '';
  const popupHtml = byPath.get('popup.html') || '';
  const popupJs = byPath.get('popup.js') || '';
  const optionsHtml = byPath.get('options.html') || '';
  const optionsJs = byPath.get('options.js') || '';

  // Core natural typing + keyboard shortcut helpers
  for (const snippet of [
    'enableAnswerInsert: true',
    'function cancelActiveFill(',
    'function extractShortcutDigit(',
    'function pressKeyboardDigit(',
    'function typeTextNaturallyIntoField(',
    "document.execCommand('insertText', false, ch)",
    'function findEditableTextFields(',
    'function collectActiveChoiceButtons(',
    'function getWordBankTokenButtonsForFill(',
    'function getSelectedAnswerTrayTokens(',
    'function canInsertAnswerForData(',
    'async function insertAnswerIntoDuolingo(',
    "fillBtn.id = 'pd-insert-answer'",
    '.btn-fill',
    '.btn-fill-busy',
  ]) {
    assert.ok(contentJs.includes(snippet), `content.js missing ${snippet}`);
  }

  // Must NEVER tamper with React/DOM property descriptors or React internal props
  assert.equal(contentJs.includes('Object.getOwnPropertyDescriptor'), false);
  assert.equal(contentJs.includes('__reactProps'), false);
  assert.equal(contentJs.includes('__reactFiber'), false);

  // Speaking, audio-only match, and passive Story dialogue must be excluded from auto-insert
  const canInsertStart = contentJs.indexOf('function canInsertAnswerForData(');
  const canInsertEnd = contentJs.indexOf('async function insertAnswerIntoDuolingo(');
  assert.ok(canInsertStart > 0 && canInsertEnd > canInsertStart);
  const canInsertBody = contentJs.slice(canInsertStart, canInsertEnd);
  assert.ok(canInsertBody.includes("type === 'speaking'"));
  assert.ok(canInsertBody.includes("type === 'listen_match'"));
  assert.ok(canInsertBody.includes("type === 'story_line'"));

  // Fill engine must NEVER click Duolingo Check/Continue button
  const fillBody = contentJs.slice(canInsertEnd, contentJs.indexOf('function handleUserCorrectionSubmit('));
  assert.equal(fillBody.includes('player-next'), false);

  // Toggles & backup persistence in popup and options
  assert.ok(popupHtml.includes('id="toggle-answer-insert"'));
  assert.ok(popupJs.includes('enableAnswerInsert'));
  assert.ok(popupJs.includes('toggle-answer-insert'));
  assert.ok(optionsHtml.includes('id="opt-answer-insert"'));
  assert.ok(optionsJs.includes('enableAnswerInsert'));
  assert.ok(optionsJs.includes('opt-answer-insert'));

  // All generated JS files must parse cleanly
  for (const scriptName of ['dictionary.js', 'background.js', 'content.js', 'popup.js', 'options.js']) {
    const src = byPath.get(scriptName) || '';
    assert.doesNotThrow(() => new Function(src), `${scriptName} must be valid JavaScript`);
  }
});

test('public-report endpoint is strictly anonymized with offset pagination (up to 500/pull) and CloudSyncPanel provides JSON export', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const syncStoreSrc = fs.readFileSync(path.resolve('src/db/syncStore.ts'), 'utf8');
  const panelSrc = fs.readFileSync(path.resolve('src/components/CloudSyncPanel.tsx'), 'utf8');

  assert.ok(serverSrc.includes("app.get('/api/logs/public-report'"));
  assert.ok(serverSrc.includes('queryPublicLearningReport'));
  assert.ok(serverSrc.includes('anonymized: true'));
  assert.ok(serverSrc.includes('req.query.offset'));

  // Ensure queryPublicLearningReport supports offset/limit pagination up to 500 and omits device/token fields
  const pubFnStart = syncStoreSrc.indexOf('export async function queryPublicLearningReport(');
  assert.ok(pubFnStart > 0);
  const pubFnBody = syncStoreSrc.slice(pubFnStart);
  assert.ok(pubFnBody.includes('Math.min(500,'));
  assert.ok(pubFnBody.includes('nextOffset:'));
  assert.ok(pubFnBody.includes('totalMatched'));
  assert.ok(pubFnBody.includes('.offset(offset)'));

  const mapRowStart = pubFnBody.indexOf('const mapRow =');
  assert.ok(mapRowStart > 0);
  const mapRowSlice = pubFnBody.slice(mapRowStart, pubFnBody.indexOf('let mapped:'));
  assert.equal(mapRowSlice.includes('deviceId:'), false);
  assert.equal(mapRowSlice.includes('deviceLabel:'), false);
  assert.equal(mapRowSlice.includes('clientLogId:'), false);
  assert.equal(mapRowSlice.includes('tokenHash'), false);

  // CloudSyncPanel keeps sessionStorage unlock convenience and provides 1-click JSON export
  assert.ok(panelSrc.includes('SESSION_TOKEN_KEY'));
  assert.ok(panelSrc.includes('window.sessionStorage'));
  assert.ok(panelSrc.includes('handleCopyReportJson'));
  assert.ok(panelSrc.includes('handleDownloadReportJson'));
});

test('Auto-Learn rename, bundled Auto-Learn cloud sync, and immediate lesson-complete flush work end-to-end', () => {
  // 1. Auto-Learn pair normalization, sanitization, and signature stability
  const pairKeyA = normalizeAutoLearnPairKey('Good   Morning', 'Buongiorno');
  const pairKeyB = normalizeAutoLearnPairKey('  good morning ', '  buongiorno  ');
  assert.equal(pairKeyA, pairKeyB);

  const sanitized = sanitizeCompactAutoLearnEntry({
    en: 'Good morning',
    it: 'Buongiorno',
    note: '  Dipelajari otomatis  ',
    learnedAt: '2026-12-20T04:00:00.000Z',
  });
  const sanitizedSame = sanitizeCompactAutoLearnEntry({
    en: 'Good morning',
    it: 'Buongiorno',
    note: 'Dipelajari otomatis',
  });
  assert.ok(sanitized);
  assert.ok(sanitizedSame);
  assert.equal(sanitized.pairKey, pairKeyA);
  assert.equal(sanitized.en, 'Good morning');
  assert.equal(sanitized.it, 'Buongiorno');
  assert.equal(sanitized.note, 'Dipelajari otomatis');
  assert.equal(
    computeAutoLearnSyncSignature(sanitized),
    computeAutoLearnSyncSignature(sanitizedSame)
  );

  // 2. validateLogUploadBatch accepts logs + learnedEntries together AND learnedEntries-only batches, deduplicating pairs
  const learnedOnly = validateLogUploadBatch({
    deviceId: 'dev_test_001',
    uploaderVersion: APP_VERSION,
    logs: [],
    learnedEntries: [
      { en: 'Thank you', it: 'Grazie', note: 'Auto' },
      { en: '  thank you ', it: 'grazie', note: 'Duplicate pair' },
      { en: 'Please', it: 'Per favore' },
    ],
  });
  assert.equal(learnedOnly.ok, true);
  if (learnedOnly.ok) {
    assert.equal(learnedOnly.data.logs.length, 0);
    assert.equal(learnedOnly.data.learnedEntries.length, 2);
  }

  const combined = validateLogUploadBatch({
    deviceId: 'dev_test_001',
    uploaderVersion: APP_VERSION,
    logs: [
      {
        clientLogId: 'log-1',
        timestamp: '2026-12-20T04:00:00.000Z',
        vote: 'like',
        challengeType: 'translate_text',
        resolvedDirection: 'en-it',
        promptText: 'Thank you',
        suggestedAnswer: 'Grazie',
        source: 'Kamus Lokal',
      },
    ],
    learnedEntries: [{ en: 'Thank you', it: 'Grazie' }],
  });
  assert.equal(combined.ok, true);
  if (combined.ok) {
    assert.equal(combined.data.logs.length, 1);
    assert.equal(combined.data.learnedEntries.length, 1);
  }

  // Empty batch (no logs and no learnedEntries) is rejected
  const emptyBatch = validateLogUploadBatch({
    deviceId: 'dev_test_001',
    logs: [],
    learnedEntries: [],
  });
  assert.equal(emptyBatch.ok, false);

  // Exceeding MAX_SYNC_LEARNED_BATCH_SIZE is rejected
  const oversizedLearned = validateLogUploadBatch({
    deviceId: 'dev_test_001',
    logs: [],
    learnedEntries: Array.from({ length: MAX_SYNC_LEARNED_BATCH_SIZE + 1 }, (_, i) => ({
      en: `Word ${i}`,
      it: `Parola ${i}`,
    })),
  });
  assert.equal(oversizedLearned.ok, false);

  // 3. No remaining "Auto-Learn Offline" label in generated extension or web app UI
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  for (const file of files) {
    assert.equal(
      /auto-learn\s+offline/i.test(file.content),
      false,
      `${file.path} should use "Auto-Learn" instead of "Auto-Learn Offline"`
    );
  }
  for (const relPath of [
    'src/components/CloudSyncPanel.tsx',
    'src/components/DictionaryView.tsx',
    'src/components/InstallGuideView.tsx',
  ]) {
    const src = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.equal(
      /auto-learn\s+offline/i.test(src),
      false,
      `${relPath} should not contain "Auto-Learn Offline"`
    );
  }

  // 4. Generated extension background.js & content.js bundle Auto-Learn sync + immediate lesson-complete flush
  const backgroundJs = byPath.get('background.js') || '';
  const contentJs = byPath.get('content.js') || '';
  for (const snippet of [
    'LOG_SYNC_LEARNED_BATCH_SIZE',
    'syncedLearnedHashes',
    'normalizeLearnedPairKeyBg',
    'buildCompactLearnedForUpload',
    'computeCompactLearnedSignature',
    'FLUSH_LOGS_ON_LESSON_COMPLETE',
    'flushAutoLogSyncImmediately',
    'logSyncPendingResync',
  ]) {
    assert.ok(backgroundJs.includes(snippet), `background.js missing ${snippet}`);
  }
  for (const snippet of [
    'isActiveLessonPath',
    'isLessonCompleteDomVisible',
    'flushBackgroundLogSyncNow',
    'checkLessonCompletionAndFlush',
    "type: 'FLUSH_LOGS_ON_LESSON_COMPLETE'",
    "flushBackgroundLogSyncNow('pagehide')",
    "document.addEventListener('visibilitychange'",
    "'syncedLearnedHashes'",
  ]) {
    assert.ok(contentJs.includes(snippet), `content.js missing ${snippet}`);
  }
  const persistStart = contentJs.indexOf('function persistLearnedEntry(');
  const persistEnd = contentJs.indexOf('function ', persistStart + 30);
  assert.ok(persistStart > 0 && persistEnd > persistStart);
  assert.ok(
    contentJs.slice(persistStart, persistEnd).includes('notifyBackgroundLogSync()'),
    'persistLearnedEntry must trigger notifyBackgroundLogSync()'
  );

  // 5. Server, DB schema, syncStore, and dashboard wire auto_learn_entries & pagination
  const schemaSrc = fs.readFileSync(path.resolve('src/db/schema.ts'), 'utf8');
  const syncStoreSrc = fs.readFileSync(path.resolve('src/db/syncStore.ts'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const panelSrc = fs.readFileSync(path.resolve('src/components/CloudSyncPanel.tsx'), 'utf8');

  assert.ok(schemaSrc.includes("pgTable(\n  'auto_learn_entries'") || schemaSrc.includes("'auto_learn_entries'"));
  assert.ok(syncStoreSrc.includes('acceptedLearned'));
  assert.ok(syncStoreSrc.includes('syncedLearnedKeys'));
  assert.ok(syncStoreSrc.includes('autoLearnPagination'));
  assert.ok(syncStoreSrc.includes('totalAutoLearn'));
  assert.ok(serverSrc.includes('autoLearnLimit'));
  assert.ok(serverSrc.includes('autoLearnOffset'));
  assert.ok(panelSrc.includes('autoLearnEntries'));

  // 6. All generated extension JS files parse cleanly
  for (const scriptName of ['dictionary.js', 'background.js', 'content.js', 'popup.js', 'options.js']) {
    const src = byPath.get(scriptName) || '';
    assert.doesNotThrow(() => new Function(src), `${scriptName} must be valid JavaScript`);
  }
});

test('live-log root-cause fixes: fill_blank mirror stripping & word-only typing, gapFill cloze, Auto-Learn guards, promoted vocabulary, and Nama Perangkat removal', () => {
  // 1. All 5 real v2.6.11 fill_blank cases extract ONLY the missing word while preserving full sentence context!
  const blankCases: Array<{ translation: string; template: string; expectedWord: string; expectedFull: string }> = [
    {
      translation: 'una situazione rischiosa',
      template: 'una situazione ___',
      expectedWord: 'rischiosa',
      expectedFull: 'una situazione rischiosa',
    },
    {
      translation: 'Questa ricetta è tua.',
      template: 'Questa è la tua ___.',
      expectedWord: 'ricetta',
      expectedFull: 'Questa è la tua ricetta.',
    },
    {
      translation: 'Dove hai detto di aver messo la libreria?',
      template: 'Dove hai detto di aver messo la ___?',
      expectedWord: 'libreria',
      expectedFull: 'Dove hai detto di aver messo la libreria?',
    },
    {
      translation: 'Forse Luca glieli porterà.',
      template: 'Forse Luca ___ porterà.',
      expectedWord: 'glieli',
      expectedFull: 'Forse Luca glieli porterà.',
    },
    {
      translation: 'La spesa per frequentare il corso di scienza è significativa.',
      template: 'La ___ per frequentare il corso di scienza è significativa.',
      expectedWord: 'spesa',
      expectedFull: 'La spesa per frequentare il corso di scienza è significativa.',
    },
  ];
  for (const c of blankCases) {
    const extracted = extractMissingBlankParts(c.translation, c.template);
    assert.ok(extracted, `extractMissingBlankParts failed for ${c.template}`);
    assert.deepEqual(extracted.missingParts, [c.expectedWord]);
    assert.equal(extracted.copyText, c.expectedWord);
    assert.equal(extracted.filledSentence, c.expectedFull);
  }

  // 2. Promoted Auto-Learn verified phrases & match_pairs vocabulary resolve offline in bundled lexicon
  const verifiedPrompts = [
    ['a risky situation', 'una situazione rischiosa'],
    ['This prescription is yours.', 'Questa è la tua ricetta.'],
    ['Where did you say you put the bookcase?', 'Dove hai detto di aver messo la libreria?'],
    ['Perhaps Luca will bring them to him.', 'Forse Luca glieli porterà.'],
    ['a blue jacket', 'un giubbotto blu'],
    ['The vegetables we will use tonight are frozen.', 'La verdura che useremo stasera è congelata.'],
    ['It is better to buy tickets in advance, not at the airport ticket office.', "È meglio comprare i biglietti in anticipo, non alla biglietteria dell'aeroporto."],
    ['Every detail left me astonished.', 'Ogni dettaglio mi ha lasciato stupefatto.'],
  ];
  for (const [en, it] of verifiedPrompts) {
    const hit = BILINGUAL_LEXICON.find(
      (e) => e.en.toLowerCase() === en.toLowerCase() && e.it.toLowerCase() === it.toLowerCase()
    );
    assert.ok(hit, `Expected promoted lexicon entry: ${en} -> ${it}`);
  }
  assert.equal(WORD_GLOSSARY_EN_TO_IT.bookcase, 'libreria');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.expense, 'spesa');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.syringe, 'siringa');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.throat, 'gola');

  // 3. Generated extension files enforce all root-cause fixes & remove Nama Perangkat UI
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const backgroundJs = byPath.get('background.js') || '';
  const contentJs = byPath.get('content.js') || '';
  const popupHtml = byPath.get('popup.html') || '';
  const popupJs = byPath.get('popup.js') || '';
  const optionsHtml = byPath.get('options.html') || '';
  const optionsJs = byPath.get('options.js') || '';

  // Mirror-node stripping & gapFill cloze extraction + safe word-only typing guardrail
  for (const snippet of [
    'function isDuolingoInputMirrorNode(',
    'node.contains && node.contains(inp)',
    '^rgba?\\(\\s*[^,]+,\\s*[^,]+,\\s*[^,]+,\\s*([0-9.]+)(%?)\\s*\\)$',
    'function extractGapFillBlankTemplate(',
    'isGapFillChoice',
    'effectiveBlankParts',
    'Kata isian belum terisolasi',
    '(pWords >= 3 && aWords <= 1)',
    'isGapFillChallenge',
    'isGapFillCorrection',
    'gapFillSnapshot',
  ]) {
    assert.ok(contentJs.includes(snippet), `content.js missing ${snippet}`);
  }

  // match_pairs fast-path, gapFill/tapComplete fallback guard, and 20s AI timeout
  assert.ok(backgroundJs.includes("fastPairs.data.aiStatus = 'fast_online'"));
  assert.ok(backgroundJs.includes('runGeminiAttempt(20000)'));
  assert.ok(backgroundJs.includes('if (blankTemplate && clozeOptions.length > 0)'));

  // Nama Perangkat (deviceLabel) UI completely removed from popup, options, and upload payload
  assert.equal(popupHtml.includes('sync-device-label'), false);
  assert.equal(popupHtml.includes('Nama perangkat'), false);
  assert.equal(optionsHtml.includes('opt-sync-device-label'), false);
  assert.equal(optionsHtml.includes('Nama Perangkat'), false);
  assert.equal(popupJs.includes('deviceLabel'), false);
  assert.equal(optionsJs.includes('deviceLabel'), false);
  assert.equal(backgroundJs.includes('deviceLabel'), false);

  // All 5 generated JS scripts parse cleanly
  for (const scriptName of ['dictionary.js', 'background.js', 'content.js', 'popup.js', 'options.js']) {
    const src = byPath.get(scriptName) || '';
    assert.doesNotThrow(() => new Function(src), `${scriptName} must be valid JavaScript`);
  }
});

test('v2.6.14 fixes Dislike non-blocking UX, tapComplete, gapFill single-blank, fill_blank/Another-correct-solution shadow eval, word-bank idioms, and promoted vocabulary', () => {
  // 1. Word-bank idiom alignment rewrites handle real v2.6.13 misses
  const wbThinkSo = alignWordBankToTiles(
    'Beh, non penso',
    ['Beh', 'penso', 'di', 'no', 'mai', 'bene'],
    "Well, I don't think so."
  );
  assert.equal(wbThinkSo.fullyMatched, true);
  assert.deepEqual(wbThinkSo.wordOrder, ['Beh', 'penso', 'di', 'no']);

  const wbRelax = alignWordBankToTiles(
    'The habit of reading relaxes me so much',
    ['The', 'habit', 'of', 'reading', 'relaxes', 'me', 'a', 'lot', 'So', 'very'],
    "L'abitudine di leggere mi rilassa tanto."
  );
  assert.equal(wbRelax.fullyMatched, true);
  assert.deepEqual(wbRelax.wordOrder, ['The', 'habit', 'of', 'reading', 'relaxes', 'me', 'a', 'lot']);

  const wbCouch = alignWordBankToTiles(
    'As to where to put the couch, what do you prefer?',
    ['As', 'for', 'where', 'to', 'put', 'the', 'couch', 'what', 'do', 'you', 'prefer'],
    'Riguardo a dove mettere il divano, cosa preferisci?'
  );
  assert.equal(wbCouch.fullyMatched, true);
  assert.deepEqual(wbCouch.wordOrder, [
    'As', 'for', 'where', 'to', 'put', 'the', 'couch', 'what', 'do', 'you', 'prefer',
  ]);

  // 2. Promoted v2.6.13 verified phrases & glossary words resolve directly offline
  assert.equal(WORD_GLOSSARY_EN_TO_IT.habit, 'abitudine');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.plot, 'trama');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.confusion, 'confusione');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.couch, 'divano');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.laundry, 'bucato');

  for (const [en, it] of [
    ["Well, I don't think so.", 'Beh, penso di no.'],
    ['As for where to put the couch, what do you prefer?', 'Riguardo a dove mettere il divano, cosa preferisci?'],
    ['The habit of reading relaxes me a lot.', "L'abitudine di leggere mi rilassa tanto."],
    ['Moving homes can change many habits.', 'Cambiare casa può cambiare molte abitudini.'],
    ['daily habits', 'le abitudini quotidiane'],
    ['They say that the music is very beautiful.', 'Dicono che la musica è bellissima.'],
    ['This is the ninth company that I am contacting.', 'Questa è la nona impresa che contatto.'],
    ['So much confusion makes it difficult to find the keys.', 'Tanta confusione rende difficile trovare le chiavi.'],
  ]) {
    const hit = BILINGUAL_LEXICON.find(
      (e) => e.en.toLowerCase() === en.toLowerCase() && e.it.toLowerCase() === it.toLowerCase()
    );
    assert.ok(hit, `Expected promoted v2.6.14 lexicon entry: ${en} -> ${it}`);
  }

  // 3. Extension source checks for Dislike UX, tapComplete, gapFill, shadow eval, and 5xx retry
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const backgroundJs = byPath.get('background.js') || '';
  const contentJs = byPath.get('content.js') || '';

  for (const snippet of [
    'function attachScreenshotLater(',
    'correctionDraft',
    'correctionEpoch',
    'shouldShowFeedbackBar',
    'function extractTapCompleteBlankTemplate(',
    'tapCompleteSnapshot',
    'hasAnyEditableInput',
    'matchesAnySuggestedForm',
    'checkBannerVisible',
    'isTapCompleteChallenge',
    'emptyBoxCandidates.length === 1',
  ]) {
    assert.ok(contentJs.includes(snippet), `content.js missing v2.6.14 snippet: ${snippet}`);
  }
  assert.ok(backgroundJs.includes('attempt.retryable'));
  assert.ok(backgroundJs.includes('runGeminiAttempt(16000)'));
});

test('v2.6.16 fixes match_pairs auto-answer, manual correction keyboard shield, glued tapComplete slots, Story Mode Italian/arrange, dictionary gaps, and unsupported course auto-pause', () => {
  // 1. Unsupported course detection (strictly positive on non-EN/IT, zero false positives on EN<->IT)
  const koScript = detectUnsupportedCourse({
    samples: ['It is a big cell phone.', '가 큰핸드폰이에요'],
  });
  assert.equal(koScript.unsupported, true);
  assert.equal(koScript.langCode, 'ko');
  assert.equal(koScript.languageName, 'Bahasa Korea');

  const esAttr = detectUnsupportedCourse({ langAttrs: ['en', 'es-MX'] });
  assert.equal(esAttr.unsupported, true);
  assert.equal(esAttr.langCode, 'es');

  const frHeader = detectUnsupportedCourse({ instruction: 'Write this in French' });
  assert.equal(frHeader.unsupported, true);
  assert.equal(frHeader.langCode, 'fr');

  const deStoryUrl = detectUnsupportedCourse({ pathname: '/stories/en-de-guten-tag' });
  assert.equal(deStoryUrl.unsupported, true);
  assert.equal(deStoryUrl.langCode, 'de');

  // Zero false positives on genuine EN <-> IT lessons (including foreign-nationality vocabulary)
  assert.equal(
    detectUnsupportedCourse({
      langAttrs: ['en', 'it'],
      instruction: 'Write this in Italian',
      samples: ['The plot of the French comedy is really funny.', 'tedesco', 'La nostra famiglia'],
      pathname: '/stories/en-it-buongiorno',
    }).unsupported,
    false
  );

  // 2. Glued tapComplete slot token stripping (all 4 real v2.6.15 live-log cases)
  assert.equal(
    stripGluedWordBankSlotFromPrompt('My daycouchjuicename was long and stressful!', [
      'day',
      'couch',
      'juice',
      'name',
    ]),
    'My ___ was long and stressful!'
  );
  assert.equal(
    stripGluedWordBankSlotFromPrompt('When I have firecheesesoaptime, I walk my dog.', [
      'cheese',
      'soap',
      'time',
      'fire',
    ]),
    'When I have ___, I walk my dog.'
  );
  assert.equal(
    stripGluedWordBankSlotFromPrompt('Tom, you need to surfsellswimsee a therapist.', [
      'swim',
      'surf',
      'sell',
      'see',
    ]),
    'Tom, you need to ___ a therapist.'
  );
  assert.equal(
    stripGluedWordBankSlotFromPrompt('My doctor recommended a lot of jewelrylaundrypainrest!', [
      'laundry',
      'jewelry',
      'pain',
      'rest',
    ]),
    'My doctor recommended a lot of ___!'
  );
  assert.equal(
    stripGluedWordBankSlotFromPrompt('My day was long and stressful!', ['day', 'couch', 'juice', 'name']),
    'My day was long and stressful!'
  );

  // 3. Italian collective noun possessive article rewrite ("con la tua famiglia")
  const wbFamily = alignWordBankToTiles(
    'Ti divertivi con tua famiglia',
    ['Ti', 'divertivi', 'con', 'la', 'tua', 'famiglia'],
    'Were you having fun with your family?'
  );
  assert.equal(wbFamily.fullyMatched, true);
  assert.deepEqual(wbFamily.wordOrder, ['Ti', 'divertivi', 'con', 'la', 'tua', 'famiglia']);

  // 4. Dictionary fixes (tedesco -> german, un modulo breve -> a short form)
  assert.equal(WORD_GLOSSARY_EN_TO_IT.german, 'tedesco');
  assert.equal(WORD_GLOSSARY_EN_TO_IT.anxiety, 'ansia');
  const moduloEntry = BILINGUAL_LEXICON.find(
    (e) => e.it.toLowerCase() === 'un modulo breve' && e.en.toLowerCase() === 'a short form'
  );
  assert.ok(moduloEntry, 'Expected un modulo breve -> a short form in BILINGUAL_LEXICON');

  // 5. Generated extension checks (match_pairs auto-answer, keyboard shield, unsupported_course, Story Mode fixes)
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const dictJs = byPath.get('dictionary.js') || '';
  const contentJs = byPath.get('content.js') || '';

  assert.ok(dictJs.includes('detectUnsupportedCourse'));
  assert.ok(dictJs.includes('stripGluedWordBankSlotFromPrompt'));
  assert.ok(dictJs.includes('classifyStoryInstruction'));
  for (const snippet of [
    'const matchPairs =',
    'Array.isArray(data.matchedPairs)',
    'const pairsToInsert =',
    'juniors-hints-feedback-portal',
    'openFeedbackPortal',
    "data.type === 'unsupported_course'",
    'classifyStoryInstruction(',
    'stripGluedWordBankSlotFromPrompt',
  ]) {
    assert.ok(contentJs.includes(snippet), `content.js missing v2.6.16+ snippet: ${snippet}`);
  }
});





