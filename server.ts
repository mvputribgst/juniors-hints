import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  alignWordBankToTiles,
  choicesLookLikePairedBlanks,
  countTemplateBlanks,
  extractMissingBlankParts,
  fillBlankTemplate,
  formatMultiBlankDisplay,
  normalizeBlankTemplateEllipses,
  splitMultiBlankAnswerParts,
} from './src/core/solverEngine.ts';
import { APP_VERSION } from './src/core/version.ts';
import { validateLogUploadBatch } from './src/core/logSyncPayload.ts';
import {
  bootstrapFirstServerToken,
  createSyncToken,
  getOrCreateServerOwner,
  getSyncBootstrapStatus,
  listSyncTokens,
  queryPublicLearningReport,
  queryUserLearningLogs,
  revokeSyncToken,
  upsertLearningLogsBatch,
  verifySyncToken,
  type VerifiedSyncToken,
} from './src/db/syncStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Lightweight per-IP & per-device rate limiters to prevent spam on /api/solve and /api/logs/*
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const logSyncRateBuckets = new Map<string, { count: number; resetAt: number }>();
const logUploadVolumeBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 60) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function checkLogSyncRateLimit(ip: string, maxPerMin = 60): boolean {
  const now = Date.now();
  const bucket = logSyncRateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    logSyncRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= maxPerMin) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function checkHourlyLogVolumeQuota(key: string, incomingCount: number, maxPerHour: number): boolean {
  const now = Date.now();
  const bucket = logUploadVolumeBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    if (incomingCount > maxPerHour) return false;
    logUploadVolumeBuckets.set(key, { count: incomingCount, resetAt: now + 60 * 60_000 });
    return true;
  }
  if (bucket.count + incomingCount > maxPerHour) {
    return false;
  }
  bucket.count += incomingCount;
  return true;
}

function isTrustedExtensionUploadRequest(req: express.Request): boolean {
  const clientHeader = String(req.headers['x-juniors-client'] || '').trim();
  if (clientHeader !== 'juniors-hints-ext') {
    return false;
  }
  const origin = req.headers.origin;
  // Browser requests carry Origin: enforce extension/Duolingo/same-host origins
  if (origin) {
    if (isAllowedExtensionOrigin(origin)) return true;
    try {
      const parsedOrigin = new URL(origin);
      const reqHost = String(req.headers.host || '').split(':')[0];
      if (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1' || parsedOrigin.hostname === reqHost) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
  return true;
}

function extractPrivateSyncToken(req: express.Request): string {
  const headerToken = req.headers['x-sync-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  return '';
}

// Lightweight in-memory LRU cache to conserve Gemini API quota across repeated prompts
const SOLVE_CACHE_MAX = 500;
const SOLVE_CACHE_TTL_MS = 30 * 60 * 1000;
const solveResponseCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

function getCachedSolve(key: string): Record<string, unknown> | null {
  const hit = solveResponseCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    solveResponseCache.delete(key);
    return null;
  }
  // Refresh LRU order
  solveResponseCache.delete(key);
  solveResponseCache.set(key, hit);
  return hit.payload;
}

function setCachedSolve(key: string, payload: Record<string, unknown>): void {
  if (solveResponseCache.size >= SOLVE_CACHE_MAX) {
    const oldestKey = solveResponseCache.keys().next().value;
    if (oldestKey !== undefined) solveResponseCache.delete(oldestKey);
  }
  solveResponseCache.set(key, { expiresAt: Date.now() + SOLVE_CACHE_TTL_MS, payload });
}

function isAllowedExtensionOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  return (
    origin === 'https://www.duolingo.com' ||
    origin === 'https://duolingo.com' ||
    origin.startsWith('chrome-extension://')
  );
}

function sanitizeStringList(input: unknown, maxItems = 20, maxChars = 120): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  return input
    .slice(0, maxItems)
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().slice(0, maxChars));
}

function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaOrTransientError(err: unknown): boolean {
  const status = typeof (err as { status?: number })?.status === 'number' ? (err as { status: number }).status : 0;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('overloaded') ||
    msg.includes('TIMEOUT') ||
    msg.toLowerCase().includes('timed out')
  );
}

const GEMINI_SOLVE_MODELS: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
];

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Scoped CORS for Chrome/Brave extension running on duolingo.com
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (isAllowedExtensionOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin!);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Sync-Token, X-Juniors-Client');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Compact text-only batch log uploads allow up to 128kb (still blocks heavy screenshots)
  app.use('/api/logs/upload', express.json({ limit: '128kb' }));
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      version: APP_VERSION,
      aiReady: Boolean(createGeminiClient()),
      models: GEMINI_SOLVE_MODELS.map((m) => m.model),
    });
  });

  interface SyncTokenRequest extends express.Request {
    syncAuth?: VerifiedSyncToken;
  }

  const requireSyncToken: express.RequestHandler = async (req: SyncTokenRequest, res, next) => {
    const clientIp = req.ip || 'unknown';
    if (!checkLogSyncRateLimit(clientIp)) {
      res.status(429).json({
        errorCode: 'rate_limited',
        error: 'Terlalu banyak permintaan sinkronisasi. Coba lagi sebentar lagi.',
      });
      return;
    }

    const rawToken = extractPrivateSyncToken(req);
    if (!rawToken) {
      res.status(401).json({
        errorCode: 'missing_token',
        error: 'Token rahasia sinkronisasi diperlukan.',
      });
      return;
    }

    try {
      const verified = await verifySyncToken(rawToken);
      if (!verified) {
        res.status(401).json({
          errorCode: 'invalid_token',
          error: 'Token rahasia tidak valid atau sudah dicabut.',
        });
        return;
      }
      req.syncAuth = verified;
      next();
    } catch (err) {
      res.status(500).json({
        errorCode: 'verify_failed',
        error: err instanceof Error ? err.message : 'Gagal memverifikasi token sinkronisasi.',
      });
    }
  };

  // --- Server-managed Private Token status & one-time bootstrap (NO Google Login required) ---
  app.get('/api/sync/status', async (_req, res) => {
    try {
      const status = await getSyncBootstrapStatus();
      res.json({
        ok: true,
        initialized: status.initialized,
        hasServerEnvToken: status.hasServerEnvToken,
        serverVersion: APP_VERSION,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memeriksa status sinkronisasi.',
      });
    }
  });

  app.post('/api/sync/bootstrap', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkLogSyncRateLimit(clientIp)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.' });
      return;
    }

    try {
      const body = req.body as Record<string, unknown> | undefined;
      const label = typeof body?.label === 'string' ? body.label.trim() : '';
      const created = await bootstrapFirstServerToken(label || 'Token Utama Server');
      res.status(201).json({
        ok: true,
        token: created.token,
        record: created.record,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_INITIALIZED') {
        res.status(409).json({
          error: 'Token rahasia server sudah aktif. Masukkan token yang ada untuk membuka atau membuat token tambahan.',
        });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal membuat token rahasia awal.',
      });
    }
  });

  // --- Private Sync Token-protected token management & synced log viewer ---
  app.get('/api/sync/tokens', requireSyncToken, async (req: SyncTokenRequest, res) => {
    try {
      const tokens = await listSyncTokens(req.syncAuth!.userId);
      const status = await getSyncBootstrapStatus();
      res.json({
        ok: true,
        hasServerEnvToken: status.hasServerEnvToken,
        activeTokenSource: req.syncAuth!.source,
        tokens,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memuat daftar token sinkronisasi.',
      });
    }
  });

  app.post('/api/sync/tokens', requireSyncToken, async (req: SyncTokenRequest, res) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const label = typeof body?.label === 'string' ? body.label.trim() : '';
      const created = await createSyncToken(req.syncAuth!.userId, label || 'Perangkat Ekstensi');
      res.status(201).json({
        ok: true,
        token: created.token,
        record: created.record,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat token sinkronisasi.';
      const status = msg.includes('Maksimal') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.delete('/api/sync/tokens/:id', requireSyncToken, async (req: SyncTokenRequest, res) => {
    try {
      const tokenId = Number.parseInt(String(req.params.id), 10);
      if (!Number.isFinite(tokenId) || tokenId <= 0) {
        res.status(400).json({ error: 'ID token tidak valid.' });
        return;
      }
      const existing = await listSyncTokens(req.syncAuth!.userId);
      const status = await getSyncBootstrapStatus();
      if (!status.hasServerEnvToken && existing.length <= 1) {
        res.status(400).json({
          error: 'Buat token pengganti terlebih dahulu sebelum mencabut token terakhir.',
        });
        return;
      }
      const revoked = await revokeSyncToken(req.syncAuth!.userId, tokenId);
      if (!revoked) {
        res.status(404).json({ error: 'Token tidak ditemukan atau sudah dicabut.' });
        return;
      }
      res.json({ ok: true, revokedId: tokenId });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mencabut token sinkronisasi.',
      });
    }
  });

  app.get('/api/logs/cloud', requireSyncToken, async (req: SyncTokenRequest, res) => {
    try {
      const extensionVersion =
        typeof req.query.version === 'string' && req.query.version.trim()
          ? req.query.version.trim().slice(0, 32)
          : undefined;
      const deviceId =
        typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
          ? req.query.deviceId.trim().slice(0, 96)
          : undefined;
      const rawOutcome = typeof req.query.outcome === 'string' ? req.query.outcome.trim() : 'all';
      const outcome =
        rawOutcome === 'correct' || rawOutcome === 'incorrect' || rawOutcome === 'missed'
          ? rawOutcome
          : 'all';
      const limit =
        typeof req.query.limit === 'string' && Number.isFinite(Number(req.query.limit))
          ? Number(req.query.limit)
          : 80;

      const result = await queryUserLearningLogs(req.syncAuth!.userId, {
        extensionVersion,
        deviceId,
        outcome,
        limit,
      });

      res.json({
        ok: true,
        ...result,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memuat log tersinkronisasi.',
      });
    }
  });

  // --- Read-only anonymized analysis feed (no tokens, no device IDs, no personal data) ---
  app.get('/api/logs/public-report', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkLogSyncRateLimit(clientIp, 30)) {
      res.status(429).json({
        errorCode: 'rate_limited',
        error: 'Terlalu banyak permintaan laporan log. Coba lagi sebentar lagi.',
      });
      return;
    }

    try {
      const extensionVersion =
        typeof req.query.version === 'string' && req.query.version.trim()
          ? req.query.version.trim().slice(0, 32)
          : undefined;
      const rawOutcome = typeof req.query.outcome === 'string' ? req.query.outcome.trim() : 'all';
      const outcome =
        rawOutcome === 'correct' || rawOutcome === 'incorrect' || rawOutcome === 'missed'
          ? rawOutcome
          : 'all';
      const limit =
        typeof req.query.limit === 'string' && Number.isFinite(Number(req.query.limit))
          ? Number(req.query.limit)
          : 200;
      const offset =
        typeof req.query.offset === 'string' && Number.isFinite(Number(req.query.offset))
          ? Number(req.query.offset)
          : 0;
      const autoLearnLimit =
        typeof req.query.autoLearnLimit === 'string' && Number.isFinite(Number(req.query.autoLearnLimit))
          ? Number(req.query.autoLearnLimit)
          : 200;
      const autoLearnOffset =
        typeof req.query.autoLearnOffset === 'string' && Number.isFinite(Number(req.query.autoLearnOffset))
          ? Number(req.query.autoLearnOffset)
          : 0;

      const report = await queryPublicLearningReport({
        extensionVersion,
        outcome,
        limit,
        offset,
        autoLearnLimit,
        autoLearnOffset,
      });

      res.json({
        ok: true,
        serverVersion: APP_VERSION,
        anonymized: true,
        ...report,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memuat ringkasan log pembelajaran.',
      });
    }
  });

  // --- Extension write-only log upload & ping (zero-config default opt-out, anti-spam guarded) ---
  app.post('/api/logs/verify-token', requireSyncToken, (req: SyncTokenRequest, res) => {
    const verified = req.syncAuth!;
    res.json({
      ok: true,
      label: verified.label,
      tokenPrefix: verified.tokenPrefix,
      serverVersion: APP_VERSION,
    });
  });

  app.post('/api/logs/ping', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkLogSyncRateLimit(clientIp, 30)) {
      res.status(429).json({
        errorCode: 'rate_limited',
        error: 'Terlalu banyak permintaan uji koneksi. Coba lagi sebentar lagi.',
      });
      return;
    }
    if (!isTrustedExtensionUploadRequest(req)) {
      res.status(403).json({
        errorCode: 'untrusted_client',
        error: 'Permintaan hanya diterima dari ekstensi Junior\'s Hints.',
      });
      return;
    }
    try {
      await getOrCreateServerOwner();
      res.json({
        ok: true,
        serverVersion: APP_VERSION,
        message: 'Koneksi sinkronisasi log aktif dan siap menerima log ringkas.',
      });
    } catch (err) {
      res.status(500).json({
        errorCode: 'ping_failed',
        error: err instanceof Error ? err.message : 'Server sinkronisasi sedang tidak tersedia.',
      });
    }
  });

  app.post('/api/logs/upload', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkLogSyncRateLimit(clientIp, 30)) {
      res.status(429).json({
        errorCode: 'rate_limited',
        error: 'Terlalu banyak permintaan upload log. Akan dicoba ulang otomatis nanti.',
      });
      return;
    }

    // Allow either a valid private sync token OR a verified extension client request
    const rawToken = extractPrivateSyncToken(req);
    let targetUserId: number | null = null;
    if (rawToken) {
      try {
        const verified = await verifySyncToken(rawToken);
        if (verified) {
          targetUserId = verified.userId;
        }
      } catch {
        // fall through to extension check
      }
    }

    if (targetUserId === null) {
      if (!isTrustedExtensionUploadRequest(req)) {
        res.status(403).json({
          errorCode: 'untrusted_client',
          error: 'Unggah log hanya diterima dari ekstensi Junior\'s Hints.',
        });
        return;
      }
      try {
        const owner = await getOrCreateServerOwner();
        targetUserId = owner.id;
      } catch (err) {
        res.status(500).json({
          errorCode: 'upload_failed',
          error: err instanceof Error ? err.message : 'Gagal menyiapkan penyimpanan log.',
        });
        return;
      }
    }

    const validated = validateLogUploadBatch(req.body);
    if (!validated.ok) {
      res.status(400).json({
        errorCode: 'invalid_payload',
        error: validated.error,
      });
      return;
    }

    // Anti-spam hourly quotas per IP (600 items/hour) and per device (350 items/hour)
    const incomingVolume = validated.data.logs.length + validated.data.learnedEntries.length;
    if (
      !checkHourlyLogVolumeQuota(`ip:${clientIp}`, incomingVolume, 600) ||
      !checkHourlyLogVolumeQuota(`dev:${validated.data.deviceId}`, incomingVolume, 350)
    ) {
      res.status(429).json({
        errorCode: 'quota_exceeded',
        error: 'Batas unggah log sementara tercapai. Akan dicoba otomatis nanti.',
      });
      return;
    }

    try {
      const saved = await upsertLearningLogsBatch(targetUserId, validated.data);
      res.json({
        ok: true,
        accepted: saved.accepted,
        acceptedLearned: saved.acceptedLearned,
        syncedClientLogIds: saved.syncedClientLogIds,
        syncedLearnedKeys: saved.syncedLearnedKeys,
        serverVersion: APP_VERSION,
      });
    } catch (err) {
      res.status(500).json({
        errorCode: 'upload_failed',
        error: err instanceof Error ? err.message : 'Gagal menyimpan log & Auto-Learn sinkronisasi.',
      });
    }
  });

  app.post('/api/solve', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
        errorCode: 'rate_limited',
        error: 'Terlalu banyak permintaan ke Fallback AI. Tunggu sebentar lalu coba lagi.',
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const direction = body?.direction === 'it-en' ? 'it-en' : body?.direction === 'en-it' ? 'en-it' : null;
    const challengeType =
      typeof body?.challengeType === 'string' ? body.challengeType.slice(0, 40) : 'translate_text';

    if (!prompt || prompt.length > 400) {
      res.status(400).json({
        error: 'Teks soal harus diisi dan maksimal 400 karakter.',
      });
      return;
    }

    if (!direction) {
      res.status(400).json({
        error: 'Arah bahasa harus "en-it" atau "it-en".',
      });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'missing_key',
        error: 'Kunci API Gemini belum dikonfigurasi di server. Periksa panel Settings > Secrets.',
      });
      return;
    }

    const choices = sanitizeStringList(body?.choices, 10);
    const wordBank = sanitizeStringList(body?.wordBank, 24);
    const leftColumn = sanitizeStringList(body?.leftColumn, 12);
    const rightColumn = sanitizeStringList(body?.rightColumn, 12);
    const storyContext = sanitizeStringList(body?.storyContext, 36, 260);
    const rejectedAnswers = sanitizeStringList(body?.rejectedAnswers, 8, 220);
    const retryAttempt =
      typeof body?.retryAttempt === 'number' && Number.isFinite(body.retryAttempt)
        ? Math.max(0, Math.min(3, Math.floor(body.retryAttempt)))
        : 0;
    const domSummary =
      typeof body?.domSummary === 'string' && body.domSummary.trim()
        ? body.domSummary.trim().slice(0, 500)
        : undefined;
    const rawBlankTemplate =
      typeof body?.blankTemplate === 'string' ? body.blankTemplate.trim().slice(0, 400) : '';
    const blankTemplate =
      rawBlankTemplate && countTemplateBlanks(rawBlankTemplate) > 0
        ? normalizeBlankTemplateEllipses(rawBlankTemplate)
        : undefined;
    const blankCount = countTemplateBlanks(blankTemplate);
    const isMultiBlankIndividualChoices =
      blankCount >= 2 &&
      Boolean(choices?.length) &&
      !choicesLookLikePairedBlanks(choices, blankCount);
    const sourceLang = direction === 'en-it' ? 'English' : 'Italian';
    const targetLang = direction === 'en-it' ? 'Italian' : 'English';

    const cacheKey =
      retryAttempt === 0 && (!rejectedAnswers || rejectedAnswers.length === 0)
        ? JSON.stringify([
            prompt,
            direction,
            challengeType,
            choices ?? [],
            wordBank ?? [],
            leftColumn ?? [],
            rightColumn ?? [],
            storyContext?.slice(-12) ?? [],
            blankTemplate ?? '',
          ])
        : '';

    if (cacheKey) {
      const cached = getCachedSolve(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }
    }

    const isStoryComprehensionOrQuiz =
      Boolean(storyContext?.length) && challengeType !== 'story_line';
    const userMessageLines = isStoryComprehensionOrQuiz
      ? [
          `Duolingo challenge type: ${challengeType} (Story Mode — read the full transcript carefully before answering)`,
          `Prompt / Question: "${prompt}"`,
        ]
      : [
          `Course direction: ${sourceLang} to ${targetLang}`,
          `Duolingo challenge type: ${challengeType}`,
          `Prompt: "${prompt}"`,
        ];
    if (storyContext?.length) {
      userMessageLines.push(
        `Full Duolingo Story transcript so far (in exact chronological order, line 1 to latest):\n${storyContext.map((line, i) => `${i + 1}. ${line}`).join('\n')}`
      );
      if (challengeType === 'story_line') {
        userMessageLines.push(
          `MANDATORY: Translate the current Story dialogue line in Prompt from ${sourceLang} into natural ${targetLang}, using the preceding dialogue for speaker gender/tone context.`
        );
      } else {
        userMessageLines.push(
          'MANDATORY STORY MODE ANALYSIS: Read ALL lines chronologically and track WHO is speaking on each turn (dialogue turns alternate between characters even if a speaker label is omitted).',
          'STEP 1 (storyEvidence): First quote the exact decisive line from the transcript above that proves the factual answer (or state the exact synonym/meaning relationship if this is a "Select the option that means ..." question).',
          'STEP 2 (Anti-Trap Check): Do NOT fall for keyword-matching distractors! Verify WHO said what (e.g. "Secondo Lin..." requires checking what LIN observed, not what another character said earlier) and verify facts (e.g. "ho assunto un pianista" means a hired/paid musician, NOT the cafe owner himself).',
          'STEP 3: Only after verifying against the transcript, output the exact winning choice in primaryAnswer and its 0-based choiceIndex.'
        );
      }
    }
    if (choices?.length && blankTemplate) {
      if (isMultiBlankIndividualChoices) {
        userMessageLines.push(
          `Sentence with ${blankCount} missing blanks ("___") in order: "${blankTemplate}"`,
          `Available word/phrase choices (0-indexed): ${JSON.stringify(choices)}`,
          `MANDATORY: This is a multi-blank fill-in-the-blank question (often in Duolingo Story Mode) with ${blankCount} separate blanks ("___"). If Available word/phrase choices contains valid options for ALL ${blankCount} blanks, pick the exact ${blankCount} options in left-to-right order, return all ${blankCount} chosen options verbatim in blankParts (length ${blankCount}), set primaryAnswer to "1. <blank1> · 2. <blank2>", and set fullSentence to the completed sentence. HOWEVER, if Available word/phrase choices ONLY contains options for the single currently active blank (none of the choices fit the other blank(s) because Duolingo prompts one blank at a time), choose the single best option verbatim from Available word/phrase choices for that active blank in primaryAnswer, set choiceIndex to its 0-based index, set blankParts to [that single option], and still put the completed sentence in fullSentence.`
        );
      } else if (blankCount >= 2) {
        userMessageLines.push(
          `Sentence with ${blankCount} missing blanks ("___"): "${blankTemplate}"`,
          `Paired choices (0-indexed): ${JSON.stringify(choices)}`,
          `MANDATORY: This is a multi-blank fill-in-the-blank choice question. Choose the single paired option from Paired choices that completes ALL ${blankCount} blanks in order. Copy the chosen option verbatim into primaryAnswer, set choiceIndex to its 0-based index, put each individual blank word in blankParts (length ${blankCount}), and set fullSentence to the completed sentence.`
        );
      } else {
        userMessageLines.push(
          `Sentence with missing blank: "${blankTemplate}"`,
          `Choices (0-indexed): ${JSON.stringify(choices)}`,
          'MANDATORY: This is a fill-in-the-blank choice question (such as Duolingo gapFill or Story Mode cloze). Do NOT translate the sentence into the other language — instead, choose the single option from Choices (in the SAME language as the sentence) that grammatically and contextually completes the "___" blank in the sentence above. Copy the chosen option verbatim into primaryAnswer, set choiceIndex to its 0-based index, set blankParts to [that option], and set fullSentence to the completed sentence.'
        );
      }
    } else if (choices?.length) {
      userMessageLines.push(
        `Choices (0-indexed): ${JSON.stringify(choices)}`,
        isStoryComprehensionOrQuiz
          ? 'MANDATORY: You MUST choose the single factually correct option exclusively from the Choices array above. If Prompt and Choices are in the SAME language, this is EITHER a reading-comprehension sentence completion (complete the statement truthfully based on the Story transcript) OR a same-language synonym/definition match (e.g. "zero persone" -> "Nessuno", "musica" -> "melodia"). Do NOT translate into the other language. Copy the chosen option verbatim into primaryAnswer and set choiceIndex to its exact 0-based index.'
          : 'MANDATORY: You MUST choose the single best answer exclusively from the Choices array above (even if another synonym exists). Copy the chosen option verbatim into primaryAnswer and set choiceIndex to its exact 0-based index.'
      );
    }
    if (wordBank?.length && blankTemplate && !choices?.length) {
      userMessageLines.push(
        `Sentence with ${blankCount} missing blank(s) ("___") in order: "${blankTemplate}"`,
        `Available word tiles: ${JSON.stringify(wordBank)}`,
        `MANDATORY: This is a Duolingo tap-to-complete cloze exercise (challenge-tapComplete). Do NOT translate the sentence into the other language — instead, pick the exact ${blankCount} tile(s) from Available word tiles that grammatically and contextually fill the "___" blank(s) in left-to-right order (a tile string may be used multiple times if it appears multiple times in Available word tiles). Return those exact tile string(s) in blankParts (length ${blankCount}) and wordOrder (same array), set primaryAnswer to ${blankCount >= 2 ? '"1. <blank1> · 2. <blank2>"' : 'that single tile verbatim'}, and set fullSentence to the completed sentence with all blanks filled.`
      );
    } else if (wordBank?.length) {
      userMessageLines.push(
        `Available word tiles: ${JSON.stringify(wordBank)}`,
        storyContext?.length
          ? 'MANDATORY: This is a Duolingo Story Mode word-order (arrange) exercise. Arrange ONLY the exact tiles from Available word tiles into the single natural grammatical sentence that matches the Story dialogue (in the SAME language as the tiles — do NOT translate the tiles into the other language!). Return the ordered tiles verbatim in wordOrder and join them in primaryAnswer. Every tile in wordOrder MUST come from Available word tiles respecting exact tile counts.'
          : 'MANDATORY: Construct wordOrder and primaryAnswer using ONLY tiles present in Available word tiles, respecting exact tile strings and exact tile counts (if a word like "to" only appears once in Available word tiles, do NOT use it twice — choose another available tile like "for" in "As for where to put"). Prefer natural Duolingo idioms that match the actual tiles (for example "penso di no" instead of "non penso" when "di" and "no" are present, or "a lot" instead of "so much" when "much" is absent). Never invent a word not in the tile list and never drop required words to leave an incomplete sentence.'
      );
    }
    if (leftColumn?.length && rightColumn?.length) {
      userMessageLines.push(
        `Match pairs left column: ${JSON.stringify(leftColumn)}`,
        `Match pairs right column: ${JSON.stringify(rightColumn)}`,
        'MANDATORY: Match every item in leftColumn to its unique exact translation in rightColumn (1-to-1). Return matchedPairs using exact strings from leftColumn and rightColumn.'
      );
    } else if (challengeType === 'listen_match' && leftColumn?.length) {
      userMessageLines.push(
        `Audio match text column (${sourceLang} words shown on screen): ${JSON.stringify(leftColumn)}`,
        `MANDATORY: This is a Duolingo Audio Match exercise where the other column is spoken audio in ${targetLang}. Translate every item in leftColumn accurately into natural Duolingo ${targetLang} (single word or short phrase). Return matchedPairs with exact left strings from leftColumn and their ${targetLang} translations in right.`
      );
    }
    if (blankTemplate && !choices?.length && !wordBank?.length) {
      if (blankCount >= 2) {
        userMessageLines.push(
          `Blank template with ${blankCount} separate blanks ("___") in order: "${blankTemplate}"`,
          `MANDATORY: This sentence has ${blankCount} separate blanks to fill in left-to-right order. Return ALL ${blankCount} missing words/phrases in blankParts (array of length ${blankCount}), set primaryAnswer to "1. <blank1> · 2. <blank2>" (numbered in order), and set fullSentence to the completed sentence with all blanks filled.`
        );
      } else {
        userMessageLines.push(
          `Blank template shown in Duolingo input box: "${blankTemplate}"`,
          'MANDATORY: This is a fill-in-the-blank exercise. Return ONLY the exact missing word(s) needed to fill the "___" blank in primaryAnswer (DO NOT return the entire sentence in primaryAnswer). Also return blankParts (array with each blank word in order) and fullSentence (the complete sentence with the blank filled).'
        );
      }
    }
    if (rejectedAnswers?.length) {
      userMessageLines.push(
        `USER FEEDBACK RE-EVALUATION (Attempt ${retryAttempt + 1}/3): The user explicitly marked these previous suggestion(s) as WRONG: ${JSON.stringify(rejectedAnswers)}.`,
        'MANDATORY: DO NOT repeat any answer from the rejected list above! Re-evaluate the prompt, direction, choices, tiles, or grammar carefully and propose a DIFFERENT, genuinely correct alternative.'
      );
    }
    if (domSummary) {
      userMessageLines.push(`Page DOM summary: ${domSummary}`);
    }

    const systemInstruction =
      'You are a precise Duolingo EN <-> IT language assistant supporting standard lessons and Duolingo Story Mode. Return the single most natural, Duolingo-accepted answer, up to 2 valid alternatives, and a concise 1-2 sentence explanation written in Indonesian. When preceding Story dialogue is provided, use that transcript to answer comprehension, dialogue fill-in-the-blank (including multi-blank sentences with 2+ "___" slots), true/false, tap-the-word, or contextual dialogue translation accurately. When Choices are provided for a single-choice question, primaryAnswer MUST match one of the provided choices verbatim and choiceIndex MUST be its 0-based index. When a Blank template has 2 or more "___" blanks with individual word choices or text inputs, return all missing words in exact left-to-right order in blankParts, format primaryAnswer as "1. <part1> · 2. <part2>", and put the complete sentence in fullSentence. When a single Blank template is provided without choices, primaryAnswer MUST contain ONLY the missing word(s). Keep answers faithful to Duolingo conventions (proper Italian accents and contractions like dov\'è, l\'acqua).';

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        ...(isStoryComprehensionOrQuiz
          ? {
              storyEvidence: {
                type: Type.STRING,
                description:
                  'Quote the exact decisive line from the Story transcript (and who said it) or explain the exact synonym match BEFORE selecting primaryAnswer.',
              },
            }
          : {}),
        primaryAnswer: {
          type: Type.STRING,
          description:
            'The single best Duolingo-accepted answer. When choices are provided, must match one choice verbatim. When blankTemplate is provided without choices, must contain ONLY the missing word(s) for the blank.',
        },
        alternatives: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Up to 2 valid alternative translations.',
        },
        grammarNote: {
          type: Type.STRING,
          description: 'Concise 1-2 sentence explanation or grammar note in Indonesian.',
        },
        choiceIndex: {
          type: Type.INTEGER,
          description: '0-based index of the best choice when choices are provided.',
        },
        wordOrder: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Ordered list of tiles when wordBank is provided.',
        },
        blankParts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Ordered list of missing words/phrases when blankTemplate is provided.',
        },
        fullSentence: {
          type: Type.STRING,
          description: 'Complete translated sentence with blanks filled when blankTemplate is provided.',
        },
        matchedPairs: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              left: { type: Type.STRING },
              right: { type: Type.STRING },
            },
            required: ['left', 'right'],
          },
          description: 'Exact 1-to-1 pairs from leftColumn and rightColumn when match_pairs is provided.',
        },
      },
      required: isStoryComprehensionOrQuiz
        ? ['storyEvidence', 'primaryAnswer', 'alternatives', 'grammarNote']
        : ['primaryAnswer', 'alternatives', 'grammarNote'],
    };

    try {
      let response = null;
      let modelUsed = GEMINI_SOLVE_MODELS[0].model;
      let lastErr: unknown = null;

      for (let i = 0; i < GEMINI_SOLVE_MODELS.length; i += 1) {
        const candidate = GEMINI_SOLVE_MODELS[i];
        const perAttemptTimeoutMs = i < GEMINI_SOLVE_MODELS.length - 1 ? 10500 : 15000;
        let attemptTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          response = await Promise.race([
            ai.models.generateContent({
              model: candidate.model,
              contents: userMessageLines.join('\n'),
              config: {
                thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            new Promise<never>((_, reject) => {
              attemptTimer = setTimeout(
                () => reject(new Error(`GEMINI_TIMEOUT_${candidate.model}`)),
                perAttemptTimeoutMs
              );
            }),
          ]);
          modelUsed = candidate.model;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (i < GEMINI_SOLVE_MODELS.length - 1 && isQuotaOrTransientError(err)) {
            await new Promise((r) => setTimeout(r, 250));
            continue;
          }
          throw err;
        } finally {
          if (attemptTimer) clearTimeout(attemptTimer);
        }
      }

      if (!response) {
        throw lastErr ?? new Error('No response from Gemini model');
      }

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as {
        primaryAnswer?: string;
        alternatives?: string[];
        grammarNote?: string;
        choiceIndex?: number;
        wordOrder?: string[];
        blankParts?: string[];
        fullSentence?: string;
        matchedPairs?: Array<{ left?: string; right?: string }>;
      };

      if (!parsed.primaryAnswer || typeof parsed.primaryAnswer !== 'string') {
        res.status(502).json({
          errorCode: 'invalid_response',
          error: 'Respons AI tidak berisi jawaban yang valid. Silakan coba ulang.',
        });
        return;
      }

      let resolvedAnswer = parsed.primaryAnswer.trim();
      let resolvedChoiceIndex =
        typeof parsed.choiceIndex === 'number' ? parsed.choiceIndex : undefined;
      let resolvedBlankParts = Array.isArray(parsed.blankParts)
        ? parsed.blankParts
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
            .map((p) => p.trim())
        : undefined;
      let resolvedFullSentence =
        typeof parsed.fullSentence === 'string' && parsed.fullSentence.trim()
          ? parsed.fullSentence.trim()
          : undefined;
      let resolvedMatchedPairs = Array.isArray(parsed.matchedPairs)
        ? parsed.matchedPairs
            .filter(
              (p): p is { left: string; right: string } =>
                Boolean(p && typeof p.left === 'string' && typeof p.right === 'string')
            )
            .map((p) => ({ left: p.left.trim(), right: p.right.trim() }))
            .filter((p) => p.left && p.right)
        : undefined;
      let resolvedWordOrder = Array.isArray(parsed.wordOrder)
        ? parsed.wordOrder
            .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
            .map((w) => w.trim())
        : undefined;

      const rawCandidates = [
        parsed.primaryAnswer.trim(),
        ...(Array.isArray(parsed.alternatives)
          ? parsed.alternatives
              .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
              .map((a) => a.trim())
          : []),
      ].slice(0, 4);
      let confidenceLevel: 'high' | 'medium' | 'low' = 'high';

      // Server-side guardrail: handle tapComplete (blankTemplate + wordBank) vs standard word_bank
      if (wordBank?.length && blankTemplate && !choices?.length) {
        const normTile = (s: string) =>
          s
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[.,!?;:"()]/g, '')
            .replace(/\s+/g, ' ');
        const rawParts =
          resolvedBlankParts && resolvedBlankParts.length === blankCount
            ? resolvedBlankParts
            : resolvedWordOrder && resolvedWordOrder.length === blankCount
            ? resolvedWordOrder
            : splitMultiBlankAnswerParts(resolvedAnswer, blankCount) ||
              (resolvedFullSentence
                ? extractMissingBlankParts(resolvedFullSentence, blankTemplate)?.missingParts
                : undefined) ||
              extractMissingBlankParts(resolvedAnswer, blankTemplate)?.missingParts ||
              (blankCount === 1 ? [resolvedAnswer] : []);
        const usedTileIndices = new Set<number>();
        const snappedParts: string[] = [];
        let allSnapped = rawParts.length === blankCount;
        for (const p of rawParts.slice(0, blankCount)) {
          const np = normTile(p);
          let matchIdx = wordBank.findIndex(
            (tile, idx) => !usedTileIndices.has(idx) && tile.trim().toLowerCase() === p.trim().toLowerCase()
          );
          if (matchIdx === -1) {
            matchIdx = wordBank.findIndex(
              (tile, idx) => !usedTileIndices.has(idx) && normTile(tile) === np
            );
          }
          if (matchIdx !== -1) {
            usedTileIndices.add(matchIdx);
            snappedParts.push(wordBank[matchIdx]);
          } else {
            allSnapped = false;
            snappedParts.push(p);
          }
        }
        if (snappedParts.length > 0) {
          resolvedBlankParts = snappedParts;
          resolvedWordOrder = snappedParts;
          resolvedAnswer =
            blankCount >= 2 ? formatMultiBlankDisplay(snappedParts) : snappedParts[0];
          resolvedFullSentence = fillBlankTemplate(blankTemplate, snappedParts);
          if (!allSnapped || snappedParts.length < blankCount) {
            confidenceLevel = 'low';
          }
        } else {
          confidenceLevel = 'low';
        }
      } else if (wordBank?.length) {
        const wbCandidates = Array.from(
          new Set(
            [
              resolvedWordOrder?.length ? resolvedWordOrder.join(' ') : '',
              resolvedAnswer,
              ...rawCandidates,
            ].filter(Boolean)
          )
        );
        let bestAligned: { wordOrder: string[]; fullyMatched: boolean } | null = null;
        let bestScore = -1;
        for (const cand of wbCandidates) {
          const aligned = alignWordBankToTiles(cand, wordBank, prompt);
          if (aligned.wordOrder.length === 0) continue;
          const score = (aligned.fullyMatched ? 1000 : 0) + aligned.wordOrder.length * 10;
          if (score > bestScore) {
            bestScore = score;
            bestAligned = aligned;
          }
        }
        if (bestAligned && bestAligned.wordOrder.length > 0) {
          resolvedWordOrder = bestAligned.wordOrder;
          resolvedAnswer = bestAligned.wordOrder.join(' ');
          // Guard against truncated outputs (e.g. primaryAnswer had more words that weren't in wordBank, or dangling "so")
          const primaryWordCount = resolvedAnswer.split(/\s+/).filter(Boolean).length;
          const rawPrimaryWordCount = parsed.primaryAnswer.trim().split(/\s+/).filter(Boolean).length;
          const endsWithDanglingIntensifier = /\b(so|very|too)$/i.test(resolvedAnswer.trim());
          if (
            !bestAligned.fullyMatched ||
            endsWithDanglingIntensifier ||
            (rawPrimaryWordCount >= 4 && primaryWordCount + 1 < rawPrimaryWordCount)
          ) {
            confidenceLevel = 'low';
          }
        } else {
          confidenceLevel = 'low';
        }
      }

      // Server-side guardrail: format match_pairs and listen_match cleanly
      if (
        leftColumn?.length &&
        (rightColumn?.length || challengeType === 'listen_match') &&
        resolvedMatchedPairs?.length
      ) {
        resolvedAnswer = resolvedMatchedPairs
          .map((p) => `${p.left} -> ${p.right}`)
          .join('\n');
        if (resolvedMatchedPairs.length < leftColumn.length) {
          confidenceLevel = 'low';
        }
      }

      // Server-side guardrail: handle multi-blank individual choices vs single choice vs text fill-in-the-blank
      const normChoice = (s: string) =>
        s
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[.,!?;:"()]/g, '')
          .replace(/\s+/g, ' ');

      if (isMultiBlankIndividualChoices && choices?.length && blankTemplate) {
        const parts =
          resolvedBlankParts && resolvedBlankParts.length === blankCount
            ? resolvedBlankParts
            : splitMultiBlankAnswerParts(resolvedAnswer, blankCount) ||
              (resolvedFullSentence
                ? extractMissingBlankParts(resolvedFullSentence, blankTemplate)?.missingParts
                : undefined) ||
              extractMissingBlankParts(resolvedAnswer, blankTemplate)?.missingParts;

        const singleMatchedByText = choices.findIndex(
          (c) => normChoice(c) === normChoice(resolvedAnswer)
        );
        const singleMatchedByPart =
          resolvedBlankParts && resolvedBlankParts.length === 1
            ? choices.findIndex((c) => normChoice(c) === normChoice(resolvedBlankParts![0]))
            : -1;
        const singleMatchedByIdx =
          typeof resolvedChoiceIndex === 'number' &&
          resolvedChoiceIndex >= 0 &&
          resolvedChoiceIndex < choices.length
            ? resolvedChoiceIndex
            : -1;

        if (parts && parts.length === blankCount) {
          const snappedParts = parts.map((part) => {
            const exactIdx = choices.findIndex((c) => normChoice(c) === normChoice(part));
            return exactIdx >= 0 ? choices[exactIdx] : part;
          });
          const allInChoices = snappedParts.every((p) =>
            choices.some((c) => normChoice(c) === normChoice(p))
          );
          if (allInChoices) {
            resolvedBlankParts = snappedParts;
            resolvedAnswer = formatMultiBlankDisplay(snappedParts);
            resolvedChoiceIndex = undefined;
            resolvedFullSentence =
              resolvedFullSentence || fillBlankTemplate(blankTemplate, snappedParts);
          } else if (singleMatchedByText >= 0 || singleMatchedByPart >= 0 || singleMatchedByIdx >= 0) {
            const activeIdx =
              singleMatchedByText >= 0
                ? singleMatchedByText
                : singleMatchedByPart >= 0
                ? singleMatchedByPart
                : singleMatchedByIdx;
            resolvedChoiceIndex = activeIdx;
            resolvedAnswer = choices[activeIdx];
            resolvedBlankParts = [choices[activeIdx]];
            resolvedFullSentence =
              resolvedFullSentence || fillBlankTemplate(blankTemplate, snappedParts);
          } else {
            resolvedBlankParts = snappedParts;
            resolvedAnswer = formatMultiBlankDisplay(snappedParts);
            resolvedChoiceIndex = undefined;
            resolvedFullSentence =
              resolvedFullSentence || fillBlankTemplate(blankTemplate, snappedParts);
            confidenceLevel = 'low';
          }
        } else if (singleMatchedByText >= 0 || singleMatchedByPart >= 0 || singleMatchedByIdx >= 0) {
          const activeIdx =
            singleMatchedByText >= 0
              ? singleMatchedByText
              : singleMatchedByPart >= 0
              ? singleMatchedByPart
              : singleMatchedByIdx;
          resolvedChoiceIndex = activeIdx;
          resolvedAnswer = choices[activeIdx];
          resolvedBlankParts = [choices[activeIdx]];
        } else {
          resolvedChoiceIndex = undefined;
          confidenceLevel = 'low';
        }
      } else if (choices?.length) {
        const matchedByText = choices.findIndex((c) => normChoice(c) === normChoice(resolvedAnswer));
        if (matchedByText >= 0) {
          resolvedChoiceIndex = matchedByText;
          resolvedAnswer = choices[matchedByText];
        } else if (
          typeof resolvedChoiceIndex === 'number' &&
          resolvedChoiceIndex >= 0 &&
          resolvedChoiceIndex < choices.length
        ) {
          resolvedAnswer = choices[resolvedChoiceIndex];
        } else {
          resolvedChoiceIndex = undefined;
          confidenceLevel = 'low';
        }
        if (blankTemplate && blankCount >= 2 && (!resolvedBlankParts || resolvedBlankParts.length === 0)) {
          const splitPaired = splitMultiBlankAnswerParts(resolvedAnswer, blankCount);
          if (splitPaired) {
            resolvedBlankParts = splitPaired;
            resolvedFullSentence =
              resolvedFullSentence || fillBlankTemplate(blankTemplate, splitPaired);
          }
        }
      } else if (blankTemplate) {
        // Server-side guardrail: preserve ALL blanks when blankCount >= 2, and strip surrounding words for single blank
        if (blankCount >= 2 && resolvedBlankParts && resolvedBlankParts.length === blankCount) {
          resolvedAnswer = formatMultiBlankDisplay(resolvedBlankParts);
          resolvedFullSentence =
            resolvedFullSentence || fillBlankTemplate(blankTemplate, resolvedBlankParts);
        } else {
          const extracted =
            extractMissingBlankParts(resolvedAnswer, blankTemplate) ||
            (resolvedFullSentence
              ? extractMissingBlankParts(resolvedFullSentence, blankTemplate)
              : null);
          if (extracted) {
            resolvedAnswer = extracted.copyText;
            if (!resolvedBlankParts || resolvedBlankParts.length === 0) {
              resolvedBlankParts = extracted.missingParts;
            }
            if (!resolvedFullSentence) {
              resolvedFullSentence = extracted.filledSentence;
            }
          } else if (resolvedBlankParts && resolvedBlankParts.length > 0) {
            resolvedAnswer = formatMultiBlankDisplay(resolvedBlankParts);
            resolvedFullSentence =
              resolvedFullSentence || fillBlankTemplate(blankTemplate, resolvedBlankParts);
          }
        }
      }

      const responsePayload = {
        primaryAnswer: resolvedAnswer,
        alternatives: Array.isArray(parsed.alternatives)
          ? parsed.alternatives.filter((a) => typeof a === 'string').slice(0, 2)
          : [],
        grammarNote:
          typeof parsed.grammarNote === 'string' && parsed.grammarNote.trim()
            ? parsed.grammarNote.trim()
            : 'Terjemahan disusun otomatis oleh Fallback AI.',
        choiceIndex: resolvedChoiceIndex,
        wordOrder: resolvedWordOrder,
        blankParts: resolvedBlankParts,
        fullSentence: resolvedFullSentence,
        matchedPairs: resolvedMatchedPairs,
        confidenceLevel,
        rawCandidates,
        modelUsed,
      };

      if (cacheKey && confidenceLevel !== 'low') {
        setCachedSolve(cacheKey, responsePayload);
      }

      res.json(responsePayload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('403') || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
        res.status(502).json({
          errorCode: 'auth_error',
          error: 'Kunci API Gemini tidak valid atau belum aktif. Periksa panel Settings > Secrets.',
        });
        return;
      }
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          errorCode: 'quota_exceeded',
          error: 'Kuota API Gemini sementara tercapai. Coba lagi sebentar lagi.',
        });
        return;
      }
      res.status(502).json({
        errorCode: 'upstream_error',
        error: 'Gagal menghubungi layanan Fallback AI. Kamus lokal dan kamus kustom tetap tersedia.',
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Junior's Hints server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
