import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Lightweight per-IP rate limiter for /api/solve (30 requests / minute)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 30) {
    return false;
  }
  bucket.count += 1;
  return true;
}

function isAllowedExtensionOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  return (
    origin === 'https://www.duolingo.com' ||
    origin === 'https://duolingo.com' ||
    origin.startsWith('chrome-extension://')
  );
}

function sanitizeStringList(input: unknown, maxItems = 20): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  return input
    .slice(0, maxItems)
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().slice(0, 120));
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));

  // Scoped CORS for Chrome/Brave extension running on duolingo.com
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (isAllowedExtensionOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin!);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiReady: Boolean(createGeminiClient()),
    });
  });

  app.post('/api/solve', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({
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
        error: 'Kunci API Gemini belum dikonfigurasi di server. Periksa panel Settings > Secrets.',
      });
      return;
    }

    const choices = sanitizeStringList(body?.choices, 8);
    const wordBank = sanitizeStringList(body?.wordBank, 24);
    const sourceLang = direction === 'en-it' ? 'English' : 'Italian';
    const targetLang = direction === 'en-it' ? 'Italian' : 'English';

    const userMessageLines = [
      `Course direction: ${sourceLang} to ${targetLang}`,
      `Duolingo challenge type: ${challengeType}`,
      `Prompt: "${prompt}"`,
    ];
    if (choices?.length) {
      userMessageLines.push(
        `Choices (0-indexed): ${JSON.stringify(choices)}`,
        'MANDATORY: You MUST choose the single best answer exclusively from the Choices array above (even if another synonym exists). Copy the chosen option verbatim into primaryAnswer and set choiceIndex to its exact 0-based index.'
      );
    }
    if (wordBank?.length) {
      userMessageLines.push(
        `Available word tiles: ${JSON.stringify(wordBank)}`,
        'MANDATORY: Construct wordOrder and primaryAnswer using ONLY tiles present in Available word tiles.'
      );
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userMessageLines.join('\n'),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are a precise Duolingo EN <-> IT language assistant. Return the single most natural, Duolingo-accepted answer in the target language, up to 2 valid alternatives, and a concise 1-2 sentence grammar explanation written in Indonesian. When Choices are provided, primaryAnswer MUST match one of the provided choices verbatim and choiceIndex MUST be its 0-based index—never propose a synonym outside the provided choices. Keep answers faithful to Duolingo conventions (proper Italian accents and contractions like dov\'è, l\'acqua).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              primaryAnswer: {
                type: Type.STRING,
                description: 'The single best Duolingo-accepted answer. When choices are provided, must match one choice verbatim.',
              },
              alternatives: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 2 valid alternative translations.',
              },
              grammarNote: {
                type: Type.STRING,
                description: 'Concise 1-2 sentence grammar note in Indonesian.',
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
            },
            required: ['primaryAnswer', 'alternatives', 'grammarNote'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as {
        primaryAnswer?: string;
        alternatives?: string[];
        grammarNote?: string;
        choiceIndex?: number;
        wordOrder?: string[];
      };

      if (!parsed.primaryAnswer || typeof parsed.primaryAnswer !== 'string') {
        res.status(502).json({
          error: 'Respons AI tidak berisi jawaban yang valid. Silakan coba ulang.',
        });
        return;
      }

      let resolvedAnswer = parsed.primaryAnswer.trim();
      let resolvedChoiceIndex =
        typeof parsed.choiceIndex === 'number' ? parsed.choiceIndex : undefined;

      // Server-side guardrail: snap multiple-choice output strictly to the provided choices
      if (choices?.length) {
        const norm = (s: string) =>
          s
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[.,!?;:"()]/g, '')
            .replace(/\s+/g, ' ');
        const matchedByText = choices.findIndex((c) => norm(c) === norm(resolvedAnswer));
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
        }
      }

      res.json({
        primaryAnswer: resolvedAnswer,
        alternatives: Array.isArray(parsed.alternatives)
          ? parsed.alternatives.filter((a) => typeof a === 'string').slice(0, 2)
          : [],
        grammarNote:
          typeof parsed.grammarNote === 'string' && parsed.grammarNote.trim()
            ? parsed.grammarNote.trim()
            : 'Terjemahan disusun otomatis oleh Fallback AI.',
        choiceIndex: resolvedChoiceIndex,
        wordOrder: Array.isArray(parsed.wordOrder)
          ? parsed.wordOrder.filter((w) => typeof w === 'string')
          : undefined,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('403') || msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
        res.status(502).json({
          error: 'Kunci API Gemini tidak valid atau belum aktif. Periksa panel Settings > Secrets.',
        });
        return;
      }
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'Kuota API Gemini sementara tercapai. Coba lagi sebentar lagi.',
        });
        return;
      }
      res.status(502).json({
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
