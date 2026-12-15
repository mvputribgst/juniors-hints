// Sumber kebenaran tunggal untuk nomor versi aplikasi & ekstensi Junior's Hints.
// Diperbarui otomatis oleh scripts/bump-version.ts setiap kali kode inti berubah sebelum build.

export const APP_VERSION = '2.2.0';
export const EXTENSION_VERSION = APP_VERSION;
export const EXTENSION_ZIP_FILENAME = `juniors-hints-extension-v${APP_VERSION}.zip`;

// Sidik jari SHA-256 berkas inti untuk mendeteksi perubahan & menaikkan versi patch secara otomatis.
export const SOURCE_FINGERPRINT = '73fc7ed8c19f8912';

export type VersionBumpLevel = 'patch' | 'minor' | 'major';

export interface SemverParts {
  major: number;
  minor: number;
  patch: number;
}

export function parseSemver(version: string): SemverParts | null {
  const match = /^\s*(\d+)\.(\d+)\.(\d+)\s*$/.exec(String(version || ''));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function bumpSemver(version: string, level: VersionBumpLevel = 'patch'): string {
  const parsed = parseSemver(version);
  if (!parsed) {
    throw new Error(`Format versi tidak valid: "${version}" (harus X.Y.Z)`);
  }
  if (level === 'major') {
    return `${parsed.major + 1}.0.0`;
  }
  if (level === 'minor') {
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}
