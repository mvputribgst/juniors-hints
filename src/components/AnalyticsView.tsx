import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import {
  DislikedAnswersMap,
  FeedbackRecord,
  buildFeedbackAnalysisReport,
} from '../core/feedbackStore';
import { runReplayBenchmark } from '../core/replayBenchmark';
import { APP_VERSION } from '../core/version';
import { CloudSyncPanel } from './CloudSyncPanel';

interface AnalyticsViewProps {
  feedbackLogs: FeedbackRecord[];
  dislikedAnswers: DislikedAnswersMap;
  onExportCompactFeedbackReport?: () => void;
  onExportFeedbackReport: () => void;
  onCopyFeedbackReport: () => void;
  onClearFeedbackLogs: () => void;
  onBackHome: () => void;
  onCopied: (text: string) => void;
}

export function AnalyticsView({
  feedbackLogs,
  dislikedAnswers,
  onExportCompactFeedbackReport,
  onExportFeedbackReport,
  onCopyFeedbackReport,
  onClearFeedbackLogs,
  onBackHome,
  onCopied,
}: AnalyticsViewProps) {
  const [copiedReport, setCopiedReport] = useState(false);
  const [previewScreenshot, setPreviewScreenshot] = useState<FeedbackRecord | null>(null);

  const feedbackReport = useMemo(
    () => buildFeedbackAnalysisReport(feedbackLogs, dislikedAnswers),
    [feedbackLogs, dislikedAnswers]
  );

  const replaySummary = useMemo(() => runReplayBenchmark(), []);

  return (
    <section aria-label="Halaman Analytics dan Evaluasi Ekstensi" className="space-y-6">
      {/* Page Header with Clean Breadcrumb & Single Return Action */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2 border-b border-slate-200/80">
        <div className="space-y-1.5">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-slate-500">
            <a
              href="/"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onBackHome();
              }}
              className="hover:text-sky-800 transition-colors"
            >
              Beranda
            </a>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-slate-700">Analytics</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-500">v{APP_VERSION}</span>
          </nav>

          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
            Analytics & Cloud Log Sync
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Pantau log sinkronisasi Cloud SQL, kosakata Auto-Learn terverifikasi, Decision Trace, dan benchmark regresi ekstensi secara terpisah dari beranda publik.
          </p>
        </div>

        <a
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onBackHome();
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Kembali ke Beranda</span>
        </a>
      </div>

      {/* Primary Focal Anchor: Cloud SQL Sync & Log Inspector */}
      <CloudSyncPanel onCopied={onCopied} />

      {/* Local Simulator Feedback Analytics & Replay Benchmark */}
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
            </div>
            <p className="text-xs text-slate-500 font-mono tabular-nums" data-testid="replay-benchmark-badge">
              Benchmark Regresi Nyata: {replaySummary.passed}/{replaySummary.total} lulus ({replaySummary.accuracyPercent}%)
            </p>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed pt-0.5">
              Setiap Like, Dislike, status AI, dan solusi resmi Duolingo yang tertangkap otomatis di simulator disimpan terstruktur. Gunakan{' '}
              <strong className="font-semibold text-slate-800">Ekspor Ringkas (Cepat)</strong>{' '}
              tanpa base64 gambar untuk mengirim laporan analisis ringan, atau ekspor lengkap beserta screenshot.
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
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-slate-600">
            <span className="font-semibold text-slate-500">Per jenis soal:</span>
            {feedbackReport.summary.byChallengeType.map((row) => (
              <span key={row.challengeType} className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <span className="font-semibold text-slate-900">{row.challengeType}</span>
                <span className="text-emerald-700">+{row.likes}</span>
                <span className="text-rose-700">-{row.dislikes}</span>
                {row.gaveUps > 0 && (
                  <span className="text-amber-700 font-sans font-medium">({row.gaveUps}× menyerah)</span>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Decision Trace Breakdowns: Failure Categories & AI Status */}
        {(feedbackReport.summary.byFailureCategory.length > 0 ||
          feedbackReport.summary.byAiStatus.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5 text-xs">
            {feedbackReport.summary.byFailureCategory.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-500">Akar masalah:</span>
                {feedbackReport.summary.byFailureCategory.map((row) => (
                  <span key={row.category} className="font-mono tabular-nums text-rose-800">
                    {row.category} <strong className="font-bold">×{row.count}</strong>
                  </span>
                ))}
              </div>
            )}
            {feedbackReport.summary.byAiStatus.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-500">Status AI:</span>
                {feedbackReport.summary.byAiStatus.map((row) => (
                  <span key={row.status} className="font-mono tabular-nums text-slate-700">
                    {row.status} <strong className="font-bold">×{row.count}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Breakdown by Extension Version */}
        {feedbackReport.summary.byExtensionVersion.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs text-slate-600">
            <span className="font-semibold text-slate-500">Per versi ekstensi:</span>
            {feedbackReport.summary.byExtensionVersion.map((row) => (
              <span key={row.version} className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <span className="font-semibold text-sky-900">v{row.version}</span>
                <span className="text-emerald-700">+{row.likes}</span>
                <span className="text-rose-700">-{row.dislikes}</span>
                {row.passiveCaptures > 0 && (
                  <span className="text-violet-700 font-sans font-medium">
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
            Belum ada catatan umpan balik lokal dari simulator. Klik tombol{' '}
            <span className="font-semibold text-slate-700">Like</span> atau{' '}
            <span className="font-semibold text-slate-700">Dislike</span> di popup saran jawaban, atau klik{' '}
            <span className="font-semibold text-slate-700">Periksa</span> pada Simulator untuk mulai merekam data evaluasi & solusi resmi Duolingo.
          </div>
        ) : (
          <div className="border-t border-slate-100 pt-3 space-y-2 max-h-80 overflow-y-auto">
            {feedbackLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="px-3.5 py-2.5 bg-slate-50 border border-slate-200/80 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    <span
                      className={`font-semibold ${
                        log.gaveUp
                          ? 'text-amber-800'
                          : log.vote === 'like'
                          ? 'text-emerald-700'
                          : 'text-rose-700'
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
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-sky-900">
                      v{log.extensionVersion || 'unknown'}
                    </span>
                    {log.captureMode === 'passive_collapsed' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-violet-700 font-medium">Terlipat</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {log.challengeType} ({log.resolvedDirection})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{log.source}</span>
                    {log.aiStatus && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-600">AI: {log.aiStatus}</span>
                      </>
                    )}
                    {log.failureCategory && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-rose-700">{log.failureCategory}</span>
                      </>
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
                      className="text-sky-900 font-medium truncate"
                    >
                      Solusi resmi Duolingo: <strong>{log.duolingoOfficialAnswer}</strong>
                    </p>
                  )}
                  {log.userCorrectAnswer && (
                    <p
                      data-testid="log-user-correction"
                      className="text-emerald-800 font-medium truncate"
                    >
                      Koreksi benar: <strong>{log.userCorrectAnswer}</strong>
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
