import fs from 'node:fs';
import path from 'node:path';
import {
  createExtensionZipBytes,
  getExtensionSourceFiles,
  sanitizeApiOrigin,
} from '../src/core/extensionGenerator';

function main() {
  const rawOrigin = process.env.EXTENSION_API_ORIGIN || '';
  const apiOrigin = sanitizeApiOrigin(rawOrigin);

  const sourceFiles = getExtensionSourceFiles(apiOrigin);
  const manifestFile = sourceFiles.find((f) => f.path === 'manifest.json');
  if (!manifestFile) {
    throw new Error('manifest.json tidak ditemukan dalam generator ekstensi.');
  }

  const manifest = JSON.parse(manifestFile.content) as { version?: string; name?: string };
  const version = typeof manifest.version === 'string' && manifest.version.trim()
    ? manifest.version.trim()
    : '1.0.0';

  // Validasi sintaksis semua berkas JS sebelum dikemas menjadi ZIP
  for (const file of sourceFiles) {
    if (file.language === 'javascript') {
      new Function(file.content);
    }
  }

  const zipBytes = createExtensionZipBytes(apiOrigin);
  if (
    zipBytes.length < 1000 ||
    zipBytes[0] !== 0x50 ||
    zipBytes[1] !== 0x4b ||
    zipBytes[2] !== 0x03 ||
    zipBytes[3] !== 0x04
  ) {
    throw new Error('Header ZIP tidak valid.');
  }

  const outDir = path.resolve(process.cwd(), 'release');
  fs.mkdirSync(outDir, { recursive: true });

  const latestZipName = 'juniors-hints-extension-mv3.zip';
  const versionedZipName = `juniors-hints-extension-v${version}.zip`;

  const latestZipPath = path.join(outDir, latestZipName);
  const versionedZipPath = path.join(outDir, versionedZipName);
  const metaPath = path.join(outDir, 'extension-meta.json');

  fs.writeFileSync(latestZipPath, zipBytes);
  fs.writeFileSync(versionedZipPath, zipBytes);
  fs.writeFileSync(
    metaPath,
    JSON.stringify(
      {
        name: manifest.name ?? "Junior's Hints — Study Helper for Duolingo",
        version,
        latestZip: latestZipName,
        versionedZip: versionedZipName,
        bytes: zipBytes.byteLength,
        apiOriginConfigured: Boolean(apiOrigin),
        builtAt: new Date().toISOString(),
      },
      null,
      2
    ) + '\n',
    'utf8'
  );

  console.log(
    `Berhasil membangun ekstensi v${version} (${zipBytes.byteLength} byte) -> release/${latestZipName}`
  );
}

main();
