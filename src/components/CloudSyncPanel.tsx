import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  KeyRound,
  Laptop,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { copyTextToClipboard } from './AutoSuggestPopup';

interface SyncTokenRecord {
  id: number;
  label: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface CloudLogItem {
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
  challengeType: string;
  resolvedDirection: string;
  promptText: string;
  suggestedAnswer: string;
  duolingoOfficialAnswer: string | null;
  userSubmittedAnswer: string | null;
  userCorrectAnswer: string | null;
  duolingoVerdict: string | null;
  source: string;
  failureCategory: string | null;
}

interface SyncedAutoLearnItem {
  en: string;
  it: string;
  note: string | null;
  extensionVersion: string;
  seenCount: number;
  learnedAt: string;
  uploadedAt: string;
}

interface CloudLogsSummary {
  totalLogs: number;
  totalAutoLearn?: number;
  correctCount: number;
  incorrectCount: number;
  missedCount: number;
  learnedCount: number;
  byVersion: Array<{ version: string; count: number }>;
  byDevice: Array<{ deviceId: string; deviceLabel: string | null; count: number }>;
}

interface CloudSyncPanelProps {
  onCopied?: (text: string) => void;
}

const SESSION_TOKEN_KEY = 'juniors_hints_session_sync_token_v1';

export function CloudSyncPanel({ onCopied }: CloudSyncPanelProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [initialized, setInitialized] = useState<boolean>(true);
  const [hasServerEnvToken, setHasServerEnvToken] = useState<boolean>(false);

  const [activeToken, setActiveToken] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(SESSION_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  });
  const [tokenInput, setTokenInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);

  const [tokens, setTokens] = useState<SyncTokenRecord[]>([]);
  const [newTokenLabel, setNewTokenLabel] = useState('');
  const [creatingToken, setCreatingToken] = useState(false);
  const [justCreatedToken, setJustCreatedToken] = useState<string | null>(null);
  const [copiedNewToken, setCopiedNewToken] = useState(false);
  const [copiedReportJson, setCopiedReportJson] = useState(false);

  const [summary, setSummary] = useState<CloudLogsSummary | null>(null);
  const [logs, setLogs] = useState<CloudLogItem[]>([]);
  const [autoLearnEntries, setAutoLearnEntries] = useState<SyncedAutoLearnItem[]>([]);
  const [versionFilter, setVersionFilter] = useState('all');
  const [deviceFilter, setDeviceFilter] = useState('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'correct' | 'incorrect' | 'missed'>('all');

  const [loadingData, setLoadingData] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const saveSessionToken = useCallback((token: string) => {
    setActiveToken(token);
    try {
      if (token) {
        window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      } else {
        window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const tokenFetch = useCallback(
    async (url: string, token: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('X-Sync-Token', token);
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...init, headers });
    },
    []
  );

  const loadBootstrapStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await fetch('/api/sync/status');
      const data = await res.json();
      if (res.ok && data?.ok) {
        setInitialized(Boolean(data.initialized));
        setHasServerEnvToken(Boolean(data.hasServerEnvToken));
      }
    } catch {
      // keep defaults
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrapStatus();
  }, [loadBootstrapStatus]);

  const fetchTokens = useCallback(
    async (token: string) => {
      const res = await tokenFetch('/api/sync/tokens', token);
      const data = await res.json();
      if (res.status === 401) {
        saveSessionToken('');
        throw new Error(data?.error || 'Token rahasia tidak valid atau sudah dicabut.');
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Gagal memuat daftar token sinkronisasi.');
      }
      setHasServerEnvToken(Boolean(data.hasServerEnvToken));
      setTokens(Array.isArray(data.tokens) ? data.tokens : []);
    },
    [tokenFetch, saveSessionToken]
  );

  const fetchCloudLogs = useCallback(
    async (token: string) => {
      const params = new URLSearchParams();
      if (versionFilter !== 'all') params.set('version', versionFilter);
      if (deviceFilter !== 'all') params.set('deviceId', deviceFilter);
      if (outcomeFilter !== 'all') params.set('outcome', outcomeFilter);
      params.set('limit', '60');

      const res = await tokenFetch(`/api/logs/cloud?${params.toString()}`, token);
      const data = await res.json();
      if (res.status === 401) {
        saveSessionToken('');
        throw new Error(data?.error || 'Token rahasia tidak valid atau sudah dicabut.');
      }
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Gagal memuat log tersinkronisasi.');
      }
      setSummary(data.summary ?? null);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setAutoLearnEntries(Array.isArray(data.autoLearnEntries) ? data.autoLearnEntries : []);
    },
    [tokenFetch, versionFilter, deviceFilter, outcomeFilter, saveSessionToken]
  );

  const refreshAll = useCallback(
    async (overrideToken?: string) => {
      const token = (overrideToken ?? activeToken).trim();
      if (!token) return;
      setLoadingData(true);
      setErrorMsg(null);
      try {
        await Promise.all([fetchTokens(token), fetchCloudLogs(token)]);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data sinkronisasi.');
      } finally {
        setLoadingData(false);
      }
    },
    [activeToken, fetchTokens, fetchCloudLogs]
  );

  useEffect(() => {
    if (activeToken) {
      void refreshAll(activeToken);
    }
  }, [activeToken, refreshAll]);

  const handleBootstrapFirstToken = async () => {
    setBootstrapping(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/sync/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Token Utama Server' }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.token) {
        throw new Error(data?.error || 'Gagal mengaktifkan token rahasia server.');
      }
      setInitialized(true);
      setJustCreatedToken(data.token);
      saveSessionToken(data.token);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat token rahasia.');
      void loadBootstrapStatus();
    } finally {
      setBootstrapping(false);
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) {
      setErrorMsg('Masukkan token rahasia server terlebih dahulu.');
      return;
    }
    setUnlocking(true);
    setErrorMsg(null);
    try {
      const res = await tokenFetch('/api/logs/verify-token', candidate, {
        method: 'POST',
        body: '{}',
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Token rahasia tidak valid.');
      }
      setTokenInput('');
      saveSessionToken(candidate);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Token rahasia tidak valid.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleLock = () => {
    saveSessionToken('');
    setTokens([]);
    setSummary(null);
    setLogs([]);
    setJustCreatedToken(null);
    setErrorMsg(null);
  };

  const handleCreateToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeToken) return;
    setCreatingToken(true);
    setErrorMsg(null);
    try {
      const res = await tokenFetch('/api/sync/tokens', activeToken, {
        method: 'POST',
        body: JSON.stringify({ label: newTokenLabel.trim() || 'Perangkat Ekstensi' }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.token) {
        throw new Error(data?.error || 'Gagal membuat token baru.');
      }
      setJustCreatedToken(data.token);
      setNewTokenLabel('');
      await fetchTokens(activeToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat token baru.');
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (id: number) => {
    if (!activeToken) return;
    setErrorMsg(null);
    try {
      const res = await tokenFetch(`/api/sync/tokens/${id}`, activeToken, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Gagal mencabut token.');
      }
      setTokens((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mencabut token.');
    }
  };

  const handleCopyToken = async (tokenText: string) => {
    await copyTextToClipboard(tokenText);
    setCopiedNewToken(true);
    onCopied?.('Token sinkronisasi pribadi');
    window.setTimeout(() => setCopiedNewToken(false), 2000);
  };

  const buildAnonymizedReportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      anonymized: true,
      summary: summary
        ? {
            totalLogs: summary.totalLogs,
            totalAutoLearn: summary.totalAutoLearn ?? autoLearnEntries.length,
            correctCount: summary.correctCount,
            incorrectCount: summary.incorrectCount,
            missedCount: summary.missedCount,
            learnedCount: summary.learnedCount,
            uniqueDevicesCount: summary.byDevice.length,
            byVersion: summary.byVersion,
          }
        : null,
      logs: logs.map((item) => ({
        extensionVersion: item.extensionVersion,
        recordedAt: item.recordedAt,
        vote: item.vote,
        captureMode: item.captureMode,
        popupCollapsed: item.popupCollapsed,
        passiveOutcome: item.passiveOutcome,
        outcomeCategory: item.outcomeCategory,
        learnedToDictionary: item.learnedToDictionary,
        challengeType: item.challengeType,
        resolvedDirection: item.resolvedDirection,
        promptText: item.promptText,
        suggestedAnswer: item.suggestedAnswer,
        duolingoOfficialAnswer: item.duolingoOfficialAnswer,
        userSubmittedAnswer: item.userSubmittedAnswer,
        userCorrectAnswer: item.userCorrectAnswer,
        duolingoVerdict: item.duolingoVerdict,
        source: item.source,
        failureCategory: item.failureCategory,
      })),
      autoLearnEntries,
    };
    return JSON.stringify(payload, null, 2);
  };

  const handleCopyReportJson = async () => {
    const jsonText = buildAnonymizedReportJson();
    await copyTextToClipboard(jsonText);
    setCopiedReportJson(true);
    onCopied?.('Laporan log JSON anonim');
    window.setTimeout(() => setCopiedReportJson(false), 2000);
  };

  const handleDownloadReportJson = () => {
    const jsonText = buildAnonymizedReportJson();
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `juniors-hints-cloud-logs-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      id="cloud-sync-panel"
      aria-label="Sinkronisasi Log Otomatis Multi-Perangkat"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Cloud className="w-4 h-4 text-sky-700 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">
              Sinkronisasi Log Otomatis &amp; Token Rahasia Server
            </h2>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            Semua ekstensi yang terpasang otomatis mengunggah log teks ringkas secara bawaan (bisa dimatikan/opt-out di pengaturan ekstensi, tanpa login &amp; tanpa perlu menempel token). Ringkasan log anonim juga tersedia di{' '}
            <code className="px-1 py-0.5 bg-slate-100 rounded font-mono text-[11px] text-slate-700">/api/logs/public-report</code>{' '}
            agar mudah dianalisis langsung tanpa perlu kirim token.
          </p>
        </div>

        {activeToken && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyReportJson()}
              disabled={!summary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 border border-sky-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedReportJson ? (
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{copiedReportJson ? 'Tersalin' : 'Salin JSON'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadReportJson}
              disabled={!summary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Unduh JSON</span>
            </button>
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Muat Ulang</span>
            </button>
            <button
              type="button"
              onClick={handleLock}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Kunci</span>
            </button>
          </div>
        )}
      </div>

      {errorMsg && (
        <div role="alert" className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {statusLoading ? (
        <p className="text-xs text-slate-500">Memeriksa kesiapan sinkronisasi…</p>
      ) : !activeToken ? (
        !initialized ? (
          <div className="p-4 bg-sky-50/70 border border-sky-200 rounded-lg space-y-3">
            <div className="space-y-1">
              <p className="text-xs font-bold text-sky-950">
                Aktifkan Token Rahasia Pertama (Satu Kali Saja)
              </p>
              <p className="text-xs text-sky-900/90 leading-relaxed">
                Klik tombol di bawah untuk membuat token rahasia acak di server (atau atur variabel{' '}
                <code className="px-1 py-0.5 bg-white/80 rounded font-mono text-[11px]">LOG_SYNC_TOKEN</code>{' '}
                di panel Secrets). Pengguna ekstensi tidak perlu menempel token — token ini khusus untuk Anda membuka dan meninjau log di dashboard ini.
              </p>
            </div>
            <button
              type="button"
              onClick={handleBootstrapFirstToken}
              disabled={bootstrapping}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{bootstrapping ? 'Membuat Token…' : 'Buat Token Rahasia Server'}</span>
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleUnlock}
            className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5"
          >
            <label htmlFor="cloud-sync-unlock-token" className="block text-xs font-semibold text-slate-800">
              Masukkan Token Rahasia Server untuk melihat log tersinkronisasi
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="cloud-sync-unlock-token"
                type="password"
                autoComplete="off"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Tempel token rahasia (jh_sync_... atau LOG_SYNC_TOKEN)"
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600"
              />
              <button
                type="submit"
                disabled={unlocking}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{unlocking ? 'Memverifikasi…' : 'Buka Log'}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Pengguna ekstensi langsung mengirim log secara otomatis tanpa perlu menempel token (bisa dimatikan lewat opt-out). Token ini hanya digunakan pemilik untuk membuka log di dashboard web.
            </p>
          </form>
        )
      ) : (
        <div className="space-y-4">
          {/* Private Token Manager */}
          <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-lg space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-sky-700 shrink-0" aria-hidden="true" />
                <h3 className="text-xs font-bold text-slate-900">
                  Token Rahasia Aktif ({tokens.length + (hasServerEnvToken ? 1 : 0)})
                </h3>
              </div>
              <form onSubmit={handleCreateToken} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={64}
                  value={newTokenLabel}
                  onChange={(e) => setNewTokenLabel(e.target.value)}
                  placeholder="Label token baru (mis. Laptop Rumah)"
                  className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-600 w-52"
                />
                <button
                  type="submit"
                  disabled={creatingToken}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{creatingToken ? 'Membuat…' : 'Tambah Token'}</span>
                </button>
              </form>
            </div>

            {justCreatedToken && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2">
                <p className="text-xs font-semibold text-emerald-900">
                  Token rahasia berhasil dibuat — salin &amp; simpan sekarang (hanya ditampilkan sekali):
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <code className="flex-1 px-3 py-2 bg-white border border-emerald-200 rounded font-mono text-xs text-slate-900 break-all select-all">
                    {justCreatedToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyToken(justCreatedToken)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {copiedNewToken ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Salin Token</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-emerald-800">
                  Simpan token ini di tempat aman khusus untuk Anda membuka dashboard log ini. Pengguna ekstensi tidak perlu memasukkan token apa pun.
                </p>
              </div>
            )}

            <div className="divide-y divide-slate-200/80 border border-slate-200 rounded-lg bg-white">
              {hasServerEnvToken && (
                <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">Token Server (LOG_SYNC_TOKEN)</span>
                    <code className="px-1.5 py-0.5 bg-sky-50 rounded text-[11px] font-mono text-sky-800">
                      Secret Server
                    </code>
                  </div>
                  <span className="text-[11px] text-slate-500">Diatur via panel Secrets</span>
                </div>
              )}
              {tokens.map((tok) => (
                <div
                  key={tok.id}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-slate-900">{tok.label}</span>
                    <code className="px-1.5 py-0.5 bg-slate-100 rounded text-[11px] font-mono text-slate-600">
                      {tok.tokenPrefix}
                    </code>
                    <span className="text-[11px] text-slate-500">
                      {tok.lastUsedAt
                        ? `Terakhir dipakai ${new Date(tok.lastUsedAt).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : 'Belum pernah dipakai'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevokeToken(tok.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Cabut</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Synced Learning Summary & Filters */}
          {summary && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] font-medium text-slate-600">Total Log Masuk</div>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {summary.totalLogs}
                  </p>
                </div>
                <div className="p-3 bg-emerald-50/70 border border-emerald-200/80 rounded-lg">
                  <div className="text-[11px] font-medium text-emerald-800">Jawaban Benar</div>
                  <p className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
                    {summary.correctCount}
                  </p>
                </div>
                <div className="p-3 bg-rose-50/70 border border-rose-200/80 rounded-lg">
                  <div className="text-[11px] font-medium text-rose-800">Salah / Evaluasi</div>
                  <p className="text-lg font-bold font-mono tabular-nums text-rose-900 mt-0.5">
                    {summary.incorrectCount}
                  </p>
                </div>
                <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-lg">
                  <div className="text-[11px] font-medium text-amber-800">Belajar Baru</div>
                  <p className="text-lg font-bold font-mono tabular-nums text-amber-900 mt-0.5">
                    {summary.missedCount}
                  </p>
                </div>
                <div className="p-3 bg-sky-50/70 border border-sky-200/80 rounded-lg">
                  <div className="text-[11px] font-medium text-sky-800">Perangkat</div>
                  <p className="text-lg font-bold font-mono tabular-nums text-sky-900 mt-0.5">
                    {summary.byDevice.length}
                  </p>
                </div>
                <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-lg">
                  <div className="text-[11px] font-medium text-indigo-800">Auto-Learn / Versi</div>
                  <p className="text-lg font-bold font-mono tabular-nums text-indigo-900 mt-0.5">
                    {summary.totalAutoLearn ?? autoLearnEntries.length}
                    <span className="text-xs font-normal text-indigo-700 ml-1">
                      ({summary.byVersion.length}v)
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter versi ekstensi"
                  value={versionFilter}
                  onChange={(e) => setVersionFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="all">Semua versi ({summary.byVersion.length})</option>
                  {summary.byVersion.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version} ({v.count})
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter perangkat"
                  value={deviceFilter}
                  onChange={(e) => setDeviceFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="all">Semua perangkat ({summary.byDevice.length})</option>
                  {summary.byDevice.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.deviceLabel ? `${d.deviceLabel} (${d.deviceId.slice(0, 10)})` : d.deviceId} · {d.count}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter hasil"
                  value={outcomeFilter}
                  onChange={(e) =>
                    setOutcomeFilter(e.target.value as 'all' | 'correct' | 'incorrect' | 'missed')
                  }
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="all">Semua hasil (Benar &amp; Salah)</option>
                  <option value="correct">Jawaban Benar / Cocok</option>
                  <option value="incorrect">Salah / Perlu Perbaikan</option>
                  <option value="missed">Belum Terjawab Lokal (Belajar Baru)</option>
                </select>
              </div>

              {logs.length === 0 ? (
                <div className="px-4 py-4 bg-slate-50 border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                  Belum ada log yang cocok dengan filter ini. Begitu pengguna mengerjakan soal di Duolingo dengan upload otomatis menyala (bawaan aktif), log ringkas akan masuk otomatis di sini.
                </div>
              ) : (
                <div className="border-t border-slate-100 pt-3 space-y-2 max-h-80 overflow-y-auto">
                  {logs.map((item) => (
                    <div
                      key={item.id}
                      className="px-3 py-2.5 bg-slate-50 border border-slate-200/80 rounded-lg text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold text-[10px] uppercase tracking-wide ${
                              item.outcomeCategory === 'correct'
                                ? 'bg-emerald-100 text-emerald-800'
                                : item.outcomeCategory === 'incorrect'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {item.passiveOutcome === 'eval_match'
                              ? 'Pasif · Cocok'
                              : item.passiveOutcome === 'eval_mismatch'
                              ? 'Pasif · Salah'
                              : item.passiveOutcome === 'eval_missed'
                              ? 'Pasif · Belajar Baru'
                              : item.outcomeCategory === 'correct'
                              ? 'Benar'
                              : item.outcomeCategory === 'incorrect'
                              ? 'Salah'
                              : 'Terekam'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-sky-100/80 text-sky-900 font-mono text-[10px] font-semibold">
                            v{item.extensionVersion}
                          </span>
                          {item.uploaderVersion !== item.extensionVersion && (
                            <span className="text-[10px] text-slate-500 font-mono">
                              (diunggah v{item.uploaderVersion})
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <Laptop className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{item.deviceLabel || item.deviceId.slice(0, 14)}</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            · {item.challengeType} ({item.resolvedDirection})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {new Date(item.recordedAt).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <p className="text-slate-800">
                        <span className="font-medium">{item.promptText}</span>
                        <span className="text-slate-400 mx-1.5">→</span>
                        <span className="font-semibold text-sky-900">
                          {item.suggestedAnswer || '(belum ada usulan lokal)'}
                        </span>
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.duolingoOfficialAnswer && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 text-[11px]">
                            <ShieldCheck className="w-3 h-3 text-sky-700 shrink-0" aria-hidden="true" />
                            <span>
                              Duolingo: <strong>{item.duolingoOfficialAnswer}</strong>
                            </span>
                          </span>
                        )}
                        {item.userCorrectAnswer && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px]">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
                            <span>
                              Koreksi: <strong>{item.userCorrectAnswer}</strong>
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
