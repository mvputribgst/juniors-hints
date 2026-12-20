import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { APP_VERSION, EXTENSION_ZIP_FILENAME } from '../core/version';
import { copyTextToClipboard } from './AutoSuggestPopup';

interface InstallGuideViewProps {
  onDownloadExtension: () => void;
  onCopied: (text: string) => void;
}

const STEPS = [
  {
    number: '01',
    title: 'Unduh dan ekstrak arsip ekstensi',
    description:
      `Klik tombol Unduh Ekstensi untuk mendapatkan file ${EXTENSION_ZIP_FILENAME}, lalu ekstrak ke satu folder permanen di komputer Anda (misalnya di Documents/juniors-hints-extension).`,
  },
  {
    number: '02',
    title: 'Buka halaman Ekstensi di Chrome atau Brave',
    description:
      'Salin alamat chrome://extensions (untuk Google Chrome) atau brave://extensions (untuk Brave Browser) lalu tempel pada bilah alamat browser.',
  },
  {
    number: '03',
    title: 'Aktifkan Mode Pengembang dan muat folder',
    description:
      'Nyalakan sakelar Mode pengembang (Developer mode) di sudut kanan atas, klik Muat yang belum dibuka (Load unpacked), lalu pilih folder juniors-hints-extension hasil ekstrak.',
  },
  {
    number: '04',
    title: 'Mulai belajar di Duolingo',
    description:
      'Buka duolingo.com dan jalankan lesson bahasa Italia dari Inggris atau bahasa Inggris dari Italia. Popup saran jawaban akan muncul otomatis di sudut kanan bawah—lengkap dengan tombol Salin pada soal isian teks.',
  },
];

export function InstallGuideView({
  onDownloadExtension,
  onCopied,
}: InstallGuideViewProps) {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const handleCopyUrl = async (url: string) => {
    await copyTextToClipboard(url);
    setCopiedUrl(url);
    onCopied(url);
    window.setTimeout(() => setCopiedUrl(null), 1800);
  };

  return (
    <section aria-label="Panduan pemasangan ekstensi di Chrome dan Brave" className="space-y-8 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Cara Pasang di Chrome & Brave
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Junior's Hints menggunakan standar Manifest V3 resmi Chromium tanpa pelacakan eksternal. Pemasangan memakan waktu kurang dari 1 menit.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadExtension}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Unduh Ekstensi v{APP_VERSION} (.zip)</span>
        </button>
      </div>

      {/* Quick copy URLs for Chrome & Brave */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {[
          { browser: 'Google Chrome', url: 'chrome://extensions' },
          { browser: 'Brave Browser', url: 'brave://extensions' },
        ].map((item) => {
          const isCopied = copiedUrl === item.url;
          return (
            <div
              key={item.url}
              className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-xs font-medium text-slate-500">{item.browser}</p>
                <p className="font-mono text-sm font-semibold text-slate-900 mt-0.5">
                  {item.url}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopyUrl(item.url)}
                aria-label={`Salin alamat ${item.url}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {isCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Salin URL</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Editorial Numbered Steps */}
      <ol className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {STEPS.map((step) => (
          <li key={step.number} className="p-6 flex items-start gap-5">
            <span className="font-mono text-sm font-semibold text-orange-600 tabular-nums pt-0.5 shrink-0">
              {step.number}.
            </span>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">{step.title}</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                {step.description}
              </p>
            </div>
          </li>
        ))}
      </ol>

      {/* Permissions transparency */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <h2 className="text-base font-bold text-slate-900">
          Izin Ekstensi & Privasi
        </h2>
        <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
          <li>
            <span className="font-mono text-xs text-slate-800">https://*.duolingo.com/*</span> — hanya aktif pada halaman Duolingo untuk membaca struktur soal lesson.
          </li>
          <li>
            <span className="font-mono text-xs text-slate-800">Server Fallback AI (/api/solve)</span> — aktif otomatis melalui background service worker hanya saat kalimat baru belum tersedia di Kamus Bawaan maupun Kamus Kustom. Kunci API tetap aman di server.
          </li>
          <li>
            <span className="font-mono text-xs text-slate-800">storage</span> — menyimpan arah bahasa, Kamus Kustom, hasil Auto-Learn permanen, sakelar Fallback AI, dan URL server di Chrome/Brave Anda (Auto-Learn juga disinkronkan bersama log ringkas kecuali opt-out). Gunakan tombol <strong>Ekspor JSON</strong> di popup atau halaman <strong>Pengaturan</strong> untuk menyimpan salinan cadangan ke folder komputer Anda sebelum uninstall/reinstall.
          </li>
          <li>
            <span className="font-mono text-xs text-slate-800">clipboardWrite</span> — memungkinkan tombol Salin langsung menyalin jawaban isian teks ke papan klip Anda.
          </li>
        </ul>
      </div>
    </section>
  );
}
