import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import { getExtensionSourceFiles } from '../core/extensionGenerator';
import { APP_VERSION } from '../core/version';
import { copyTextToClipboard } from './AutoSuggestPopup';

interface ExtensionCodeViewProps {
  onDownloadExtension: () => void;
  onCopied: (text: string) => void;
}

export function ExtensionCodeView({
  onDownloadExtension,
  onCopied,
}: ExtensionCodeViewProps) {
  const files = useMemo(
    () =>
      getExtensionSourceFiles(
        typeof window !== 'undefined' ? window.location.origin : undefined
      ),
    []
  );
  const [selectedPath, setSelectedPath] = useState(files[0].path);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const activeFile =
    files.find((f) => f.path === selectedPath) ?? files[0];

  const handleCopyFile = async () => {
    await copyTextToClipboard(activeFile.content);
    setCopiedFile(activeFile.path);
    onCopied(activeFile.path);
    window.setTimeout(() => setCopiedFile(null), 1800);
  };

  return (
    <section aria-label="Inspeksi kode sumber ekstensi Manifest V3" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Paket Ekstensi Chrome & Brave (v{APP_VERSION})
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
            Seluruh berkas di bawah ini dibundel lengkap bersama ikon PNG (16px, 48px, 128px) ke dalam arsip ZIP Manifest V3 versi {APP_VERSION} yang siap dimuat langsung di Chrome atau Brave.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadExtension}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Unduh ZIP v{APP_VERSION}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* File List Sidebar */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70">
            <p className="text-xs font-semibold text-slate-700">
              Struktur Berkas · {files.length + 3} berkas termasuk ikon
            </p>
          </div>
          <nav aria-label="Daftar berkas ekstensi" className="divide-y divide-slate-100">
            {files.map((file) => {
              const active = file.path === activeFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  aria-current={active ? 'true' : undefined}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    active ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FileCode2
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-orange-500' : 'text-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`font-mono text-sm font-medium ${
                        active ? 'text-sky-900' : 'text-slate-900'
                      }`}
                    >
                      {file.path}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {file.summary}
                  </p>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Code Viewer */}
        <div className="lg:col-span-8 bg-slate-900 text-slate-100 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="font-mono text-sm font-medium text-white truncate">
                juniors-hints-extension/{activeFile.path}
              </p>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                {activeFile.summary}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyFile}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedFile === activeFile.path ? (
                <>
                  <Check className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Salin Kode</span>
                </>
              )}
            </button>
          </div>

          <pre className="p-5 overflow-x-auto max-h-[560px] text-xs leading-relaxed font-mono text-slate-200">
            <code>{activeFile.content}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
