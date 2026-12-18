export type PopupPositionMode =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'
  | 'near-challenge'
  | 'custom';

export type PresetPopupPosition = Exclude<PopupPositionMode, 'custom'>;

export type ThemeMode = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export interface RectBox {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface ComputedPopupCoords {
  left: number;
  top: number;
  placement: 'right' | 'left' | 'below' | 'above' | 'fallback';
}

export const POPUP_POSITION_OPTIONS: Array<{
  value: PresetPopupPosition;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'near-challenge',
    label: 'Dinamis (Dekat Soal)',
    shortLabel: 'Dekat Soal',
    description: 'Mengikuti posisi materi latihan di layar secara otomatis',
  },
  {
    value: 'bottom-right',
    label: 'Pojok Kanan Bawah',
    shortLabel: 'Kanan Bawah',
    description: 'Menempel rapi di pojok kanan bawah layar',
  },
  {
    value: 'bottom-left',
    label: 'Pojok Kiri Bawah',
    shortLabel: 'Kiri Bawah',
    description: 'Menempel di pojok kiri bawah layar',
  },
  {
    value: 'top-right',
    label: 'Pojok Kanan Atas',
    shortLabel: 'Kanan Atas',
    description: 'Menempel di pojok kanan atas layar',
  },
  {
    value: 'top-left',
    label: 'Pojok Kiri Atas',
    shortLabel: 'Kiri Atas',
    description: 'Menempel di pojok kiri atas layar',
  },
];

export const THEME_MODE_OPTIONS: Array<{
  value: ThemeMode;
  label: string;
  description: string;
}> = [
  {
    value: 'auto',
    label: 'Ikuti Duolingo',
    description: 'Otomatis gelap/terang mengikuti tampilan web Duolingo saat itu',
  },
  {
    value: 'light',
    label: 'Terang',
    description: 'Selalu tampilkan popup dengan tema terang',
  },
  {
    value: 'dark',
    label: 'Gelap',
    description: 'Selalu tampilkan popup dengan tema gelap',
  },
];

const VALID_POSITIONS = new Set<string>([
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
  'near-challenge',
  'custom',
]);

export const POPUP_MIN_WIDTH = 260;
export const POPUP_MAX_WIDTH = 640;
export const POPUP_DEFAULT_WIDTH = 364;
export const POPUP_MIN_HEIGHT = 150;
export const POPUP_MAX_HEIGHT = 560;

export interface PopupCustomCoords {
  left: number;
  top: number;
}

export function sanitizePopupDimension(
  value: unknown,
  min: number,
  max: number
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded <= 0) return null;
  return Math.max(min, Math.min(max, rounded));
}

export function sanitizeCustomPosition(value: unknown): PopupCustomCoords | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  if (
    typeof rec.left === 'number' &&
    Number.isFinite(rec.left) &&
    typeof rec.top === 'number' &&
    Number.isFinite(rec.top)
  ) {
    return {
      left: Math.max(0, Math.round(rec.left)),
      top: Math.max(0, Math.round(rec.top)),
    };
  }
  return null;
}

export function sanitizePopupPosition(
  value: unknown,
  fallback: PopupPositionMode = 'bottom-right'
): PopupPositionMode {
  return typeof value === 'string' && VALID_POSITIONS.has(value)
    ? (value as PopupPositionMode)
    : fallback;
}

export function sanitizeThemeMode(
  value: unknown,
  fallback: ThemeMode = 'auto'
): ThemeMode {
  return value === 'auto' || value === 'light' || value === 'dark'
    ? value
    : fallback;
}

export function getPopupPositionLabel(mode: PopupPositionMode): string {
  if (mode === 'custom') return 'Posisi Bebas (Geser)';
  return (
    POPUP_POSITION_OPTIONS.find((opt) => opt.value === mode)?.shortLabel ??
    'Kanan Bawah'
  );
}

export function getNextPopupPosition(
  current: PopupPositionMode
): PresetPopupPosition {
  const cycle: PresetPopupPosition[] = [
    'near-challenge',
    'bottom-right',
    'bottom-left',
    'top-right',
    'top-left',
  ];
  const idx = cycle.indexOf(current as PresetPopupPosition);
  return cycle[(idx + 1) % cycle.length];
}

/**
 * Parses an rgb()/rgba()/color(srgb ...)/#hex CSS color into normalized perceived luminance (0 = black, 1 = white).
 * Returns null for transparent or unparseable colors.
 */
export function parseRgbLuminance(color: string | null | undefined): number | null {
  if (!color || typeof color !== 'string') return null;
  const trimmed = color.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent' || trimmed === 'none') return null;

  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d*(?:\.\d+)?))?\s*\)$/
  );
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    if (!Number.isFinite(a) || a < 0.15) return null;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  const srgbMatch = trimmed.match(
    /^color\(\s*srgb\s+(\d*(?:\.\d+)?)\s+(\d*(?:\.\d+)?)\s+(\d*(?:\.\d+)?)(?:\s*\/\s*(\d*(?:\.\d+)?))?\s*\)$/
  );
  if (srgbMatch) {
    const r = Number(srgbMatch[1]);
    const g = Number(srgbMatch[2]);
    const b = Number(srgbMatch[3]);
    const a = srgbMatch[4] !== undefined ? Number(srgbMatch[4]) : 1;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a) || a < 0.15) {
      return null;
    }
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hexMatch) {
    const raw = hexMatch[1];
    const hex =
      raw.length === 3
        ? raw
            .split('')
            .map((ch) => ch + ch)
            .join('')
        : raw;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  return null;
}

/**
 * Detects whether a host web page (like Duolingo) is currently rendered in dark or light mode.
 * Prioritizes real opaque background luminance (immune to Duolingo CSS class renames),
 * then HTML class/attribute hints, then OS prefers-color-scheme fallback.
 */
export function detectThemeFromSignals(signals: {
  backgroundColors?: Array<string | null | undefined>;
  classNames?: string;
  dataTheme?: string | null;
  colorScheme?: string | null;
  prefersDark?: boolean;
}): ResolvedTheme {
  // 1. Real painted background color luminance (most reliable on Duolingo)
  if (Array.isArray(signals.backgroundColors)) {
    for (const color of signals.backgroundColors) {
      const lum = parseRgbLuminance(color);
      if (lum !== null) {
        return lum < 0.45 ? 'dark' : 'light';
      }
    }
  }

  // 2. Explicit theme attributes or classes
  const dataTheme = (signals.dataTheme || '').trim().toLowerCase();
  if (/\bdark\b/.test(dataTheme)) return 'dark';
  if (/\blight\b/.test(dataTheme)) return 'light';

  const colorScheme = (signals.colorScheme || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (colorScheme === 'dark' || colorScheme === 'only dark') return 'dark';
  if (colorScheme === 'light' || colorScheme === 'only light') return 'light';

  const cls = (signals.classNames || '').toLowerCase();
  if (/(^|\s)(dark|dark-mode|theme-dark)(\s|$)/.test(cls)) return 'dark';
  if (/(^|\s)(light|light-mode|theme-light)(\s|$)/.test(cls)) return 'light';

  // 3. Fallback to OS color scheme
  return signals.prefersDark ? 'dark' : 'light';
}

export function resolveEffectiveTheme(
  themeMode: ThemeMode,
  pageTheme: ResolvedTheme
): ResolvedTheme {
  if (themeMode === 'dark') return 'dark';
  if (themeMode === 'light') return 'light';
  return pageTheme;
}

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes safe viewport coordinates placing the popup dynamically near the active exercise card
 * while avoiding the Duolingo bottom check bar and never clipping outside the viewport.
 */
export function computeDynamicPopupPosition(params: {
  anchorRect: RectBox | null;
  popupWidth: number;
  popupHeight: number;
  viewport: ViewportSize;
  avoidBottomHeight?: number;
  margin?: number;
  gap?: number;
}): ComputedPopupCoords {
  const margin = params.margin ?? 16;
  const gap = params.gap ?? 16;
  const avoidBottom = params.avoidBottomHeight ?? 96;
  const vpW = Math.max(320, params.viewport.width);
  const vpH = Math.max(320, params.viewport.height);
  const popW = Math.min(params.popupWidth, vpW - margin * 2);
  const popH = Math.min(params.popupHeight, vpH - margin * 2);
  const usableBottom = Math.max(margin + popH, vpH - avoidBottom);
  const maxLeft = Math.max(margin, vpW - popW - margin);
  const maxTop = Math.max(margin, usableBottom - popH);

  const rect = params.anchorRect;
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return {
      left: maxLeft,
      top: maxTop,
      placement: 'fallback',
    };
  }

  // 1. Prefer right of the exercise container if comfortable space exists
  const spaceRight = vpW - (rect.right + gap) - margin;
  if (spaceRight >= popW) {
    const idealTop = rect.top + Math.min(24, Math.max(0, (rect.height - popH) / 4));
    return {
      left: clamp(rect.right + gap, margin, maxLeft),
      top: clamp(idealTop, margin, maxTop),
      placement: 'right',
    };
  }

  // 2. Try left of the exercise container if comfortable space exists
  const spaceLeft = rect.left - gap - margin;
  if (spaceLeft >= popW) {
    const idealTop = rect.top + Math.min(24, Math.max(0, (rect.height - popH) / 4));
    return {
      left: clamp(rect.left - gap - popW, margin, maxLeft),
      top: clamp(idealTop, margin, maxTop),
      placement: 'left',
    };
  }

  // 3. Try directly below the exercise container (still above the bottom Check bar)
  const spaceBelow = usableBottom - (rect.bottom + gap);
  if (spaceBelow >= popH) {
    const centeredLeft = rect.left + (rect.width - popW) / 2;
    return {
      left: clamp(centeredLeft, margin, maxLeft),
      top: clamp(rect.bottom + gap, margin, maxTop),
      placement: 'below',
    };
  }

  // 4. Try directly above the exercise container
  const spaceAbove = rect.top - gap - margin;
  if (spaceAbove >= popH) {
    const centeredLeft = rect.left + (rect.width - popW) / 2;
    return {
      left: clamp(centeredLeft, margin, maxLeft),
      top: clamp(rect.top - gap - popH, margin, maxTop),
      placement: 'above',
    };
  }

  // 5. Fallback: safe bottom-right corner above footer
  return {
    left: maxLeft,
    top: maxTop,
    placement: 'fallback',
  };
}
