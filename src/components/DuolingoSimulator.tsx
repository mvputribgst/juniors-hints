import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Volume2,
  Volume1,
  ArrowRight,
  BookOpen,
  Link2,
  Moon,
  Sun,
} from 'lucide-react';
import {
  CourseDirection,
  getSimulatorLessons,
  LessonChallenge,
  LexiconEntry,
} from '../core/bilingualData';
import {
  AiTraceStatus,
  ConfidenceLevel,
  DislikedAnswersMap,
  DuolingoVerdict,
  FeedbackScreenshotMeta,
  FeedbackVote,
  MAX_DISLIKES_BEFORE_GIVE_UP,
  getRejectedAnswersForKey,
  isAnswerRejected,
  makeFeedbackChallengeKey,
} from '../core/feedbackStore';
import { detectCourseDirection } from '../core/languageDetector';
import { APP_VERSION } from '../core/version';
import {
  ResolvedTheme,
  getNextPopupPosition,
  resolveEffectiveTheme,
} from '../core/popupLayout';
import {
  evaluateAnswer,
  fetchAiFallbackSuggestion,
  solveChallenge,
  SolverSuggestion,
} from '../core/solverEngine';
import { AutoSuggestPopup } from './AutoSuggestPopup';
import { ExtensionSettings } from './ExtensionToolbarPopup';

export interface SimulatorFeedbackEvent {
  vote: FeedbackVote;
  attemptNumber: number;
  gaveUp: boolean;
  challenge: LessonChallenge;
  directionMode: string;
  suggestedAnswer: string;
  rejectedAnswers: string[];
  source: string;
  choiceIndex?: number;
  aiStatus?: AiTraceStatus;
  rawCandidates?: string[];
  confidenceLevel?: ConfidenceLevel;
  screenshotDataUrl?: string;
  screenshotMeta?: FeedbackScreenshotMeta;
}

interface DuolingoSimulatorProps {
  settings: ExtensionSettings;
  customEntries: LexiconEntry[];
  learnedEntries: LexiconEntry[];
  dislikedAnswers: DislikedAnswersMap;
  activeLessonIndex: number;
  onSelectLessonIndex: (idx: number) => void;
  onAddCustomEntry: (en: string, it: string, note?: string) => void;
  onAutoLearnEntry: (en: string, it: string, note?: string) => void;
  onRemoveLearnedPair: (prompt: string, answer: string, direction: CourseDirection) => void;
  onRecordFeedback: (event: SimulatorFeedbackEvent) => void;
  onDuolingoVerdict?: (params: {
    challenge: LessonChallenge;
    verdict: DuolingoVerdict;
    officialAnswer?: string;
    suggestedAnswer: string;
    source: string;
    aiStatus?: AiTraceStatus;
    rawCandidates?: string[];
    confidenceLevel?: ConfidenceLevel;
  }) => void;
  onSubmitUserCorrection?: (params: {
    challenge: LessonChallenge;
    suggestedAnswer: string;
    source: string;
    correctAnswer: string;
  }) => void;
  onOpenFeedbackReport: () => void;
  onOpenSettings: () => void;
  onUpdateSettings?: (patch: Partial<ExtensionSettings>) => void;
  onCopied: (text: string) => void;
}

const ITALIAN_ACCENTS = ['à', 'è', 'é', 'ì', 'ò', 'ù'];

function buildLocalReevalFallback(
  challenge: LessonChallenge,
  baseSuggestion: SolverSuggestion,
  rejectedAnswers: string[],
  attemptNumber: number
): SolverSuggestion | null {
  if (
    (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
    Array.isArray(challenge.choices) &&
    challenge.choices.length > 0
  ) {
    const idx = challenge.choices.findIndex(
      (choice) => !isAnswerRejected(choice, rejectedAnswers)
    );
    if (idx !== -1) {
      return {
        primaryAnswer: challenge.choices[idx],
        alternatives: challenge.choices.filter((_, i) => i !== idx),
        grammarNote: `Evaluasi ulang percobaan ${attemptNumber + 1}/${MAX_DISLIKES_BEFORE_GIVE_UP}: mencoba opsi lain yang belum ditolak.`,
        sourceLabel: 'Evaluasi Ulang (Opsi Alternatif)',
        confidence: 'composed',
        showCopyButton: false,
        needsAiFallback: false,
        choiceIndex: idx,
      };
    }
  }

  const unrejectedAlt = baseSuggestion.alternatives.find(
    (alt) => alt.trim().length > 0 && !isAnswerRejected(alt, rejectedAnswers)
  );
  if (unrejectedAlt) {
    return {
      ...baseSuggestion,
      primaryAnswer: unrejectedAlt,
      alternatives: baseSuggestion.alternatives.filter((a) => a !== unrejectedAlt),
      grammarNote: `Evaluasi ulang percobaan ${attemptNumber + 1}/${MAX_DISLIKES_BEFORE_GIVE_UP}: menggunakan alternatif jawaban lain dari kamus.`,
      sourceLabel: 'Evaluasi Ulang (Alternatif)',
      confidence: 'composed',
      needsAiFallback: false,
      wordOrder:
        challenge.type === 'word_bank'
          ? unrejectedAlt.split(/\s+/).filter(Boolean)
          : baseSuggestion.wordOrder,
    };
  }

  return null;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines - 1) break;
    }
  }
  lines.push(current);
  return lines.slice(0, maxLines);
}

function captureSimulatorSnapshot(
  challenge: LessonChallenge,
  wrongAnswer: string,
  isDark: boolean
): { dataUrl: string; meta: FeedbackScreenshotMeta } | null {
  if (typeof document === 'undefined') return null;
  try {
    const width = 720;
    const height = 405;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background & card frame
    ctx.fillStyle = isDark ? '#131f24' : '#f8fafc';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = isDark ? '#1a2b34' : '#ffffff';
    ctx.strokeStyle = isDark ? '#2e4754' : '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.fillRect(20, 20, width - 40, height - 40);
    ctx.strokeRect(20, 20, width - 40, height - 40);

    // Header band
    ctx.fillStyle = isDark ? '#142026' : '#f0f9ff';
    ctx.fillRect(21, 21, width - 42, 48);

    ctx.fillStyle = isDark ? '#7dd3fc' : '#0369a1';
    ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Junior's Hints v${APP_VERSION} · Dislike Snapshot`, 38, 50);

    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
    ctx.font = '12px monospace';
    const metaLabel = `${challenge.type} · ${challenge.direction}`;
    ctx.fillText(metaLabel, width - 38 - ctx.measureText(metaLabel).width, 50);

    // Instruction & Prompt
    let y = 96;
    ctx.fillStyle = isDark ? '#cbd5e1' : '#475569';
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(challenge.instruction.slice(0, 88), 38, y);

    y += 28;
    ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
    ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
    const promptLines = wrapCanvasText(ctx, challenge.prompt || '(tanpa prompt)', width - 76, 3);
    for (const line of promptLines) {
      ctx.fillText(line, 38, y);
      y += 25;
    }

    // Secondary context (choices / wordBank / pairs / story)
    y += 8;
    ctx.fillStyle = isDark ? '#94a3b8' : '#334155';
    ctx.font = '13px system-ui, -apple-system, sans-serif';
    const detailItems: string[] = [];
    if (challenge.choices && challenge.choices.length > 0) {
      detailItems.push(`Opsi: ${challenge.choices.map((c, i) => `${i + 1}) ${c}`).join('  |  ')}`);
    } else if (challenge.wordBank && challenge.wordBank.length > 0) {
      detailItems.push(`Bank kata: ${challenge.wordBank.join(' · ')}`);
    } else if (challenge.leftColumn && challenge.rightColumn) {
      detailItems.push(`Kiri: ${challenge.leftColumn.join(', ')}`);
      detailItems.push(`Kanan: ${challenge.rightColumn.join(', ')}`);
    } else if (challenge.storyLines && challenge.storyLines.length > 0) {
      const last = challenge.storyLines[challenge.storyLines.length - 1];
      detailItems.push(`Dialog terakhir: ${last.speaker}: ${last.text}`);
    }
    for (const item of detailItems) {
      const wrapped = wrapCanvasText(ctx, item, width - 76, 2);
      for (const line of wrapped) {
        if (y > 286) break;
        ctx.fillText(line, 38, y);
        y += 20;
      }
    }

    // Rejected suggestion footer box
    const boxY = height - 96;
    ctx.fillStyle = isDark ? '#3a1d24' : '#fff1f2';
    ctx.strokeStyle = isDark ? '#be123c' : '#fda4af';
    ctx.lineWidth = 1.5;
    ctx.fillRect(38, boxY, width - 76, 56);
    ctx.strokeRect(38, boxY, width - 76, 56);

    ctx.fillStyle = isDark ? '#fda4af' : '#be123c';
    ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
    ctx.fillText('Saran ditolak (Dislike):', 52, boxY + 21);

    ctx.fillStyle = isDark ? '#ffffff' : '#881337';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    const ansLine = wrapCanvasText(ctx, wrongAnswer || '(kosong)', width - 104, 1)[0] || '';
    ctx.fillText(ansLine, 52, boxY + 42);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    const sizeKB = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
    return {
      dataUrl,
      meta: {
        width,
        height,
        sizeKB,
        capturedAt: new Date().toISOString(),
      },
    };
  } catch {
    return null;
  }
}

export function DuolingoSimulator({
  settings,
  customEntries,
  learnedEntries,
  dislikedAnswers,
  activeLessonIndex,
  onSelectLessonIndex,
  onAddCustomEntry,
  onAutoLearnEntry,
  onRemoveLearnedPair,
  onRecordFeedback,
  onDuolingoVerdict,
  onSubmitUserCorrection,
  onOpenFeedbackReport,
  onOpenSettings,
  onUpdateSettings,
  onCopied,
}: DuolingoSimulatorProps) {
  const [duolingoPageTheme, setDuolingoPageTheme] =
    useState<ResolvedTheme>('light');
  const isStageDark = duolingoPageTheme === 'dark';
  const effectivePopupTheme = resolveEffectiveTheme(
    settings.themeMode,
    duolingoPageTheme
  );
  const lessons = useMemo(
    () => getSimulatorLessons(settings.direction),
    [settings.direction]
  );
  const baseChallenge: LessonChallenge =
    lessons[activeLessonIndex] ?? lessons[0];

  // For the 7th "unknown_or_custom" lesson, allow editing the prompt directly to test ANY sentence
  const [customScenarioPrompt, setCustomScenarioPrompt] = useState(
    baseChallenge.prompt
  );

  useEffect(() => {
    setCustomScenarioPrompt(baseChallenge.prompt);
  }, [baseChallenge.id, baseChallenge.prompt]);

  const challenge: LessonChallenge = useMemo(() => {
    if (baseChallenge.type !== 'unknown_or_custom') {
      return baseChallenge;
    }
    const nextPrompt = customScenarioPrompt.trim() || baseChallenge.prompt;
    if (settings.direction !== 'auto') {
      return { ...baseChallenge, prompt: nextPrompt };
    }
    const detected = detectCourseDirection({
      prompt: nextPrompt,
      customEntries,
      learnedEntries,
      fallbackDirection: baseChallenge.direction,
    });
    const dir = detected.direction;
    return {
      ...baseChallenge,
      prompt: nextPrompt,
      direction: dir,
      promptLang: dir === 'en-it' ? 'en' : 'it',
      targetLang: dir === 'en-it' ? 'it' : 'en',
      instruction:
        dir === 'en-it'
          ? 'Tulis kalimat ini dalam bahasa Italia'
          : 'Tulis kalimat ini dalam bahasa Inggris',
    };
  }, [
    baseChallenge,
    customScenarioPrompt,
    settings.direction,
    customEntries,
    learnedEntries,
  ]);

  const localSuggestion = useMemo(
    () => solveChallenge(challenge, customEntries, learnedEntries),
    [challenge, customEntries, learnedEntries]
  );

  // AI fallback state for prompts not found in local, auto-learned, or custom dictionaries
  const [aiSuggestion, setAiSuggestion] = useState<SolverSuggestion | null>(
    null
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTraceStatus, setAiTraceStatus] = useState<AiTraceStatus>('not_needed');

  const runAiFallback = useCallback(
    async (targetChallenge: LessonChallenge, signal?: AbortSignal) => {
      setAiLoading(true);
      setAiError(null);
      try {
        const result = await fetchAiFallbackSuggestion(targetChallenge, signal);
        if (!signal?.aborted) {
          setAiSuggestion(result);
          setAiTraceStatus('ok');
          // Verified-Only Auto-Learn: only persist server Gemini AI hits with non-low confidence
          if (
            settings.autoLearn &&
            result.confidence === 'ai' &&
            result.confidenceLevel !== 'low' &&
            result.primaryAnswer.trim() &&
            (targetChallenge.type === 'translate_text' ||
              targetChallenge.type === 'unknown_or_custom' ||
              targetChallenge.type === 'fill_blank' ||
              (targetChallenge.type === 'multiple_choice' &&
                typeof result.choiceIndex === 'number'))
          ) {
            const en =
              targetChallenge.direction === 'en-it'
                ? targetChallenge.prompt
                : result.primaryAnswer;
            const it =
              targetChallenge.direction === 'en-it'
                ? result.primaryAnswer
                : targetChallenge.prompt;
            onAutoLearnEntry(en, it, result.grammarNote);
          }
        }
      } catch (err) {
        if (signal?.aborted) return;
        setAiTraceStatus('http_error');
        setAiError(
          err instanceof Error
            ? err.message
            : 'Gagal menghubungi Fallback AI.'
        );
      } finally {
        if (!signal?.aborted) {
          setAiLoading(false);
        }
      }
    },
    [settings.autoLearn, onAutoLearnEntry]
  );

  // Automatically invoke AI fallback when enabled & phrase is missing from local + custom dictionaries
  useEffect(() => {
    setAiSuggestion(null);
    setAiError(null);

    if (!settings.autoSuggest || !localSuggestion.needsAiFallback) {
      setAiTraceStatus('not_needed');
      setAiLoading(false);
      return;
    }

    if (!settings.aiFallback) {
      setAiTraceStatus('disabled');
      setAiLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      runAiFallback(challenge, controller.signal);
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    challenge,
    localSuggestion.needsAiFallback,
    settings.autoSuggest,
    settings.aiFallback,
    runAiFallback,
  ]);

  // Feedback & 3-strike dislike re-evaluation session state
  const dislikedAnswersRef = useRef(dislikedAnswers);
  dislikedAnswersRef.current = dislikedAnswers;
  const reevalAbortRef = useRef<AbortController | null>(null);

  const [feedbackVote, setFeedbackVote] = useState<FeedbackVote | null>(null);
  const [dislikeCount, setDislikeCount] = useState(0);
  const [sessionRejected, setSessionRejected] = useState<string[]>([]);
  const [gaveUp, setGaveUp] = useState(false);
  const [reevaluating, setReevaluating] = useState(false);
  const [reevalSuggestion, setReevalSuggestion] = useState<SolverSuggestion | null>(
    null
  );
  const [userCorrectAnswer, setUserCorrectAnswer] = useState('');
  const [capturedOfficialAnswer, setCapturedOfficialAnswer] = useState('');

  useEffect(() => {
    reevalAbortRef.current?.abort();
    reevalAbortRef.current = null;
    const key = makeFeedbackChallengeKey(
      challenge.type,
      challenge.direction,
      challenge.prompt
    );
    const persisted = getRejectedAnswersForKey(dislikedAnswersRef.current, key);
    setFeedbackVote(null);
    setDislikeCount(0);
    setSessionRejected(persisted);
    setGaveUp(false);
    setReevaluating(false);
    setReevalSuggestion(null);
    setUserCorrectAnswer('');
    setCapturedOfficialAnswer('');
  }, [challenge.id, challenge.type, challenge.direction, challenge.prompt, settings.direction]);

  useEffect(() => {
    return () => {
      reevalAbortRef.current?.abort();
    };
  }, []);

  const baseActiveSuggestion = !localSuggestion.needsAiFallback
    ? localSuggestion
    : aiSuggestion ?? localSuggestion;

  const activeSuggestion = reevalSuggestion ?? baseActiveSuggestion;

  const effectiveConfidenceLevel: ConfidenceLevel = useMemo(() => {
    if (activeSuggestion.confidenceLevel) {
      return activeSuggestion.confidenceLevel;
    }
    if (
      (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
      activeSuggestion.choiceIndex === undefined
    ) {
      return 'low';
    }
    if (activeSuggestion.needsAiFallback) {
      return 'low';
    }
    if (
      activeSuggestion.confidence === 'exact' ||
      activeSuggestion.confidence === 'custom' ||
      activeSuggestion.confidence === 'learned' ||
      activeSuggestion.confidence === 'ai'
    ) {
      return 'high';
    }
    return 'medium';
  }, [activeSuggestion, challenge.type]);

  const effectiveAiStatus: AiTraceStatus = useMemo(() => {
    if (activeSuggestion.confidence === 'ai') return 'ok';
    if (aiTraceStatus !== 'not_needed') return aiTraceStatus;
    return 'local_only';
  }, [activeSuggestion.confidence, aiTraceStatus]);

  const handleLikeFeedback = useCallback(() => {
    if (gaveUp || reevaluating || !activeSuggestion.primaryAnswer.trim()) return;
    setFeedbackVote('like');
    onRecordFeedback({
      vote: 'like',
      attemptNumber: Math.min(dislikeCount + 1, MAX_DISLIKES_BEFORE_GIVE_UP),
      gaveUp: false,
      challenge,
      directionMode: settings.direction,
      suggestedAnswer: activeSuggestion.primaryAnswer,
      rejectedAnswers: sessionRejected,
      source: activeSuggestion.sourceLabel,
      choiceIndex: activeSuggestion.choiceIndex,
      aiStatus: effectiveAiStatus,
      rawCandidates: activeSuggestion.rawCandidates,
      confidenceLevel: effectiveConfidenceLevel,
    });
  }, [
    gaveUp,
    reevaluating,
    activeSuggestion,
    dislikeCount,
    challenge,
    settings.direction,
    sessionRejected,
    effectiveAiStatus,
    effectiveConfidenceLevel,
    onRecordFeedback,
  ]);

  const handleDislikeFeedback = useCallback(async () => {
    if (gaveUp || reevaluating || !activeSuggestion.primaryAnswer.trim()) return;

    const currentAnswer = activeSuggestion.primaryAnswer.trim();
    const nextRejected = isAnswerRejected(currentAnswer, sessionRejected)
      ? sessionRejected
      : [...sessionRejected, currentAnswer];
    const nextDislikeCount = dislikeCount + 1;

    // Purge wrong auto-learned entry immediately so it won't repeat
    onRemoveLearnedPair(challenge.prompt, currentAnswer, challenge.direction);

    setSessionRejected(nextRejected);
    setDislikeCount(nextDislikeCount);
    setFeedbackVote('dislike');

    const snapshot = settings.captureScreenshotOnDislike
      ? captureSimulatorSnapshot(challenge, currentAnswer, isStageDark)
      : null;

    if (nextDislikeCount >= MAX_DISLIKES_BEFORE_GIVE_UP) {
      reevalAbortRef.current?.abort();
      setGaveUp(true);
      setReevaluating(false);
      onRecordFeedback({
        vote: 'dislike',
        attemptNumber: MAX_DISLIKES_BEFORE_GIVE_UP,
        gaveUp: true,
        challenge,
        directionMode: settings.direction,
        suggestedAnswer: currentAnswer,
        rejectedAnswers: nextRejected,
        source: activeSuggestion.sourceLabel,
        choiceIndex: activeSuggestion.choiceIndex,
        aiStatus: effectiveAiStatus,
        rawCandidates: activeSuggestion.rawCandidates,
        confidenceLevel: effectiveConfidenceLevel,
        screenshotDataUrl: snapshot?.dataUrl,
        screenshotMeta: snapshot?.meta,
      });
      return;
    }

    onRecordFeedback({
      vote: 'dislike',
      attemptNumber: nextDislikeCount,
      gaveUp: false,
      challenge,
      directionMode: settings.direction,
      suggestedAnswer: currentAnswer,
      rejectedAnswers: nextRejected,
      source: activeSuggestion.sourceLabel,
      choiceIndex: activeSuggestion.choiceIndex,
      aiStatus: effectiveAiStatus,
      rawCandidates: activeSuggestion.rawCandidates,
      confidenceLevel: effectiveConfidenceLevel,
      screenshotDataUrl: snapshot?.dataUrl,
      screenshotMeta: snapshot?.meta,
    });

    // Re-evaluate challenge avoiding all rejected answers
    reevalAbortRef.current?.abort();
    const controller = new AbortController();
    reevalAbortRef.current = controller;
    setReevaluating(true);
    setAiError(null);

    const timeoutId = window.setTimeout(() => controller.abort(), 7000);
    let nextSuggestion: SolverSuggestion | null = null;

    if (settings.aiFallback) {
      try {
        const aiResult = await fetchAiFallbackSuggestion(
          challenge,
          controller.signal,
          {
            rejectedAnswers: nextRejected,
            retryAttempt: nextDislikeCount,
          }
        );
        if (
          !controller.signal.aborted &&
          aiResult.primaryAnswer.trim() &&
          !isAnswerRejected(aiResult.primaryAnswer, nextRejected)
        ) {
          nextSuggestion = {
            ...aiResult,
            sourceLabel: `Evaluasi Ulang AI`,
          };
        }
      } catch {
        // Fall back to local alternative search below
      }
    }

    window.clearTimeout(timeoutId);
    if (controller.signal.aborted && reevalAbortRef.current !== controller) {
      return;
    }

    if (!nextSuggestion) {
      nextSuggestion = buildLocalReevalFallback(
        challenge,
        localSuggestion,
        nextRejected,
        nextDislikeCount
      );
    }

    if (nextSuggestion) {
      setReevalSuggestion(nextSuggestion);
    } else {
      setReevalSuggestion({
        ...activeSuggestion,
        sourceLabel: 'Evaluasi Ulang',
        grammarNote: `Jawaban sebelumnya telah ditandai salah (${nextDislikeCount}/${MAX_DISLIKES_BEFORE_GIVE_UP}). Belum ada variasi lain yang tersedia secara lokal; klik Dislike lagi bila masih belum cocok.`,
      });
    }
    setReevaluating(false);
  }, [
    gaveUp,
    reevaluating,
    activeSuggestion,
    sessionRejected,
    dislikeCount,
    challenge,
    settings.direction,
    settings.aiFallback,
    settings.captureScreenshotOnDislike,
    isStageDark,
    localSuggestion,
    effectiveAiStatus,
    effectiveConfidenceLevel,
    onRemoveLearnedPair,
    onRecordFeedback,
  ]);

  const handleSubmitCorrectAnswer = useCallback(
    (correctAnswer: string) => {
      const clean = correctAnswer.trim();
      if (!clean) return;
      setUserCorrectAnswer(clean);
      onSubmitUserCorrection?.({
        challenge,
        suggestedAnswer: activeSuggestion.primaryAnswer,
        source: activeSuggestion.sourceLabel,
        correctAnswer: clean,
      });
    },
    [challenge, activeSuggestion, onSubmitUserCorrection]
  );

  // Interactive user answer states per challenge type
  const [textAnswer, setTextAnswer] = useState('');
  const [selectedWords, setSelectedWords] = useState<string[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [activeLeftPair, setActiveLeftPair] = useState<string | null>(null);
  const [matchedPairs, setMatchedPairs] = useState<Record<string, string>>({});
  const [checkResult, setCheckResult] = useState<{
    isCorrect: boolean;
    expected: string;
  } | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [audioStatus, setAudioStatus] = useState<'idle' | 'playing'>('idle');
  const [showStoryTranslations, setShowStoryTranslations] = useState(false);

  useEffect(() => {
    setTextAnswer('');
    setSelectedWords([]);
    setSelectedChoice(null);
    setActiveLeftPair(null);
    setMatchedPairs({});
    setCheckResult(null);
    setAudioStatus('idle');
    setShowStoryTranslations(false);
  }, [baseChallenge.id, settings.direction]);

  const remainingWordBank = useMemo(() => {
    if (!challenge.wordBank) return [];
    const usedCounts: Record<string, number> = {};
    for (const w of selectedWords) {
      usedCounts[w] = (usedCounts[w] ?? 0) + 1;
    }
    return challenge.wordBank.filter((tile) => {
      if ((usedCounts[tile] ?? 0) > 0) {
        usedCounts[tile] -= 1;
        return false;
      }
      return true;
    });
  }, [challenge.wordBank, selectedWords]);

  const handleSpeak = (rate: number, overrideText?: string, overrideLang?: 'it-IT' | 'en-US') => {
    const text = overrideText ?? challenge.audioText ?? challenge.prompt;
    setAudioStatus('playing');
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = overrideLang ?? (challenge.promptLang === 'it' ? 'it-IT' : 'en-US');
        utter.rate = rate;
        utter.onend = () => setAudioStatus('idle');
        utter.onerror = () => setAudioStatus('idle');
        window.speechSynthesis.speak(utter);
        return;
      } catch {
        // fallback timer below
      }
    }
    window.setTimeout(() => setAudioStatus('idle'), 900);
  };

  const handleApplySuggestion = () => {
    setCheckResult(null);
    if (
      challenge.type === 'translate_text' ||
      challenge.type === 'fill_blank' ||
      challenge.type === 'listening_text' ||
      challenge.type === 'unknown_or_custom'
    ) {
      setTextAnswer(activeSuggestion.primaryAnswer);
    } else if (challenge.type === 'word_bank' && activeSuggestion.wordOrder) {
      setSelectedWords([...activeSuggestion.wordOrder]);
    } else if (
      (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
      activeSuggestion.choiceIndex !== undefined
    ) {
      setSelectedChoice(activeSuggestion.choiceIndex);
    } else if (challenge.type === 'match_pairs' && activeSuggestion.matchedPairs) {
      const next: Record<string, string> = {};
      for (const pair of activeSuggestion.matchedPairs) {
        next[pair.left] = pair.right;
      }
      setMatchedPairs(next);
      setActiveLeftPair(null);
    }
  };

  const handlePairRightClick = (rightWord: string) => {
    if (!activeLeftPair) return;
    setCheckResult(null);
    setMatchedPairs((prev) => {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v !== rightWord) cleaned[k] = v;
      }
      cleaned[activeLeftPair] = rightWord;
      return cleaned;
    });
    setActiveLeftPair(null);
  };

  const canCheck = useMemo(() => {
    if (
      challenge.type === 'translate_text' ||
      challenge.type === 'fill_blank' ||
      challenge.type === 'listening_text' ||
      challenge.type === 'unknown_or_custom'
    ) {
      return textAnswer.trim().length > 0;
    }
    if (challenge.type === 'word_bank') {
      return selectedWords.length > 0;
    }
    if (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') {
      return selectedChoice !== null;
    }
    if (challenge.type === 'match_pairs') {
      return (
        Object.keys(matchedPairs).length === (challenge.leftColumn?.length ?? 0)
      );
    }
    return false;
  }, [
    challenge.type,
    challenge.leftColumn,
    textAnswer,
    selectedWords,
    selectedChoice,
    matchedPairs,
  ]);

  const handleCheck = () => {
    const result = evaluateAnswer(
      challenge,
      {
        text: textAnswer,
        selectedWords,
        selectedChoiceIndex: selectedChoice,
        matchedPairs,
      },
      customEntries,
      activeSuggestion
    );
    setCheckResult(result);
    if (result.isCorrect) {
      if (!completedIds.includes(baseChallenge.id)) {
        setCompletedIds((prev) => [...prev, baseChallenge.id]);
      }
      onDuolingoVerdict?.({
        challenge,
        verdict: 'correct',
        officialAnswer: result.expected,
        suggestedAnswer: activeSuggestion.primaryAnswer,
        source: activeSuggestion.sourceLabel,
        aiStatus: effectiveAiStatus,
        rawCandidates: activeSuggestion.rawCandidates,
        confidenceLevel: effectiveConfidenceLevel,
      });
    } else {
      const official = (result.expected || '').trim();
      if (official) {
        setCapturedOfficialAnswer(official);
      }
      onDuolingoVerdict?.({
        challenge,
        verdict: 'incorrect',
        officialAnswer: official || undefined,
        suggestedAnswer: activeSuggestion.primaryAnswer,
        source: activeSuggestion.sourceLabel,
        aiStatus: effectiveAiStatus,
        rawCandidates: activeSuggestion.rawCandidates,
        confidenceLevel: effectiveConfidenceLevel,
      });
    }
  };

  const handleNextLesson = () => {
    const nextIdx = (activeLessonIndex + 1) % lessons.length;
    onSelectLessonIndex(nextIdx);
  };

  const completedInCourse = lessons.filter((l) =>
    completedIds.includes(l.id)
  ).length;
  const progressPercent = Math.round(
    (completedInCourse / lessons.length) * 100
  );

  const effectivePlacement =
    settings.popupPosition === 'custom' ? 'bottom-right' : settings.popupPosition;
  const isTopPlacement =
    effectivePlacement === 'top-left' || effectivePlacement === 'top-right';
  const isBottomCornerPlacement =
    effectivePlacement === 'bottom-left' || effectivePlacement === 'bottom-right';

  const popupElement = settings.autoSuggest ? (
    <AutoSuggestPopup
      challenge={challenge}
      suggestion={activeSuggestion}
      direction={challenge.direction}
      isAutoMode={settings.direction === 'auto'}
      showGrammar={settings.showGrammar}
      compactMode={settings.compactMode}
      resolvedTheme={effectivePopupTheme}
      popupPosition={effectivePlacement}
      popupWidth={settings.popupWidth ?? null}
      popupHeight={settings.popupHeight ?? null}
      onResizePopup={({ width, height }) =>
        onUpdateSettings?.({
          popupWidth: width,
          popupHeight: height,
        })
      }
      onCyclePosition={() =>
        onUpdateSettings?.({
          popupPosition: getNextPopupPosition(effectivePlacement),
        })
      }
      aiLoading={aiLoading}
      aiError={aiError}
      feedbackVote={feedbackVote}
      dislikeCount={dislikeCount}
      gaveUp={gaveUp}
      reevaluating={reevaluating}
      onLike={handleLikeFeedback}
      onDislike={handleDislikeFeedback}
      confidenceLevel={effectiveConfidenceLevel}
      duolingoOfficialAnswer={capturedOfficialAnswer || undefined}
      userCorrectAnswer={userCorrectAnswer || undefined}
      onSubmitCorrectAnswer={handleSubmitCorrectAnswer}
      onOpenFeedbackReport={onOpenFeedbackReport}
      onTriggerAiFallback={() => runAiFallback(challenge)}
      onSaveToCustom={(en, it, note) => onAddCustomEntry(en, it, note)}
      onOpenSettings={onOpenSettings}
      onApplyAnswer={handleApplySuggestion}
      onCopied={onCopied}
    />
  ) : null;

  return (
    <div className="space-y-3.5">
      {/* Lesson Type Selector Bar */}
      <div
        role="tablist"
        aria-label="Pilih jenis lesson Duolingo"
        className="flex items-center gap-1.5 p-1 bg-sky-50 border border-sky-100 rounded-xl overflow-x-auto"
      >
        {lessons.map((item, idx) => {
          const isCurrent = idx === activeLessonIndex;
          const isDone = completedIds.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              onClick={() => onSelectLessonIndex(idx)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                isCurrent
                  ? 'bg-white text-sky-900 shadow-xs'
                  : 'text-slate-600 hover:text-sky-800'
              }`}
            >
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  isCurrent ? 'text-orange-600' : 'text-slate-400'
                }`}
              >
                {idx + 1}
              </span>
              <span>{item.typeLabel}</span>
              {isDone && (
                <CheckCircle2
                  className="w-3.5 h-3.5 text-sky-600 shrink-0"
                  aria-label="Selesai"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Main Simulated Duolingo Stage Card */}
      <div
        data-testid="duolingo-stage-card"
        data-duolingo-theme={duolingoPageTheme}
        className={`border rounded-xl overflow-hidden ${
          isStageDark
            ? 'bg-[#131f24] border-[#283d48] text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Progress & Unit Header + Simulated Duolingo Theme Toggle */}
        <div
          className={`px-5 py-3.5 border-b space-y-2 ${
            isStageDark ? 'border-[#233640]' : 'border-slate-100'
          }`}
        >
          <div
            className={`flex flex-wrap items-center justify-between gap-2 text-xs ${
              isStageDark ? 'text-slate-300' : 'text-slate-500'
            }`}
          >
            <span
              className={`truncate font-medium ${
                isStageDark ? 'text-slate-100' : 'text-slate-700'
              }`}
            >
              {challenge.unitLabel}
            </span>
            <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
              <button
                type="button"
                data-testid="duolingo-stage-theme-toggle"
                onClick={() =>
                  setDuolingoPageTheme((prev) =>
                    prev === 'dark' ? 'light' : 'dark'
                  )
                }
                aria-pressed={isStageDark}
                aria-label={
                  isStageDark
                    ? 'Ubah tema web Duolingo ke Terang'
                    : 'Ubah tema web Duolingo ke Gelap'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                  isStageDark
                    ? 'bg-[#1d3039] border-[#355160] text-sky-200 hover:bg-[#243c47]'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {isStageDark ? (
                  <Moon className="w-3.5 h-3.5 text-sky-300 shrink-0" aria-hidden="true" />
                ) : (
                  <Sun className="w-3.5 h-3.5 text-orange-500 shrink-0" aria-hidden="true" />
                )}
                <span>Duolingo: {isStageDark ? 'Gelap' : 'Terang'}</span>
              </button>
              <span className="font-mono tabular-nums">
                {completedInCourse}/{lessons.length} selesai
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Lesson {activeLessonIndex + 1} dari {lessons.length}
              </span>
            </div>
          </div>
          <div
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progres lesson sesi ini"
            className={`h-1.5 rounded-full overflow-hidden ${
              isStageDark ? 'bg-[#20323c]' : 'bg-slate-100'
            }`}
          >
            <div
              className={`h-full rounded-full transition-transform duration-200 origin-left ${
                isStageDark
                  ? 'bg-gradient-to-r from-[#58cc02] to-[#89e219]'
                  : 'bg-gradient-to-r from-sky-700 to-sky-400'
              }`}
              style={{
                transform: `scaleX(${Math.max(
                  0.06,
                  completedInCourse / lessons.length
                )})`,
              }}
            />
          </div>
        </div>

        {/* Interactive Lesson Content + Automatic Popup */}
        <div className="p-5 space-y-4">
          {popupElement && isTopPlacement && (
            <div
              data-testid="popup-placement-slot"
              data-placement={effectivePlacement}
              className={`flex ${
                effectivePlacement === 'top-right' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div className={`${settings.popupWidth ? 'max-w-full' : 'w-full max-w-md'} shadow-md rounded-xl`}>
                {popupElement}
              </div>
            </div>
          )}

          <div>
            <p
              className={`text-xs font-medium ${
                isStageDark ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              {challenge.typeLabel} ·{' '}
              {settings.direction === 'auto' ? 'Deteksi Otomatis · ' : ''}
              {challenge.direction === 'en-it'
                ? 'Belajar Italia dari Inggris'
                : 'Belajar Inggris dari Italia'}
            </p>
            <h2
              className={`text-lg sm:text-xl font-bold mt-0.5 ${
                isStageDark ? 'text-white' : 'text-slate-900'
              }`}
            >
              {challenge.instruction}
            </h2>
          </div>

          {/* Prompt area */}
          {challenge.type === 'unknown_or_custom' ? (
            <div className="space-y-1.5">
              <label
                htmlFor="unknown-scenario-prompt"
                className={`block text-xs font-medium ${
                  isStageDark ? 'text-slate-300' : 'text-slate-600'
                }`}
              >
                Kalimat soal baru dari Duolingo (ketik kalimat Inggris atau Italia untuk menguji deteksi otomatis, Fallback AI, & Kamus Kustom)
              </label>
              <input
                id="unknown-scenario-prompt"
                type="text"
                value={customScenarioPrompt}
                onChange={(e) => {
                  setCustomScenarioPrompt(e.target.value);
                  setCheckResult(null);
                }}
                className={`w-full px-4 py-3 text-base font-medium border rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
                  isStageDark
                    ? 'bg-[#1b2b34] border-[#314a57] text-white focus:border-sky-400'
                    : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-sky-600'
                }`}
              />
            </div>
          ) : challenge.type === 'listening_text' ? (
            <div
              className={`p-4 border rounded-xl flex flex-wrap items-center justify-between gap-3 ${
                isStageDark
                  ? 'bg-[#1b2b34] border-[#2d4450]'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleSpeak(1)}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {audioStatus === 'playing' ? 'Memutar Audio…' : 'Putar Audio'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSpeak(0.7)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 border text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    isStageDark
                      ? 'bg-[#131f24] hover:bg-[#223640] text-slate-200 border-[#314a57]'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  <Volume1 className="w-4 h-4" aria-hidden="true" />
                  <span>Pelan (0.7×)</span>
                </button>
              </div>
              <p
                className={`text-xs ${
                  isStageDark ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Audio berbahasa{' '}
                {challenge.promptLang === 'it' ? 'Italia (it-IT)' : 'Inggris (en-US)'}
              </p>
            </div>
          ) : challenge.type === 'story_mode' ? (
            <div className="space-y-3" data-testid="story-mode-stage">
              <div
                className={`border rounded-xl overflow-hidden ${
                  isStageDark
                    ? 'bg-[#18262e] border-[#2d4450]'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div
                  className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${
                    isStageDark
                      ? 'bg-[#142026] border-[#283e49]'
                      : 'bg-sky-50/80 border-sky-100'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen
                      className={`w-4 h-4 shrink-0 ${
                        isStageDark ? 'text-sky-300' : 'text-sky-700'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`text-sm font-bold truncate ${
                        isStageDark ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {challenge.storyTitle ?? 'Duolingo Story'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowStoryTranslations((prev) => !prev)}
                    className={`text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isStageDark
                        ? 'text-sky-300 hover:text-orange-300'
                        : 'text-sky-700 hover:text-orange-600'
                    }`}
                  >
                    {showStoryTranslations ? 'Sembunyikan Terjemahan' : 'Lihat Terjemahan Dialog'}
                  </button>
                </div>

                <div className="p-4 space-y-2.5">
                  {(challenge.storyLines ?? []).map((line, idx) => {
                    const isNarrator =
                      line.speaker.toLowerCase() === 'narratore' ||
                      line.speaker.toLowerCase() === 'narrator';
                    return (
                      <div
                        key={`${line.speaker}-${idx}`}
                        className={`flex items-start justify-between gap-3 rounded-lg px-3.5 py-2.5 border ${
                          isStageDark
                            ? isNarrator
                              ? 'bg-[#142026] border-[#273c47]'
                              : 'bg-[#1e303a] border-[#314a57]'
                            : isNarrator
                            ? 'bg-slate-100/80 border-slate-200/80'
                            : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wide ${
                              isNarrator
                                ? isStageDark
                                  ? 'text-slate-400'
                                  : 'text-slate-500'
                                : isStageDark
                                ? 'text-sky-300'
                                : 'text-sky-700'
                            }`}
                          >
                            {line.speaker}
                          </span>
                          <p
                            className={`text-sm sm:text-[15px] mt-0.5 leading-snug ${
                              isNarrator
                                ? isStageDark
                                  ? 'italic text-slate-300'
                                  : 'italic text-slate-700'
                                : isStageDark
                                ? 'font-medium text-white'
                                : 'font-medium text-slate-900'
                            }`}
                          >
                            {line.text}
                          </p>
                          {showStoryTranslations && line.translation && (
                            <p
                              className={`text-xs mt-1 border-t pt-1 ${
                                isStageDark
                                  ? 'text-slate-300 border-[#2b424f]'
                                  : 'text-slate-500 border-slate-100'
                              }`}
                            >
                              {line.translation}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleSpeak(
                              0.95,
                              line.text,
                              challenge.direction === 'it-en' ? 'it-IT' : 'en-US'
                            )
                          }
                          aria-label={`Dengarkan dialog ${line.speaker}`}
                          className={`p-1.5 rounded-md transition-colors cursor-pointer shrink-0 ${
                            isStageDark
                              ? 'text-slate-300 hover:text-sky-300 hover:bg-[#263c48]'
                              : 'text-slate-500 hover:text-sky-700 hover:bg-sky-50'
                          }`}
                        >
                          <Volume2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div
                className={`px-4 py-3 border rounded-xl ${
                  isStageDark
                    ? 'bg-[#1a2b34] border-[#2f4958]'
                    : 'bg-sky-50/60 border-sky-200/80'
                }`}
              >
                <p
                  className={`text-xs font-semibold uppercase tracking-wide ${
                    isStageDark ? 'text-sky-300' : 'text-sky-800'
                  }`}
                >
                  Pertanyaan Pemahaman Story
                </p>
                <p
                  className={`text-base font-bold mt-0.5 leading-snug ${
                    isStageDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {challenge.prompt}
                </p>
              </div>
            </div>
          ) : challenge.type !== 'match_pairs' ? (
            <div
              className={`px-4 py-3.5 border rounded-xl flex items-center justify-between gap-4 ${
                isStageDark
                  ? 'bg-[#1b2b34] border-[#2d4450]'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <p
                className={`text-base sm:text-lg font-semibold leading-snug ${
                  isStageDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                {challenge.prompt}
              </p>
              <button
                type="button"
                onClick={() => handleSpeak(0.95)}
                aria-label="Dengarkan pelafalan kalimat soal"
                className={`p-2 rounded-lg transition-colors cursor-pointer shrink-0 ${
                  isStageDark
                    ? 'text-sky-300 hover:text-white hover:bg-[#273d4a]'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
              >
                <Volume2 className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {/* Lesson Type Specific Interactive Area */}
          {(challenge.type === 'translate_text' ||
            challenge.type === 'listening_text' ||
            challenge.type === 'unknown_or_custom') && (
            <div className="space-y-2.5">
              <label
                htmlFor="duolingo-text-input"
                className={`block text-sm font-medium ${
                  isStageDark ? 'text-slate-200' : 'text-slate-700'
                }`}
              >
                Ketik jawaban dalam bahasa{' '}
                {challenge.targetLang === 'it' ? 'Italia' : 'Inggris'}
              </label>
              <textarea
                id="duolingo-text-input"
                rows={2}
                value={textAnswer}
                onChange={(e) => {
                  setTextAnswer(e.target.value);
                  setCheckResult(null);
                }}
                placeholder={
                  challenge.targetLang === 'it'
                    ? 'Ketik terjemahan bahasa Italia di sini atau salin dari popup…'
                    : 'Ketik terjemahan bahasa Inggris di sini atau salin dari popup…'
                }
                className={`w-full p-3 text-base border rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/20 resize-none ${
                  isStageDark
                    ? 'bg-[#1b2b34] border-[#314b59] text-white placeholder:text-slate-400 focus:border-sky-400'
                    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-sky-600'
                }`}
              />
              {challenge.targetLang === 'it' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-xs mr-1 ${
                      isStageDark ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    Karakter aksen Italia:
                  </span>
                  {ITALIAN_ACCENTS.map((char) => (
                    <button
                      key={char}
                      type="button"
                      onClick={() => setTextAnswer((prev) => `${prev}${char}`)}
                      className={`w-8 h-7 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                        isStageDark
                          ? 'bg-[#20333d] hover:bg-[#2b4350] text-slate-100 border border-[#314a57]'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                      }`}
                    >
                      {char}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {challenge.type === 'fill_blank' && (
            <div className="space-y-2.5">
              <label
                htmlFor="duolingo-blank-input"
                className={`block text-sm font-medium ${
                  isStageDark ? 'text-slate-200' : 'text-slate-700'
                }`}
              >
                Isi kata yang hilang pada bagian kosong (___)
              </label>
              <input
                id="duolingo-blank-input"
                type="text"
                value={textAnswer}
                onChange={(e) => {
                  setTextAnswer(e.target.value);
                  setCheckResult(null);
                }}
                placeholder="Ketik satu kata atau salin dari popup…"
                className={`w-full max-w-sm px-4 py-3 text-base border rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
                  isStageDark
                    ? 'bg-[#1b2b34] border-[#314b59] text-white placeholder:text-slate-400 focus:border-sky-400'
                    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-sky-600'
                }`}
              />
            </div>
          )}

          {challenge.type === 'word_bank' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span
                    className={`text-xs font-medium ${
                      isStageDark ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Susunan jawabanmu (klik kata untuk menghapus)
                  </span>
                  {selectedWords.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedWords([]);
                        setCheckResult(null);
                      }}
                      className={`text-xs font-medium cursor-pointer ${
                        isStageDark
                          ? 'text-slate-300 hover:text-white'
                          : 'text-slate-500 hover:text-slate-900'
                      }`}
                    >
                      Bersihkan
                    </button>
                  )}
                </div>
                <div
                  className={`min-h-14 p-3 border border-dashed rounded-xl flex flex-wrap gap-2 items-center ${
                    isStageDark
                      ? 'bg-[#18262e] border-[#314b59]'
                      : 'bg-slate-50 border-slate-300'
                  }`}
                >
                  {selectedWords.length === 0 ? (
                    <span
                      className={`text-sm ${
                        isStageDark ? 'text-slate-400' : 'text-slate-400'
                      }`}
                    >
                      Pilih kata di bawah sesuai urutan kalimat…
                    </span>
                  ) : (
                    selectedWords.map((word, idx) => (
                      <button
                        key={`sel-${word}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedWords((prev) =>
                            prev.filter((_, i) => i !== idx)
                          );
                          setCheckResult(null);
                        }}
                        className={`px-3.5 py-1.5 border rounded-lg text-sm font-semibold cursor-pointer ${
                          isStageDark
                            ? 'bg-[#20333d] border-[#385463] hover:border-sky-400 text-white'
                            : 'bg-white border-slate-300 hover:border-slate-400 text-slate-900'
                        }`}
                      >
                        {word}
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div>
                <p
                  className={`text-xs font-medium mb-2 ${
                    isStageDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  Bank kata tersedia
                </p>
                <div className="flex flex-wrap gap-2">
                  {remainingWordBank.map((word, idx) => (
                    <button
                      key={`bank-${word}-${idx}`}
                      type="button"
                      onClick={() => {
                        setSelectedWords((prev) => [...prev, word]);
                        setCheckResult(null);
                      }}
                      className={`px-3.5 py-1.5 border rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                        isStageDark
                          ? 'bg-[#1b2b34] border-[#314b59] hover:border-sky-400 text-slate-100'
                          : 'bg-white border-slate-200 hover:border-sky-400 hover:text-sky-800 text-slate-800'
                      }`}
                    >
                      {word}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {(challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
            challenge.choices && (
              <div
                role="radiogroup"
                aria-label={
                  challenge.type === 'story_mode'
                    ? 'Opsi jawaban Mode Story'
                    : 'Opsi jawaban pilihan ganda'
                }
                className="grid grid-cols-1 gap-2"
              >
                {challenge.choices.map((choice, idx) => {
                  const isSelected = selectedChoice === idx;
                  return (
                    <button
                      key={choice}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => {
                        setSelectedChoice(idx);
                        setCheckResult(null);
                      }}
                      className={`w-full text-left px-4 py-3 rounded-xl border transition-colors flex items-center gap-3 cursor-pointer ${
                        isSelected
                          ? isStageDark
                            ? 'bg-[#1d3442] border-sky-400 text-white'
                            : 'bg-sky-50/80 border-sky-600 text-slate-900'
                          : isStageDark
                          ? 'bg-[#1b2b34] border-[#2e4653] hover:border-sky-400 text-slate-100'
                          : 'bg-white border-slate-200 hover:border-sky-300 text-slate-800'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-md text-xs font-mono font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                          isSelected
                            ? 'bg-sky-600 text-white'
                            : isStageDark
                            ? 'bg-[#131f24] text-slate-300 border border-[#2f4755]'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="text-sm sm:text-base font-medium">
                        {choice}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

          {challenge.type === 'match_pairs' &&
            challenge.leftColumn &&
            challenge.rightColumn && (
              <div className="space-y-3">
                <p
                  className={`text-xs ${
                    isStageDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  Klik satu kata di kolom kiri, lalu klik terjemahannya di kolom kanan.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    {challenge.leftColumn.map((word) => {
                      const paired = matchedPairs[word];
                      const isActive = activeLeftPair === word;
                      return (
                        <button
                          key={word}
                          type="button"
                          onClick={() => setActiveLeftPair(word)}
                          className={`w-full px-4 py-2.5 rounded-xl border text-left text-sm font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isActive
                              ? isStageDark
                                ? 'border-orange-400 bg-orange-950/50 text-orange-200'
                                : 'border-orange-500 bg-orange-50 text-orange-900'
                              : paired
                              ? isStageDark
                                ? 'border-sky-500/70 bg-[#1d3442] text-white'
                                : 'border-sky-300 bg-sky-50/70 text-slate-900'
                              : isStageDark
                              ? 'border-[#2e4653] bg-[#1b2b34] hover:border-sky-400 text-slate-100'
                              : 'border-slate-200 bg-white hover:border-sky-300 text-slate-800'
                          }`}
                        >
                          <span>{word}</span>
                          {paired && (
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-semibold ${
                                isStageDark ? 'text-sky-300' : 'text-sky-700'
                              }`}
                            >
                              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                              {paired}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2">
                    {challenge.rightColumn.map((word) => {
                      const matchedLeft = Object.entries(matchedPairs).find(
                        ([, r]) => r === word
                      )?.[0];
                      return (
                        <button
                          key={word}
                          type="button"
                          onClick={() => handlePairRightClick(word)}
                          disabled={!activeLeftPair}
                          className={`w-full px-4 py-2.5 rounded-xl border text-left text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                            matchedLeft
                              ? isStageDark
                                ? 'border-sky-500/70 bg-[#1d3442] text-white'
                                : 'border-sky-300 bg-sky-50/70 text-slate-900'
                              : activeLeftPair
                              ? isStageDark
                                ? 'border-[#385564] bg-[#1b2b34] hover:border-orange-400 text-white cursor-pointer'
                                : 'border-slate-300 bg-white hover:border-orange-500 text-slate-900 cursor-pointer'
                              : isStageDark
                              ? 'border-[#253843] bg-[#152229] text-slate-400 cursor-not-allowed'
                              : 'border-slate-200 bg-slate-50 text-slate-600 cursor-not-allowed'
                          }`}
                        >
                          <span>{word}</span>
                          {matchedLeft && (
                            <span
                              className={`text-xs ${
                                isStageDark ? 'text-slate-300' : 'text-slate-500'
                              }`}
                            >
                              ← {matchedLeft}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

          {/* Automatic In-Page Extension Suggestion Popup (near-challenge or bottom corners) */}
          {popupElement && effectivePlacement === 'near-challenge' && (
            <div data-testid="popup-placement-slot" data-placement="near-challenge">
              {popupElement}
            </div>
          )}

          {popupElement && isBottomCornerPlacement && (
            <div
              data-testid="popup-placement-slot"
              data-placement={effectivePlacement}
              className={`flex pt-1 ${
                effectivePlacement === 'bottom-right'
                  ? 'justify-end'
                  : 'justify-start'
              }`}
            >
              <div className={`${settings.popupWidth ? 'max-w-full' : 'w-full max-w-md'} shadow-md rounded-xl`}>
                {popupElement}
              </div>
            </div>
          )}
        </div>

        {/* Lesson Footer: Validation Feedback + Check/Next Actions */}
        <div
          className={`px-5 py-3.5 border-t flex flex-wrap items-center justify-between gap-4 ${
            isStageDark
              ? 'bg-[#101a1f] border-[#233640]'
              : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="min-w-0 flex-1">
            {checkResult ? (
              <div
                role="status"
                className={`flex items-start gap-2.5 text-sm ${
                  checkResult.isCorrect
                    ? isStageDark
                      ? 'text-emerald-300'
                      : 'text-emerald-800'
                    : isStageDark
                    ? 'text-rose-300'
                    : 'text-rose-700'
                }`}
              >
                {checkResult.isCorrect ? (
                  <CheckCircle2
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      isStageDark ? 'text-emerald-400' : 'text-emerald-600'
                    }`}
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      isStageDark ? 'text-rose-400' : 'text-rose-600'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <div>
                  <p className="font-semibold">
                    {checkResult.isCorrect
                      ? 'Benar! Jawaban sesuai.'
                      : 'Belum tepat. Periksa kembali jawabanmu.'}
                  </p>
                  {!checkResult.isCorrect && (
                    <p
                      className={`text-xs mt-0.5 ${
                        isStageDark ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      Jawaban benar:{' '}
                      <span className="font-semibold">{checkResult.expected}</span>
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <p
                className={`text-xs ${
                  isStageDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {settings.autoSuggest
                  ? 'Ekstensi otomatis mencocokkan kamus kustom, kamus lokal, lalu Fallback AI bila perlu.'
                  : 'Saran otomatis sedang nonaktif. Aktifkan kembali di panel Popup Ekstensi.'}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setTextAnswer('');
                setSelectedWords([]);
                setSelectedChoice(null);
                setMatchedPairs({});
                setActiveLeftPair(null);
                setCheckResult(null);
              }}
              aria-label="Ulangi jawaban lesson ini"
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                isStageDark
                  ? 'text-slate-200 bg-[#1b2b34] border-[#314b59] hover:bg-[#233742]'
                  : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-100'
              }`}
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Reset</span>
            </button>

            {checkResult?.isCorrect ? (
              <button
                type="button"
                onClick={handleNextLesson}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>Lesson Berikutnya</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCheck}
                disabled={!canCheck}
                className={`px-5 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  canCheck
                    ? isStageDark
                      ? 'bg-[#58cc02] hover:bg-[#4db800] text-[#0e1a05] cursor-pointer'
                      : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                    : isStageDark
                    ? 'bg-[#20333d] text-slate-400 cursor-not-allowed'
                    : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                }`}
              >
                Periksa Jawaban
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
