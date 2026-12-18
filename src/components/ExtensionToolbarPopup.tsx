import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Upload,
} from 'lucide-react';
import {
  DirectionMode,
  LessonChallenge,
  LexiconEntry,
} from '../core/bilingualData';
import { detectCourseDirection } from '../core/languageDetector';
import {
  fetchAiFallbackSuggestion,
  solveCustomPrompt,
  SolverSuggestion,
} from '../core/solverEngine';
import { validateCustomEntry } from '../core/customDictionary';
import {
  POPUP_POSITION_OPTIONS,
  PopupPositionMode,
  THEME_MODE_OPTIONS,
  ThemeMode,
  sanitizePopupPosition,
} from '../core/popupLayout';
import { copyTextToClipboard } from './AutoSuggestPopup';

export interface ExtensionSettings {
  autoSuggest: boolean;
  showGrammar: boolean;
  compactMode: boolean;
  aiFallback: boolean;
  autoLearn: boolean;
  direction: DirectionMode;
  popupPosition: PopupPositionMode;
  popupWidth?: number | null;
  popupHeight?: number | null;
  themeMode: ThemeMode;
  captureScreenshotOnDislike: boolean;
}

interface ExtensionToolbarPopupProps {
  settings: ExtensionSettings;
  activeChallenge: LessonChallenge;
  customEntries: LexiconEntry[];
  learnedEntries: LexiconEntry[];
  onUpdateSettings: (patch: Partial<ExtensionSettings>) => void;
  onAddCustomEntry: (en: string, it: string, note?: string) => void;
  onAutoLearnEntry: (en: string, it: string, note?: string) => void;
  onClearLearnedEntries: () => void;
  onExportBackup: () => void;
  onImportBackupFile: (file: File) => void;
  onOpenSettingsPage: () => void;
  onCopied: (text: string) => void;
}

export function ExtensionToolbarPopup({
  settings,
  activeChallenge,
  customEntries,
  learnedEntries,
  onUpdateSettings,
  onAddCustomEntry,
  onAutoLearnEntry,
  onClearLearnedEntries,
  onExportBackup,
  onImportBackupFile,
  onOpenSettingsPage,
  onCopied,
}: ExtensionToolbarPopupProps) {
  const [customQuery, setCustomQuery] = useState('');
  const [customCopied, setCustomCopied] = useState(false);
  const [aiQueryResult, setAiQueryResult] = useState<SolverSuggestion | null>(
    null
  );
  const [aiQueryLoading, setAiQueryLoading] = useState(false);
  const [aiQueryError, setAiQueryError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Quick Add Custom Dictionary form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newEn, setNewEn] = useState('');
  const [newIt, setNewIt] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const detectedQuery = detectCourseDirection({
    prompt: customQuery,
    customEntries,
    learnedEntries,
    fallbackDirection: activeChallenge.direction,
  });
  const effectiveQueryDirection =
    settings.direction === 'auto'
      ? detectedQuery.direction
      : settings.direction;

  const localQuerySuggestion = solveCustomPrompt(
    customQuery,
    effectiveQueryDirection,
    customEntries,
    learnedEntries
  );
  const activeQuerySuggestion = aiQueryResult ?? localQuerySuggestion;

  const handleCopyCustom = async () => {
    if (!activeQuerySuggestion) return;
    await copyTextToClipboard(activeQuerySuggestion.primaryAnswer);
    setCustomCopied(true);
    onCopied(activeQuerySuggestion.primaryAnswer);
    window.setTimeout(() => setCustomCopied(false), 1800);
  };

  const handleAiQuickSolve = async () => {
    const trimmed = customQuery.trim();
    if (!trimmed) return;
    setAiQueryLoading(true);
    setAiQueryError(null);
    try {
      const result = await fetchAiFallbackSuggestion({
        id: 'quick-ai',
        direction: effectiveQueryDirection,
        type: 'translate_text',
        typeLabel: 'Isian Teks',
        instruction: '',
        prompt: trimmed,
        promptLang: effectiveQueryDirection === 'en-it' ? 'en' : 'it',
        targetLang: effectiveQueryDirection === 'en-it' ? 'it' : 'en',
        isTextInput: true,
        unitLabel: 'Uji Cepat',
      });
      setAiQueryResult(result);
      if (settings.autoLearn && result.primaryAnswer.trim()) {
        const en =
          effectiveQueryDirection === 'en-it' ? trimmed : result.primaryAnswer;
        const it =
          effectiveQueryDirection === 'en-it' ? result.primaryAnswer : trimmed;
        onAutoLearnEntry(en, it, result.grammarNote);
      }
    } catch (err) {
      setAiQueryError(
        err instanceof Error ? err.message : 'Gagal menghubungi Fallback AI.'
      );
    } finally {
      setAiQueryLoading(false);
    }
  };

  const handleImportChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportBackupFile(file);
    }
    e.target.value = '';
  };

  const handleQuickAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = validateCustomEntry({ en: newEn, it: newIt });
    if (!check.valid) {
      setAddError(check.error ?? 'Isi kedua kolom bahasa.');
      return;
    }
    onAddCustomEntry(newEn, newIt);
    setNewEn('');
    setNewIt('');
    setAddError(null);
    setShowAddForm(false);
  };

  const isDark = settings.themeMode === 'dark';

  return (
    <section
      id="extension-settings-panel"
      data-theme={isDark ? 'dark' : 'light'}
      aria-label="Popup Toolbar Ekstensi Chrome dan Brave"
      className={`border rounded-xl overflow-hidden scroll-mt-24 transition-colors ${
        isDark
          ? 'bg-[#1a2830] border-[#2f4858] text-slate-100'
          : 'bg-white border-slate-200 text-slate-900'
      }`}
    >
      {/* Simulated Chrome/Brave Extension Popup Titlebar */}
      <div
        className={`px-5 py-3.5 border-b ${
          isDark
            ? 'border-[#2f4858] bg-[#131f24]'
            : 'border-sky-200/70 bg-sky-50/75'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <h2
            className={`text-base font-bold ${
              isDark ? 'text-sky-400' : 'text-sky-800'
            }`}
          >
            Junior<span className="text-orange-500">'</span>s Hints
          </h2>
          <button
            type="button"
            onClick={onOpenSettingsPage}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              isDark
                ? 'text-sky-300 bg-[#20333e] border border-[#365364] hover:bg-[#29414f]'
                : 'text-sky-800 bg-sky-100/80 hover:bg-sky-200/80'
            }`}
          >
            <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Pengaturan</span>
          </button>
        </div>
        <p
          className={`text-xs mt-0.5 ${
            isDark ? 'text-slate-400' : 'text-slate-600'
          }`}
        >
          <span
            className={`font-semibold ${
              isDark ? 'text-orange-400' : 'text-orange-600'
            }`}
          >
            Don't tell Duo
          </span>{' '}
          · Chrome & Brave · Sinkron dengan popup lesson.
        </p>
      </div>

      <div className="p-5 space-y-4">
        {/* Course Direction Segmented Control */}
        <div>
          <p
            className={`text-xs font-semibold mb-2 ${
              isDark ? 'text-slate-200' : 'text-slate-700'
            }`}
          >
            Arah Kursus Duolingo
          </p>
          <div
            role="group"
            aria-label="Pilih arah kursus bahasa"
            className={`grid grid-cols-3 gap-1 p-1 border rounded-lg ${
              isDark
                ? 'bg-[#132028] border-[#274a5f]'
                : 'bg-sky-50 border-sky-100'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                onUpdateSettings({ direction: 'auto' });
                setAiQueryResult(null);
                setAiQueryError(null);
              }}
              aria-pressed={settings.direction === 'auto'}
              className={`px-2 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                settings.direction === 'auto'
                  ? isDark
                    ? 'bg-[#223540] text-sky-300 shadow-xs'
                    : 'bg-white text-sky-800 shadow-xs'
                  : isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-600 hover:text-sky-800'
              }`}
            >
              Otomatis
            </button>
            <button
              type="button"
              onClick={() => {
                onUpdateSettings({ direction: 'en-it' });
                setAiQueryResult(null);
                setAiQueryError(null);
              }}
              aria-pressed={settings.direction === 'en-it'}
              className={`px-2 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                settings.direction === 'en-it'
                  ? isDark
                    ? 'bg-[#223540] text-sky-300 shadow-xs'
                    : 'bg-white text-sky-800 shadow-xs'
                  : isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-600 hover:text-sky-800'
              }`}
            >
              EN → IT
            </button>
            <button
              type="button"
              onClick={() => {
                onUpdateSettings({ direction: 'it-en' });
                setAiQueryResult(null);
                setAiQueryError(null);
              }}
              aria-pressed={settings.direction === 'it-en'}
              className={`px-2 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                settings.direction === 'it-en'
                  ? isDark
                    ? 'bg-[#223540] text-sky-300 shadow-xs'
                    : 'bg-white text-sky-800 shadow-xs'
                  : isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-600 hover:text-sky-800'
              }`}
            >
              IT → EN
            </button>
          </div>
          {settings.direction === 'auto' && (
            <p
              className={`text-[11px] mt-1.5 leading-snug ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              Mendeteksi arah EN ↔ IT otomatis tiap soal Duolingo berpindah bahasa.
            </p>
          )}
        </div>

        {/* Popup Position & Theme Mode Controls */}
        <div
          className={`space-y-3 pt-2.5 border-t ${
            isDark ? 'border-[#293e4a]' : 'border-slate-100'
          }`}
        >
          <div>
            <label
              htmlFor="sim-popup-position"
              className={`block text-xs font-semibold mb-1.5 ${
                isDark ? 'text-slate-200' : 'text-slate-700'
              }`}
            >
              Posisi Popup Hints
            </label>
            <select
              id="sim-popup-position"
              value={settings.popupPosition === 'custom' ? 'bottom-right' : settings.popupPosition}
              onChange={(e) =>
                onUpdateSettings({
                  popupPosition: sanitizePopupPosition(e.target.value, 'near-challenge'),
                })
              }
              className={`w-full px-3 py-2 text-xs font-medium border rounded-lg focus:outline-none focus:ring-2 cursor-pointer ${
                isDark
                  ? 'bg-[#132028] border-[#365364] text-slate-100 focus:border-sky-400 focus:ring-sky-400/20'
                  : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-sky-600 focus:ring-sky-600/15'
              }`}
            >
              {POPUP_POSITION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p
              className={`text-[11px] mt-1 leading-snug ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              Di ekstensi Chrome/Brave, header popup juga bisa diseret bebas ke posisi mana pun.
            </p>
          </div>

          <div>
            <p
              className={`text-xs font-semibold mb-1.5 ${
                isDark ? 'text-slate-200' : 'text-slate-700'
              }`}
            >
              Tema Popup Hints
            </p>
            <div
              role="group"
              aria-label="Pilih tema popup hints"
              className={`grid grid-cols-3 gap-1 p-1 border rounded-lg ${
                isDark
                  ? 'bg-[#132028] border-[#274a5f]'
                  : 'bg-sky-50 border-sky-100'
              }`}
            >
              {THEME_MODE_OPTIONS.map((opt) => {
                const isSelected = settings.themeMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdateSettings({ themeMode: opt.value })}
                    aria-pressed={isSelected}
                    className={`px-2 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? isDark
                          ? 'bg-[#223540] text-sky-300 shadow-xs'
                          : 'bg-white text-sky-800 shadow-xs'
                        : isDark
                        ? 'text-slate-400 hover:text-slate-200'
                        : 'text-slate-600 hover:text-sky-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Functional Extension Toggles */}
        <div
          className={`space-y-2.5 pt-2 border-t ${
            isDark ? 'border-[#293e4a]' : 'border-slate-100'
          }`}
        >
          <label className="flex items-center justify-between gap-3 cursor-pointer py-0.5">
            <div>
              <span
                className={`block text-sm font-medium ${
                  isDark ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                Saran Otomatis
              </span>
              <span
                className={`block text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Muncul otomatis saat soal Duolingo terdeteksi
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.autoSuggest}
              onChange={(e) =>
                onUpdateSettings({ autoSuggest: e.target.checked })
              }
              className={`w-5 h-5 rounded cursor-pointer shrink-0 ${
                isDark ? 'accent-sky-400' : 'accent-sky-700'
              }`}
            />
          </label>

          <label className="flex items-center justify-between gap-3 cursor-pointer py-0.5">
            <div>
              <span
                className={`block text-sm font-medium ${
                  isDark ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                Mode Fallback AI
              </span>
              <span
                className={`block text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Otomatis gunakan AI saat kalimat belum ada di kamus lokal
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.aiFallback}
              onChange={(e) =>
                onUpdateSettings({ aiFallback: e.target.checked })
              }
              className={`w-5 h-5 rounded cursor-pointer shrink-0 ${
                isDark ? 'accent-sky-400' : 'accent-sky-700'
              }`}
            />
          </label>

          <label className="flex items-center justify-between gap-3 cursor-pointer py-0.5">
            <div>
              <span
                className={`block text-sm font-medium ${
                  isDark ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                Auto-Learn Permanen
              </span>
              <span
                className={`block text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Simpan hasil Fallback AI ke kamus offline agar tidak perlu panggil ulang
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.autoLearn}
              onChange={(e) =>
                onUpdateSettings({ autoLearn: e.target.checked })
              }
              className={`w-5 h-5 rounded cursor-pointer shrink-0 ${
                isDark ? 'accent-sky-400' : 'accent-sky-700'
              }`}
            />
          </label>

          <label className="flex items-center justify-between gap-3 cursor-pointer py-0.5">
            <div>
              <span
                className={`block text-sm font-medium ${
                  isDark ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                Catatan Tata Bahasa
              </span>
              <span
                className={`block text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Penjelasan singkat gender, artikel, & konjugasi
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.showGrammar}
              onChange={(e) =>
                onUpdateSettings({ showGrammar: e.target.checked })
              }
              className={`w-5 h-5 rounded cursor-pointer shrink-0 ${
                isDark ? 'accent-sky-400' : 'accent-sky-700'
              }`}
            />
          </label>

          <label className="flex items-center justify-between gap-3 cursor-pointer py-0.5">
            <div>
              <span
                className={`block text-sm font-medium ${
                  isDark ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                Mode Popup Ringkas
              </span>
              <span
                className={`block text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Tampilkan jawaban inti saja tanpa teks tambahan
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.compactMode}
              onChange={(e) =>
                onUpdateSettings({ compactMode: e.target.checked })
              }
              className={`w-5 h-5 rounded cursor-pointer shrink-0 ${
                isDark ? 'accent-sky-400' : 'accent-sky-700'
              }`}
            />
          </label>

          <label className="flex items-center justify-between gap-3 cursor-pointer py-0.5">
            <div>
              <span
                className={`block text-sm font-medium ${
                  isDark ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                Screenshot saat Dislike
              </span>
              <span
                className={`block text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Ambil tangkapan layar situasi soal otomatis saat klik Dislike (maks. 15 terbaru)
              </span>
            </div>
            <input
              type="checkbox"
              checked={settings.captureScreenshotOnDislike}
              onChange={(e) =>
                onUpdateSettings({
                  captureScreenshotOnDislike: e.target.checked,
                })
              }
              className={`w-5 h-5 rounded cursor-pointer shrink-0 ${
                isDark ? 'accent-sky-400' : 'accent-sky-700'
              }`}
            />
          </label>
        </div>

        {/* Custom Dictionary Quick Add inside Popup */}
        <div
          className={`pt-3 border-t space-y-2.5 ${
            isDark ? 'border-[#293e4a]' : 'border-slate-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p
                className={`text-xs font-semibold ${
                  isDark ? 'text-slate-200' : 'text-slate-700'
                }`}
              >
                Kamus Kustom Pengguna
              </p>
              <p
                className={`text-xs font-mono tabular-nums ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {customEntries.length} entri tersimpan lokal
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setAddError(null);
              }}
              aria-expanded={showAddForm}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                isDark
                  ? 'text-orange-300 bg-[#332012] hover:bg-[#432815] border-orange-800'
                  : 'text-orange-700 bg-orange-50 hover:bg-orange-100 border-orange-200/80'
              }`}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showAddForm ? 'Tutup' : 'Tambah Kata'}</span>
            </button>
          </div>

          {showAddForm && (
            <form onSubmit={handleQuickAddSubmit} className="space-y-2 pt-1">
              <div>
                <label htmlFor="popup-custom-en" className="sr-only">
                  Frasa bahasa Inggris
                </label>
                <input
                  id="popup-custom-en"
                  type="text"
                  value={newEn}
                  onChange={(e) => {
                    setNewEn(e.target.value);
                    setAddError(null);
                  }}
                  placeholder="Inggris (mis. Good night)"
                  className={`w-full px-3 py-2 text-xs border rounded-lg focus:outline-none ${
                    isDark
                      ? 'bg-[#132028] border-[#365364] text-slate-100 placeholder:text-slate-500 focus:border-sky-400'
                      : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-sky-600'
                  }`}
                />
              </div>
              <div>
                <label htmlFor="popup-custom-it" className="sr-only">
                  Frasa bahasa Italia
                </label>
                <input
                  id="popup-custom-it"
                  type="text"
                  value={newIt}
                  onChange={(e) => {
                    setNewIt(e.target.value);
                    setAddError(null);
                  }}
                  placeholder="Italia (mis. Buonanotte)"
                  className={`w-full px-3 py-2 text-xs border rounded-lg focus:outline-none ${
                    isDark
                      ? 'bg-[#132028] border-[#365364] text-slate-100 placeholder:text-slate-500 focus:border-sky-400'
                      : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-sky-600'
                  }`}
                />
              </div>
              {addError && (
                <p
                  role="alert"
                  className={`text-xs ${isDark ? 'text-rose-400' : 'text-rose-600'}`}
                >
                  {addError}
                </p>
              )}
              <button
                type="submit"
                className={`w-full px-3 py-2 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-sky-600 hover:bg-sky-700'
                    : 'bg-sky-700 hover:bg-sky-800'
                }`}
              >
                Simpan ke Kamus Kustom
              </button>
            </form>
          )}
        </div>

        {/* Backup & Restore (Preferences + Custom + Auto-Learn) */}
        <div
          className={`pt-3 border-t space-y-2.5 ${
            isDark ? 'border-[#293e4a]' : 'border-slate-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p
                className={`text-xs font-semibold ${
                  isDark ? 'text-slate-200' : 'text-slate-700'
                }`}
              >
                Cadangan Data & Auto-Learn
              </p>
              <p
                className={`text-xs font-mono tabular-nums ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {learnedEntries.length} frasa Auto-Learn tersimpan
              </p>
            </div>
            {learnedEntries.length > 0 && (
              <button
                type="button"
                onClick={onClearLearnedEntries}
                className={`text-xs font-semibold hover:underline whitespace-nowrap cursor-pointer ${
                  isDark ? 'text-orange-300' : 'text-orange-700'
                }`}
              >
                Bersihkan
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                isDark
                  ? 'bg-sky-600 hover:bg-sky-700'
                  : 'bg-sky-700 hover:bg-sky-800'
              }`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Ekspor JSON</span>
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                isDark
                  ? 'text-orange-300 bg-[#332012] hover:bg-[#432815] border-orange-800'
                  : 'text-orange-700 bg-orange-50 hover:bg-orange-100 border-orange-200'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Impor JSON</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportChange}
              className="sr-only"
              aria-label="Pilih berkas cadangan JSON Junior's Hints"
            />
          </div>
          <p
            className={`text-[11px] leading-relaxed ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            Simpan file{' '}
            <span
              className={`font-mono ${
                isDark ? 'text-slate-200' : 'text-slate-700'
              }`}
            >
              juniors-hints-backup.json
            </span>{' '}
            ke folder pilihan Anda agar data aman saat uninstall/reinstall.
          </p>
        </div>

        {/* Current Detected Context */}
        <div
          className={`pt-3 border-t ${
            isDark ? 'border-[#293e4a]' : 'border-slate-100'
          }`}
        >
          <p
            className={`text-xs font-semibold mb-0.5 ${
              isDark ? 'text-slate-200' : 'text-slate-700'
            }`}
          >
            Deteksi Halaman Aktif
          </p>
          <p
            className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-600'}`}
          >
            {activeChallenge.typeLabel} ·{' '}
            {activeChallenge.isTextInput
              ? 'Isian teks (tombol salin aktif)'
              : 'Interaktif (pilihan / klik)'}
          </p>
        </div>

        {/* Custom Prompt Quick Solver */}
        <div
          className={`pt-3 border-t space-y-2.5 ${
            isDark ? 'border-[#293e4a]' : 'border-slate-100'
          }`}
        >
          <label
            htmlFor="custom-prompt-input"
            className={`block text-xs font-semibold ${
              isDark ? 'text-slate-200' : 'text-slate-700'
            }`}
          >
            Uji Kalimat Sendiri (
            {settings.direction === 'auto'
              ? 'Otomatis · EN ↔ IT'
              : settings.direction === 'en-it'
              ? 'Inggris → Italia'
              : 'Italia → Inggris'}
            )
          </label>
          <div className="relative">
            <Search
              className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                isDark ? 'text-slate-500' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <input
              id="custom-prompt-input"
              type="text"
              value={customQuery}
              onChange={(e) => {
                setCustomQuery(e.target.value);
                setCustomCopied(false);
                setAiQueryResult(null);
                setAiQueryError(null);
              }}
              placeholder={
                settings.direction === 'auto'
                  ? 'Contoh: Thank you very much atau Il pane è fresco'
                  : settings.direction === 'en-it'
                  ? 'Contoh: Thank you very much'
                  : 'Contoh: Il pane è fresco'
              }
              className={`w-full pl-9 pr-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                isDark
                  ? 'bg-[#132028] border-[#365364] text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:ring-sky-400/20'
                  : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-sky-600 focus:ring-sky-600/15'
              }`}
            />
          </div>

          {activeQuerySuggestion && (
            <div
              className={`p-3 border rounded-lg space-y-2.5 ${
                isDark
                  ? 'bg-[#132028] border-[#274a5f]'
                  : 'bg-sky-50/70 border-sky-200'
              }`}
            >
              <div>
                <p
                  data-testid="custom-solver-meta"
                  className={`text-xs ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {activeQuerySuggestion.sourceLabel}
                  {settings.direction === 'auto'
                    ? ` · Otomatis (${
                        effectiveQueryDirection === 'en-it'
                          ? 'EN → IT'
                          : 'IT → EN'
                      })`
                    : ''}
                </p>
                <p
                  data-testid="custom-solver-answer"
                  className={`text-sm font-semibold mt-0.5 ${
                    isDark ? 'text-slate-50' : 'text-slate-900'
                  }`}
                >
                  {activeQuerySuggestion.primaryAnswer}
                </p>
              </div>

              {aiQueryError && (
                <p
                  role="alert"
                  className={`text-xs flex items-start gap-1.5 ${
                    isDark ? 'text-orange-300' : 'text-orange-800'
                  }`}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{aiQueryError}</span>
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCustom}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-md transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-sky-600 hover:bg-sky-700'
                      : 'bg-sky-700 hover:bg-sky-800'
                  }`}
                >
                  {customCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Salin</span>
                    </>
                  )}
                </button>

                {activeQuerySuggestion.needsAiFallback && (
                  <button
                    type="button"
                    onClick={handleAiQuickSolve}
                    disabled={aiQueryLoading}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'text-orange-300 bg-[#332012] border-orange-800 hover:bg-[#432815]'
                        : 'text-orange-700 bg-orange-50 border-orange-200 hover:bg-orange-100'
                    }`}
                  >
                    {aiQueryLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>Tanya AI</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
