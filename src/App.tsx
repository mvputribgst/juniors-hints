import { useCallback, useEffect, useState } from 'react';
import { LexiconEntry, SIMULATOR_LESSONS } from './core/bilingualData';
import {
  buildBackupPayload,
  createCustomLexiconEntry,
  loadCustomEntries,
  loadLearnedEntries,
  mergeLexiconLists,
  parseAndValidateBackupJson,
  saveCustomEntries,
  saveLearnedEntries,
  upsertLearnedEntry,
} from './core/customDictionary';
import { createExtensionZipBytes } from './core/extensionGenerator';
import { AppView, TopBar } from './components/TopBar';
import { DuolingoSimulator } from './components/DuolingoSimulator';
import {
  ExtensionSettings,
  ExtensionToolbarPopup,
} from './components/ExtensionToolbarPopup';
import { DictionaryView } from './components/DictionaryView';
import { ExtensionCodeView } from './components/ExtensionCodeView';
import { InstallGuideView } from './components/InstallGuideView';

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('simulator');
  const [activeLessonIndex, setActiveLessonIndex] = useState(0);
  const [customEntries, setCustomEntries] = useState<LexiconEntry[]>(() =>
    loadCustomEntries()
  );
  const [learnedEntries, setLearnedEntries] = useState<LexiconEntry[]>(() =>
    loadLearnedEntries()
  );
  const [settings, setSettings] = useState<ExtensionSettings>({
    autoSuggest: true,
    showGrammar: true,
    compactMode: false,
    aiFallback: true,
    autoLearn: true,
    direction: 'en-it',
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    saveCustomEntries(customEntries);
  }, [customEntries]);

  useEffect(() => {
    saveLearnedEntries(learnedEntries);
  }, [learnedEntries]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<ExtensionSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (patch.direction) {
        setActiveLessonIndex(0);
      }
    },
    []
  );

  const handleAddCustomEntry = useCallback(
    (en: string, it: string, grammarNote?: string) => {
      const entry = createCustomLexiconEntry({ en, it, grammarNote });
      setCustomEntries((prev) => [entry, ...prev]);
      showToast(`Tersimpan di Kamus Kustom: "${entry.en}" ↔ "${entry.it}"`);
    },
    [showToast]
  );

  const handleRemoveCustomEntry = useCallback(
    (id: string) => {
      setCustomEntries((prev) => prev.filter((item) => item.id !== id));
      showToast('Entri dihapus dari Kamus Kustom.');
    },
    [showToast]
  );

  const handleAutoLearnEntry = useCallback(
    (en: string, it: string, grammarNote?: string) => {
      setLearnedEntries((prev) =>
        upsertLearnedEntry(prev, { en, it, grammarNote })
      );
    },
    []
  );

  const handleRemoveLearnedEntry = useCallback(
    (id: string) => {
      setLearnedEntries((prev) => prev.filter((item) => item.id !== id));
      showToast('Entri dihapus dari Auto-Learn.');
    },
    [showToast]
  );

  const handleClearLearnedEntries = useCallback(() => {
    setLearnedEntries([]);
    showToast('Riwayat Auto-Learn telah dibersihkan.');
  }, [showToast]);

  const handleExportBackup = useCallback(() => {
    const payload = buildBackupPayload({
      preferences: settings,
      customEntries,
      learnedEntries,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'juniors-hints-backup.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(
      `Cadangan diekspor (${customEntries.length} kustom, ${learnedEntries.length} auto-learn).`
    );
  }, [settings, customEntries, learnedEntries, showToast]);

  const handleImportBackupFile = useCallback(
    async (file: File) => {
      try {
        if (file.size > 2_000_000) {
          showToast('Gagal impor: ukuran file melebihi batas 2 MB.');
          return;
        }
        const text = await file.text();
        const parsed = parseAndValidateBackupJson(text);
        if (!parsed.valid) {
          showToast(parsed.error ?? 'Berkas cadangan tidak valid.');
          return;
        }

        if (parsed.preferences) {
          setSettings((prev) => ({
            ...prev,
            autoSuggest: parsed.preferences?.autoSuggest ?? prev.autoSuggest,
            showGrammar: parsed.preferences?.showGrammar ?? prev.showGrammar,
            compactMode: parsed.preferences?.compactMode ?? prev.compactMode,
            aiFallback: parsed.preferences?.aiFallback ?? prev.aiFallback,
            autoLearn: parsed.preferences?.autoLearn ?? prev.autoLearn,
            direction: parsed.preferences?.direction ?? prev.direction,
          }));
          if (parsed.preferences.direction) {
            setActiveLessonIndex(0);
          }
        }

        const importedCustom = parsed.customEntries ?? [];
        const importedLearned = parsed.learnedEntries ?? [];
        if (importedCustom.length > 0) {
          setCustomEntries((prev) => mergeLexiconLists(prev, importedCustom, 2000));
        }
        if (importedLearned.length > 0) {
          setLearnedEntries((prev) => mergeLexiconLists(prev, importedLearned, 5000));
        }

        showToast(
          `Cadangan dipulihkan (${importedCustom.length} kustom, ${importedLearned.length} auto-learn).`
        );
      } catch {
        showToast('Gagal membaca berkas JSON cadangan.');
      }
    },
    [showToast]
  );

  const handleScrollToSettingsPanel = useCallback(() => {
    const el = document.getElementById('extension-settings-panel');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleDownloadExtension = useCallback(() => {
    const zipBytes = createExtensionZipBytes(window.location.origin);
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    const blob = new Blob([copy], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'juniors-hints-extension-mv3.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Paket juniors-hints-extension-mv3.zip berhasil diunduh.');
  }, [showToast]);

  const activeChallenge =
    SIMULATOR_LESSONS[settings.direction][activeLessonIndex] ??
    SIMULATOR_LESSONS[settings.direction][0];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onDownloadExtension={handleDownloadExtension}
      />

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-5">
        {activeView === 'simulator' && (
          <div className="space-y-4">
            {/* Concise Workbench Header */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  Junior's Hints — Study Helper for Duolingo
                </h1>
                <p className="text-sm text-slate-600 mt-1 max-w-3xl">
                  <span className="font-semibold text-orange-600">Don't tell Duo.</span>{' '}
                  Ekstensi Chrome & Brave untuk belajar bahasa Italia dari Inggris dan Inggris dari Italia—dengan usulan jawaban otomatis, Kamus Kustom, Fallback AI, dan tombol salin instan untuk isian teks.
                </p>
              </div>
              <p className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                7 skenario lesson · Inggris ↔ Italia · Manifest V3
              </p>
            </div>

            {/* Two-Zone Educational Sandbox Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-8">
                <DuolingoSimulator
                  settings={settings}
                  customEntries={customEntries}
                  learnedEntries={learnedEntries}
                  activeLessonIndex={activeLessonIndex}
                  onSelectLessonIndex={setActiveLessonIndex}
                  onAddCustomEntry={handleAddCustomEntry}
                  onAutoLearnEntry={handleAutoLearnEntry}
                  onOpenSettings={handleScrollToSettingsPanel}
                  onCopied={(text) => showToast(`Tersalin: "${text}"`)}
                />
              </div>

              <div className="lg:col-span-4 lg:sticky lg:top-20">
                <ExtensionToolbarPopup
                  settings={settings}
                  activeChallenge={activeChallenge}
                  customEntries={customEntries}
                  learnedEntries={learnedEntries}
                  onUpdateSettings={handleUpdateSettings}
                  onAddCustomEntry={handleAddCustomEntry}
                  onAutoLearnEntry={handleAutoLearnEntry}
                  onClearLearnedEntries={handleClearLearnedEntries}
                  onExportBackup={handleExportBackup}
                  onImportBackupFile={handleImportBackupFile}
                  onOpenSettingsPage={() => setActiveView('dictionary')}
                  onCopied={(text) => showToast(`Tersalin: "${text}"`)}
                />
              </div>
            </div>
          </div>
        )}

        {activeView === 'dictionary' && (
          <DictionaryView
            customEntries={customEntries}
            learnedEntries={learnedEntries}
            onAddCustomEntry={handleAddCustomEntry}
            onRemoveCustomEntry={handleRemoveCustomEntry}
            onRemoveLearnedEntry={handleRemoveLearnedEntry}
            onClearLearnedEntries={handleClearLearnedEntries}
            onExportBackup={handleExportBackup}
            onImportBackupFile={handleImportBackupFile}
            onCopied={(text) => showToast(`Tersalin: "${text}"`)}
          />
        )}

        {activeView === 'code' && (
          <ExtensionCodeView
            onDownloadExtension={handleDownloadExtension}
            onCopied={(text) => showToast(`Kode ${text} tersalin ke papan klip.`)}
          />
        )}

        {activeView === 'install' && (
          <InstallGuideView
            onDownloadExtension={handleDownloadExtension}
            onCopied={(text) => showToast(`Alamat ${text} tersalin.`)}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <p>Junior's Hints — Don't tell Duo · Ekstensi belajar bahasa Inggris ↔ Italia untuk Duolingo di Chrome & Brave.</p>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveView('code')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Inspeksi Kode
            </button>
            <button
              type="button"
              onClick={() => setActiveView('install')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Panduan Pemasangan
            </button>
            <button
              type="button"
              onClick={handleDownloadExtension}
              className="font-semibold text-sky-700 hover:text-sky-800 transition-colors cursor-pointer"
            >
              Unduh ZIP
            </button>
          </div>
        </div>
      </footer>

      {/* Quiet Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg max-w-sm"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
