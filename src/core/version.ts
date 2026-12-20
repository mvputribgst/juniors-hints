// Sumber kebenaran tunggal untuk Semantic Versioning (SemVer 2.0.0) & Keep a Changelog 1.1.0.
// Diperbarui otomatis oleh scripts/bump-version.ts setiap kali kode inti berubah sebelum build.

export const APP_VERSION = '2.6.15';
export const EXTENSION_VERSION = APP_VERSION;
export const EXTENSION_ZIP_FILENAME = `juniors-hints-extension-v${APP_VERSION}.zip`;

// Sidik jari SHA-256 berkas inti untuk mendeteksi perubahan & menaikkan versi patch secara otomatis.
export const SOURCE_FINGERPRINT = 'cbfcb19a9b443f93';

export type VersionBumpLevel = 'patch' | 'minor' | 'major';

export type ChangelogCategory =
  | 'Added'
  | 'Changed'
  | 'Deprecated'
  | 'Removed'
  | 'Fixed'
  | 'Security';

export const CHANGELOG_CATEGORIES: readonly ChangelogCategory[] = [
  'Added',
  'Changed',
  'Deprecated',
  'Removed',
  'Fixed',
  'Security',
];

export interface SemverParts {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
  build?: string;
}

const SEMVER_REGEX =
  /^\s*(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?\s*$/;

export function parseSemver(version: string): SemverParts | null {
  const match = SEMVER_REGEX.exec(String(version || ''));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    ...(match[4] ? { prerelease: match[4] } : {}),
    ...(match[5] ? { build: match[5] } : {}),
  };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`Format SemVer tidak valid untuk perbandingan: "${a}" vs "${b}"`);
  }
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease) return 1;
  if (!pb.prerelease) return -1;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

export function bumpSemver(version: string, level: VersionBumpLevel = 'patch'): string {
  const parsed = parseSemver(version);
  if (!parsed) {
    throw new Error(`Format versi tidak valid: "${version}" (harus mengikuti SemVer X.Y.Z)`);
  }
  if (level === 'major') {
    return `${parsed.major + 1}.0.0`;
  }
  if (level === 'minor') {
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

export function normalizeChangelogCategory(raw?: string): ChangelogCategory {
  const clean = String(raw || '').trim().toLowerCase();
  const match = CHANGELOG_CATEGORIES.find((c) => c.toLowerCase() === clean);
  return match || 'Changed';
}

export function formatIsoReleaseDate(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function extractLatestChangelogVersion(changelogMarkdown: string): string | null {
  const match = /^## \[(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\] - \d{4}-\d{2}-\d{2}/m.exec(
    String(changelogMarkdown || '')
  );
  return match ? match[1] : null;
}

export function promoteChangelogRelease(
  changelogMarkdown: string,
  nextVersion: string,
  options?: {
    date?: string;
    category?: ChangelogCategory;
    note?: string;
  }
): string {
  if (!parseSemver(nextVersion)) {
    throw new Error(`Versi rilis tidak valid (SemVer): "${nextVersion}"`);
  }
  const releaseDate = options?.date || formatIsoReleaseDate();
  const releaseHeading = `## [${nextVersion}] - ${releaseDate}`;

  // Jika versi sudah tercatat di changelog, jangan gandakan
  if (new RegExp(`^## \\[${nextVersion.replace(/\./g, '\\.')}\\]`, 'm').test(changelogMarkdown)) {
    return changelogMarkdown;
  }

  const unreleasedHeader = '## [Unreleased]';
  const unreleasedIdx = changelogMarkdown.indexOf(unreleasedHeader);
  const category = options?.category || 'Changed';
  const defaultNote =
    options?.note?.trim() ||
    'Pembaruan otomatis kode inti dan sinkronisasi paket ekstensi.';

  if (unreleasedIdx === -1) {
    return (
      `# Changelog\n\n` +
      `All notable changes to this project will be documented in this file.\n\n` +
      `The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),\n` +
      `and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).\n\n` +
      `${unreleasedHeader}\n\n` +
      `${releaseHeading}\n\n### ${category}\n- ${defaultNote}\n`
    );
  }

  const afterHeaderIdx = unreleasedIdx + unreleasedHeader.length;
  const rest = changelogMarkdown.slice(afterHeaderIdx);
  const nextSectionMatch = /\n## \[/.exec(rest);
  const unreleasedBodyRaw = nextSectionMatch
    ? rest.slice(0, nextSectionMatch.index)
    : rest;
  const tail = nextSectionMatch ? rest.slice(nextSectionMatch.index + 1) : '';

  let releaseBody = unreleasedBodyRaw.trim();
  if (options?.note?.trim()) {
    const catHeading = `### ${category}`;
    const bullet = `- ${options.note.trim()}`;
    if (!releaseBody) {
      releaseBody = `${catHeading}\n${bullet}`;
    } else if (releaseBody.includes(catHeading)) {
      releaseBody = releaseBody.replace(catHeading, `${catHeading}\n${bullet}`);
    } else {
      releaseBody = `${catHeading}\n${bullet}\n\n${releaseBody}`;
    }
  } else if (!releaseBody) {
    releaseBody = `### ${category}\n- ${defaultNote}`;
  }

  const prefix = changelogMarkdown.slice(0, afterHeaderIdx);
  return `${prefix}\n\n${releaseHeading}\n\n${releaseBody}\n\n${tail}`.replace(/\n{3,}/g, '\n\n');
}
