import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Plus,
  Search,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  BILINGUAL_LEXICON,
  LexiconCategory,
  LexiconEntry,
} from '../core/bilingualData';
import { validateCustomEntry } from '../core/customDictionary';
import {
  DislikedAnswersMap,
  FeedbackRecord,
  buildFeedbackAnalysisReport,
} from '../core/feedbackStore';
import { runReplayBenchmark } from '../core/replayBenchmark';
import { copyTextToClipboard } from './AutoSuggestPopup';
import { CloudSyncPanel } from './CloudSyncPanel';

interface DictionaryViewProps {
  customEntries: LexiconEntry[];
  learnedEntries: LexiconEntry[];
  feedbackLogs: FeedbackRecord[];
  dislikedAnswers: DislikedAnswersMap;
  onAddCustomEntry: (en: string, it: string, note?: string) => void;
  onRemoveCustomEntry: (id: string) => void;
  onRemoveLearnedEntry: (id: string) => void;
  onClearLearnedEntries: () => void;
  onExportCompactFeedbackReport?: () => void;
  onExportFeedbackReport: () => void;
  onCopyFeedbackReport: () => void;
  onClearFeedbackLogs: () => void;
  onExportBackup: () => void;
  onImportBackupFile: (file: File) => void;
  onCopied: (text: string) => void;
}

const CATEGORIES: Array<'Semua' | LexiconCategory> = [
  'Semua',
  'Kustom',
  'Auto-Learn',
  'Salam',
  'Makanan',
  'Sehari-hari',
  'Keluarga',
  'Perjalanan',
  'Waktu & Kerja',
  'Kata Kerja',
  'Tata Bahasa',
];

export function DictionaryView({
  customEntries,
  learnedEntries,
  feedbackLogs,
  dislikedAnswers,
  onAddCustomEntry,
  onRemoveCustomEntry,
  onRemoveLearnedEntry,
  onClearLearnedEntries,
  onExportCompactFeedbackReport,
  onExportFeedbackReport,
  onCopyFeedbackReport,
  onClearFeedbackLogs,
  onExportBackup,
  onImportBackupFile,
  onCopied,
}: DictionaryViewProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'Semua' | LexiconCategory>('Semua');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [previewScreenshot, setPreviewScreenshot] = useState<FeedbackRecord | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const feedbackReport = useMemo(
    () => buildFeedbackAnalysisReport(feedbackLogs, dislikedAnswers),
    [feedbackLogs, dislikedAnswers]
  );

  const replaySummary = useMemo(() => runReplayBenchmark(), []);

  // Add Custom Entry form state
  const [enInput, setEnInput] = useState('');
  const [itInput, setItInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const allEntries = useMemo(
    () => [...customEntries, ...learnedEntries, ...BILINGUAL_LEXICON],
    [customEntries, learnedEntries]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allEntries.filter((item) => {
      if (category !== 'Semua' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.en.toLowerCase().includes(q) ||
        item.it.toLowerCase().includes(q) ||
        item.grammarNote.toLowerCase().includes(q)
      );
    });
  }, [allEntries, query, category]);

  const handleCopy = async (id: string, text: string) => {
    await copyTextToClipboard(text);
    setCopiedKey(id);
    onCopied(text);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleSpeak = (text: string, lang: 'en-US' | 'it-IT') => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang;
        window.speechSynthesis.speak(u);
      } catch {
        // Ignore if unavailable
      }
    }
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = validateCustomEntry({
      en: enInput,
      it: itInput,
      grammarNote: noteInput,
    });
    if (!check.valid) {
      setFormError(check.error ?? 'Isi kedua kolom bahasa terlebih dahulu.');
      return;
    }
    onAddCustomEntry(enInput, itInput, noteInput);
    setEnInput('');
    setItInput('');
    setNoteInput('');
    setFormError(null);
  };

  const handleImportChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportBackupFile(file);
    }
    e.target.value = '';
  };

  return (
    <section aria-label="Kamus dan Frasa EN-IT" className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Kamus Frasa, Kustom & Auto-Learn EN ↔ IT
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Urutan pencocokan: Kamus Kustom → Auto-Learn (hasil Fallback AI tersimpan offline) → Kamus Bawaan. Ekspor data Anda ke JSON agar tetap aman saat ekstensi dipasang ulang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Ekspor JSON</span>
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Impor JSON</span>
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportChange}
            className="sr-only"
            aria-label="Impor berkas cadangan JSON"
          />
          <p className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap ml-1">
            {filtered.length} dari {allEntries.length} · {customEntries.length} kustom · {learnedEntries.length} auto-learn
          </p>
        </div>
      </div>

      {/* Cloud Sync & Private Token Manager */}
      <CloudSyncPanel onCopied={onCopied} />

      {/* Feedback Analytics & Export Panel */}
      <div
        id="feedback-analytics-panel"
        aria-label="Laporan Umpan Balik Like dan Dislike"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="w-4 h-4 text-sky-700 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">
                Laporan Umpan Balik, Decision Trace & Replay Benchmark
              </h2>
              <span
                data-testid="replay-benchmark-badge"
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                  replaySummary.failed === 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Benchmark Regresi Nyata: {replaySummary.passed}/{replaySummary.total} lulus ({replaySummary.accuracyPercent}%)
                </span>
              </span>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Setiap Like, Dislike, status AI, dan solusi resmi Duolingo yang tertangkap otomatis disimpan terstruktur. Gunakan{' '}
              <strong className="font-semibold text-slate-800">Ekspor Ringkas (Cepat)</strong>{' '}
              tanpa base64 gambar untuk mengirim laporan analisis ringan ke chat, atau ekspor lengkap beserta screenshot.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onExportCompactFeedbackReport && (
              <button
                type="button"
                data-testid="export-compact-report-btn"
                onClick={onExportCompactFeedbackReport}
                disabled={feedbackLogs.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Ekspor Ringkas (Cepat)</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExportFeedbackReport}
              disabled={feedbackLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Ekspor Lengkap (+Screenshot)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onCopyFeedbackReport();
                setCopiedReport(true);
                window.setTimeout(() => setCopiedReport(false), 1800);
              }}
              disabled={feedbackLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedReport ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>JSON Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Salin JSON Ringkas</span>
                </>
              )}
            </button>
            {feedbackLogs.length > 0 && (
              <button
                type="button"
                onClick={onClearFeedbackLogs}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Bersihkan</span>
              </button>
            )}
          </div>
        </div>

        {/* KPI Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 bg-emerald-50/60 border border-emerald-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-800">
              <ThumbsUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Total Like</span>
            </div>
            <p
              data-testid="stat-likes"
              className="text-xl font-bold font-mono tabular-nums text-emerald-900 mt-1"
            >
              {feedbackReport.summary.totalLikes}
            </p>
          </div>

          <div className="p-3 bg-rose-50/60 border border-rose-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-rose-800">
              <ThumbsDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Total Dislike</span>
            </div>
            <p
              data-testid="stat-dislikes"
              className="text-xl font-bold font-mono tabular-nums text-rose-900 mt-1"
            >
              {feedbackReport.summary.totalDislikes}
            </p>
          </div>

          <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Menyerah 3×</span>
            </div>
            <p
              data-testid="stat-gaveups"
              className="text-xl font-bold font-mono tabular-nums text-amber-900 mt-1"
            >
              {feedbackReport.summary.totalGaveUp}
            </p>
          </div>

          <div className="p-3 bg-sky-50/70 border border-sky-200/80 rounded-lg">
            <div className="text-xs font-medium text-sky-800">Tingkat Akurasi</div>
            <p
              data-testid="stat-accuracy"
              className="text-xl font-bold font-mono tabular-nums text-sky-900 mt-1"
            >
              {feedbackReport.summary.likeRatePercent === null
                ? '—'
                : `${feedbackReport.summary.likeRatePercent}%`}
            </p>
          </div>

          <div className="p-3 bg-emerald-50/70 border border-emerald-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-800">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Solusi Resmi</span>
            </div>
            <p
              data-testid="stat-official"
              className="text-xl font-bold font-mono tabular-nums text-emerald-900 mt-1"
            >
              {feedbackReport.summary.totalOfficialCaptured}
            </p>
          </div>

          <div className="p-3 bg-cyan-50/70 border border-cyan-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-cyan-800">
              <Cpu className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Server AI</span>
            </div>
            <p
              data-testid="stat-aihits"
              className="text-xl font-bold font-mono tabular-nums text-cyan-900 mt-1"
            >
              {feedbackReport.summary.totalAiServerHits}
            </p>
          </div>

          <div className="p-3 bg-teal-50/70 border border-teal-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-teal-800">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Koreksi Benar</span>
            </div>
            <p
              data-testid="stat-corrections"
              className="text-xl font-bold font-mono tabular-nums text-teal-900 mt-1"
            >
              {feedbackReport.summary.totalWithCorrection}
            </p>
          </div>

          <div className="p-3 bg-violet-50/70 border border-violet-200/80 rounded-lg">
            <div className="text-xs font-medium text-violet-800">Belajar Pasif</div>
            <p
              data-testid="stat-passive"
              className="text-xl font-bold font-mono tabular-nums text-violet-900 mt-1"
            >
              {feedbackReport.summary.totalPassiveCaptures}
            </p>
          </div>

          <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-lg">
            <div className="flex items-center gap-1.5 text-xs font-medium text-indigo-800">
              <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Screenshot</span>
            </div>
            <p
              data-testid="stat-screenshots"
              className="text-xl font-bold font-mono tabular-nums text-indigo-900 mt-1"
            >
              {feedbackReport.summary.totalWithScreenshot}
            </p>
          </div>
        </div>

        {/* Breakdown by Challenge Type */}
        {feedbackReport.summary.byChallengeType.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-semibold text-slate-500">Per jenis soal:</span>
            {feedbackReport.summary.byChallengeType.map((row) => (
              <span
                key={row.challengeType}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700"
              >
                <span className="font-mono font-semibold text-slate-900">
                  {row.challengeType}
                </span>
                <span className="text-emerald-700 font-mono">+{row.likes}</span>
                <span className="text-rose-700 font-mono">-{row.dislikes}</span>
                {row.gaveUps > 0 && (
                  <span className="text-amber-700 font-semibold">
                    ({row.gaveUps}× menyerah)
                  </span>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Decision Trace Breakdowns: Failure Categories & AI Status */}
        {(feedbackReport.summary.byFailureCategory.length > 0 ||
          feedbackReport.summary.byAiStatus.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-0.5">
            {feedbackReport.summary.byFailureCategory.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-500">Akar masalah:</span>
                {feedbackReport.summary.byFailureCategory.map((row) => (
                  <span
                    key={row.category}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-rose-50 border border-rose-200 rounded text-[11px] font-mono text-rose-800"
                  >
                    <span>{row.category}</span>
                    <span className="font-bold">×{row.count}</span>
                  </span>
                ))}
              </div>
            )}
            {feedbackReport.summary.byAiStatus.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-500">Status AI:</span>
                {feedbackReport.summary.byAiStatus.map((row) => (
                  <span
                    key={row.status}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px] font-mono text-slate-700"
                  >
                    <span>{row.status}</span>
                    <span className="font-bold">×{row.count}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Breakdown by Extension Version */}
        {feedbackReport.summary.byExtensionVersion.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-xs font-semibold text-slate-500">Per versi ekstensi:</span>
            {feedbackReport.summary.byExtensionVersion.map((row) => (
              <span
                key={row.version}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-sky-50/80 border border-sky-200/80 rounded-md text-xs text-slate-700"
              >
                <span className="font-mono font-semibold text-sky-900">
                  v{row.version}
                </span>
                <span className="text-emerald-700 font-mono">+{row.likes}</span>
                <span className="text-rose-700 font-mono">-{row.dislikes}</span>
                {row.passiveCaptures > 0 && (
                  <span className="text-violet-700 font-medium">
                    · {row.passiveCaptures} pasif
                  </span>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Recent Feedback Logs */}
        {feedbackLogs.length === 0 ? (
          <div className="px-4 py-4 bg-slate-50 border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
            Belum ada catatan umpan balik. Klik tombol <span className="font-semibold text-slate-700">Like</span> atau{' '}
            <span className="font-semibold text-slate-700">Dislike</span> di popup saran jawaban, atau klik <span className="font-semibold text-slate-700">Periksa</span> pada Simulator untuk mulai merekam data evaluasi & solusi resmi Duolingo.
          </div>
        ) : (
          <div className="border-t border-slate-100 pt-3 space-y-2 max-h-72 overflow-y-auto">
            {feedbackLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="px-3 py-2.5 bg-slate-50 border border-slate-200/80 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold text-[10px] uppercase tracking-wide ${
                        log.gaveUp
                          ? 'bg-amber-100 text-amber-900'
                          : log.vote === 'like'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {log.gaveUp
                        ? 'Menyerah 3×'
                        : log.passiveOutcome === 'eval_mismatch'
                        ? 'Pasif · Salah'
                        : log.passiveOutcome === 'eval_missed'
                        ? 'Pasif · Belajar'
                        : log.passiveOutcome === 'eval_match'
                        ? 'Pasif · Cocok'
                        : log.vote === 'like'
                        ? 'Like'
                        : `Dislike #${log.attemptNumber}`}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-100/80 text-sky-900 font-mono text-[10px] font-semibold">
                      v{log.extensionVersion || 'unknown'}
                    </span>
                    {log.captureMode === 'passive_collapsed' && (
                      <span className="px-1.5 py-0.5 rounded bg-violet-100/80 text-violet-800 font-medium text-[10px]">
                        Terlipat
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-slate-500">
                      {log.challengeType} · {log.resolvedDirection}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-slate-500 truncate">{log.source}</span>
                    {log.aiStatus && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700 font-mono text-[10px]">
                        AI: {log.aiStatus}
                      </span>
                    )}
                    {log.failureCategory && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-100/80 text-rose-800 font-mono text-[10px]">
                        {log.failureCategory}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-800 truncate">
                    <span className="font-medium">{log.promptText || '(tanpa prompt)'}</span>
                    <span className="text-slate-400 mx-1.5">→</span>
                    <span className="font-semibold text-sky-900">
                      {log.suggestedAnswer || '(belum ada usulan lokal)'}
                    </span>
                  </p>
                  {log.duolingoOfficialAnswer && (
                    <p
                      data-testid="log-official-answer"
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 font-medium max-w-full mr-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-700 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Solusi resmi Duolingo: <strong>{log.duolingoOfficialAnswer}</strong>
                      </span>
                    </p>
                  )}
                  {log.userCorrectAnswer && (
                    <p
                      data-testid="log-user-correction"
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-medium max-w-full"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Koreksi benar: <strong>{log.userCorrectAnswer}</strong>
                      </span>
                    </p>
                  )}
                  {log.domSnapshot?.challengeTestAttr && (
                    <p className="font-mono text-[11px] text-slate-500 truncate">
                      DOM: {log.domSnapshot.challengeTestAttr}
                      {log.domSnapshot.headerText ? ` · "${log.domSnapshot.headerText}"` : ''}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {log.screenshotDataUrl && (
                    <button
                      type="button"
                      data-testid="view-screenshot-btn"
                      onClick={() => setPreviewScreenshot(log)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Lihat Screenshot</span>
                    </button>
                  )}
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {new Date(log.timestamp).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Custom Entry Panel */}
      <form
        onSubmit={handleAddSubmit}
        aria-label="Formulir tambah entri kamus kustom"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">
            Tambah ke Kamus Kustom
          </h2>
          <span className="text-xs text-slate-500">
            Tersimpan otomatis di browser Anda
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4">
            <label htmlFor="dict-add-en" className="block text-xs font-medium text-slate-600 mb-1">
              Bahasa Inggris
            </label>
            <input
              id="dict-add-en"
              type="text"
              value={enInput}
              onChange={(e) => {
                setEnInput(e.target.value);
                setFormError(null);
              }}
              placeholder="Contoh: Good night, sleep well"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-600"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="dict-add-it" className="block text-xs font-medium text-slate-600 mb-1">
              Bahasa Italia
            </label>
            <input
              id="dict-add-it"
              type="text"
              value={itInput}
              onChange={(e) => {
                setItInput(e.target.value);
                setFormError(null);
              }}
              placeholder="Contoh: Buonanotte, dormi bene"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-600"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="dict-add-note" className="block text-xs font-medium text-slate-600 mb-1">
              Catatan Tata Bahasa (opsional)
            </label>
            <div className="flex gap-2">
              <input
                id="dict-add-note"
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Catatan singkat…"
                className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-600"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Simpan</span>
              </button>
            </div>
          </div>
        </div>

        {formError && (
          <p role="alert" className="text-xs font-medium text-rose-600">
            {formError}
          </p>
        )}
      </form>

      {/* Filter & Search Bar + Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="dict-search" className="sr-only">
              Cari kata atau frasa bahasa Inggris atau Italia
            </label>
            <input
              id="dict-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari frasa Inggris, Italia, atau catatan tata bahasa…"
              className="w-full pl-10 pr-4 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
            />
          </div>

          <div
            role="group"
            aria-label="Filter kategori kamus"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto"
          >
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                aria-pressed={category === cat}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  category === cat
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat === 'Kustom'
                  ? `Kustom (${customEntries.length})`
                  : cat === 'Auto-Learn'
                  ? `Auto-Learn (${learnedEntries.length})`
                  : cat}
              </button>
            ))}
          </div>
        </div>

        {category === 'Auto-Learn' && learnedEntries.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-sky-50 border border-sky-200/80 rounded-lg text-xs">
            <span className="text-sky-900">
              {learnedEntries.length} frasa dipelajari otomatis dari Fallback AI untuk jawaban instan offline berikutnya.
            </span>
            <button
              type="button"
              onClick={onClearLearnedEntries}
              className="font-semibold text-orange-700 hover:underline whitespace-nowrap cursor-pointer"
            >
              Bersihkan Auto-Learn
            </button>
          </div>
        )}

        {/* Entries Table */}
        {filtered.length === 0 ? (
          <div className="py-12 text-center border-t border-slate-100">
            <p className="text-sm font-semibold text-slate-800">
              {category === 'Kustom' && !query
                ? 'Belum ada entri di Kamus Kustom Anda'
                : category === 'Auto-Learn' && !query
                ? 'Belum ada frasa Auto-Learn tersimpan'
                : `Tidak ada entri yang cocok dengan “${query}”`}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {category === 'Kustom' && !query
                ? 'Tambahkan pasangan frasa Inggris dan Italia lewat formulir di atas.'
                : category === 'Auto-Learn' && !query
                ? 'Aktifkan Auto-Learn Permanen lalu uji kalimat baru lewat Fallback AI agar tersimpan otomatis di sini.'
                : 'Coba kata kunci lain atau ubah kategori ke Semua.'}
            </p>
            {(query || category !== 'Semua') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCategory('Semua');
                }}
                className="mt-4 px-4 py-2 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 rounded-lg transition-colors cursor-pointer"
              >
                Tampilkan Semua Entri
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-3 pr-4">Inggris</th>
                  <th className="py-3 px-4">Italia</th>
                  <th className="py-3 px-4 hidden lg:table-cell">Catatan Tata Bahasa</th>
                  <th className="py-3 pl-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((item) => {
                  const isCopied = copiedKey === item.id;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 pr-4 align-top">
                        <p className="font-medium text-slate-900">{item.en}</p>
                        <p
                          className={`text-xs mt-0.5 ${
                            item.isCustom
                              ? 'font-semibold text-orange-600'
                              : item.isAutoLearned
                              ? 'font-semibold text-sky-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {item.isCustom
                            ? 'Kamus Kustom'
                            : item.isAutoLearned
                            ? 'Auto-Learn'
                            : item.category}
                        </p>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <p className="font-semibold text-sky-800">{item.it}</p>
                        {item.alternativesIt && item.alternativesIt.length > 0 && (
                          <p className="text-xs text-slate-500 mt-0.5">
                            Alt: {item.alternativesIt.join(' / ')}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top text-xs text-slate-600 leading-relaxed hidden lg:table-cell max-w-md">
                        {item.grammarNote}
                      </td>
                      <td className="py-3 pl-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSpeak(item.it, 'it-IT')}
                            aria-label={`Dengarkan pelafalan ${item.it}`}
                            className="p-2 text-slate-500 hover:text-sky-800 hover:bg-sky-50 rounded-md transition-colors cursor-pointer"
                          >
                            <Volume2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.id, item.it)}
                            aria-label={`Salin ${item.it}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-sky-100 hover:text-sky-900 rounded-md transition-colors cursor-pointer"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
                                <span>Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Salin</span>
                              </>
                            )}
                          </button>
                          {(item.isCustom || item.isAutoLearned) && (
                            <button
                              type="button"
                              onClick={() =>
                                item.isCustom
                                  ? onRemoveCustomEntry(item.id)
                                  : onRemoveLearnedEntry(item.id)
                              }
                              aria-label={`Hapus entri ${item.en}`}
                              className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {/* Screenshot Preview Modal */}
      {previewScreenshot && previewScreenshot.screenshotDataUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau screenshot situasi soal"
          data-testid="screenshot-preview-modal"
          onClick={() => setPreviewScreenshot(null)}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl shadow-2xl max-w-3xl w-full overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  Screenshot Situasi Soal · {previewScreenshot.challengeType} ({previewScreenshot.resolvedDirection})
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {previewScreenshot.promptText}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewScreenshot.screenshotDataUrl}
                  download={`juniors-hints-dislike-${previewScreenshot.id}.jpg`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Unduh JPG</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewScreenshot(null)}
                  aria-label="Tutup pratinjau screenshot"
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="p-4 bg-slate-900/5 space-y-3">
              <img
                src={previewScreenshot.screenshotDataUrl}
                alt={`Screenshot soal ${previewScreenshot.promptText}`}
                className="w-full h-auto max-h-[62vh] object-contain rounded-lg border border-slate-200 bg-slate-950"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <div className="space-y-0.5 min-w-0">
                  <p className="truncate">
                    Saran ditolak:{' '}
                    <span className="font-semibold text-rose-700">
                      {previewScreenshot.suggestedAnswer || '(kosong)'}
                    </span>
                  </p>
                  {previewScreenshot.userCorrectAnswer && (
                    <p className="truncate">
                      Koreksi benar:{' '}
                      <span className="font-semibold text-emerald-700">
                        {previewScreenshot.userCorrectAnswer}
                      </span>
                    </p>
                  )}
                </div>
                {previewScreenshot.screenshotMeta && (
                  <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {previewScreenshot.screenshotMeta.width}×{previewScreenshot.screenshotMeta.height} ·{' '}
                    {previewScreenshot.screenshotMeta.sizeKB} KB
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
