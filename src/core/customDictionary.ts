import { LexiconEntry } from './bilingualData';

export const CUSTOM_DICT_STORAGE_KEY = 'ponteduo_custom_lexicon_v1';

export interface CustomDictionaryInput {
  en: string;
  it: string;
  grammarNote?: string;
}

export function validateCustomEntry(input: CustomDictionaryInput): {
  valid: boolean;
  error?: string;
} {
  const en = input.en.trim();
  const it = input.it.trim();

  if (!en || !it) {
    return {
      valid: false,
      error: 'Isi teks bahasa Inggris dan bahasa Italia terlebih dahulu.',
    };
  }
  if (en.length > 200 || it.length > 200) {
    return {
      valid: false,
      error: 'Maksimal 200 karakter per frasa.',
    };
  }
  return { valid: true };
}

export function createCustomLexiconEntry(
  input: CustomDictionaryInput
): LexiconEntry {
  const en = input.en.trim();
  const it = input.it.trim();
  const grammarNote =
    input.grammarNote?.trim() ||
    'Disimpan ke kamus kustom Anda untuk pencocokan instan tanpa server.';

  return {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    en,
    it,
    category: 'Kustom',
    grammarNote,
    isCustom: true,
  };
}

export function loadCustomEntries(): LexiconEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_DICT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LexiconEntry =>
          item &&
          typeof item.id === 'string' &&
          typeof item.en === 'string' &&
          typeof item.it === 'string'
      )
      .map((item) => ({
        ...item,
        category: 'Kustom',
        isCustom: true,
        grammarNote:
          typeof item.grammarNote === 'string' && item.grammarNote.trim()
            ? item.grammarNote
            : 'Entri kamus kustom pengguna.',
      }));
  } catch {
    return [];
  }
}

export function saveCustomEntries(entries: LexiconEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      CUSTOM_DICT_STORAGE_KEY,
      JSON.stringify(entries)
    );
  } catch {
    // Ignore storage quota errors
  }
}
