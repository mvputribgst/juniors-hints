import { CourseDirection } from './bilingualData';

export const FEEDBACK_LOGS_STORAGE_KEY = 'juniors_hints_feedback_logs_v1';
export const DISLIKED_ANSWERS_STORAGE_KEY = 'juniors_hints_disliked_answers_v1';
export const MAX_DISLIKES_BEFORE_GIVE_UP = 3;
export const MAX_FEEDBACK_LOGS = 500;
export const MAX_DISLIKED_KEYS = 400;
export const MAX_SCREENSHOTS_STORED = 15;
export const MAX_SCREENSHOT_DATA_URL_LEN = 260_000;
export const EXTENSION_VERSION = '2.0.0';

export type FeedbackVote = 'like' | 'dislike';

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

export interface FeedbackAnalysisReport {
  app: "Junior's Hints";
  reportType: 'feedback-analysis';
  schemaVersion: '1.0.0';
  extensionVersion: string;
  exportedAt: string;
  summary: {
    totalVotes: number;
    totalLikes: number;
    totalDislikes: number;
    totalGaveUp: number;
    totalWithCorrection: number;
    totalWithScreenshot: number;
    likeRatePercent: number | null;
    uniqueDislikedChallenges: number;
    byChallengeType: ChallengeTypeStats[];
    bySource: Array<{ source: string; likes: number; dislikes: number }>;
  };
  dislikedAnswers: DislikedAnswersMap;
  recentGaveUpCases: FeedbackRecord[];
  recentCorrectionCases: FeedbackRecord[];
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

export function createFeedbackRecord(input: {
  vote: FeedbackVote;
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
  screenshotDataUrl?: string;
  screenshotMeta?: FeedbackScreenshotMeta;
  extensionVersion?: string;
}): FeedbackRecord {
  const cleanCorrection =
    typeof input.userCorrectAnswer === 'string' && input.userCorrectAnswer.trim()
      ? input.userCorrectAnswer.trim().slice(0, 400)
      : undefined;
  const cleanScreenshot = isValidScreenshotDataUrl(input.screenshotDataUrl)
    ? input.screenshotDataUrl
    : undefined;

  return {
    id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    extensionVersion: input.extensionVersion || EXTENSION_VERSION,
    vote: input.vote,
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
          : EXTENSION_VERSION,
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

    if (typeof rec.userCorrectAnswer === 'string' && rec.userCorrectAnswer.trim()) {
      record.userCorrectAnswer = rec.userCorrectAnswer.trim().slice(0, 400);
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

export function buildFeedbackAnalysisReport(
  feedbackLogs: FeedbackRecord[],
  dislikedAnswers: DislikedAnswersMap
): FeedbackAnalysisReport {
  let totalLikes = 0;
  let totalDislikes = 0;
  let totalGaveUp = 0;
  let totalWithCorrection = 0;
  let totalWithScreenshot = 0;

  const byTypeMap = new Map<string, ChallengeTypeStats>();
  const bySourceMap = new Map<string, { source: string; likes: number; dislikes: number }>();

  for (const log of feedbackLogs) {
    if (log.vote === 'like') totalLikes += 1;
    else totalDislikes += 1;
    if (log.gaveUp) totalGaveUp += 1;
    if (log.userCorrectAnswer && log.userCorrectAnswer.trim()) totalWithCorrection += 1;
    if (log.screenshotDataUrl) totalWithScreenshot += 1;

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
  }

  const totalVotes = totalLikes + totalDislikes;
  const likeRatePercent =
    totalVotes > 0 ? Math.round((totalLikes / totalVotes) * 100) : null;

  const byChallengeType = Array.from(byTypeMap.values()).sort(
    (a, b) => b.dislikes - a.dislikes || b.likes - a.likes
  );
  const bySource = Array.from(bySourceMap.values()).sort(
    (a, b) => b.dislikes - a.dislikes || b.likes - a.likes
  );

  return {
    app: "Junior's Hints",
    reportType: 'feedback-analysis',
    schemaVersion: '1.0.0',
    extensionVersion: EXTENSION_VERSION,
    exportedAt: new Date().toISOString(),
    summary: {
      totalVotes,
      totalLikes,
      totalDislikes,
      totalGaveUp,
      totalWithCorrection,
      totalWithScreenshot,
      likeRatePercent,
      uniqueDislikedChallenges: Object.keys(dislikedAnswers).length,
      byChallengeType,
      bySource,
    },
    dislikedAnswers,
    recentGaveUpCases: feedbackLogs.filter((l) => l.gaveUp).slice(0, 50),
    recentCorrectionCases: feedbackLogs
      .filter((l) => Boolean(l.userCorrectAnswer && l.userCorrectAnswer.trim()))
      .slice(0, 50),
    feedbackLogs: feedbackLogs.slice(0, MAX_FEEDBACK_LOGS),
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
