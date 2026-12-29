import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_VERSION,
  SOURCE_FINGERPRINT,
  bumpSemver,
  formatIsoReleaseDate,
  normalizeChangelogCategory,
  parseSemver,
  promoteChangelogRelease,
  type ChangelogCategory,
  type VersionBumpLevel,
} from '../src/core/version.ts';

const ROOT_DIR = process.cwd();
const VERSION_FILE_PATH = path.resolve(ROOT_DIR, 'src/core/version.ts');
const PACKAGE_JSON_PATH = path.resolve(ROOT_DIR, 'package.json');
const CHANGELOG_PATH = path.resolve(ROOT_DIR, 'CHANGELOG.md');

// Daftar berkas sumber yang memicu kenaikan versi patch otomatis (SemVer) bila berubah
const TRACKED_FILES = [
  'server.ts',
  'src/core/bilingualData.ts',
  'src/core/customDictionary.ts',
  'src/core/extensionGenerator.ts',
  'src/core/extensionIcons.ts',
  'src/core/feedbackStore.ts',
  'src/core/languageDetector.ts',
  'src/core/logSyncPayload.ts',
  'src/core/popupLayout.ts',
  'src/core/solverEngine.ts',
  'src/core/storyHelpers.ts',
  'src/core/zipBuilder.ts',
];

export function computeSourceFingerprint(rootDir = ROOT_DIR): string {
  const hash = crypto.createHash('sha256');
  for (const relPath of TRACKED_FILES) {
    const absPath = path.resolve(rootDir, relPath);
    if (!fs.existsSync(absPath)) continue;
    hash.update(relPath);
    hash.update('\0');
    hash.update(fs.readFileSync(absPath));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

function parseCliFlags(argv: string[]): {
  mode: string;
  explicitVersion?: string;
  category: ChangelogCategory;
  note?: string;
} {
  let mode = '--auto';
  let explicitVersion: string | undefined;
  let category: ChangelogCategory = 'Changed';
  let note: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (
      arg === '--auto' ||
      arg === '--patch' ||
      arg === '--minor' ||
      arg === '--major' ||
      arg === '--sync-fingerprint'
    ) {
      mode = arg;
    } else if (arg === '--set' && argv[i + 1]) {
      mode = '--set';
      explicitVersion = argv[++i];
    } else if ((arg === '--type' || arg === '-t') && argv[i + 1]) {
      category = normalizeChangelogCategory(argv[++i]);
    } else if ((arg === '--note' || arg === '-m') && argv[i + 1]) {
      note = argv[++i];
    }
  }

  return { mode, explicitVersion, category, note };
}

function writeVersionAndChangelog(
  nextVersion: string,
  nextFingerprint: string,
  options?: { updateChangelog?: boolean; category?: ChangelogCategory; note?: string }
): void {
  const currentVersionSrc = fs.readFileSync(VERSION_FILE_PATH, 'utf8');
  const updatedVersionSrc = currentVersionSrc
    .replace(
      /export const APP_VERSION = '[^']+';/,
      `export const APP_VERSION = '${nextVersion}';`
    )
    .replace(
      /export const SOURCE_FINGERPRINT = '[^']*';/,
      `export const SOURCE_FINGERPRINT = '${nextFingerprint}';`
    );

  if (updatedVersionSrc !== currentVersionSrc) {
    fs.writeFileSync(VERSION_FILE_PATH, updatedVersionSrc, 'utf8');
  }

  if (fs.existsSync(PACKAGE_JSON_PATH)) {
    const pkgRaw = fs.readFileSync(PACKAGE_JSON_PATH, 'utf8');
    const pkgUpdated = pkgRaw.replace(
      /"version"\s*:\s*"[^"]+"/,
      `"version": "${nextVersion}"`
    );
    if (pkgUpdated !== pkgRaw) {
      fs.writeFileSync(PACKAGE_JSON_PATH, pkgUpdated, 'utf8');
    }
  }

  if (options?.updateChangelog) {
    const existingChangelog = fs.existsSync(CHANGELOG_PATH)
      ? fs.readFileSync(CHANGELOG_PATH, 'utf8')
      : '';
    const updatedChangelog = promoteChangelogRelease(existingChangelog, nextVersion, {
      date: formatIsoReleaseDate(),
      category: options.category || 'Changed',
      note: options.note,
    });
    if (updatedChangelog !== existingChangelog) {
      fs.writeFileSync(CHANGELOG_PATH, updatedChangelog, 'utf8');
    }
  }
}

function main(): void {
  if (process.env.SKIP_AUTO_VERSION === '1') {
    return;
  }

  const { mode, explicitVersion, category, note } = parseCliFlags(process.argv.slice(2));
  const currentFingerprint = computeSourceFingerprint();

  if (mode === '--sync-fingerprint') {
    writeVersionAndChangelog(APP_VERSION, currentFingerprint, { updateChangelog: false });
    console.log(
      `Sidik jari SemVer v${APP_VERSION} disinkronkan (${currentFingerprint}).`
    );
    return;
  }

  if (mode === '--set' && explicitVersion) {
    if (!parseSemver(explicitVersion)) {
      throw new Error(`Versi tidak valid: ${explicitVersion} (gunakan format SemVer X.Y.Z)`);
    }
    const clean = explicitVersion.trim();
    writeVersionAndChangelog(clean, currentFingerprint, {
      updateChangelog: true,
      category,
      note,
    });
    console.log(`Versi diatur ke v${clean} & CHANGELOG.md diperbarui (${currentFingerprint}).`);
    return;
  }

  if (mode === '--patch' || mode === '--minor' || mode === '--major') {
    const level = mode.slice(2) as VersionBumpLevel;
    const nextVersion = bumpSemver(APP_VERSION, level);
    const defaultCategory: ChangelogCategory =
      category !== 'Changed'
        ? category
        : level === 'patch'
          ? 'Fixed'
          : 'Added';
    writeVersionAndChangelog(nextVersion, currentFingerprint, {
      updateChangelog: true,
      category: defaultCategory,
      note,
    });
    console.log(
      `SemVer dinaikkan (${level}): v${APP_VERSION} -> v${nextVersion} & CHANGELOG.md diperbarui (${currentFingerprint}).`
    );
    return;
  }

  // Mode --auto: naikkan patch (SemVer) & promosikan CHANGELOG.md hanya jika berkas inti berubah
  if (!SOURCE_FINGERPRINT) {
    writeVersionAndChangelog(APP_VERSION, currentFingerprint, { updateChangelog: false });
    console.log(
      `Baseline SemVer v${APP_VERSION} tercatat (${currentFingerprint}).`
    );
    return;
  }

  if (SOURCE_FINGERPRINT === currentFingerprint) {
    return;
  }

  const nextVersion = bumpSemver(APP_VERSION, 'patch');
  writeVersionAndChangelog(nextVersion, currentFingerprint, {
    updateChangelog: true,
    category,
    note,
  });
  console.log(
    `Perubahan kode inti terdeteksi -> SemVer naik otomatis: v${APP_VERSION} -> v${nextVersion} & CHANGELOG.md diperbarui (${currentFingerprint}).`
  );
}

main();
