export const MAX_SYNC_BATCH_SIZE = 50;
export const MAX_SYNC_LEARNED_BATCH_SIZE = 100;

export interface CompactLearningLogInput {
  clientLogId: string;
  extensionVersion: string;
  recordedAt: string;
  vote: string;
  captureMode: string;
  popupCollapsed: boolean;
  passiveOutcome: string | null;
  learnedToDictionary: boolean;
  attemptNumber: number;
  gaveUp: boolean;
  challengeType: string;
  directionMode: string;
  resolvedDirection: string;
  promptText: string;
  suggestedAnswer: string;
  duolingoOfficialAnswer: string | null;
  userSubmittedAnswer: string | null;
  userCorrectAnswer: string | null;
  duolingoVerdict: string | null;
  source: string;
  aiStatus: string | null;
  confidenceLevel: string | null;
  failureCategory: string | null;
  choiceIndex: number | null;
  blankTemplate: string | null;
  rejectedAnswers: string[];
  choices: string[];
  wordBank: string[];
  storyContext: string[];
  rawCandidates: string[];
  domSummary: string | null;
}

export interface CompactAutoLearnInput {
  pairKey: string;
  en: string;
  it: string;
  note: string | null;
  learnedAt: string;
}

export interface CompactLogUploadBatch {
  deviceId: string;
  deviceLabel: string | null;
  uploaderVersion: string;
  logs: CompactLearningLogInput[];
  learnedEntries: CompactAutoLearnInput[];
}

function clampString(value: unknown, maxChars: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxChars);
}

function clampNullableString(value: unknown, maxChars: number): string | null {
  const s = clampString(value, maxChars);
  return s.length > 0 ? s : null;
}

function clampStringArray(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, maxItems)
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, maxChars));
}

function normalizeIsoTimestamp(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

function normalizeVersion(value: unknown, fallback = 'unknown'): string {
  const cleaned = clampString(value, 32).replace(/[^0-9A-Za-z._+-]/g, '');
  return cleaned || fallback;
}

/**
 * Strips heavy binary fields (like screenshots) and sanitizes a raw extension log
 * record into a compact, text-only payload suitable for Cloud SQL sync.
 */
export function sanitizeCompactLogRecord(raw: unknown): CompactLearningLogInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const clientLogId = clampString(r.clientLogId ?? r.id, 120);
  const promptText = clampString(r.promptText ?? r.prompt, 400);
  if (!clientLogId || !promptText) return null;

  const rawVote = clampString(r.vote, 32) || 'passive';
  const vote =
    rawVote === 'like' || rawVote === 'up'
      ? 'up'
      : rawVote === 'dislike' || rawVote === 'down'
      ? 'down'
      : 'passive';

  const rawCaptureMode = clampString(r.captureMode, 40) || 'active';
  const captureMode =
    rawCaptureMode === 'passive_collapsed'
      ? 'passive_collapsed'
      : rawCaptureMode === 'passive_visible' || rawCaptureMode === 'passive_expanded'
      ? 'passive_visible'
      : 'active';

  const rawPassiveOutcome = clampNullableString(r.passiveOutcome, 40);
  const passiveOutcome =
    rawPassiveOutcome === 'learned_only' || rawPassiveOutcome === 'observed_only'
      ? 'observed_only'
      : rawPassiveOutcome && ['eval_match', 'eval_mismatch', 'eval_missed'].includes(rawPassiveOutcome)
      ? rawPassiveOutcome
      : null;

  const rawVerdict = clampNullableString(r.duolingoVerdict, 24);
  const duolingoVerdict =
    rawVerdict && ['correct', 'incorrect'].includes(rawVerdict) ? rawVerdict : null;

  const attemptNum =
    typeof r.attemptNumber === 'number' && Number.isFinite(r.attemptNumber)
      ? Math.max(1, Math.min(20, Math.floor(r.attemptNumber)))
      : 1;

  const choiceIndex =
    typeof r.choiceIndex === 'number' && Number.isFinite(r.choiceIndex)
      ? Math.max(0, Math.min(50, Math.floor(r.choiceIndex)))
      : null;

  return {
    clientLogId,
    extensionVersion: normalizeVersion(r.extensionVersion, 'unknown'),
    recordedAt: normalizeIsoTimestamp(r.recordedAt ?? r.timestamp),
    vote,
    captureMode,
    popupCollapsed: Boolean(r.popupCollapsed),
    passiveOutcome,
    learnedToDictionary: Boolean(r.learnedToDictionary),
    attemptNumber: attemptNum,
    gaveUp: Boolean(r.gaveUp),
    challengeType: clampString(r.challengeType, 48) || 'translate_text',
    directionMode: clampString(r.directionMode, 16) || 'auto',
    resolvedDirection: clampString(r.resolvedDirection, 16) || 'en-it',
    promptText,
    suggestedAnswer: clampString(r.suggestedAnswer, 400),
    duolingoOfficialAnswer: clampNullableString(r.duolingoOfficialAnswer, 400),
    userSubmittedAnswer: clampNullableString(r.userSubmittedAnswer, 400),
    userCorrectAnswer: clampNullableString(r.userCorrectAnswer, 400),
    duolingoVerdict,
    source: clampString(r.source, 32) || 'unknown',
    aiStatus: clampNullableString(r.aiStatus, 40),
    confidenceLevel: clampNullableString(r.confidenceLevel, 24),
    failureCategory: clampNullableString(r.failureCategory, 64),
    choiceIndex,
    blankTemplate: clampNullableString(r.blankTemplate, 400),
    rejectedAnswers: clampStringArray(r.rejectedAnswers, 8, 200),
    choices: clampStringArray(r.choices, 12, 160),
    wordBank: clampStringArray(r.wordBank, 24, 80),
    storyContext: clampStringArray(r.storyContext, 12, 220),
    rawCandidates: clampStringArray(r.rawCandidates, 6, 200),
    domSummary: clampNullableString(r.domSummary, 1200),
  };
}

export function normalizeAutoLearnPairKey(en: string, it: string): string {
  const norm = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  return `${norm(en)}||${norm(it)}`.slice(0, 360);
}

export function sanitizeCompactAutoLearnEntry(raw: unknown): CompactAutoLearnInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const en = clampString(r.en, 240);
  const it = clampString(r.it, 240);
  if (!en || !it) return null;
  const pairKey = normalizeAutoLearnPairKey(en, it);
  if (!pairKey || pairKey === '||') return null;
  return {
    pairKey,
    en,
    it,
    note: clampNullableString(r.note ?? r.grammarNote, 240),
    learnedAt: normalizeIsoTimestamp(r.learnedAt ?? r.createdAt),
  };
}

export function computeAutoLearnSyncSignature(entry: CompactAutoLearnInput): string {
  return JSON.stringify([entry.pairKey, entry.en, entry.it, entry.note || '']);
}

export function validateLogUploadBatch(
  body: unknown
): { ok: true; data: CompactLogUploadBatch } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Body permintaan harus berupa objek JSON.' };
  }

  const raw = body as Record<string, unknown>;
  const deviceId = clampString(raw.deviceId, 96).replace(/[^0-9A-Za-z._:-]/g, '');
  if (!deviceId || deviceId.length < 4) {
    return { ok: false, error: 'deviceId wajib diisi (minimal 4 karakter).' };
  }

  const deviceLabel = clampNullableString(raw.deviceLabel, 64);
  const uploaderVersion = normalizeVersion(raw.uploaderVersion, 'unknown');

  const rawLogs = Array.isArray(raw.logs) ? raw.logs : [];
  const rawLearned = Array.isArray(raw.learnedEntries) ? raw.learnedEntries : [];

  if (rawLogs.length === 0 && rawLearned.length === 0) {
    return { ok: false, error: 'Daftar logs atau learnedEntries wajib berisi minimal 1 item.' };
  }

  if (rawLogs.length > MAX_SYNC_BATCH_SIZE) {
    return {
      ok: false,
      error: `Maksimal ${MAX_SYNC_BATCH_SIZE} log per batch upload.`,
    };
  }

  if (rawLearned.length > MAX_SYNC_LEARNED_BATCH_SIZE) {
    return {
      ok: false,
      error: `Maksimal ${MAX_SYNC_LEARNED_BATCH_SIZE} entri Auto-Learn per batch upload.`,
    };
  }

  const logs: CompactLearningLogInput[] = [];
  for (const item of rawLogs) {
    const sanitized = sanitizeCompactLogRecord(item);
    if (sanitized) {
      logs.push(sanitized);
    }
  }

  const learnedMap = new Map<string, CompactAutoLearnInput>();
  for (const item of rawLearned) {
    const sanitized = sanitizeCompactAutoLearnEntry(item);
    if (sanitized) {
      learnedMap.set(sanitized.pairKey, sanitized);
    }
  }
  const learnedEntries = Array.from(learnedMap.values());

  if (logs.length === 0 && learnedEntries.length === 0) {
    return { ok: false, error: 'Tidak ada item log atau Auto-Learn yang valid dalam batch ini.' };
  }

  return {
    ok: true,
    data: {
      deviceId,
      deviceLabel,
      uploaderVersion,
      logs,
      learnedEntries,
    },
  };
}

/**
 * Deterministic lightweight signature used to detect whether a local log entry
 * was newly created or updated (e.g., user added a correction or Duolingo verdict changed).
 */
export function computeLogSyncSignature(record: CompactLearningLogInput): string {
  return JSON.stringify([
    record.clientLogId,
    record.extensionVersion,
    record.vote,
    record.captureMode,
    record.passiveOutcome,
    record.duolingoVerdict,
    record.suggestedAnswer,
    record.duolingoOfficialAnswer,
    record.userSubmittedAnswer,
    record.userCorrectAnswer,
    record.learnedToDictionary,
    record.attemptNumber,
    record.gaveUp,
    record.failureCategory,
  ]);
}

export function classifyLearningOutcome(record: {
  vote: string;
  passiveOutcome: string | null;
  duolingoVerdict: string | null;
}): 'correct' | 'incorrect' | 'missed' | 'other' {
  if (record.passiveOutcome === 'eval_missed') {
    return 'missed';
  }
  if (record.passiveOutcome === 'eval_match') {
    return 'correct';
  }
  if (record.passiveOutcome === 'eval_mismatch') {
    return 'incorrect';
  }
  if (record.vote === 'up' || record.vote === 'like') {
    return 'correct';
  }
  if (record.vote === 'down' || record.vote === 'dislike') {
    return 'incorrect';
  }
  if (record.duolingoVerdict === 'correct') {
    return 'correct';
  }
  if (record.duolingoVerdict === 'incorrect') {
    return 'incorrect';
  }
  return 'other';
}
