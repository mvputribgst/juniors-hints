import { DirectionMode, LexiconEntry } from './bilingualData';
import { APP_VERSION } from './version';
import {
  DislikedAnswersMap,
  FeedbackRecord,
  sanitizeDislikedAnswersMap,
  sanitizeFeedbackLogs,
} from './feedbackStore';

import {
  POPUP_MAX_HEIGHT,
  POPUP_MAX_WIDTH,
  POPUP_MIN_HEIGHT,
  POPUP_MIN_WIDTH,
  PopupCustomCoords,
  PopupPositionMode,
  ThemeMode,
  sanitizeCustomPosition,
  sanitizePopupDimension,
  sanitizePopupPosition,
  sanitizeThemeMode,
} from './popupLayout';

export const CUSTOM_DICT_STORAGE_KEY = 'ponteduo_custom_lexicon_v1';
export const LEARNED_DICT_STORAGE_KEY = 'juniors_hints_learned_lexicon_v1';
const MAX_BACKUP_BYTES = 8_000_000;
const MAX_CUSTOM_ENTRIES = 2000;
const MAX_LEARNED_ENTRIES = 5000;

export interface CustomDictionaryInput {
  en: string;
  it: string;
  grammarNote?: string;
}

export interface BackupPreferences {
  autoSuggest: boolean;
  showGrammar: boolean;
  compactMode: boolean;
  aiFallback: boolean;
  autoLearn: boolean;
  direction: DirectionMode;
  popupPosition?: PopupPositionMode;
  customPosition?: PopupCustomCoords | null;
  popupWidth?: number | null;
  popupHeight?: number | null;
  themeMode?: ThemeMode;
  captureScreenshotOnDislike?: boolean;
  apiEndpoint?: string;
}

export interface JuniorsHintsBackupPayload {
  app: "Junior's Hints";
  version: string;
  extensionVersion: string;
  exportedAt: string;
  preferences: BackupPreferences;
  customEntries: Array<{ en: string; it: string; note: string }>;
  learnedEntries: Array<{ en: string; it: string; note: string }>;
  feedbackLogs?: FeedbackRecord[];
  dislikedAnswers?: DislikedAnswersMap;
}

export interface ParsedBackupResult {
  valid: boolean;
  error?: string;
  preferences?: Partial<BackupPreferences>;
  customEntries?: LexiconEntry[];
  learnedEntries?: LexiconEntry[];
  feedbackLogs?: FeedbackRecord[];
  dislikedAnswers?: DislikedAnswersMap;
}

function normalizePairKey(en: string, it: string): string {
  return `${en.trim().toLowerCase().replace(/\s+/g, ' ')}||${it
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')}`;
}

export function isSafeEndpointUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    return isHttps || isLocalHttp;
  } catch {
    return false;
  }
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
  const en = input.en.trim().slice(0, 300);
  const it = input.it.trim().slice(0, 300);
  const grammarNote =
    input.grammarNote?.trim().slice(0, 400) ||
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

export function createLearnedLexiconEntry(
  input: CustomDictionaryInput
): LexiconEntry {
  const en = input.en.trim().slice(0, 300);
  const it = input.it.trim().slice(0, 300);
  const grammarNote =
    input.grammarNote?.trim().slice(0, 400) ||
    'Dipelajari otomatis dari Fallback AI untuk jawaban instan offline berikutnya.';

  return {
    id: `learned-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    en,
    it,
    category: 'Auto-Learn',
    grammarNote,
    isAutoLearned: true,
  };
}

export function upsertLearnedEntry(
  existing: LexiconEntry[],
  input: CustomDictionaryInput
): LexiconEntry[] {
  const en = input.en.trim();
  const it = input.it.trim();
  if (!en || !it || en.length > 300 || it.length > 300) {
    return existing;
  }

  const key = normalizePairKey(en, it);
  const filtered = existing.filter((item) => normalizePairKey(item.en, item.it) !== key);
  const nextEntry = createLearnedLexiconEntry({
    en,
    it,
    grammarNote: input.grammarNote,
  });
  return [nextEntry, ...filtered].slice(0, MAX_LEARNED_ENTRIES);
}

export function mergeLexiconLists(
  existing: LexiconEntry[],
  incoming: LexiconEntry[],
  limit: number
): LexiconEntry[] {
  const seen = new Set<string>();
  const merged: LexiconEntry[] = [];
  for (const item of [...incoming, ...existing]) {
    const key = normalizePairKey(item.en, item.it);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= limit) break;
  }
  return merged;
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
      .slice(0, MAX_CUSTOM_ENTRIES)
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
      JSON.stringify(entries.slice(0, MAX_CUSTOM_ENTRIES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLearnedEntries(): LexiconEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(LEARNED_DICT_STORAGE_KEY);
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
      .slice(0, MAX_LEARNED_ENTRIES)
      .map((item) => ({
        ...item,
        category: 'Auto-Learn',
        isAutoLearned: true,
        grammarNote:
          typeof item.grammarNote === 'string' && item.grammarNote.trim()
            ? item.grammarNote
            : 'Dipelajari otomatis dari Fallback AI.',
      }));
  } catch {
    return [];
  }
}

export function saveLearnedEntries(entries: LexiconEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      LEARNED_DICT_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_LEARNED_ENTRIES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function buildBackupPayload(params: {
  preferences: BackupPreferences;
  customEntries: LexiconEntry[];
  learnedEntries: LexiconEntry[];
  feedbackLogs?: FeedbackRecord[];
  dislikedAnswers?: DislikedAnswersMap;
}): JuniorsHintsBackupPayload {
  return {
    app: "Junior's Hints",
    version: APP_VERSION,
    extensionVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    preferences: {
      autoSuggest: Boolean(params.preferences.autoSuggest),
      showGrammar: Boolean(params.preferences.showGrammar),
      compactMode: Boolean(params.preferences.compactMode),
      aiFallback: Boolean(params.preferences.aiFallback),
      autoLearn: Boolean(params.preferences.autoLearn),
      direction:
        params.preferences.direction === 'en-it' ||
        params.preferences.direction === 'it-en' ||
        params.preferences.direction === 'auto'
          ? params.preferences.direction
          : 'auto',
      popupPosition: sanitizePopupPosition(
        params.preferences.popupPosition,
        'bottom-right'
      ),
      ...(sanitizeCustomPosition(params.preferences.customPosition)
        ? { customPosition: sanitizeCustomPosition(params.preferences.customPosition) }
        : {}),
      ...(sanitizePopupDimension(
        params.preferences.popupWidth,
        POPUP_MIN_WIDTH,
        POPUP_MAX_WIDTH
      ) !== null
        ? {
            popupWidth: sanitizePopupDimension(
              params.preferences.popupWidth,
              POPUP_MIN_WIDTH,
              POPUP_MAX_WIDTH
            ),
          }
        : {}),
      ...(sanitizePopupDimension(
        params.preferences.popupHeight,
        POPUP_MIN_HEIGHT,
        POPUP_MAX_HEIGHT
      ) !== null
        ? {
            popupHeight: sanitizePopupDimension(
              params.preferences.popupHeight,
              POPUP_MIN_HEIGHT,
              POPUP_MAX_HEIGHT
            ),
          }
        : {}),
      themeMode: sanitizeThemeMode(params.preferences.themeMode, 'auto'),
      captureScreenshotOnDislike:
        typeof params.preferences.captureScreenshotOnDislike === 'boolean'
          ? params.preferences.captureScreenshotOnDislike
          : true,
      ...(isSafeEndpointUrl(params.preferences.apiEndpoint)
        ? { apiEndpoint: params.preferences.apiEndpoint.trim() }
        : {}),
    },
    customEntries: params.customEntries.slice(0, MAX_CUSTOM_ENTRIES).map((item) => ({
      en: item.en,
      it: item.it,
      note: item.grammarNote,
    })),
    learnedEntries: params.learnedEntries.slice(0, MAX_LEARNED_ENTRIES).map((item) => ({
      en: item.en,
      it: item.it,
      note: item.grammarNote,
    })),
    ...(Array.isArray(params.feedbackLogs) && params.feedbackLogs.length > 0
      ? { feedbackLogs: sanitizeFeedbackLogs(params.feedbackLogs) }
      : {}),
    ...(params.dislikedAnswers && Object.keys(params.dislikedAnswers).length > 0
      ? { dislikedAnswers: sanitizeDislikedAnswersMap(params.dislikedAnswers) }
      : {}),
  };
}

function sanitizeBackupEntries(
  rawList: unknown,
  kind: 'custom' | 'learned',
  limit: number
): LexiconEntry[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: LexiconEntry[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const en = typeof rec.en === 'string' ? rec.en.trim().slice(0, 300) : '';
    const it = typeof rec.it === 'string' ? rec.it.trim().slice(0, 300) : '';
    if (!en || !it) continue;

    const key = normalizePairKey(en, it);
    if (seen.has(key)) continue;
    seen.add(key);

    const rawNote =
      typeof rec.note === 'string'
        ? rec.note
        : typeof rec.grammarNote === 'string'
        ? rec.grammarNote
        : undefined;

    out.push(
      kind === 'custom'
        ? createCustomLexiconEntry({ en, it, grammarNote: rawNote })
        : createLearnedLexiconEntry({ en, it, grammarNote: rawNote })
    );
    if (out.length >= limit) break;
  }

  return out;
}

export function parseAndValidateBackupJson(rawText: string): ParsedBackupResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { valid: false, error: 'Berkas cadangan kosong.' };
  }
  if (rawText.length > MAX_BACKUP_BYTES) {
    return { valid: false, error: 'Ukuran berkas cadangan melebihi batas 8 MB.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, error: 'Format JSON tidak valid.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Struktur berkas cadangan tidak dikenali.' };
  }

  const root = parsed as Record<string, unknown>;
  const hasKnownSection =
    'preferences' in root ||
    'customEntries' in root ||
    'learnedEntries' in root ||
    'feedbackLogs' in root ||
    'dislikedAnswers' in root;
  if (!hasKnownSection) {
    return {
      valid: false,
      error:
        'Berkas JSON tidak berisi data preferensi, kamus kustom, auto-learn, atau laporan umpan balik.',
    };
  }

  const preferences: Partial<BackupPreferences> = {};
  if (root.preferences && typeof root.preferences === 'object' && !Array.isArray(root.preferences)) {
    const p = root.preferences as Record<string, unknown>;
    if (typeof p.autoSuggest === 'boolean') preferences.autoSuggest = p.autoSuggest;
    else if (typeof p.enabled === 'boolean') preferences.autoSuggest = p.enabled;
    if (typeof p.showGrammar === 'boolean') preferences.showGrammar = p.showGrammar;
    if (typeof p.compactMode === 'boolean') preferences.compactMode = p.compactMode;
    if (typeof p.aiFallback === 'boolean') preferences.aiFallback = p.aiFallback;
    if (typeof p.autoLearn === 'boolean') preferences.autoLearn = p.autoLearn;
    if (
      p.direction === 'auto' ||
      p.direction === 'en-it' ||
      p.direction === 'it-en'
    ) {
      preferences.direction = p.direction;
    }
    if (typeof p.popupPosition === 'string') {
      preferences.popupPosition = sanitizePopupPosition(p.popupPosition);
    }
    const sanitizedCustomPos = sanitizeCustomPosition(p.customPosition);
    if (sanitizedCustomPos) {
      preferences.customPosition = sanitizedCustomPos;
    }
    const sanitizedWidth = sanitizePopupDimension(
      p.popupWidth,
      POPUP_MIN_WIDTH,
      POPUP_MAX_WIDTH
    );
    if (sanitizedWidth !== null) {
      preferences.popupWidth = sanitizedWidth;
    }
    const sanitizedHeight = sanitizePopupDimension(
      p.popupHeight,
      POPUP_MIN_HEIGHT,
      POPUP_MAX_HEIGHT
    );
    if (sanitizedHeight !== null) {
      preferences.popupHeight = sanitizedHeight;
    }
    if (typeof p.themeMode === 'string') {
      preferences.themeMode = sanitizeThemeMode(p.themeMode);
    }
    if (typeof p.captureScreenshotOnDislike === 'boolean') {
      preferences.captureScreenshotOnDislike = p.captureScreenshotOnDislike;
    }
    if (isSafeEndpointUrl(p.apiEndpoint)) {
      preferences.apiEndpoint = p.apiEndpoint.trim();
    }
  }

  const customEntries = sanitizeBackupEntries(
    root.customEntries,
    'custom',
    MAX_CUSTOM_ENTRIES
  );
  const learnedEntries = sanitizeBackupEntries(
    root.learnedEntries,
    'learned',
    MAX_LEARNED_ENTRIES
  );
  const feedbackLogs = sanitizeFeedbackLogs(root.feedbackLogs);
  const dislikedAnswers = sanitizeDislikedAnswersMap(root.dislikedAnswers);

  return {
    valid: true,
    preferences,
    customEntries,
    learnedEntries,
    feedbackLogs,
    dislikedAnswers,
  };
}
