import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  Loader2,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { CourseDirection, LessonChallenge } from '../core/bilingualData';
import { SolverSuggestion } from '../core/solverEngine';

interface AutoSuggestPopupProps {
  challenge: LessonChallenge;
  suggestion: SolverSuggestion;
  direction: CourseDirection;
  isAutoMode?: boolean;
  showGrammar: boolean;
  compactMode: boolean;
  aiLoading?: boolean;
  aiError?: string | null;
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
  aiLoading = false,
  aiError = null,
  onTriggerAiFallback,
  onSaveToCustom,
  onOpenSettings,
  onApplyAnswer,
  onCopied,
}: AutoSuggestPopupProps) {
  const [copied, setCopied] = useState(false);
  const [savedCustom, setSavedCustom] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCopied(false);
    setSavedCustom(false);
  }, [challenge.id, suggestion.primaryAnswer]);

  const handleCopy = async () => {
    if (!suggestion.primaryAnswer) return;
    await copyTextToClipboard(suggestion.primaryAnswer);
    setCopied(true);
    onCopied(suggestion.primaryAnswer);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleSaveCustom = () => {
    if (!onSaveToCustom || !suggestion.primaryAnswer.trim()) return;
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

  const canSaveToCustom =
    Boolean(onSaveToCustom) &&
    suggestion.primaryAnswer.trim().length > 0 &&
    (suggestion.confidence === 'ai' || suggestion.confidence === 'composed') &&
    (challenge.type === 'translate_text' ||
      challenge.type === 'unknown_or_custom');

  return (
    <aside
      aria-label="Popup saran jawaban otomatis Junior's Hints"
      data-testid="auto-suggest-popup"
      className="bg-sky-50/70 border border-sky-200 rounded-xl overflow-hidden transition-opacity duration-150"
    >
      {/* Popup header */}
      <div className="px-4 py-2.5 border-b border-sky-200/80 bg-sky-100/40 flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
          <span className="text-xs font-bold text-sky-800">
            Junior<span className="text-orange-500">'</span>s Hints
          </span>
          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
          <span className="text-xs text-slate-600 truncate">
            {suggestion.sourceLabel} · {directionLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-sky-800 hover:text-orange-700 hover:bg-sky-200/60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Pengaturan</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Buka detail saran jawaban' : 'Lipat saran jawaban'}
            className="p-1 text-slate-500 hover:text-sky-900 hover:bg-sky-200/50 rounded-md transition-colors cursor-pointer shrink-0"
          >
            {collapsed ? (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className={compactMode ? 'p-3.5' : 'p-4'}>
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            {/* Suggested Answer Content */}
            <div className="min-w-0 flex-1 space-y-2">
              {aiLoading ? (
                <div
                  role="status"
                  className="flex items-center gap-2.5 py-2 text-sm text-sky-800"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-orange-500 shrink-0" aria-hidden="true" />
                  <span>
                    {challenge.type === 'story_mode'
                      ? 'Membaca konteks dialog Mode Story lewat Fallback AI…'
                      : 'Kalimat belum ada di kamus lokal — menyusun jawaban lewat Fallback AI…'}
                  </span>
                </div>
              ) : challenge.type === 'word_bank' && suggestion.wordOrder ? (
                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1.5">
                    Urutan kata yang disarankan
                  </p>
                  <ol className="flex flex-wrap gap-1.5">
                    {suggestion.wordOrder.map((word, idx) => (
                      <li
                        key={`${word}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-sky-200 rounded-md text-sm font-semibold text-slate-900"
                      >
                        <span className="font-mono text-xs text-orange-600 tabular-nums">
                          {idx + 1}.
                        </span>
                        <span>{word}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : challenge.type === 'match_pairs' && suggestion.matchedPairs ? (
                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1.5">
                    Pasangan kata yang benar
                  </p>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
                    {suggestion.matchedPairs.map((pair) => (
                      <li
                        key={pair.left}
                        className="flex items-center gap-2 text-sm py-0.5 border-b border-sky-200/60"
                      >
                        <span className="font-medium text-slate-700">{pair.left}</span>
                        <ArrowRight className="w-3.5 h-3.5 text-orange-500 shrink-0" aria-hidden="true" />
                        <span className="font-semibold text-slate-900">{pair.right}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (challenge.type === 'multiple_choice' || challenge.type === 'story_mode') &&
                suggestion.choiceIndex !== undefined ? (
                <div>
                  <p className="text-xs font-medium text-slate-600">
                    {challenge.type === 'story_mode'
                      ? `Jawaban Mode Story · Opsi ${suggestion.choiceIndex + 1}`
                      : `Pilihan yang disarankan · Opsi ${suggestion.choiceIndex + 1}`}
                  </p>
                  <p className="text-base font-bold text-slate-900 leading-snug mt-0.5">
                    {suggestion.primaryAnswer}
                  </p>
                </div>
              ) : (
                <div>
                  <p className="text-xs font-medium text-slate-600">
                    {challenge.type === 'listening_text'
                      ? 'Transkripsi jawaban yang disarankan'
                      : challenge.type === 'fill_blank'
                      ? 'Kata isian yang disarankan'
                      : 'Terjemahan yang disarankan'}
                  </p>
                  <p
                    data-testid="suggested-answer-text"
                    className="text-base sm:text-lg font-bold text-slate-900 leading-snug break-words mt-0.5"
                  >
                    {suggestion.primaryAnswer}
                  </p>
                  {suggestion.alternatives.length > 0 && !compactMode && (
                    <p className="text-xs text-slate-600 mt-1">
                      Alternatif diterima: {suggestion.alternatives.join(' / ')}
                    </p>
                  )}
                </div>
              )}

              {aiError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" aria-hidden="true" />
                  <span>{aiError}</span>
                </div>
              )}

              {showGrammar && !compactMode && !aiLoading && (
                <p className="text-xs text-slate-600 leading-relaxed pt-1 border-t border-sky-200/70">
                  <span className="font-semibold text-slate-800">Catatan: </span>
                  {suggestion.grammarNote}
                </p>
              )}

              {/* Quiet secondary actions: Ask AI on demand & Save to Custom Dictionary */}
              {!aiLoading && (suggestion.needsAiFallback || canSaveToCustom) && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {suggestion.needsAiFallback && onTriggerAiFallback && (
                    <button
                      type="button"
                      onClick={onTriggerAiFallback}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-600 hover:text-orange-700 underline underline-offset-4 cursor-pointer"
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
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-800 hover:text-sky-950 disabled:text-slate-500 cursor-pointer"
                    >
                      {savedCustom ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-orange-500" aria-hidden="true" />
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

            {/* Action Buttons anchored cleanly on the right on desktop */}
            <div className="flex sm:flex-col items-stretch gap-2 shrink-0 sm:w-44">
              {suggestion.showCopyButton && (
                <button
                  type="button"
                  onClick={handleCopy}
                  disabled={aiLoading || !suggestion.primaryAnswer}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 active:bg-sky-900 disabled:bg-sky-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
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
                disabled={aiLoading || !suggestion.primaryAnswer}
                className={`${
                  suggestion.showCopyButton
                    ? 'flex-1 sm:flex-none px-3.5 py-2 bg-white hover:bg-sky-50 text-sky-900 border border-sky-200'
                    : 'flex-1 sm:flex-none px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white'
                } inline-flex items-center justify-center gap-1.5 text-sm font-semibold disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700`}
              >
                <CornerDownLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {suggestion.showCopyButton ? 'Tempel ke Input' : 'Terapkan ke Lesson'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
