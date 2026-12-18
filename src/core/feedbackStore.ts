import { CourseDirection } from './bilingualData';
import { EXTENSION_VERSION } from './version';

export { EXTENSION_VERSION };
export const FEEDBACK_LOGS_STORAGE_KEY = 'juniors_hints_feedback_logs_v1';
export const DISLIKED_ANSWERS_STORAGE_KEY = 'juniors_hints_disliked_answers_v1';
export const MAX_DISLIKES_BEFORE_GIVE_UP = 3;
export const MAX_FEEDBACK_LOGS = 500;
export const MAX_DISLIKED_KEYS = 400;
export const MAX_SCREENSHOTS_STORED = 15;
export const MAX_SCREENSHOT_DATA_URL_LEN = 260_000;

export type FeedbackVote = 'like' | 'dislike';
export type FeedbackCaptureMode = 'manual' | 'passive_collapsed' | 'passive_expanded';
export type PassiveEvaluationOutcome = 'eval_match' | 'eval_mismatch' | 'eval_missed' | 'learned_only';
export type AiTraceStatus =
  | 'ok'
  | 'auth_redirect'
  | 'quota_exceeded'
  | 'http_error'
  | 'network_error'
  | 'timeout'
  | 'disabled'
  | 'local_only'
  | 'not_needed';
export type ConfidenceLevel = 'high' | 'medium' | 'low';
export type DuolingoVerdict = 'correct' | 'incorrect';
export type FailureCategory =
  | 'ai_unreachable'
  | 'direction_bug'
  | 'tile_alignment_miss'
  | 'choice_unmatched'
  | 'translator_miss'
  | 'scraper_or_unknown';

export interface FeedbackScreenshotMeta {
  width: number;
  height: number;
  sizeKB: number;
  capturedAt: string;
}

export interface FeedbackDomSnapshot {
  urlPath: string;
  challengeTestAttr: string;
  headerText: string;
  inputKinds: string[];
  elementCounts: {
    choices: number;
    textTokens: number;
    audioTokens: number;
    textInputs: number;
    storyLines: number;
  };
  sampleDataTests: string[];
}

export interface FeedbackRecord {
  id: string;
  timestamp: string;
  extensionVersion: string;
  vote: FeedbackVote;
  captureMode?: FeedbackCaptureMode;
  popupCollapsed?: boolean;
  passiveOutcome?: PassiveEvaluationOutcome;
  learnedToDictionary?: boolean;
  attemptNumber: number;
  gaveUp: boolean;
  challengeType: string;
  directionMode: string;
  resolvedDirection: CourseDirection;
  promptText: string;
  suggestedAnswer: string;
  rejectedAnswers: string[];
  source: string;
  choiceIndex?: number;
  choices?: string[];
  wordBank?: string[];
  leftColumn?: string[];
  rightColumn?: string[];
  blankTemplate?: string;
  storyContext?: string[];
  domSnapshot?: FeedbackDomSnapshot;
  userCorrectAnswer?: string;
  userSubmittedAnswer?: string;
  duolingoOfficialAnswer?: string;
  duolingoVerdict?: DuolingoVerdict;
  aiStatus?: AiTraceStatus;
  rawCandidates?: string[];
  confidenceLevel?: ConfidenceLevel;
  failureCategory?: FailureCategory;
  screenshotDataUrl?: string;
  screenshotMeta?: FeedbackScreenshotMeta;
}

export type DislikedAnswersMap = Record<string, string[]>;

export interface ChallengeTypeStats {
  challengeType: string;
  likes: number;
  dislikes: number;
  gaveUps: number;
}

export interface ExtensionVersionStats {
  version: string;
  total: number;
  likes: number;
  dislikes: number;
  passiveCaptures: number;
  passiveMatches: number;
  passiveMismatches: number;
  passiveMisses: number;
}

export interface FeedbackAnalysisReport {
  app: "Junior's Hints";
  reportType: 'feedback-analysis';
  schemaVersion: '1.2.0';
  extensionVersion: string;
  versionsPresent: string[];
  exportedAt: string;
  compactExport?: boolean;
  summary: {
    totalVotes: number;
    totalLikes: number;
    totalDislikes: number;
    totalGaveUp: number;
    totalWithCorrection: number;
    totalOfficialCaptured: number;
    totalPassiveCaptures: number;
    totalPassiveCollapsed: number;
    totalPassiveMatches: number;
    totalPassiveMismatches: number;
    totalPassiveMisses: number;
    totalLearnedFromPassive: number;
    totalAiServerHits: number;
    totalWithScreenshot: number;
    likeRatePercent: number | null;
    uniqueDislikedChallenges: number;
    byExtensionVersion: ExtensionVersionStats[];
    byChallengeType: ChallengeTypeStats[];
    bySource: Array<{ source: string; likes: number; dislikes: number }>;
    byAiStatus: Array<{ status: string; count: number }>;
    byFailureCategory: Array<{ category: string; count: number }>;
  };
  dislikedAnswers: DislikedAnswersMap;
  recentGaveUpCases: FeedbackRecord[];
  recentCorrectionCases: FeedbackRecord[];
  recentOfficialCaptureCases: FeedbackRecord[];
  recentPassiveLessons: FeedbackRecord[];
  recentPassiveMismatchCases: FeedbackRecord[];
  recentPassiveMissCases: FeedbackRecord[];
  feedbackLogs: FeedbackRecord[];
}

export function normalizeFeedbackText(text: string): string {
  return String(text || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()]/g, '')
    .replace(/\s+/g, ' ');
}

export function makeFeedbackChallengeKey(
  challengeType: string,
  direction: CourseDirection,
  promptText: string
): string {
  return `${String(challengeType || 'unknown').trim().toLowerCase()}|${direction}|${normalizeFeedbackText(promptText).slice(0, 180)}`;
}

/**
 * Direction-agnostic session key so flipping auto direction on retry never resets the 3x Dislike counter.
 */
export function makeDirectionAgnosticSessionKey(
  challengeType: string,
  promptText: string
): string {
  return `${String(challengeType || 'unknown').trim().toLowerCase()}|${normalizeFeedbackText(promptText).slice(0, 180)}`;
}

export function isValidScreenshotDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < 40 || value.length > MAX_SCREENSHOT_DATA_URL_LEN) return false;
  return /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(value);
}

export function pruneOldScreenshots(
  logs: FeedbackRecord[],
  maxCount = MAX_SCREENSHOTS_STORED
): FeedbackRecord[] {
  let kept = 0;
  return logs.map((rec) => {
    if (!rec.screenshotDataUrl) return rec;
    if (kept < maxCount) {
      kept += 1;
      return rec;
    }
    const { screenshotDataUrl: _drop, screenshotMeta: _dropMeta, ...rest } = rec;
    return rest;
  });
}

export function isAnswerRejected(answer: string, rejectedAnswers: string[]): boolean {
  const normAns = normalizeFeedbackText(answer);
  if (!normAns || !Array.isArray(rejectedAnswers) || rejectedAnswers.length === 0) {
    return false;
  }
  return rejectedAnswers.some((r) => normalizeFeedbackText(r) === normAns);
}

export function addRejectedAnswer(
  map: DislikedAnswersMap,
  challengeKey: string,
  answer: string
): DislikedAnswersMap {
  const cleanAnswer = String(answer || '').trim().slice(0, 300);
  if (!challengeKey || !cleanAnswer) return map;
  const existing = Array.isArray(map[challengeKey]) ? map[challengeKey] : [];
  if (isAnswerRejected(cleanAnswer, existing)) {
    return map;
  }
  const nextList = [...existing, cleanAnswer].slice(-12);
  const nextMap: DislikedAnswersMap = { ...map, [challengeKey]: nextList };
  const keys = Object.keys(nextMap);
  if (keys.length > MAX_DISLIKED_KEYS) {
    delete nextMap[keys[0]];
  }
  return nextMap;
}

export function getRejectedAnswersForKey(
  map: DislikedAnswersMap,
  challengeKey: string
): string[] {
  const list = map[challengeKey];
  return Array.isArray(list) ? list : [];
}

const VALID_AI_STATUSES = new Set<string>([
  'ok',
  'auth_redirect',
  'quota_exceeded',
  'http_error',
  'network_error',
  'timeout',
  'disabled',
  'local_only',
  'not_needed',
]);

const VALID_CONFIDENCE_LEVELS = new Set<string>(['high', 'medium', 'low']);

const VALID_CAPTURE_MODES = new Set<string>([
  'manual',
  'passive_collapsed',
  'passive_expanded',
]);

const VALID_PASSIVE_OUTCOMES = new Set<string>([
  'eval_match',
  'eval_mismatch',
  'eval_missed',
  'learned_only',
]);

const VALID_FAILURE_CATEGORIES = new Set<string>([
  'ai_unreachable',
  'direction_bug',
  'tile_alignment_miss',
  'choice_unmatched',
  'translator_miss',
  'scraper_or_unknown',
]);

export function evaluatePassiveDuolingoOutcome(input: {
  suggestedAnswer?: string;
  verifiedAnswer?: string;
  fullSentence?: string;
}): PassiveEvaluationOutcome {
  const normVerified = normalizeFeedbackText(input.verifiedAnswer || '');
  const normSuggested = normalizeFeedbackText(input.suggestedAnswer || '');
  const normFull = normalizeFeedbackText(input.fullSentence || '');

  if (!normSuggested && !normFull) {
    return 'eval_missed';
  }
  if (!normVerified) {
    return 'learned_only';
  }
  if (
    (normSuggested && normSuggested === normVerified) ||
    (normFull && normFull === normVerified)
  ) {
    return 'eval_match';
  }
  return 'eval_mismatch';
}

export function classifyFailureCategory(input: {
  vote: FeedbackVote;
  challengeType: string;
  resolvedDirection: CourseDirection;
  promptText: string;
  suggestedAnswer: string;
  source?: string;
  aiStatus?: AiTraceStatus;
  confidenceLevel?: ConfidenceLevel;
  choices?: string[];
  choiceIndex?: number;
  wordBank?: string[];
  rawCandidates?: string[];
  domSnapshot?: FeedbackDomSnapshot;
}): FailureCategory | undefined {
  if (input.vote !== 'dislike') return undefined;

  if (!input.promptText.trim()) {
    return 'scraper_or_unknown';
  }

  const header = (input.domSnapshot?.headerText || '').toLowerCase();
  if (
    (/write this in english|translate.*english|traduci in inglese/.test(header) &&
      input.resolvedDirection !== 'it-en') ||
    (/write this in italian|translate.*italian|traduci in italiano/.test(header) &&
      input.resolvedDirection !== 'en-it')
  ) {
    return 'direction_bug';
  }

  if (
    (input.challengeType === 'multiple_choice' || input.challengeType === 'story_mode') &&
    Array.isArray(input.choices) &&
    input.choices.length > 0 &&
    typeof input.choiceIndex !== 'number'
  ) {
    return 'choice_unmatched';
  }

  if (
    input.challengeType === 'word_bank' &&
    Array.isArray(input.wordBank) &&
    input.wordBank.length > 0
  ) {
    if (input.confidenceLevel === 'low') {
      return 'tile_alignment_miss';
    }
    if (Array.isArray(input.rawCandidates) && input.rawCandidates.length > 0) {
      const rawNorm = normalizeFeedbackText(input.rawCandidates[0]);
      const ansNorm = normalizeFeedbackText(input.suggestedAnswer);
      if (rawNorm && ansNorm && rawNorm !== ansNorm) {
        return 'tile_alignment_miss';
      }
    }
  }

  if (
    input.aiStatus === 'auth_redirect' ||
    input.aiStatus === 'quota_exceeded' ||
    input.aiStatus === 'http_error' ||
    input.aiStatus === 'network_error' ||
    input.aiStatus === 'timeout'
  ) {
    return 'ai_unreachable';
  }

  if (
    input.source &&
    /terjemahan daring|glosarium|kamus lokal|auto-learn/i.test(input.source)
  ) {
    return 'translator_miss';
  }

  return 'scraper_or_unknown';
}

export function createFeedbackRecord(input: {
  vote: FeedbackVote;
  captureMode?: FeedbackCaptureMode;
  popupCollapsed?: boolean;
  passiveOutcome?: PassiveEvaluationOutcome;
  learnedToDictionary?: boolean;
  attemptNumber: number;
  gaveUp?: boolean;
  challengeType: string;
  directionMode: string;
  resolvedDirection: CourseDirection;
  promptText: string;
  suggestedAnswer: string;
  rejectedAnswers: string[];
  source: string;
  choiceIndex?: number;
  choices?: string[];
  wordBank?: string[];
  leftColumn?: string[];
  rightColumn?: string[];
  blankTemplate?: string;
  storyContext?: string[];
  domSnapshot?: FeedbackDomSnapshot;
  userCorrectAnswer?: string;
  userSubmittedAnswer?: string;
  duolingoOfficialAnswer?: string;
  duolingoVerdict?: DuolingoVerdict;
  aiStatus?: AiTraceStatus;
  rawCandidates?: string[];
  confidenceLevel?: ConfidenceLevel;
  failureCategory?: FailureCategory;
  screenshotDataUrl?: string;
  screenshotMeta?: FeedbackScreenshotMeta;
  extensionVersion?: string;
}): FeedbackRecord {
  const cleanCorrection =
    typeof input.userCorrectAnswer === 'string' && input.userCorrectAnswer.trim()
      ? input.userCorrectAnswer.trim().slice(0, 400)
      : undefined;
  const cleanSubmitted =
    typeof input.userSubmittedAnswer === 'string' && input.userSubmittedAnswer.trim()
      ? input.userSubmittedAnswer.trim().slice(0, 400)
      : undefined;
  const cleanOfficial =
    typeof input.duolingoOfficialAnswer === 'string' && input.duolingoOfficialAnswer.trim()
      ? input.duolingoOfficialAnswer.trim().slice(0, 400)
      : undefined;
  const cleanCaptureMode =
    input.captureMode && VALID_CAPTURE_MODES.has(input.captureMode)
      ? input.captureMode
      : undefined;
  const cleanPassiveOutcome =
    input.passiveOutcome && VALID_PASSIVE_OUTCOMES.has(input.passiveOutcome)
      ? input.passiveOutcome
      : undefined;
  const cleanScreenshot = isValidScreenshotDataUrl(input.screenshotDataUrl)
    ? input.screenshotDataUrl
    : undefined;
  const cleanRawCandidates = Array.isArray(input.rawCandidates)
    ? input.rawCandidates
        .map((c) => String(c || '').trim().slice(0, 260))
        .filter(Boolean)
        .slice(0, 5)
    : undefined;
  const cleanAiStatus =
    input.aiStatus && VALID_AI_STATUSES.has(input.aiStatus) ? input.aiStatus : undefined;
  const cleanConfidence =
    input.confidenceLevel && VALID_CONFIDENCE_LEVELS.has(input.confidenceLevel)
      ? input.confidenceLevel
      : undefined;
  const resolvedCategory =
    input.failureCategory && VALID_FAILURE_CATEGORIES.has(input.failureCategory)
      ? input.failureCategory
      : classifyFailureCategory({
          vote: input.vote,
          challengeType: input.challengeType,
          resolvedDirection: input.resolvedDirection === 'it-en' ? 'it-en' : 'en-it',
          promptText: input.promptText,
          suggestedAnswer: input.suggestedAnswer,
          source: input.source,
          aiStatus: cleanAiStatus,
          confidenceLevel: cleanConfidence,
          choices: input.choices,
          choiceIndex: input.choiceIndex,
          wordBank: input.wordBank,
          rawCandidates: cleanRawCandidates,
          domSnapshot: input.domSnapshot,
        });

  return {
    id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    extensionVersion: input.extensionVersion || EXTENSION_VERSION,
    vote: input.vote,
    ...(cleanCaptureMode ? { captureMode: cleanCaptureMode } : {}),
    ...(typeof input.popupCollapsed === 'boolean' ? { popupCollapsed: input.popupCollapsed } : {}),
    ...(cleanPassiveOutcome ? { passiveOutcome: cleanPassiveOutcome } : {}),
    ...(typeof input.learnedToDictionary === 'boolean'
      ? { learnedToDictionary: input.learnedToDictionary }
      : {}),
    attemptNumber: Math.max(1, Math.min(MAX_DISLIKES_BEFORE_GIVE_UP, Math.floor(input.attemptNumber || 1))),
    gaveUp: Boolean(input.gaveUp),
    challengeType: String(input.challengeType || 'unknown').slice(0, 48),
    directionMode: String(input.directionMode || 'auto').slice(0, 16),
    resolvedDirection: input.resolvedDirection === 'it-en' ? 'it-en' : 'en-it',
    promptText: String(input.promptText || '').trim().slice(0, 400),
    suggestedAnswer: String(input.suggestedAnswer || '').trim().slice(0, 400),
    rejectedAnswers: (input.rejectedAnswers || [])
      .map((s) => String(s || '').trim().slice(0, 300))
      .filter(Boolean)
      .slice(-12),
    source: String(input.source || 'Tidak diketahui').trim().slice(0, 80),
    ...(typeof input.choiceIndex === 'number' ? { choiceIndex: input.choiceIndex } : {}),
    ...(Array.isArray(input.choices) && input.choices.length > 0
      ? { choices: input.choices.slice(0, 8) }
      : {}),
    ...(Array.isArray(input.wordBank) && input.wordBank.length > 0
      ? { wordBank: input.wordBank.slice(0, 24) }
      : {}),
    ...(Array.isArray(input.leftColumn) && input.leftColumn.length > 0
      ? { leftColumn: input.leftColumn.slice(0, 10) }
      : {}),
    ...(Array.isArray(input.rightColumn) && input.rightColumn.length > 0
      ? { rightColumn: input.rightColumn.slice(0, 10) }
      : {}),
    ...(input.blankTemplate ? { blankTemplate: input.blankTemplate.slice(0, 400) } : {}),
    ...(Array.isArray(input.storyContext) && input.storyContext.length > 0
      ? { storyContext: input.storyContext.slice(-8) }
      : {}),
    ...(input.domSnapshot ? { domSnapshot: input.domSnapshot } : {}),
    ...(cleanCorrection ? { userCorrectAnswer: cleanCorrection } : {}),
    ...(cleanSubmitted ? { userSubmittedAnswer: cleanSubmitted } : {}),
    ...(cleanOfficial ? { duolingoOfficialAnswer: cleanOfficial } : {}),
    ...(input.duolingoVerdict === 'correct' || input.duolingoVerdict === 'incorrect'
      ? { duolingoVerdict: input.duolingoVerdict }
      : {}),
    ...(cleanAiStatus ? { aiStatus: cleanAiStatus } : {}),
    ...(cleanRawCandidates && cleanRawCandidates.length > 0
      ? { rawCandidates: cleanRawCandidates }
      : {}),
    ...(cleanConfidence ? { confidenceLevel: cleanConfidence } : {}),
    ...(resolvedCategory ? { failureCategory: resolvedCategory } : {}),
    ...(cleanScreenshot ? { screenshotDataUrl: cleanScreenshot } : {}),
    ...(cleanScreenshot && input.screenshotMeta ? { screenshotMeta: input.screenshotMeta } : {}),
  };
}

export function applyUserCorrectionToLogs(
  logs: FeedbackRecord[],
  params: {
    challengeType: string;
    directionMode?: string;
    resolvedDirection: CourseDirection;
    promptText: string;
    suggestedAnswer?: string;
    source?: string;
    correctAnswer: string;
    choices?: string[];
    wordBank?: string[];
  }
): FeedbackRecord[] {
  const cleanCorrect = String(params.correctAnswer || '').trim().slice(0, 400);
  if (!cleanCorrect) return logs;

  const targetSessionKey = makeDirectionAgnosticSessionKey(
    params.challengeType,
    params.promptText
  );
  const idx = logs.findIndex(
    (rec) =>
      makeDirectionAgnosticSessionKey(rec.challengeType, rec.promptText) === targetSessionKey
  );

  if (idx !== -1) {
    const next = [...logs];
    next[idx] = {
      ...next[idx],
      userCorrectAnswer: cleanCorrect,
    };
    return next;
  }

  const created = createFeedbackRecord({
    vote: 'dislike',
    attemptNumber: 1,
    gaveUp: false,
    challengeType: params.challengeType,
    directionMode: params.directionMode || 'auto',
    resolvedDirection: params.resolvedDirection,
    promptText: params.promptText,
    suggestedAnswer: params.suggestedAnswer || '',
    rejectedAnswers: params.suggestedAnswer ? [params.suggestedAnswer] : [],
    source: params.source || 'Koreksi Pengguna',
    choices: params.choices,
    wordBank: params.wordBank,
    userCorrectAnswer: cleanCorrect,
  });

  return [created, ...logs].slice(0, MAX_FEEDBACK_LOGS);
}

export function applyOfficialDuolingoVerdictToLogs(
  logs: FeedbackRecord[],
  params: {
    challengeType: string;
    directionMode?: string;
    resolvedDirection: CourseDirection;
    promptText: string;
    suggestedAnswer?: string;
    fullSentence?: string;
    source?: string;
    verdict: DuolingoVerdict;
    officialAnswer?: string;
    userSubmittedAnswer?: string;
    popupCollapsed?: boolean;
    learnedToDictionary?: boolean;
    choices?: string[];
    wordBank?: string[];
    aiStatus?: AiTraceStatus;
    rawCandidates?: string[];
    confidenceLevel?: ConfidenceLevel;
    extensionVersion?: string;
  }
): FeedbackRecord[] {
  const cleanOfficial =
    typeof params.officialAnswer === 'string' && params.officialAnswer.trim()
      ? params.officialAnswer.trim().slice(0, 400)
      : undefined;
  const cleanSubmitted =
    typeof params.userSubmittedAnswer === 'string' && params.userSubmittedAnswer.trim()
      ? params.userSubmittedAnswer.trim().slice(0, 400)
      : undefined;
  const verifiedAnswer = cleanOfficial || (params.verdict === 'correct' ? cleanSubmitted : undefined);
  const passiveOutcome = verifiedAnswer
    ? evaluatePassiveDuolingoOutcome({
        suggestedAnswer: params.suggestedAnswer,
        fullSentence: params.fullSentence,
        verifiedAnswer,
      })
    : undefined;

  const targetSessionKey = makeDirectionAgnosticSessionKey(
    params.challengeType,
    params.promptText
  );
  const idx = logs.findIndex(
    (rec) =>
      makeDirectionAgnosticSessionKey(rec.challengeType, rec.promptText) === targetSessionKey
  );

  if (idx !== -1) {
    const next = [...logs];
    next[idx] = {
      ...next[idx],
      duolingoVerdict: params.verdict,
      ...(verifiedAnswer ? { duolingoOfficialAnswer: verifiedAnswer } : {}),
      ...(cleanSubmitted ? { userSubmittedAnswer: cleanSubmitted } : {}),
      ...(passiveOutcome ? { passiveOutcome } : {}),
      ...(typeof params.learnedToDictionary === 'boolean'
        ? { learnedToDictionary: params.learnedToDictionary }
        : {}),
    };
    return next;
  }

  // Record passive lesson whenever Duolingo provides a verified correct answer (either from Check-incorrect official solution or Check-correct verified submission)
  if (!verifiedAnswer) {
    return logs;
  }

  const cleanSuggested = (params.suggestedAnswer || '').trim();
  const outcome = passiveOutcome || 'learned_only';
  const captureMode: FeedbackCaptureMode = params.popupCollapsed
    ? 'passive_collapsed'
    : 'passive_expanded';

  const created = createFeedbackRecord({
    vote: outcome === 'eval_match' ? 'like' : 'dislike',
    captureMode,
    popupCollapsed: Boolean(params.popupCollapsed),
    passiveOutcome: outcome,
    learnedToDictionary: Boolean(params.learnedToDictionary),
    attemptNumber: 1,
    gaveUp: false,
    challengeType: params.challengeType,
    directionMode: params.directionMode || 'auto',
    resolvedDirection: params.resolvedDirection,
    promptText: params.promptText,
    suggestedAnswer: cleanSuggested,
    rejectedAnswers:
      outcome === 'eval_mismatch' && cleanSuggested ? [cleanSuggested] : [],
    source: params.source || (params.popupCollapsed ? 'Belajar Pasif (Terlipat)' : 'Banner Resmi Duolingo'),
    choices: params.choices,
    wordBank: params.wordBank,
    duolingoVerdict: params.verdict,
    duolingoOfficialAnswer: verifiedAnswer,
    userSubmittedAnswer: cleanSubmitted,
    aiStatus: params.aiStatus || (params.popupCollapsed ? 'local_only' : undefined),
    rawCandidates: params.rawCandidates,
    confidenceLevel: params.confidenceLevel,
    extensionVersion: params.extensionVersion,
  });

  return [created, ...logs].slice(0, MAX_FEEDBACK_LOGS);
}

export function sanitizeFeedbackLogs(rawList: unknown): FeedbackRecord[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: FeedbackRecord[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const vote = rec.vote === 'like' || rec.vote === 'dislike' ? rec.vote : null;
    if (!vote) continue;

    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().slice(0, 64)
        : `fb-${out.length}-${Date.now()}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const timestamp =
      typeof rec.timestamp === 'string' && rec.timestamp.trim()
        ? rec.timestamp.trim().slice(0, 40)
        : new Date().toISOString();

    const record: FeedbackRecord = {
      id,
      timestamp,
      extensionVersion:
        typeof rec.extensionVersion === 'string' && rec.extensionVersion.trim()
          ? rec.extensionVersion.trim().slice(0, 20)
          : 'unknown',
      vote,
      attemptNumber:
        typeof rec.attemptNumber === 'number' && Number.isFinite(rec.attemptNumber)
          ? Math.max(1, Math.min(10, Math.floor(rec.attemptNumber)))
          : 1,
      gaveUp: Boolean(rec.gaveUp),
      challengeType:
        typeof rec.challengeType === 'string' && rec.challengeType.trim()
          ? rec.challengeType.trim().slice(0, 48)
          : 'unknown',
      directionMode:
        typeof rec.directionMode === 'string' && rec.directionMode.trim()
          ? rec.directionMode.trim().slice(0, 16)
          : 'auto',
      resolvedDirection: rec.resolvedDirection === 'it-en' ? 'it-en' : 'en-it',
      promptText: typeof rec.promptText === 'string' ? rec.promptText.trim().slice(0, 400) : '',
      suggestedAnswer:
        typeof rec.suggestedAnswer === 'string' ? rec.suggestedAnswer.trim().slice(0, 400) : '',
      rejectedAnswers: Array.isArray(rec.rejectedAnswers)
        ? rec.rejectedAnswers
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim().slice(0, 300))
            .slice(-12)
        : [],
      source:
        typeof rec.source === 'string' && rec.source.trim()
          ? rec.source.trim().slice(0, 80)
          : 'Tidak diketahui',
    };

    if (typeof rec.choiceIndex === 'number' && Number.isFinite(rec.choiceIndex)) {
      record.choiceIndex = rec.choiceIndex;
    }
    if (Array.isArray(rec.choices)) {
      record.choices = rec.choices
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, 8);
    }
    if (Array.isArray(rec.wordBank)) {
      record.wordBank = rec.wordBank
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, 24);
    }
    if (Array.isArray(rec.leftColumn)) {
      record.leftColumn = rec.leftColumn
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, 10);
    }
    if (Array.isArray(rec.rightColumn)) {
      record.rightColumn = rec.rightColumn
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, 10);
    }
    if (typeof rec.blankTemplate === 'string' && rec.blankTemplate.trim()) {
      record.blankTemplate = rec.blankTemplate.trim().slice(0, 400);
    }
    if (Array.isArray(rec.storyContext)) {
      record.storyContext = rec.storyContext
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(-8);
    }
    if (rec.domSnapshot && typeof rec.domSnapshot === 'object' && !Array.isArray(rec.domSnapshot)) {
      const ds = rec.domSnapshot as Record<string, unknown>;
      const ec =
        ds.elementCounts && typeof ds.elementCounts === 'object' && !Array.isArray(ds.elementCounts)
          ? (ds.elementCounts as Record<string, unknown>)
          : {};
      record.domSnapshot = {
        urlPath: typeof ds.urlPath === 'string' ? ds.urlPath.slice(0, 160) : '',
        challengeTestAttr:
          typeof ds.challengeTestAttr === 'string' ? ds.challengeTestAttr.slice(0, 160) : '',
        headerText: typeof ds.headerText === 'string' ? ds.headerText.slice(0, 200) : '',
        inputKinds: Array.isArray(ds.inputKinds)
          ? ds.inputKinds.filter((v): v is string => typeof v === 'string').slice(0, 12)
          : [],
        elementCounts: {
          choices: typeof ec.choices === 'number' ? ec.choices : 0,
          textTokens: typeof ec.textTokens === 'number' ? ec.textTokens : 0,
          audioTokens: typeof ec.audioTokens === 'number' ? ec.audioTokens : 0,
          textInputs: typeof ec.textInputs === 'number' ? ec.textInputs : 0,
          storyLines: typeof ec.storyLines === 'number' ? ec.storyLines : 0,
        },
        sampleDataTests: Array.isArray(ds.sampleDataTests)
          ? ds.sampleDataTests.filter((v): v is string => typeof v === 'string').slice(0, 30)
          : [],
      };
    }

    if (typeof rec.captureMode === 'string' && VALID_CAPTURE_MODES.has(rec.captureMode)) {
      record.captureMode = rec.captureMode as FeedbackCaptureMode;
    }
    if (typeof rec.popupCollapsed === 'boolean') {
      record.popupCollapsed = rec.popupCollapsed;
    }
    if (typeof rec.passiveOutcome === 'string' && VALID_PASSIVE_OUTCOMES.has(rec.passiveOutcome)) {
      record.passiveOutcome = rec.passiveOutcome as PassiveEvaluationOutcome;
    }
    if (typeof rec.learnedToDictionary === 'boolean') {
      record.learnedToDictionary = rec.learnedToDictionary;
    }
    if (typeof rec.userCorrectAnswer === 'string' && rec.userCorrectAnswer.trim()) {
      record.userCorrectAnswer = rec.userCorrectAnswer.trim().slice(0, 400);
    }
    if (typeof rec.userSubmittedAnswer === 'string' && rec.userSubmittedAnswer.trim()) {
      record.userSubmittedAnswer = rec.userSubmittedAnswer.trim().slice(0, 400);
    }
    if (typeof rec.duolingoOfficialAnswer === 'string' && rec.duolingoOfficialAnswer.trim()) {
      record.duolingoOfficialAnswer = rec.duolingoOfficialAnswer.trim().slice(0, 400);
    }
    if (rec.duolingoVerdict === 'correct' || rec.duolingoVerdict === 'incorrect') {
      record.duolingoVerdict = rec.duolingoVerdict;
    }
    if (typeof rec.aiStatus === 'string' && VALID_AI_STATUSES.has(rec.aiStatus)) {
      record.aiStatus = rec.aiStatus as AiTraceStatus;
    }
    if (Array.isArray(rec.rawCandidates)) {
      const cleanRaw = rec.rawCandidates
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim().slice(0, 260))
        .slice(0, 5);
      if (cleanRaw.length > 0) {
        record.rawCandidates = cleanRaw;
      }
    }
    if (typeof rec.confidenceLevel === 'string' && VALID_CONFIDENCE_LEVELS.has(rec.confidenceLevel)) {
      record.confidenceLevel = rec.confidenceLevel as ConfidenceLevel;
    }
    if (typeof rec.failureCategory === 'string' && VALID_FAILURE_CATEGORIES.has(rec.failureCategory)) {
      record.failureCategory = rec.failureCategory as FailureCategory;
    } else if (record.vote === 'dislike') {
      const inferred = classifyFailureCategory(record);
      if (inferred) record.failureCategory = inferred;
    }
    if (isValidScreenshotDataUrl(rec.screenshotDataUrl)) {
      record.screenshotDataUrl = rec.screenshotDataUrl;
      if (rec.screenshotMeta && typeof rec.screenshotMeta === 'object' && !Array.isArray(rec.screenshotMeta)) {
        const sm = rec.screenshotMeta as Record<string, unknown>;
        record.screenshotMeta = {
          width: typeof sm.width === 'number' && Number.isFinite(sm.width) ? Math.round(sm.width) : 0,
          height: typeof sm.height === 'number' && Number.isFinite(sm.height) ? Math.round(sm.height) : 0,
          sizeKB: typeof sm.sizeKB === 'number' && Number.isFinite(sm.sizeKB) ? Math.round(sm.sizeKB) : 0,
          capturedAt: typeof sm.capturedAt === 'string' ? sm.capturedAt.slice(0, 40) : timestamp,
        };
      }
    }

    out.push(record);
    if (out.length >= MAX_FEEDBACK_LOGS) break;
  }

  return pruneOldScreenshots(out, MAX_SCREENSHOTS_STORED);
}

export function sanitizeDislikedAnswersMap(raw: unknown): DislikedAnswersMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: DislikedAnswersMap = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, MAX_DISLIKED_KEYS);
  for (const [k, v] of entries) {
    if (!k.trim() || !Array.isArray(v)) continue;
    const cleanList = v
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim().slice(0, 300))
      .slice(-12);
    if (cleanList.length > 0) {
      out[k.slice(0, 240)] = cleanList;
    }
  }
  return out;
}

export function mergeFeedbackLogs(
  existing: FeedbackRecord[],
  incoming: FeedbackRecord[]
): FeedbackRecord[] {
  const seen = new Set<string>();
  const merged: FeedbackRecord[] = [];
  for (const item of [...incoming, ...existing]) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
    if (merged.length >= MAX_FEEDBACK_LOGS) break;
  }
  merged.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  return pruneOldScreenshots(merged.slice(0, MAX_FEEDBACK_LOGS), MAX_SCREENSHOTS_STORED);
}

export function mergeDislikedAnswersMaps(
  existing: DislikedAnswersMap,
  incoming: DislikedAnswersMap
): DislikedAnswersMap {
  let merged: DislikedAnswersMap = { ...existing };
  for (const [k, list] of Object.entries(incoming)) {
    for (const ans of list) {
      merged = addRejectedAnswer(merged, k, ans);
    }
  }
  return merged;
}

function stripScreenshotFromRecord(rec: FeedbackRecord): FeedbackRecord {
  if (!rec.screenshotDataUrl) return rec;
  const { screenshotDataUrl: _drop, ...rest } = rec;
  return rest;
}

export function buildFeedbackAnalysisReport(
  feedbackLogs: FeedbackRecord[],
  dislikedAnswers: DislikedAnswersMap,
  options?: { includeScreenshots?: boolean }
): FeedbackAnalysisReport {
  const includeScreenshots = options?.includeScreenshots !== false;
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

  const byVersionMap = new Map<string, ExtensionVersionStats>();
  const byTypeMap = new Map<string, ChallengeTypeStats>();
  const bySourceMap = new Map<string, { source: string; likes: number; dislikes: number }>();
  const byAiStatusMap = new Map<string, number>();
  const byFailureCategoryMap = new Map<string, number>();

  for (const log of feedbackLogs) {
    if (log.vote === 'like') totalLikes += 1;
    else totalDislikes += 1;
    if (log.gaveUp) totalGaveUp += 1;
    if (log.userCorrectAnswer && log.userCorrectAnswer.trim()) totalWithCorrection += 1;
    if (log.duolingoOfficialAnswer && log.duolingoOfficialAnswer.trim()) totalOfficialCaptured += 1;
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
    const verStat = byVersionMap.get(verKey) ?? {
      version: verKey,
      total: 0,
      likes: 0,
      dislikes: 0,
      passiveCaptures: 0,
      passiveMatches: 0,
      passiveMismatches: 0,
      passiveMisses: 0,
    };
    verStat.total += 1;
    if (log.vote === 'like') verStat.likes += 1;
    else verStat.dislikes += 1;
    if (isPassive) verStat.passiveCaptures += 1;
    if (log.passiveOutcome === 'eval_match') verStat.passiveMatches += 1;
    if (log.passiveOutcome === 'eval_mismatch') verStat.passiveMismatches += 1;
    if (log.passiveOutcome === 'eval_missed') verStat.passiveMisses += 1;
    byVersionMap.set(verKey, verStat);

    const typeKey = log.challengeType || 'unknown';
    const typeStat = byTypeMap.get(typeKey) ?? {
      challengeType: typeKey,
      likes: 0,
      dislikes: 0,
      gaveUps: 0,
    };
    if (log.vote === 'like') typeStat.likes += 1;
    else typeStat.dislikes += 1;
    if (log.gaveUp) typeStat.gaveUps += 1;
    byTypeMap.set(typeKey, typeStat);

    const srcKey = log.source || 'Tidak diketahui';
    const srcStat = bySourceMap.get(srcKey) ?? { source: srcKey, likes: 0, dislikes: 0 };
    if (log.vote === 'like') srcStat.likes += 1;
    else srcStat.dislikes += 1;
    bySourceMap.set(srcKey, srcStat);

    const statusKey = log.aiStatus || (/fallback ai/i.test(srcKey) ? 'ok' : 'local_only');
    byAiStatusMap.set(statusKey, (byAiStatusMap.get(statusKey) ?? 0) + 1);

    if (log.vote === 'dislike') {
      const cat = log.failureCategory || classifyFailureCategory(log) || 'scraper_or_unknown';
      byFailureCategoryMap.set(cat, (byFailureCategoryMap.get(cat) ?? 0) + 1);
    }
  }

  const totalVotes = totalLikes + totalDislikes;
  const likeRatePercent =
    totalVotes > 0 ? Math.round((totalLikes / totalVotes) * 100) : null;

  const byExtensionVersion = Array.from(byVersionMap.values()).sort(
    (a, b) => b.total - a.total || b.version.localeCompare(a.version)
  );
  const versionsPresent = byExtensionVersion.map((v) => v.version);

  const byChallengeType = Array.from(byTypeMap.values()).sort(
    (a, b) => b.dislikes - a.dislikes || b.likes - a.likes
  );
  const bySource = Array.from(bySourceMap.values()).sort(
    (a, b) => b.dislikes - a.dislikes || b.likes - a.likes
  );
  const byAiStatus = Array.from(byAiStatusMap.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);
  const byFailureCategory = Array.from(byFailureCategoryMap.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  const outputLogs = (includeScreenshots
    ? feedbackLogs
    : feedbackLogs.map(stripScreenshotFromRecord)
  ).slice(0, MAX_FEEDBACK_LOGS);

  const isPassiveRecord = (l: FeedbackRecord) =>
    l.captureMode === 'passive_collapsed' ||
    l.captureMode === 'passive_expanded' ||
    Boolean(l.passiveOutcome);

  return {
    app: "Junior's Hints",
    reportType: 'feedback-analysis',
    schemaVersion: '1.2.0',
    extensionVersion: EXTENSION_VERSION,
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
      likeRatePercent,
      uniqueDislikedChallenges: Object.keys(dislikedAnswers).length,
      byExtensionVersion,
      byChallengeType,
      bySource,
      byAiStatus,
      byFailureCategory,
    },
    dislikedAnswers,
    recentGaveUpCases: outputLogs.filter((l) => l.gaveUp).slice(0, 50),
    recentCorrectionCases: outputLogs
      .filter((l) => Boolean(l.userCorrectAnswer && l.userCorrectAnswer.trim()))
      .slice(0, 50),
    recentOfficialCaptureCases: outputLogs
      .filter((l) => Boolean(l.duolingoOfficialAnswer && l.duolingoOfficialAnswer.trim()))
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

export function loadFeedbackLogs(): FeedbackRecord[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(FEEDBACK_LOGS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeFeedbackLogs(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveFeedbackLogs(logs: FeedbackRecord[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      FEEDBACK_LOGS_STORAGE_KEY,
      JSON.stringify(logs.slice(0, MAX_FEEDBACK_LOGS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDislikedAnswers(): DislikedAnswersMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(DISLIKED_ANSWERS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeDislikedAnswersMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveDislikedAnswers(map: DislikedAnswersMap): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DISLIKED_ANSWERS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}
