import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookmarkPlus,
  Check,
  Copy,
  CornerDownLeft,
  Lightbulb,
  Loader2,
  Minus,
  Move,
  Pencil,
  RefreshCw,
  Settings,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { CourseDirection, LessonChallenge } from '../core/bilingualData';
import {
  ConfidenceLevel,
  FeedbackVote,
  MAX_DISLIKES_BEFORE_GIVE_UP,
} from '../core/feedbackStore';
import {
  POPUP_MAX_HEIGHT,
  POPUP_MAX_WIDTH,
  POPUP_MIN_HEIGHT,
  POPUP_MIN_WIDTH,
  PopupPositionMode,
  ResolvedTheme,
  getPopupPositionLabel,
} from '../core/popupLayout';
import { SolverSuggestion } from '../core/solverEngine';

interface AutoSuggestPopupProps {
  challenge: LessonChallenge;
  suggestion: SolverSuggestion;
  direction: CourseDirection;
  isAutoMode?: boolean;
  showGrammar: boolean;
  compactMode: boolean;
  resolvedTheme?: ResolvedTheme;
  popupPosition?: PopupPositionMode;
  popupWidth?: number | null;
  popupHeight?: number | null;
  onResizePopup?: (size: { width: number | null; height: number | null }) => void;
  onCyclePosition?: () => void;
  aiLoading?: boolean;
  aiError?: string | null;
  feedbackVote?: FeedbackVote | null;
  dislikeCount?: number;
  gaveUp?: boolean;
  reevaluating?: boolean;
  onLike?: () => void;
  onDislike?: () => void;
  confidenceLevel?: ConfidenceLevel;
  duolingoOfficialAnswer?: string;
  userCorrectAnswer?: string;
  onSubmitCorrectAnswer?: (answer: string) => void;
  onOpenFeedbackReport?: () => void;
  onTriggerAiFallback?: () => void;
  onSaveToCustom?: (en: string, it: string, note: string) => void;
  onOpenSettings?: () => void;
  onApplyAnswer: () => void;
  onCopied: (text: string) => void;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
    return true;
  } catch {
    return false;
  }
}

export function AutoSuggestPopup({
  challenge,
  suggestion,
  direction,
  isAutoMode = false,
  showGrammar,
  compactMode,
  resolvedTheme = 'light',
  popupPosition = 'near-challenge',
  popupWidth = null,
  popupHeight = null,
  onResizePopup,
  onCyclePosition,
  aiLoading = false,
  aiError = null,
  feedbackVote = null,
  dislikeCount = 0,
  gaveUp = false,
  reevaluating = false,
  onLike,
  onDislike,
  confidenceLevel,
  duolingoOfficialAnswer,
  userCorrectAnswer,
  onSubmitCorrectAnswer,
  onOpenFeedbackReport,
  onTriggerAiFallback,
  onSaveToCustom,
  onOpenSettings,
  onApplyAnswer,
  onCopied,
}: AutoSuggestPopupProps) {
  const [copied, setCopied] = useState(false);
  const [savedCustom, setSavedCustom] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [showCorrectionForm, setShowCorrectionForm] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState('');
  const asideRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    el.style.width = popupWidth ? `${popupWidth}px` : '';
    el.style.maxWidth = '100%';
    el.style.height = popupHeight ? `${popupHeight}px` : '';
  }, [popupWidth, popupHeight, collapsed]);

  const startResize = (axis: 'e' | 's' | 'se', ev: React.PointerEvent<HTMLDivElement>) => {
    const el = asideRef.current;
    if (!el || !onResizePopup) return;
    ev.preventDefault();
    ev.stopPropagation();

    const startX = ev.clientX;
    const startY = ev.clientY;
    const rect = el.getBoundingClientRect();
    const startW = rect.width;
    const startH = rect.height;
    let nextW: number | null = popupWidth ?? null;
    let nextH: number | null = popupHeight ?? null;

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const dy = moveEv.clientY - startY;

      if (axis === 'e') {
        const clampedW = Math.round(
          Math.max(POPUP_MIN_WIDTH, Math.min(POPUP_MAX_WIDTH, startW + dx))
        );
        nextW = clampedW;
        // Tinggi menyesuaikan otomatis ketika lebar diubah
        nextH = null;
        el.style.width = `${clampedW}px`;
        el.style.height = '';
      } else if (axis === 's') {
        const clampedH = Math.round(
          Math.max(POPUP_MIN_HEIGHT, Math.min(POPUP_MAX_HEIGHT, startH + dy))
        );
        nextH = clampedH;
        el.style.height = `${clampedH}px`;
        // Lebar menyesuaikan otomatis jika tinggi diperpendek dan konten meluap
        const bodyEl = bodyRef.current;
        if (bodyEl && bodyEl.scrollHeight > bodyEl.clientHeight + 8) {
          const grownW = Math.round(
            Math.max(
              POPUP_MIN_WIDTH,
              Math.min(
                POPUP_MAX_WIDTH,
                Math.max(el.getBoundingClientRect().width, startW + Math.max(0, startH - clampedH) * 0.65)
              )
            )
          );
          nextW = grownW;
          el.style.width = `${grownW}px`;
        }
      } else {
        const clampedW = Math.round(
          Math.max(POPUP_MIN_WIDTH, Math.min(POPUP_MAX_WIDTH, startW + dx))
        );
        const clampedH = Math.round(
          Math.max(POPUP_MIN_HEIGHT, Math.min(POPUP_MAX_HEIGHT, startH + dy))
        );
        nextW = clampedW;
        nextH = clampedH;
        el.style.width = `${clampedW}px`;
        el.style.height = `${clampedH}px`;
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      onResizePopup({ width: nextW, height: nextH });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    setCopied(false);
    setSavedCustom(false);
  }, [challenge.id, suggestion.primaryAnswer]);

  useEffect(() => {
    setShowCorrectionForm(false);
    setCorrectionDraft('');
  }, [challenge.id]);

  useEffect(() => {
    if ((dislikeCount > 0 || gaveUp) && !userCorrectAnswer) {
      setShowCorrectionForm(true);
    }
  }, [dislikeCount, gaveUp, userCorrectAnswer]);

  const handleSubmitCorrection = (overrideValue?: string) => {
    const val = (overrideValue ?? correctionDraft).trim();
    if (!val || !onSubmitCorrectAnswer) return;
    onSubmitCorrectAnswer(val);
    setCorrectionDraft('');
    setShowCorrectionForm(false);
  };

  const handleCopy = async () => {
    if (!suggestion.primaryAnswer || gaveUp) return;
    await copyTextToClipboard(suggestion.primaryAnswer);
    setCopied(true);
    onCopied(suggestion.primaryAnswer);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleSaveCustom = () => {
    if (!onSaveToCustom || !suggestion.primaryAnswer.trim() || gaveUp) return;
    const en =
      direction === 'en-it' ? challenge.prompt : suggestion.primaryAnswer;
    const it =
      direction === 'en-it' ? suggestion.primaryAnswer : challenge.prompt;
    onSaveToCustom(en, it, suggestion.grammarNote);
    setSavedCustom(true);
  };

  const baseDirectionLabel =
    direction === 'en-it' ? 'Inggris → Italia' : 'Italia → Inggris';
  const directionLabel = isAutoMode
    ? `Otomatis · ${baseDirectionLabel}`
    : baseDirectionLabel;

  const isBusy = aiLoading || reevaluating;
  const isDark = resolvedTheme === 'dark';
  const isAnchoredCorner = popupPosition !== 'near-challenge';
  const currentAttempt = Math.min(dislikeCount + 1, MAX_DISLIKES_BEFORE_GIVE_UP);
  const posRaw = getPopupPositionLabel(popupPosition);
  const positionLabel = posRaw === 'Posisi Bebas (Geser)' ? 'Posisi Bebas' : posRaw;

  const canSaveToCustom =
    !gaveUp &&
    Boolean(onSaveToCustom) &&
    suggestion.primaryAnswer.trim().length > 0 &&
    (suggestion.confidence === 'ai' || suggestion.confidence === 'composed') &&
    (challenge.type === 'translate_text' ||
      challenge.type === 'unknown_or_custom');

  const correctionChoices =
    (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
    Array.isArray(challenge.choices) &&
    challenge.choices.length > 0
      ? challenge.choices
      : null;

  const renderCorrectionBox = () => {
    if (!onSubmitCorrectAnswer) return null;

    if (userCorrectAnswer && !showCorrectionForm) {
      return (
        <div
          data-testid="correction-saved-banner"
          className={`mt-2.5 px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs min-w-0 ${
            isDark
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-start gap-1.5 min-w-0 flex-1">
            <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-500" aria-hidden="true" />
            <span className="min-w-0 break-words">
              Koreksi tersimpan:{' '}
              <strong className="font-semibold">{userCorrectAnswer}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setCorrectionDraft(userCorrectAnswer);
              setShowCorrectionForm(true);
            }}
            className={`text-[11px] font-semibold underline underline-offset-2 shrink-0 cursor-pointer ${
              isDark
                ? 'text-emerald-300 hover:text-white'
                : 'text-emerald-700 hover:text-emerald-950'
            }`}
          >
            Ubah
          </button>
        </div>
      );
    }

    if (!showCorrectionForm) return null;

    return (
      <div
        data-testid="correction-inline-box"
        className={`mt-2.5 p-3 rounded-lg border space-y-2 ${
          isDark
            ? 'bg-[#132027] border-[#2f4958]'
            : 'bg-white/90 border-sky-200'
        }`}
      >
        <div className="flex items-start justify-between gap-2 min-w-0">
          <label
            htmlFor={`correction-input-${challenge.id}`}
            className={`text-xs font-semibold min-w-0 break-words ${
              isDark ? 'text-sky-200' : 'text-slate-800'
            }`}
          >
            Isi jawaban yang benar (memperkaya log & Auto-Learn)
          </label>
          {!gaveUp && (
            <button
              type="button"
              onClick={() => setShowCorrectionForm(false)}
              className={`text-[11px] font-medium shrink-0 whitespace-nowrap cursor-pointer ${
                isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Tutup
            </button>
          )}
        </div>

        {correctionChoices && (
          <div className="flex flex-wrap gap-1.5 min-w-0">
            {correctionChoices.map((choice, idx) => (
              <button
                key={`${choice}-${idx}`}
                type="button"
                data-testid="correction-choice-chip"
                onClick={() => handleSubmitCorrection(choice)}
                className={`max-w-full min-w-0 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer text-left break-words ${
                  isDark
                    ? 'bg-[#1b2d37] border-[#345060] text-slate-100 hover:border-emerald-400 hover:text-emerald-200'
                    : 'bg-sky-50/70 border-sky-200 text-slate-800 hover:border-emerald-400 hover:bg-emerald-50'
                }`}
              >
                {idx + 1}. {choice}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmitCorrection();
          }}
          className="flex items-center gap-2"
        >
          <input
            id={`correction-input-${challenge.id}`}
            data-testid="correction-answer-input"
            type="text"
            value={correctionDraft}
            onChange={(e) => setCorrectionDraft(e.target.value)}
            placeholder="Ketik jawaban yang benar di sini…"
            className={`flex-1 min-w-0 px-3 py-1.5 text-xs rounded-md border focus:outline-none focus:ring-2 focus:ring-sky-500/20 ${
              isDark
                ? 'bg-[#0f191f] border-[#314c5b] text-white placeholder:text-slate-400 focus:border-sky-400'
                : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-sky-600'
            }`}
          />
          <button
            type="submit"
            data-testid="correction-submit-btn"
            disabled={!correctionDraft.trim()}
            className={`px-3 py-1.5 text-xs font-semibold text-white rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'bg-emerald-600 hover:bg-emerald-500'
                : 'bg-emerald-700 hover:bg-emerald-800'
            }`}
          >
            Simpan
          </button>
        </form>
      </div>
    );
  };

  if (collapsed) {
    return (
      <div
        data-testid="auto-suggest-popup"
        data-theme={resolvedTheme}
        data-position={popupPosition}
        className="flex justify-end"
      >
        <button
          type="button"
          data-testid="popup-collapsed-icon"
          onClick={() => setCollapsed(false)}
          aria-expanded={false}
          aria-label="Buka detail saran jawaban Junior's Hints"
          title="Buka Hint Junior's Hints (Mode Belajar Mandiri)"
          className={`relative w-12 h-12 rounded-2xl border-2 inline-flex items-center justify-center shadow-lg transition-transform duration-150 hover:scale-105 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
            isDark
              ? 'bg-sky-800 border-sky-400 text-white hover:bg-sky-700'
              : 'bg-sky-700 border-sky-300 text-white hover:bg-sky-800'
          }`}
        >
          <Lightbulb className="w-5 h-5" aria-hidden="true" />
          <span
            className={`absolute -top-1 -right-1 w-3 h-3 rounded-full bg-orange-500 border-2 ${
              isDark ? 'border-[#131f24]' : 'border-white'
            }`}
            aria-hidden="true"
          />
        </button>
      </div>
    );
  }

  return (
    <aside
      ref={asideRef}
      aria-label="Popup saran jawaban otomatis Junior's Hints"
      data-testid="auto-suggest-popup"
      data-theme={resolvedTheme}
      data-position={popupPosition}
      className={`relative flex flex-col max-w-full min-w-0 border rounded-xl overflow-hidden transition-colors duration-150 ${
        gaveUp
          ? isDark
            ? 'bg-[#2a2115] border-amber-500/60 text-slate-100'
            : 'bg-amber-50/70 border-amber-300'
          : isDark
          ? 'bg-[#1a2830] border-[#2f4958] text-slate-100'
          : 'bg-sky-50/70 border-sky-200'
      }`}
    >
      {/* Popup header */}
      <div
        className={`px-3.5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 min-w-0 ${
          gaveUp
            ? isDark
              ? 'border-amber-500/40 bg-[#352817]'
              : 'border-amber-200 bg-amber-100/50'
            : isDark
            ? 'border-[#273d4a] bg-[#142026]'
            : 'border-sky-200/80 bg-sky-100/40'
        }`}
      >
        <div
          className={
            isAnchoredCorner
              ? 'flex flex-col gap-0.5 min-w-0 flex-1'
              : 'flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 flex-1'
          }
        >
          <span
            className={`text-xs font-bold leading-tight whitespace-nowrap ${
              isDark ? 'text-sky-300' : 'text-sky-800'
            }`}
          >
            Junior<span className={isDark ? 'text-orange-400' : 'text-orange-500'}>'</span>s Hints
          </span>
          {!isAnchoredCorner && (
            <span
              className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}
              aria-hidden="true"
            >
              ·
            </span>
          )}
          <span
            className={`text-[11px] sm:text-xs truncate min-w-0 ${
              isDark ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            {gaveUp
              ? `Berhenti setelah ${MAX_DISLIKES_BEFORE_GIVE_UP}× Dislike · ${directionLabel}`
              : `${suggestion.sourceLabel} · ${directionLabel}`}
          </span>
          {!gaveUp && dislikeCount > 0 && (
            <>
              {!isAnchoredCorner && (
                <span
                  className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}
                  aria-hidden="true"
                >
                  ·
                </span>
              )}
              <span
                data-testid="popup-attempt-label"
                className={`text-xs font-semibold whitespace-nowrap ${
                  isDark ? 'text-amber-300' : 'text-amber-700'
                }`}
              >
                Percobaan {currentAttempt}/{MAX_DISLIKES_BEFORE_GIVE_UP}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 max-w-full">
          {onCyclePosition && (
            <button
              type="button"
              onClick={onCyclePosition}
              aria-label="Ganti posisi popup hints"
              title={`Posisi: ${positionLabel} (klik untuk pindah)`}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap max-w-[132px] min-w-0 cursor-pointer ${
                isDark
                  ? 'text-slate-200 bg-[#20333d] hover:bg-[#2a4350] border border-[#345060]'
                  : 'text-sky-800 bg-white/80 hover:bg-sky-200/60 border border-sky-200/80'
              }`}
            >
              <Move className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{positionLabel}</span>
            </button>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Pengaturan"
              title="Pengaturan"
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isDark
                  ? 'text-sky-300 hover:text-orange-300 hover:bg-[#223540]'
                  : 'text-sky-800 hover:text-orange-700 hover:bg-sky-200/60'
              }`}
            >
              <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {!isAnchoredCorner && <span>Pengaturan</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            aria-expanded={!collapsed}
            aria-label="Lipat saran jawaban jadi ikon"
            title="Lipat jadi ikon (Mode Belajar Mandiri)"
            className={`p-1 rounded-md transition-colors cursor-pointer shrink-0 ${
              isDark
                ? 'text-slate-300 hover:text-white hover:bg-[#223540]'
                : 'text-slate-500 hover:text-sky-900 hover:bg-sky-200/50'
            }`}
          >
            <Minus className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          ref={bodyRef}
          className={`${compactMode ? 'p-3.5' : 'p-4'} flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden jh-popup-scroll ${
            isDark ? 'jh-popup-scroll-dark' : ''
          }`}
        >
          {gaveUp ? (
            <div
              role="status"
              data-testid="popup-give-up"
              className="space-y-3"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    isDark ? 'text-amber-400' : 'text-amber-600'
                  }`}
                  aria-hidden="true"
                />
                <div className="space-y-1 min-w-0 flex-1">
                  <p
                    className={`text-sm font-bold ${
                      isDark ? 'text-amber-100' : 'text-slate-900'
                    }`}
                  >
                    Maaf, Junior's Hints belum bisa memberi jawaban untuk soal ini.
                  </p>
                  <p
                    className={`text-xs leading-relaxed ${
                      isDark ? 'text-amber-200/90' : 'text-slate-700'
                    }`}
                  >
                    Setelah {MAX_DISLIKES_BEFORE_GIVE_UP} kali evaluasi ulang (Dislike), kemungkinan jenis latihan ini belum didukung sepenuhnya atau terjadi kesalahan deteksi halaman. Laporan diagnostik telah disimpan otomatis agar bisa dianalisis untuk pengembangan selanjutnya.
                  </p>
                </div>
              </div>

              {renderCorrectionBox()}

              {onOpenFeedbackReport && (
                <div className="flex flex-wrap items-center gap-2 pl-8">
                  <button
                    type="button"
                    onClick={onOpenFeedbackReport}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold border rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'text-amber-100 bg-[#3b2c17] hover:bg-[#49361c] border-amber-500/50'
                        : 'text-amber-900 bg-white hover:bg-amber-100/70 border-amber-300'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Lihat Laporan Analisis</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div
                className={`flex flex-col ${
                  isAnchoredCorner ? '' : 'sm:flex-row sm:items-start'
                } justify-between gap-3.5`}
              >
                {/* Suggested Answer Content */}
                <div className="min-w-0 flex-1 space-y-2">
                  {isBusy ? (
                    <div
                      role="status"
                      className={`flex items-center gap-2.5 py-2 text-sm ${
                        isDark ? 'text-sky-200' : 'text-sky-800'
                      }`}
                    >
                      <Loader2
                        className={`w-4 h-4 animate-spin shrink-0 ${
                          isDark ? 'text-orange-400' : 'text-orange-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {reevaluating
                          ? `Mengevaluasi ulang halaman (percobaan ${currentAttempt}/${MAX_DISLIKES_BEFORE_GIVE_UP})…`
                          : challenge.type === 'story_mode'
                          ? 'Membaca konteks dialog Mode Story lewat Fallback AI…'
                          : 'Kalimat belum ada di kamus lokal — menyusun jawaban lewat Fallback AI…'}
                      </span>
                    </div>
                  ) : challenge.type === 'word_bank' && suggestion.wordOrder ? (
                    <div>
                      <p
                        className={`text-xs font-medium mb-1.5 ${
                          isDark ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        Urutan kata yang disarankan
                      </p>
                      <ol className="flex flex-wrap gap-1.5">
                        {suggestion.wordOrder.map((word, idx) => (
                          <li
                            key={`${word}-${idx}`}
                            className={`inline-flex items-center gap-1 max-w-full px-2.5 py-1 border rounded-md text-sm font-semibold break-words ${
                              isDark
                                ? 'bg-[#131f24] border-[#2e4958] text-white'
                                : 'bg-white border-sky-200 text-slate-900'
                            }`}
                          >
                            <span
                              className={`font-mono text-xs tabular-nums shrink-0 ${
                                isDark ? 'text-orange-400' : 'text-orange-600'
                              }`}
                            >
                              {idx + 1}.
                            </span>
                            <span className="min-w-0 break-words">{word}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ) : challenge.type === 'match_pairs' && suggestion.matchedPairs ? (
                    <div>
                      <p
                        className={`text-xs font-medium mb-1.5 ${
                          isDark ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        Pasangan kata yang benar
                      </p>
                      <ul
                        className={`grid grid-cols-1 ${
                          isAnchoredCorner ? '' : 'sm:grid-cols-2'
                        } gap-x-4 gap-y-1.5 min-w-0`}
                      >
                        {suggestion.matchedPairs.map((pair) => (
                          <li
                            key={pair.left}
                            className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm py-0.5 border-b min-w-0 ${
                              isDark ? 'border-[#273d4a]' : 'border-sky-200/60'
                            }`}
                          >
                            <span
                              className={`font-medium min-w-0 break-words ${
                                isDark ? 'text-slate-300' : 'text-slate-700'
                              }`}
                            >
                              {pair.left}
                            </span>
                            <ArrowRight
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isDark ? 'text-orange-400' : 'text-orange-500'
                              }`}
                              aria-hidden="true"
                            />
                            <span
                              className={`font-semibold min-w-0 break-words ${
                                isDark ? 'text-white' : 'text-slate-900'
                              }`}
                            >
                              {pair.right}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
                    suggestion.choiceIndex !== undefined ? (
                    <div>
                      <p
                        className={`text-xs font-medium ${
                          isDark ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {challenge.type === 'story_mode'
                          ? `Jawaban Mode Story · Opsi ${suggestion.choiceIndex + 1}`
                          : `Pilihan yang disarankan · Opsi ${suggestion.choiceIndex + 1}`}
                      </p>
                      <p
                        data-testid="suggested-answer-text"
                        className={`text-base font-bold leading-snug break-words mt-0.5 ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {suggestion.primaryAnswer}
                      </p>
                    </div>
                  ) : (
                    <div>
                      <p
                        className={`text-xs font-medium ${
                          isDark ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {challenge.type === 'listening_text'
                          ? 'Transkripsi jawaban yang disarankan'
                          : challenge.type === 'fill_blank'
                          ? 'Kata isian yang disarankan'
                          : 'Terjemahan yang disarankan'}
                      </p>
                      <p
                        data-testid="suggested-answer-text"
                        className={`text-base sm:text-lg font-bold leading-snug break-words mt-0.5 ${
                          isDark ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {suggestion.primaryAnswer}
                      </p>
                      {suggestion.alternatives.length > 0 && !compactMode && (
                        <p
                          className={`text-xs mt-1 ${
                            isDark ? 'text-slate-300' : 'text-slate-600'
                          }`}
                        >
                          Alternatif diterima: {suggestion.alternatives.join(' / ')}
                        </p>
                      )}
                    </div>
                  )}

                  {confidenceLevel === 'low' && !isBusy && !gaveUp && (
                    <div
                      role="status"
                      data-testid="low-confidence-banner"
                      className={`flex items-start gap-2 text-xs border rounded-lg px-3 py-2 ${
                        isDark
                          ? 'text-amber-200 bg-[#2d2415] border-amber-500/50'
                          : 'text-amber-900 bg-amber-50 border-amber-300'
                      }`}
                    >
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isDark ? 'text-amber-400' : 'text-amber-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        Keyakinan rendah — periksa kecocokan jawaban sebelum klik Periksa (tidak disimpan ke Auto-Learn sebelum diverifikasi).
                      </span>
                    </div>
                  )}

                  {duolingoOfficialAnswer && !isBusy && (
                    <div
                      role="status"
                      data-testid="official-answer-banner"
                      className={`flex items-start gap-2 text-xs border rounded-lg px-3 py-2 ${
                        isDark
                          ? 'text-emerald-200 bg-emerald-950/60 border-emerald-500/50'
                          : 'text-emerald-900 bg-emerald-50 border-emerald-300'
                      }`}
                    >
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isDark ? 'text-emerald-400' : 'text-emerald-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 break-words">
                        Solusi resmi Duolingo:{' '}
                        <strong className="font-semibold">{duolingoOfficialAnswer}</strong>
                      </span>
                    </div>
                  )}

                  {aiError && (
                    <div
                      role="alert"
                      className={`flex items-start gap-2 text-xs border rounded-lg px-3 py-2 min-w-0 ${
                        isDark
                          ? 'text-amber-200 bg-[#2d2415] border-amber-500/40'
                          : 'text-amber-800 bg-amber-50 border-amber-200'
                      }`}
                    >
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          isDark ? 'text-amber-400' : 'text-amber-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 break-words">{aiError}</span>
                    </div>
                  )}

                  {showGrammar && !compactMode && !isBusy && (
                    <p
                      className={`text-xs leading-relaxed break-words pt-1.5 border-t ${
                        isDark
                          ? 'text-slate-300 border-[#273d4a]'
                          : 'text-slate-600 border-sky-200/70'
                      }`}
                    >
                      <span
                        className={`font-semibold ${
                          isDark ? 'text-slate-100' : 'text-slate-800'
                        }`}
                      >
                        Catatan:{' '}
                      </span>
                      {suggestion.grammarNote}
                    </p>
                  )}

                  {/* Quiet secondary actions: Ask AI on demand & Save to Custom Dictionary */}
                  {!isBusy && (suggestion.needsAiFallback || canSaveToCustom) && (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {suggestion.needsAiFallback && onTriggerAiFallback && (
                        <button
                          type="button"
                          onClick={onTriggerAiFallback}
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold underline underline-offset-4 cursor-pointer ${
                            isDark
                              ? 'text-orange-400 hover:text-orange-300'
                              : 'text-orange-600 hover:text-orange-700'
                          }`}
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Selesaikan dengan Fallback AI</span>
                        </button>
                      )}

                      {canSaveToCustom && (
                        <button
                          type="button"
                          onClick={handleSaveCustom}
                          disabled={savedCustom}
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                            isDark
                              ? 'text-sky-300 hover:text-sky-200 disabled:text-slate-400'
                              : 'text-sky-800 hover:text-sky-950 disabled:text-slate-500'
                          }`}
                        >
                          {savedCustom ? (
                            <>
                              <Check
                                className={`w-3.5 h-3.5 ${
                                  isDark ? 'text-orange-400' : 'text-orange-500'
                                }`}
                                aria-hidden="true"
                              />
                              <span>Tersimpan di Kamus Kustom</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Simpan ke Kamus Kustom</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div
                  className={`flex ${
                    isAnchoredCorner ? 'flex-row flex-wrap' : 'flex-wrap sm:flex-nowrap sm:flex-col sm:w-44'
                  } items-stretch gap-2 shrink-0 min-w-0 max-w-full`}
                >
                  {suggestion.showCopyButton && (
                    <button
                      type="button"
                      onClick={handleCopy}
                      disabled={isBusy || !suggestion.primaryAnswer}
                      className={`flex-1 min-w-0 ${
                        isAnchoredCorner ? '' : 'sm:flex-none'
                      } inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                        isDark
                          ? 'bg-sky-600 hover:bg-sky-500 active:bg-sky-700 disabled:bg-sky-900/60'
                          : 'bg-sky-700 hover:bg-sky-800 active:bg-sky-900 disabled:bg-sky-300'
                      }`}
                    >
                      {copied ? (
                        <>
                          <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Salin Jawaban</span>
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onApplyAnswer}
                    disabled={isBusy || !suggestion.primaryAnswer}
                    className={`min-w-0 ${
                      suggestion.showCopyButton
                        ? isDark
                          ? 'flex-1 px-3 py-2 bg-[#131f24] hover:bg-[#1e313b] text-sky-200 border border-[#314c5b]'
                          : 'flex-1 px-3 py-2 bg-white hover:bg-sky-50 text-sky-900 border border-sky-200'
                        : isDark
                        ? 'flex-1 px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white'
                        : 'flex-1 px-3.5 py-2 bg-sky-700 hover:bg-sky-800 text-white'
                    } ${
                      isAnchoredCorner ? '' : 'sm:flex-none'
                    } inline-flex items-center justify-center gap-1.5 text-sm font-semibold disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500`}
                  >
                    <CornerDownLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {suggestion.showCopyButton ? 'Tempel ke Input' : 'Terapkan ke Lesson'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Like / Dislike Feedback Bar */}
              {(onLike || onDislike) && (
                <div
                  className={`mt-3 pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 min-w-0 ${
                    isDark ? 'border-[#273d4a]' : 'border-sky-200/70'
                  }`}
                >
                  <p className={`text-xs min-w-0 break-words ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {feedbackVote === 'like' ? (
                      <span
                        className={`font-semibold ${
                          isDark ? 'text-emerald-300' : 'text-emerald-700'
                        }`}
                      >
                        Ditandai benar · Tersimpan untuk analisis
                      </span>
                    ) : dislikeCount > 0 ? (
                      <span
                        className={`font-semibold ${
                          isDark ? 'text-amber-300' : 'text-amber-700'
                        }`}
                      >
                        Evaluasi ulang aktif · {dislikeCount} jawaban ditolak (maks {MAX_DISLIKES_BEFORE_GIVE_UP}×)
                      </span>
                    ) : (
                      <span>Apakah saran jawaban ini tepat?</span>
                    )}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 max-w-full min-w-0">
                    {onLike && (
                      <button
                        type="button"
                        onClick={onLike}
                        disabled={isBusy || !suggestion.primaryAnswer}
                        aria-label="Like — jawaban benar"
                        aria-pressed={feedbackVote === 'like'}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                          feedbackVote === 'like'
                            ? isDark
                              ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200'
                              : 'bg-emerald-50 border-emerald-400 text-emerald-800'
                            : isDark
                            ? 'bg-[#131f24] border-[#314c5b] text-slate-200 hover:border-emerald-400 hover:text-emerald-200'
                            : 'bg-white border-sky-200 text-slate-700 hover:border-emerald-400 hover:text-emerald-800'
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Like</span>
                      </button>
                    )}

                    {onDislike && (
                      <button
                        type="button"
                        onClick={() => {
                          if (onSubmitCorrectAnswer && !userCorrectAnswer) {
                            setShowCorrectionForm(true);
                          }
                          onDislike();
                        }}
                        disabled={isBusy || !suggestion.primaryAnswer}
                        aria-label="Dislike — jawaban salah"
                        aria-pressed={feedbackVote === 'dislike'}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                          feedbackVote === 'dislike'
                            ? isDark
                              ? 'bg-rose-950/80 border-rose-500 text-rose-200'
                              : 'bg-rose-50 border-rose-300 text-rose-800'
                            : isDark
                            ? 'bg-[#131f24] border-[#314c5b] text-slate-200 hover:border-rose-400 hover:text-rose-200'
                            : 'bg-white border-sky-200 text-slate-700 hover:border-rose-400 hover:text-rose-700'
                        }`}
                      >
                        <ThumbsDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {dislikeCount > 0
                            ? `Dislike (${dislikeCount}/${MAX_DISLIKES_BEFORE_GIVE_UP})`
                            : 'Dislike'}
                        </span>
                      </button>
                    )}
                    {onSubmitCorrectAnswer && !userCorrectAnswer && !showCorrectionForm && (
                      <button
                        type="button"
                        data-testid="open-correction-btn"
                        onClick={() => setShowCorrectionForm(true)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          isDark
                            ? 'bg-[#131f24] border-[#314c5b] text-sky-200 hover:border-sky-400'
                            : 'bg-white border-sky-200 text-sky-800 hover:border-sky-400 hover:bg-sky-50'
                        }`}
                      >
                        <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Isi Benar</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {renderCorrectionBox()}
            </>
          )}
        </div>
      )}

      {onResizePopup && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Atur lebar popup (klik ganda untuk reset)"
            title="Seret untuk atur lebar (tinggi menyesuaikan · klik ganda untuk reset)"
            onPointerDown={(ev) => startResize('e', ev)}
            onDoubleClick={() => onResizePopup({ width: null, height: null })}
            className="absolute top-2 bottom-3 right-0 w-2 cursor-ew-resize hover:bg-sky-400/30 transition-colors"
          />
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Atur tinggi popup (klik ganda untuk reset)"
            title="Seret untuk atur tinggi (lebar menyesuaikan · klik ganda untuk reset)"
            onPointerDown={(ev) => startResize('s', ev)}
            onDoubleClick={() => onResizePopup({ width: null, height: null })}
            className="absolute left-2 right-3 bottom-0 h-2 cursor-ns-resize hover:bg-sky-400/30 transition-colors"
          />
          <div
            role="separator"
            aria-label="Atur lebar dan tinggi popup (klik ganda untuk reset)"
            title="Seret sudut untuk atur lebar & tinggi (klik ganda untuk reset)"
            onPointerDown={(ev) => startResize('se', ev)}
            onDoubleClick={() => onResizePopup({ width: null, height: null })}
            className={`absolute right-0 bottom-0 w-3.5 h-3.5 cursor-nwse-resize flex items-end justify-end p-0.5 ${
              isDark ? 'text-sky-400/70 hover:text-sky-300' : 'text-sky-600/60 hover:text-sky-800'
            }`}
          >
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}
    </aside>
  );
}

