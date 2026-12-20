import crypto from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { autoLearnEntries, learningLogs, syncTokens, users } from './schema.ts';
import {
  classifyLearningOutcome,
  type CompactLogUploadBatch,
} from '../core/logSyncPayload.ts';

const SYNC_TOKEN_PREFIX = 'jh_sync_';
const MAX_ACTIVE_TOKENS_PER_USER = 15;
const SERVER_OWNER_UID = 'server-owner';
const SERVER_OWNER_EMAIL = 'owner@juniors-hints.local';

export interface SyncTokenSummary {
  id: number;
  label: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface CreatedSyncTokenResult {
  token: string;
  record: SyncTokenSummary;
}

export interface VerifiedSyncToken {
  tokenId: number;
  userId: number;
  label: string;
  tokenPrefix: string;
  source: 'env' | 'db';
}

export interface SyncBootstrapStatus {
  hasServerEnvToken: boolean;
  hasActiveDbToken: boolean;
  initialized: boolean;
}

export interface LearningLogListItem {
  id: number;
  clientLogId: string;
  deviceId: string;
  deviceLabel: string | null;
  extensionVersion: string;
  uploaderVersion: string;
  recordedAt: string;
  uploadedAt: string;
  vote: string;
  captureMode: string;
  popupCollapsed: boolean;
  passiveOutcome: string | null;
  outcomeCategory: 'correct' | 'incorrect' | 'missed' | 'other';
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
  blankTemplate: string | null;
}

export interface LearningLogQueryFilters {
  extensionVersion?: string;
  deviceId?: string;
  outcome?: 'all' | 'correct' | 'incorrect' | 'missed';
  limit?: number;
}

export interface SyncedAutoLearnItem {
  en: string;
  it: string;
  note: string | null;
  extensionVersion: string;
  seenCount: number;
  learnedAt: string;
  uploadedAt: string;
}

export interface LearningLogQueryResponse {
  summary: {
    totalLogs: number;
    totalAutoLearn: number;
    correctCount: number;
    incorrectCount: number;
    missedCount: number;
    learnedCount: number;
    byVersion: Array<{ version: string; count: number }>;
    byDevice: Array<{ deviceId: string; deviceLabel: string | null; count: number }>;
  };
  logs: LearningLogListItem[];
  autoLearnEntries: SyncedAutoLearnItem[];
}

export function hashSyncToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function getConfiguredServerEnvToken(): string {
  const raw = typeof process.env.LOG_SYNC_TOKEN === 'string' ? process.env.LOG_SYNC_TOKEN.trim() : '';
  return raw.length >= 12 ? raw : '';
}

function timingSafeTokenEquals(candidate: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export async function getOrCreateServerOwner(): Promise<{ id: number; uid: string; email: string }> {
  return getOrCreateUser(SERVER_OWNER_UID, SERVER_OWNER_EMAIL);
}

export async function getSyncBootstrapStatus(): Promise<SyncBootstrapStatus> {
  const hasServerEnvToken = Boolean(getConfiguredServerEnvToken());
  try {
    const active = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(syncTokens)
      .where(isNull(syncTokens.revokedAt));
    const hasActiveDbToken = (active[0]?.count ?? 0) > 0;
    return {
      hasServerEnvToken,
      hasActiveDbToken,
      initialized: hasServerEnvToken || hasActiveDbToken,
    };
  } catch (error) {
    console.error('[syncStore] getSyncBootstrapStatus failed:', error);
    throw new Error('Gagal memeriksa status token sinkronisasi.', { cause: error });
  }
}

export async function bootstrapFirstServerToken(label = 'Token Utama Server'): Promise<CreatedSyncTokenResult> {
  const status = await getSyncBootstrapStatus();
  if (status.initialized) {
    throw new Error('ALREADY_INITIALIZED');
  }
  const owner = await getOrCreateServerOwner();
  return createSyncToken(owner.id, label);
}

export async function getOrCreateUser(uid: string, email: string): Promise<{ id: number; uid: string; email: string }> {
  try {
    const normalizedEmail = email.trim() || `${uid}@users.local`;
    const inserted = await db
      .insert(users)
      .values({ uid, email: normalizedEmail })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: normalizedEmail },
      })
      .returning({
        id: users.id,
        uid: users.uid,
        email: users.email,
      });

    if (inserted[0]) {
      return inserted[0];
    }

    const existing = await db.query.users.findFirst({
      where: eq(users.uid, uid),
      columns: { id: true, uid: true, email: true },
    });
    if (!existing) {
      throw new Error('User record unavailable after upsert');
    }
    return existing;
  } catch (error) {
    console.error('[syncStore] getOrCreateUser failed:', error);
    throw new Error('Gagal menyiapkan profil akun.', { cause: error });
  }
}

export async function listSyncTokens(userId: number): Promise<SyncTokenSummary[]> {
  try {
    const rows = await db
      .select({
        id: syncTokens.id,
        label: syncTokens.label,
        tokenPrefix: syncTokens.tokenPrefix,
        createdAt: syncTokens.createdAt,
        lastUsedAt: syncTokens.lastUsedAt,
      })
      .from(syncTokens)
      .where(and(eq(syncTokens.userId, userId), isNull(syncTokens.revokedAt)))
      .orderBy(desc(syncTokens.createdAt));

    return rows.map((row) => ({
      id: row.id,
      label: row.label,
      tokenPrefix: row.tokenPrefix,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    }));
  } catch (error) {
    console.error('[syncStore] listSyncTokens failed:', error);
    throw new Error('Gagal memuat daftar token sinkronisasi.', { cause: error });
  }
}

export async function createSyncToken(userId: number, label: string): Promise<CreatedSyncTokenResult> {
  const cleanLabel = label.trim().slice(0, 64) || 'Perangkat Ekstensi';
  try {
    const active = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(syncTokens)
      .where(and(eq(syncTokens.userId, userId), isNull(syncTokens.revokedAt)));

    if ((active[0]?.count ?? 0) >= MAX_ACTIVE_TOKENS_PER_USER) {
      throw new Error('TOKEN_LIMIT_REACHED');
    }

    const rawToken = `${SYNC_TOKEN_PREFIX}${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashSyncToken(rawToken);
    const tokenPrefix = `${rawToken.slice(0, 14)}…${rawToken.slice(-4)}`;

    const [created] = await db
      .insert(syncTokens)
      .values({
        userId,
        label: cleanLabel,
        tokenPrefix,
        tokenHash,
      })
      .returning({
        id: syncTokens.id,
        label: syncTokens.label,
        tokenPrefix: syncTokens.tokenPrefix,
        createdAt: syncTokens.createdAt,
        lastUsedAt: syncTokens.lastUsedAt,
      });

    return {
      token: rawToken,
      record: {
        id: created.id,
        label: created.label,
        tokenPrefix: created.tokenPrefix,
        createdAt: created.createdAt.toISOString(),
        lastUsedAt: created.lastUsedAt ? created.lastUsedAt.toISOString() : null,
      },
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'TOKEN_LIMIT_REACHED') {
      throw new Error(`Maksimal ${MAX_ACTIVE_TOKENS_PER_USER} token aktif per akun. Cabut token lama terlebih dahulu.`);
    }
    console.error('[syncStore] createSyncToken failed:', error);
    throw new Error('Gagal membuat token sinkronisasi baru.', { cause: error });
  }
}

export async function revokeSyncToken(userId: number, tokenId: number): Promise<boolean> {
  try {
    const updated = await db
      .update(syncTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(syncTokens.id, tokenId),
          eq(syncTokens.userId, userId),
          isNull(syncTokens.revokedAt)
        )
      )
      .returning({ id: syncTokens.id });

    return updated.length > 0;
  } catch (error) {
    console.error('[syncStore] revokeSyncToken failed:', error);
    throw new Error('Gagal mencabut token sinkronisasi.', { cause: error });
  }
}

export async function verifySyncToken(rawToken: string): Promise<VerifiedSyncToken | null> {
  const cleaned = rawToken.trim();
  if (!cleaned || cleaned.length < 12 || cleaned.length > 160) {
    return null;
  }

  // 1. Check server-configured LOG_SYNC_TOKEN environment variable (timing-safe)
  const envToken = getConfiguredServerEnvToken();
  if (envToken && timingSafeTokenEquals(cleaned, envToken)) {
    const owner = await getOrCreateServerOwner();
    return {
      tokenId: 0,
      userId: owner.id,
      label: 'Token Server (Secret)',
      tokenPrefix: `${cleaned.slice(0, 8)}…${cleaned.slice(-4)}`,
      source: 'env',
    };
  }

  // 2. Check hashed server-managed tokens stored in PostgreSQL
  try {
    const tokenHash = hashSyncToken(cleaned);
    const rows = await db
      .select({
        id: syncTokens.id,
        userId: syncTokens.userId,
        label: syncTokens.label,
        tokenPrefix: syncTokens.tokenPrefix,
      })
      .from(syncTokens)
      .where(and(eq(syncTokens.tokenHash, tokenHash), isNull(syncTokens.revokedAt)))
      .limit(1);

    const match = rows[0];
    if (!match) return null;

    await db
      .update(syncTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(syncTokens.id, match.id));

    return {
      tokenId: match.id,
      userId: match.userId,
      label: match.label,
      tokenPrefix: match.tokenPrefix,
      source: 'db',
    };
  } catch (error) {
    console.error('[syncStore] verifySyncToken failed:', error);
    throw new Error('Gagal memverifikasi token sinkronisasi.', { cause: error });
  }
}

export async function upsertLearningLogsBatch(
  userId: number,
  batch: CompactLogUploadBatch
): Promise<{
  accepted: number;
  acceptedLearned: number;
  syncedClientLogIds: string[];
  syncedLearnedKeys: string[];
}> {
  try {
    const now = new Date();
    let accepted = 0;
    const syncedClientLogIds: string[] = [];

    if (batch.logs.length > 0) {
      const values = batch.logs.map((item) => {
        const scopedClientLogId = item.clientLogId.startsWith(`${batch.deviceId}:`)
          ? item.clientLogId
          : `${batch.deviceId}:${item.clientLogId}`.slice(0, 180);
        return {
          userId,
          clientLogId: scopedClientLogId,
          deviceId: batch.deviceId,
          deviceLabel: batch.deviceLabel,
          extensionVersion: item.extensionVersion,
          uploaderVersion: batch.uploaderVersion,
          recordedAt: new Date(item.recordedAt),
          uploadedAt: now,
          vote: item.vote,
          captureMode: item.captureMode,
          popupCollapsed: item.popupCollapsed,
          passiveOutcome: item.passiveOutcome,
          learnedToDictionary: item.learnedToDictionary,
          attemptNumber: item.attemptNumber,
          gaveUp: item.gaveUp,
          challengeType: item.challengeType,
          directionMode: item.directionMode,
          resolvedDirection: item.resolvedDirection,
          promptText: item.promptText,
          suggestedAnswer: item.suggestedAnswer,
          duolingoOfficialAnswer: item.duolingoOfficialAnswer,
          userSubmittedAnswer: item.userSubmittedAnswer,
          userCorrectAnswer: item.userCorrectAnswer,
          duolingoVerdict: item.duolingoVerdict,
          source: item.source,
          aiStatus: item.aiStatus,
          confidenceLevel: item.confidenceLevel,
          failureCategory: item.failureCategory,
          choiceIndex: item.choiceIndex,
          blankTemplate: item.blankTemplate,
          rejectedAnswersJson: item.rejectedAnswers.length ? JSON.stringify(item.rejectedAnswers) : null,
          choicesJson: item.choices.length ? JSON.stringify(item.choices) : null,
          wordBankJson: item.wordBank.length ? JSON.stringify(item.wordBank) : null,
          storyContextJson: item.storyContext.length ? JSON.stringify(item.storyContext) : null,
          rawCandidatesJson: item.rawCandidates.length ? JSON.stringify(item.rawCandidates) : null,
          domSummary: item.domSummary,
        };
      });

      await db
        .insert(learningLogs)
        .values(values)
        .onConflictDoUpdate({
          target: [learningLogs.userId, learningLogs.clientLogId],
          set: {
            deviceLabel: sql`COALESCE(excluded.device_label, ${learningLogs.deviceLabel})`,
            uploaderVersion: sql`excluded.uploader_version`,
            uploadedAt: now,
            vote: sql`excluded.vote`,
            captureMode: sql`excluded.capture_mode`,
            popupCollapsed: sql`excluded.popup_collapsed`,
            passiveOutcome: sql`excluded.passive_outcome`,
            learnedToDictionary: sql`excluded.learned_to_dictionary`,
            attemptNumber: sql`excluded.attempt_number`,
            gaveUp: sql`excluded.gave_up`,
            suggestedAnswer: sql`excluded.suggested_answer`,
            duolingoOfficialAnswer: sql`COALESCE(excluded.duolingo_official_answer, ${learningLogs.duolingoOfficialAnswer})`,
            userSubmittedAnswer: sql`COALESCE(excluded.user_submitted_answer, ${learningLogs.userSubmittedAnswer})`,
            userCorrectAnswer: sql`COALESCE(excluded.user_correct_answer, ${learningLogs.userCorrectAnswer})`,
            duolingoVerdict: sql`COALESCE(excluded.duolingo_verdict, ${learningLogs.duolingoVerdict})`,
            source: sql`excluded.source`,
            aiStatus: sql`excluded.ai_status`,
            confidenceLevel: sql`excluded.confidence_level`,
            failureCategory: sql`excluded.failure_category`,
            rejectedAnswersJson: sql`COALESCE(excluded.rejected_answers_json, ${learningLogs.rejectedAnswersJson})`,
            rawCandidatesJson: sql`COALESCE(excluded.raw_candidates_json, ${learningLogs.rawCandidatesJson})`,
            domSummary: sql`COALESCE(excluded.dom_summary, ${learningLogs.domSummary})`,
          },
        });
      accepted = values.length;
      syncedClientLogIds.push(...batch.logs.map((v) => v.clientLogId));
    }

    let acceptedLearned = 0;
    const syncedLearnedKeys: string[] = [];
    if (batch.learnedEntries && batch.learnedEntries.length > 0) {
      const learnedValues = batch.learnedEntries.map((item) => ({
        userId,
        pairKey: item.pairKey,
        en: item.en,
        it: item.it,
        note: item.note,
        extensionVersion: batch.uploaderVersion,
        deviceId: batch.deviceId,
        deviceLabel: batch.deviceLabel,
        seenCount: 1,
        learnedAt: new Date(item.learnedAt),
        uploadedAt: now,
      }));

      await db
        .insert(autoLearnEntries)
        .values(learnedValues)
        .onConflictDoUpdate({
          target: [autoLearnEntries.userId, autoLearnEntries.pairKey],
          set: {
            note: sql`COALESCE(excluded.note, ${autoLearnEntries.note})`,
            extensionVersion: sql`excluded.extension_version`,
            deviceLabel: sql`COALESCE(excluded.device_label, ${autoLearnEntries.deviceLabel})`,
            seenCount: sql`CASE WHEN ${autoLearnEntries.deviceId} <> excluded.device_id THEN ${autoLearnEntries.seenCount} + 1 ELSE ${autoLearnEntries.seenCount} END`,
            uploadedAt: now,
          },
        });
      acceptedLearned = learnedValues.length;
      syncedLearnedKeys.push(...batch.learnedEntries.map((v) => v.pairKey));
    }

    return {
      accepted,
      acceptedLearned,
      syncedClientLogIds,
      syncedLearnedKeys,
    };
  } catch (error) {
    console.error('[syncStore] upsertLearningLogsBatch failed:', error);
    throw new Error('Gagal menyimpan batch log & Auto-Learn.', { cause: error });
  }
}

export async function queryUserLearningLogs(
  userId: number,
  filters: LearningLogQueryFilters = {}
): Promise<LearningLogQueryResponse> {
  const limit = Math.max(1, Math.min(200, Math.floor(filters.limit ?? 80)));

  try {
    const [allSummaryRows, versionRows, deviceRows] = await Promise.all([
      db
        .select({
          vote: learningLogs.vote,
          passiveOutcome: learningLogs.passiveOutcome,
          duolingoVerdict: learningLogs.duolingoVerdict,
          learnedToDictionary: learningLogs.learnedToDictionary,
        })
        .from(learningLogs)
        .where(eq(learningLogs.userId, userId)),
      db
        .select({
          version: learningLogs.extensionVersion,
          count: sql<number>`count(*)::int`,
        })
        .from(learningLogs)
        .where(eq(learningLogs.userId, userId))
        .groupBy(learningLogs.extensionVersion)
        .orderBy(desc(sql`count(*)`)),
      db
        .select({
          deviceId: learningLogs.deviceId,
          deviceLabel: sql<string | null>`max(${learningLogs.deviceLabel})`,
          count: sql<number>`count(*)::int`,
        })
        .from(learningLogs)
        .where(eq(learningLogs.userId, userId))
        .groupBy(learningLogs.deviceId)
        .orderBy(desc(sql`count(*)`)),
    ]);

    let correctCount = 0;
    let incorrectCount = 0;
    let missedCount = 0;
    let learnedCount = 0;

    for (const row of allSummaryRows) {
      const cat = classifyLearningOutcome(row);
      if (cat === 'correct') correctCount += 1;
      else if (cat === 'incorrect') incorrectCount += 1;
      else if (cat === 'missed') missedCount += 1;
      if (row.learnedToDictionary) learnedCount += 1;
    }

    const conditions = [eq(learningLogs.userId, userId)];
    if (filters.extensionVersion && filters.extensionVersion !== 'all') {
      conditions.push(eq(learningLogs.extensionVersion, filters.extensionVersion));
    }
    if (filters.deviceId && filters.deviceId !== 'all') {
      conditions.push(eq(learningLogs.deviceId, filters.deviceId));
    }

    const rawLogs = await db
      .select()
      .from(learningLogs)
      .where(and(...conditions))
      .orderBy(desc(learningLogs.recordedAt), desc(learningLogs.id))
      .limit(filters.outcome && filters.outcome !== 'all' ? Math.min(400, limit * 3) : limit);

    const mapped: LearningLogListItem[] = rawLogs
      .map((row) => ({
        id: row.id,
        clientLogId: row.clientLogId,
        deviceId: row.deviceId,
        deviceLabel: row.deviceLabel,
        extensionVersion: row.extensionVersion,
        uploaderVersion: row.uploaderVersion,
        recordedAt: row.recordedAt.toISOString(),
        uploadedAt: row.uploadedAt.toISOString(),
        vote: row.vote,
        captureMode: row.captureMode,
        popupCollapsed: row.popupCollapsed,
        passiveOutcome: row.passiveOutcome,
        outcomeCategory: classifyLearningOutcome(row),
        learnedToDictionary: row.learnedToDictionary,
        attemptNumber: row.attemptNumber,
        gaveUp: row.gaveUp,
        challengeType: row.challengeType,
        directionMode: row.directionMode,
        resolvedDirection: row.resolvedDirection,
        promptText: row.promptText,
        suggestedAnswer: row.suggestedAnswer,
        duolingoOfficialAnswer: row.duolingoOfficialAnswer,
        userSubmittedAnswer: row.userSubmittedAnswer,
        userCorrectAnswer: row.userCorrectAnswer,
        duolingoVerdict: row.duolingoVerdict,
        source: row.source,
        aiStatus: row.aiStatus,
        confidenceLevel: row.confidenceLevel,
        failureCategory: row.failureCategory,
        blankTemplate: row.blankTemplate,
      }))
      .filter((item) => {
        if (!filters.outcome || filters.outcome === 'all') return true;
        return item.outcomeCategory === filters.outcome;
      })
      .slice(0, limit);

    const [autoLearnCountRows, autoLearnRows] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(autoLearnEntries)
        .where(eq(autoLearnEntries.userId, userId)),
      db
        .select({
          en: autoLearnEntries.en,
          it: autoLearnEntries.it,
          note: autoLearnEntries.note,
          extensionVersion: autoLearnEntries.extensionVersion,
          seenCount: autoLearnEntries.seenCount,
          learnedAt: autoLearnEntries.learnedAt,
          uploadedAt: autoLearnEntries.uploadedAt,
        })
        .from(autoLearnEntries)
        .where(eq(autoLearnEntries.userId, userId))
        .orderBy(desc(autoLearnEntries.uploadedAt), desc(autoLearnEntries.id))
        .limit(200),
    ]);

    return {
      summary: {
        totalLogs: allSummaryRows.length,
        totalAutoLearn: autoLearnCountRows[0]?.count ?? 0,
        correctCount,
        incorrectCount,
        missedCount,
        learnedCount,
        byVersion: versionRows,
        byDevice: deviceRows,
      },
      logs: mapped,
      autoLearnEntries: autoLearnRows.map((row) => ({
        en: row.en,
        it: row.it,
        note: row.note,
        extensionVersion: row.extensionVersion,
        seenCount: row.seenCount,
        learnedAt: row.learnedAt.toISOString(),
        uploadedAt: row.uploadedAt.toISOString(),
      })),
    };
  } catch (error) {
    console.error('[syncStore] queryUserLearningLogs failed:', error);
    throw new Error('Gagal memuat riwayat log pembelajaran.', { cause: error });
  }
}

export interface AnonymizedLearningLogItem {
  extensionVersion: string;
  recordedAt: string;
  vote: string;
  captureMode: string;
  popupCollapsed: boolean;
  passiveOutcome: string | null;
  outcomeCategory: 'correct' | 'incorrect' | 'missed' | 'other';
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
  blankTemplate: string | null;
  domSummary: string | null;
}

export interface PublicLearningReportResponse {
  summary: {
    totalLogs: number;
    totalAutoLearn: number;
    correctCount: number;
    incorrectCount: number;
    missedCount: number;
    learnedCount: number;
    uniqueDevicesCount: number;
    byVersion: Array<{ version: string; count: number }>;
  };
  pagination: {
    limit: number;
    offset: number;
    returned: number;
    totalMatched: number;
    hasMore: boolean;
    nextOffset: number | null;
  };
  autoLearnPagination: {
    limit: number;
    offset: number;
    returned: number;
    totalMatched: number;
    hasMore: boolean;
    nextOffset: number | null;
  };
  logs: AnonymizedLearningLogItem[];
  autoLearnEntries: SyncedAutoLearnItem[];
}

export async function queryPublicLearningReport(
  filters: Omit<LearningLogQueryFilters, 'deviceId'> & {
    offset?: number;
    autoLearnLimit?: number;
    autoLearnOffset?: number;
  } = {}
): Promise<PublicLearningReportResponse> {
  const limit = Math.max(1, Math.min(500, Math.floor(filters.limit ?? 200)));
  const offset = Math.max(0, Math.floor(filters.offset ?? 0));
  const autoLearnLimit = Math.max(1, Math.min(500, Math.floor(filters.autoLearnLimit ?? 200)));
  const autoLearnOffset = Math.max(0, Math.floor(filters.autoLearnOffset ?? 0));

  try {
    const owner = await getOrCreateServerOwner();
    const [allSummaryRows, versionRows, deviceCountRows, autoLearnTotalRows, autoLearnPageRows] = await Promise.all([
      db
        .select({
          vote: learningLogs.vote,
          passiveOutcome: learningLogs.passiveOutcome,
          duolingoVerdict: learningLogs.duolingoVerdict,
          learnedToDictionary: learningLogs.learnedToDictionary,
        })
        .from(learningLogs)
        .where(eq(learningLogs.userId, owner.id)),
      db
        .select({
          version: learningLogs.extensionVersion,
          count: sql<number>`count(*)::int`,
        })
        .from(learningLogs)
        .where(eq(learningLogs.userId, owner.id))
        .groupBy(learningLogs.extensionVersion)
        .orderBy(desc(sql`count(*)`)),
      db
        .select({
          count: sql<number>`count(distinct ${learningLogs.deviceId})::int`,
        })
        .from(learningLogs)
        .where(eq(learningLogs.userId, owner.id)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(autoLearnEntries)
        .where(eq(autoLearnEntries.userId, owner.id)),
      db
        .select({
          en: autoLearnEntries.en,
          it: autoLearnEntries.it,
          note: autoLearnEntries.note,
          extensionVersion: autoLearnEntries.extensionVersion,
          seenCount: autoLearnEntries.seenCount,
          learnedAt: autoLearnEntries.learnedAt,
          uploadedAt: autoLearnEntries.uploadedAt,
        })
        .from(autoLearnEntries)
        .where(eq(autoLearnEntries.userId, owner.id))
        .orderBy(desc(autoLearnEntries.uploadedAt), desc(autoLearnEntries.id))
        .offset(autoLearnOffset)
        .limit(autoLearnLimit),
    ]);

    let correctCount = 0;
    let incorrectCount = 0;
    let missedCount = 0;
    let learnedCount = 0;

    for (const row of allSummaryRows) {
      const cat = classifyLearningOutcome(row);
      if (cat === 'correct') correctCount += 1;
      else if (cat === 'incorrect') incorrectCount += 1;
      else if (cat === 'missed') missedCount += 1;
      if (row.learnedToDictionary) learnedCount += 1;
    }

    const conditions = [eq(learningLogs.userId, owner.id)];
    if (filters.extensionVersion && filters.extensionVersion !== 'all') {
      conditions.push(eq(learningLogs.extensionVersion, filters.extensionVersion));
    }

    const selectFields = {
      extensionVersion: learningLogs.extensionVersion,
      recordedAt: learningLogs.recordedAt,
      vote: learningLogs.vote,
      captureMode: learningLogs.captureMode,
      popupCollapsed: learningLogs.popupCollapsed,
      passiveOutcome: learningLogs.passiveOutcome,
      learnedToDictionary: learningLogs.learnedToDictionary,
      attemptNumber: learningLogs.attemptNumber,
      gaveUp: learningLogs.gaveUp,
      challengeType: learningLogs.challengeType,
      directionMode: learningLogs.directionMode,
      resolvedDirection: learningLogs.resolvedDirection,
      promptText: learningLogs.promptText,
      suggestedAnswer: learningLogs.suggestedAnswer,
      duolingoOfficialAnswer: learningLogs.duolingoOfficialAnswer,
      userSubmittedAnswer: learningLogs.userSubmittedAnswer,
      userCorrectAnswer: learningLogs.userCorrectAnswer,
      duolingoVerdict: learningLogs.duolingoVerdict,
      source: learningLogs.source,
      aiStatus: learningLogs.aiStatus,
      confidenceLevel: learningLogs.confidenceLevel,
      failureCategory: learningLogs.failureCategory,
      blankTemplate: learningLogs.blankTemplate,
      domSummary: learningLogs.domSummary,
    };

    const mapRow = (row: {
      extensionVersion: string;
      recordedAt: Date;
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
      blankTemplate: string | null;
      domSummary: string | null;
    }): AnonymizedLearningLogItem => ({
      extensionVersion: row.extensionVersion,
      recordedAt: row.recordedAt.toISOString(),
      vote: row.vote,
      captureMode: row.captureMode,
      popupCollapsed: row.popupCollapsed,
      passiveOutcome: row.passiveOutcome,
      outcomeCategory: classifyLearningOutcome(row),
      learnedToDictionary: row.learnedToDictionary,
      attemptNumber: row.attemptNumber,
      gaveUp: row.gaveUp,
      challengeType: row.challengeType,
      directionMode: row.directionMode,
      resolvedDirection: row.resolvedDirection,
      promptText: row.promptText,
      suggestedAnswer: row.suggestedAnswer,
      duolingoOfficialAnswer: row.duolingoOfficialAnswer,
      userSubmittedAnswer: row.userSubmittedAnswer,
      userCorrectAnswer: row.userCorrectAnswer,
      duolingoVerdict: row.duolingoVerdict,
      source: row.source,
      aiStatus: row.aiStatus,
      confidenceLevel: row.confidenceLevel,
      failureCategory: row.failureCategory,
      blankTemplate: row.blankTemplate,
      domSummary: row.domSummary,
    });

    let mapped: AnonymizedLearningLogItem[] = [];
    let totalMatched = 0;

    if (!filters.outcome || filters.outcome === 'all') {
      const [countRows, pageRows] = await Promise.all([
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(learningLogs)
          .where(and(...conditions)),
        db
          .select(selectFields)
          .from(learningLogs)
          .where(and(...conditions))
          .orderBy(desc(learningLogs.recordedAt), desc(learningLogs.id))
          .offset(offset)
          .limit(limit),
      ]);
      totalMatched = countRows[0]?.count ?? 0;
      mapped = pageRows.map(mapRow);
    } else {
      const allVersionRows = await db
        .select(selectFields)
        .from(learningLogs)
        .where(and(...conditions))
        .orderBy(desc(learningLogs.recordedAt), desc(learningLogs.id));
      const matched = allVersionRows
        .map(mapRow)
        .filter((item) => item.outcomeCategory === filters.outcome);
      totalMatched = matched.length;
      mapped = matched.slice(offset, offset + limit);
    }

    const hasMore = offset + mapped.length < totalMatched;
    const totalAutoLearn = autoLearnTotalRows[0]?.count ?? 0;
    const mappedAutoLearn: SyncedAutoLearnItem[] = autoLearnPageRows.map((row) => ({
      en: row.en,
      it: row.it,
      note: row.note,
      extensionVersion: row.extensionVersion,
      seenCount: row.seenCount,
      learnedAt: row.learnedAt.toISOString(),
      uploadedAt: row.uploadedAt.toISOString(),
    }));
    const autoLearnHasMore = autoLearnOffset + mappedAutoLearn.length < totalAutoLearn;

    return {
      summary: {
        totalLogs: allSummaryRows.length,
        totalAutoLearn,
        correctCount,
        incorrectCount,
        missedCount,
        learnedCount,
        uniqueDevicesCount: deviceCountRows[0]?.count ?? 0,
        byVersion: versionRows,
      },
      pagination: {
        limit,
        offset,
        returned: mapped.length,
        totalMatched,
        hasMore,
        nextOffset: hasMore ? offset + mapped.length : null,
      },
      autoLearnPagination: {
        limit: autoLearnLimit,
        offset: autoLearnOffset,
        returned: mappedAutoLearn.length,
        totalMatched: totalAutoLearn,
        hasMore: autoLearnHasMore,
        nextOffset: autoLearnHasMore ? autoLearnOffset + mappedAutoLearn.length : null,
      },
      logs: mapped,
      autoLearnEntries: mappedAutoLearn,
    };
  } catch (error) {
    console.error('[syncStore] queryPublicLearningReport failed:', error);
    throw new Error('Gagal memuat ringkasan log pembelajaran.', { cause: error });
  }
}

