import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_VERSION,
  SOURCE_FINGERPRINT,
  bumpSemver,
  parseSemver,
  type VersionBumpLevel,
} from '../src/core/version.ts';

const ROOT_DIR = process.cwd();
const VERSION_FILE_PATH = path.resolve(ROOT_DIR, 'src/core/version.ts');
const PACKAGE_JSON_PATH = path.resolve(ROOT_DIR, 'package.json');

// Daftar berkas sumber yang memicu kenaikan versi patch otomatis bila berubah
const TRACKED_FILES = [
  'server.ts',
  'src/core/bilingualData.ts',
  'src/core/customDictionary.ts',
  'src/core/extensionGenerator.ts',
  'src/core/extensionIcons.ts',
  'src/core/feedbackStore.ts',
  'src/core/languageDetector.ts',
  'src/core/popupLayout.ts',
  'src/core/solverEngine.ts',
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

function writeVersionFiles(nextVersion: string, nextFingerprint: string): void {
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
}

function main(): void {
  if (process.env.SKIP_AUTO_VERSION === '1') {
    return;
  }

  const args = process.argv.slice(2);
  const mode = args[0] || '--auto';
  const currentFingerprint = computeSourceFingerprint();

  if (mode === '--sync-fingerprint') {
    writeVersionFiles(APP_VERSION, currentFingerprint);
    console.log(
      `Sidik jari versi v${APP_VERSION} disinkronkan (${currentFingerprint}).`
    );
    return;
  }

  if (mode === '--set' && args[1]) {
    if (!parseSemver(args[1])) {
      throw new Error(`Versi tidak valid: ${args[1]} (gunakan format X.Y.Z)`);
    }
    writeVersionFiles(args[1].trim(), currentFingerprint);
    console.log(`Versi diatur ke v${args[1].trim()} (${currentFingerprint}).`);
    return;
  }

  if (mode === '--patch' || mode === '--minor' || mode === '--major') {
    const level = mode.slice(2) as VersionBumpLevel;
    const nextVersion = bumpSemver(APP_VERSION, level);
    writeVersionFiles(nextVersion, currentFingerprint);
    console.log(
      `Versi dinaikkan (${level}): v${APP_VERSION} -> v${nextVersion} (${currentFingerprint}).`
    );
    return;
  }

  // Mode --auto: naikkan patch secara otomatis hanya jika berkas inti benar-benar berubah
  if (!SOURCE_FINGERPRINT) {
    writeVersionFiles(APP_VERSION, currentFingerprint);
    console.log(
      `Baseline versi v${APP_VERSION} tercatat (${currentFingerprint}).`
    );
    return;
  }

  if (SOURCE_FINGERPRINT === currentFingerprint) {
    return;
  }

  const nextVersion = bumpSemver(APP_VERSION, 'patch');
  writeVersionFiles(nextVersion, currentFingerprint);
  console.log(
    `Perubahan kode inti terdeteksi -> versi otomatis naik: v${APP_VERSION} -> v${nextVersion} (${currentFingerprint}).`
  );
}

main();
