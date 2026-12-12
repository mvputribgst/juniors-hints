import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { alignWordBankToTiles, extractMissingBlankParts } from './src/core/solverEngine.ts';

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
      version: '2.1.0',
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
    const leftColumn = sanitizeStringList(body?.leftColumn, 12);
    const rightColumn = sanitizeStringList(body?.rightColumn, 12);
    const storyContext = sanitizeStringList(body?.storyContext, 16, 220);
    const rejectedAnswers = sanitizeStringList(body?.rejectedAnswers, 8, 220);
    const retryAttempt =
      typeof body?.retryAttempt === 'number' && Number.isFinite(body.retryAttempt)
        ? Math.max(0, Math.min(3, Math.floor(body.retryAttempt)))
        : 0;
    const domSummary =
      typeof body?.domSummary === 'string' && body.domSummary.trim()
        ? body.domSummary.trim().slice(0, 320)
        : undefined;
    const blankTemplate =
      typeof body?.blankTemplate === 'string' && /___+/.test(body.blankTemplate)
        ? body.blankTemplate.trim().slice(0, 400)
        : undefined;
    const sourceLang = direction === 'en-it' ? 'English' : 'Italian';
    const targetLang = direction === 'en-it' ? 'Italian' : 'English';

    const userMessageLines = [
      `Course direction: ${sourceLang} to ${targetLang}`,
      `Duolingo challenge type: ${challengeType}`,
      `Prompt: "${prompt}"`,
    ];
    if (storyContext?.length) {
      userMessageLines.push(
        `Preceding Duolingo Story dialogue (in chronological order):\n${storyContext.map((line, i) => `${i + 1}. ${line}`).join('\n')}`
      );
      if (challengeType === 'story_line') {
        userMessageLines.push(
          `MANDATORY: Translate the current Story dialogue line in Prompt from ${sourceLang} into natural ${targetLang}, using the preceding dialogue for speaker gender/tone context.`
        );
      } else {
        userMessageLines.push(
          'MANDATORY: This is a Duolingo Story Mode question. Base your answer strictly on the preceding story dialogue above (whether it is a comprehension question, Yes/No true-false check, inline tap-the-word question, or word-order prompt).'
        );
      }
    }
    if (choices?.length) {
      userMessageLines.push(
        `Choices (0-indexed): ${JSON.stringify(choices)}`,
        'MANDATORY: You MUST choose the single best answer exclusively from the Choices array above (even if another synonym exists). Copy the chosen option verbatim into primaryAnswer and set choiceIndex to its exact 0-based index.'
      );
    }
    if (wordBank?.length) {
      userMessageLines.push(
        `Available word tiles: ${JSON.stringify(wordBank)}`,
        'MANDATORY: Construct wordOrder and primaryAnswer using ONLY tiles present in Available word tiles (respecting exact tile strings like "Un\'idea" or alternative synonyms present in the bank, e.g. "passata" instead of "vecchia"). Never invent a word not in the tile list.'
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
    if (blankTemplate) {
      userMessageLines.push(
        `Blank template shown in Duolingo input box: "${blankTemplate}"`,
        'MANDATORY: This is a fill-in-the-blank exercise. Return ONLY the exact missing word(s) needed to fill the "___" blank in primaryAnswer (DO NOT return the entire sentence in primaryAnswer). Also return blankParts (array with each blank word in order) and fullSentence (the complete sentence with the blank filled).'
      );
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

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userMessageLines.join('\n'),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are a precise Duolingo EN <-> IT language assistant supporting standard lessons and Duolingo Story Mode. Return the single most natural, Duolingo-accepted answer, up to 2 valid alternatives, and a concise 1-2 sentence explanation written in Indonesian. When preceding Story dialogue is provided, use that transcript to answer comprehension, true/false, tap-the-word, or contextual dialogue translation accurately. When Choices are provided, primaryAnswer MUST match one of the provided choices verbatim and choiceIndex MUST be its 0-based index—never propose a synonym outside the provided choices. When a Blank template with "___" is provided, primaryAnswer MUST contain ONLY the missing word(s) for the blank (not the surrounding fixed words), blankParts must list each blank answer in order, and fullSentence must contain the complete filled sentence. Keep answers faithful to Duolingo conventions (proper Italian accents and contractions like dov\'è, l\'acqua).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              primaryAnswer: {
                type: Type.STRING,
                description: 'The single best Duolingo-accepted answer. When choices are provided, must match one choice verbatim. When blankTemplate is provided, must contain ONLY the missing word(s) for the blank.',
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
        blankParts?: string[];
        fullSentence?: string;
        matchedPairs?: Array<{ left?: string; right?: string }>;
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
          ? parsed.alternatives.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map((a) => a.trim())
          : []),
      ].slice(0, 4);
      let confidenceLevel: 'high' | 'medium' | 'low' = 'high';

      // Server-side guardrail: strictly verify word_bank tiles exist in wordBank without hallucinated words
      if (wordBank?.length) {
        const candidateSentence = resolvedWordOrder?.length
          ? resolvedWordOrder.join(' ')
          : resolvedAnswer;
        const aligned = alignWordBankToTiles(candidateSentence, wordBank, prompt);
        if (aligned.wordOrder.length > 0) {
          resolvedWordOrder = aligned.wordOrder;
          resolvedAnswer = aligned.wordOrder.join(' ');
          if (!aligned.fullyMatched) {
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
          confidenceLevel = 'low';
        }
      }

      // Server-side guardrail: if blankTemplate is provided, ensure primaryAnswer is ONLY the missing word(s)
      if (blankTemplate) {
        const extracted = extractMissingBlankParts(resolvedAnswer, blankTemplate);
        if (extracted) {
          resolvedAnswer = extracted.copyText;
          if (!resolvedBlankParts || resolvedBlankParts.length === 0) {
            resolvedBlankParts = extracted.missingParts;
          }
          if (!resolvedFullSentence) {
            resolvedFullSentence = extracted.filledSentence;
          }
        } else if (resolvedBlankParts && resolvedBlankParts.length > 0) {
          resolvedAnswer = resolvedBlankParts[0];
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
        wordOrder: resolvedWordOrder,
        blankParts: resolvedBlankParts,
        fullSentence: resolvedFullSentence,
        matchedPairs: resolvedMatchedPairs,
        confidenceLevel,
        rawCandidates,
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
