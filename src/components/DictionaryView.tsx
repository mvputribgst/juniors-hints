import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Plus,
  Search,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  BILINGUAL_LEXICON,
  LexiconCategory,
  LexiconEntry,
} from '../core/bilingualData';
import { validateCustomEntry } from '../core/customDictionary';
import { copyTextToClipboard } from './AutoSuggestPopup';

interface DictionaryViewProps {
  customEntries: LexiconEntry[];
  learnedEntries: LexiconEntry[];
  onAddCustomEntry: (en: string, it: string, note?: string) => void;
  onRemoveCustomEntry: (id: string) => void;
  onRemoveLearnedEntry: (id: string) => void;
  onClearLearnedEntries: () => void;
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
  onAddCustomEntry,
  onRemoveCustomEntry,
  onRemoveLearnedEntry,
  onClearLearnedEntries,
  onExportBackup,
  onImportBackupFile,
  onCopied,
}: DictionaryViewProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'Semua' | LexiconCategory>('Semua');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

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
    </section>
  );
}
