# Changelog

All notable changes to **Junior's Hints — Study Helper for Duolingo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.5.1] - 2026-12-18

### Changed
- Removed Google Sign-In requirement for log synchronization and web log inspection; authentication now uses a direct server-managed private secret token (`LOG_SYNC_TOKEN` secret or one-time initialized server token stored as SHA-256 hash in Cloud SQL).
- Updated the **Sinkronisasi Log Otomatis & Token Rahasia Server** web panel with one-click initial token creation, session-only token unlock, token rotation/revocation, and live multi-device/multi-version log filters.

### Security
- Added constant-time SHA-256 verification (`crypto.timingSafeEqual`) for `LOG_SYNC_TOKEN` and locked one-time token bootstrap (`409 Conflict`) once a server token is active.

## [2.5.0] - 2026-12-18

### Added
- Cloud SQL (PostgreSQL) backend and Firebase Authentication for automatic compact log syncing across multiple devices and extension versions (`users`, `sync_tokens`, `learning_logs`).
- Private Sync Token management API (`/api/sync/tokens`) and token-authenticated compact log upload endpoints (`/api/logs/verify-token`, `/api/logs/upload`, `/api/logs/cloud`) storing both correct and incorrect learning outcomes, per-record `extensionVersion`, `uploaderVersion`, and per-browser `deviceId` / `deviceLabel`.
- Opt-in automatic compact log uploader in the Chromium extension (enabled by default, text-only with screenshots stripped), masked private token input, optional device label, **Tes Token**, and **Sinkronkan Sekarang** actions in both popup and options pages.
- Web dashboard **Sinkronisasi Log Otomatis & Token Rahasia Pribadi** panel with Google Sign-In, one-time token creation & revocation, and synced log analytics filtered by extension version, device, and outcome (correct, incorrect, newly learned).

### Security
- Stored private sync tokens exclusively as SHA-256 hashes in PostgreSQL (plaintext shown once on creation) and excluded `syncToken` from exported JSON backup files.
- Enforced server-side payload sanitization (stripping heavy screenshots), 128 KB compact batch limits, per-IP rate limiting, and strict extension/Duolingo CORS origins.

## [2.4.0] - 2026-12-18

### Added
- Version tracking in analysis logs (`schemaVersion: 1.2.0`): authoritative runtime `extensionVersion` on every log entry and report, `versionsPresent`, `summary.byExtensionVersion` breakdown, and versioned log export filenames (`juniors-hints-feedback-analysis-vX.Y.Z.json` / `juniors-hints-feedback-full-vX.Y.Z.json`).
- Passive course learning while collapsed or hidden: automatically captures Duolingo's verified correct answers (both from official Check-incorrect solutions and user-submitted Check-correct answers / banner meanings) into Auto-Learn offline dictionary without making network/AI calls.
- Lightweight local shadow self-evaluation while collapsed: silently compares the extension's local suggestion against Duolingo's verified answer (`eval_match`, `eval_mismatch`, `eval_missed`), blacklists wrong suggestions, cleans poisoned Auto-Learn entries, and records every passive lesson in `feedbackLogs` (`recentPassiveLessons`, `recentPassiveMismatchCases`, `recentPassiveMissCases`).

### Changed
- Updated Extension Options and Web Dashboard feedback panels to display per-version statistics, extension version tags (`vX.Y.Z`), and passive learning badges (`Pasif · Salah`, `Pasif · Belajar`, `Pasif · Cocok`, `Terlipat`).
- Preserved legacy log records without an `extensionVersion` field as `'unknown'` during sanitization instead of overwriting them with the current version.

### Fixed
- Prevented saving an unverified or wrong local suggestion to Auto-Learn on Duolingo's green `blame-correct` banner when the user solved the challenge independently while collapsed.

## [2.3.0] - 2026-12-15

### Added
- Adopted [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) (`CHANGELOG.md`) and [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) across the web app, server, and Chromium extension.
- Automated SemVer bumping and changelog promotion (`scripts/bump-version.ts`) synced across `src/core/version.ts`, `package.json`, `manifest.json`, extension scripts, and `CHANGELOG.md`.
- SemVer comparison (`compareSemver`) and Keep a Changelog section validation & promotion helpers in `src/core/version.ts`.

### Changed
- Centralized version references across the web app, `/api/health`, backup payloads, and versioned extension ZIP downloads (`juniors-hints-extension-vX.Y.Z.zip`).

## [2.2.0] - 2026-12-14

### Added
- Resizable floating hints popup (edge & corner drag handles with automatic cross-axis width/height adaptation, double-click reset, and **Reset Ukuran & Posisi** controls).
- Persistent storage and JSON backup round-trip for popup position (`popupPosition`, `customPosition`) and dimensions (`popupWidth`, `popupHeight`).
- Story Mode multi-blank solving (`aaa ... bbb ... ccc`) across live DOM slot detection, Gemini `/api/solve`, neural fallback, local dictionary, and numbered popup rendering.

### Changed
- Restricted custom app icon PNG strictly to extension icons (`manifest.json` 16/48/128px and collapsed floating icon button), removing it from website headers, favicon, and expanded card headers.

## [2.1.0] - 2026-12-12

### Added
- Collapsible icon-only popup mode and **Mode Belajar Mandiri** (auto-collapse per challenge with lazy AI solve on expand).
- Story Mode progressive dialogue reveal detection, fill-in-the-blank handling, and 429 `quota_exceeded` telemetry.
- Official Duolingo ground-truth verdict capture, Verified-Only Auto-Learn, Confidence Gate, Decision Trace, Golden Replay Benchmark, and AI server health tester.

### Fixed
- Resolved `ReferenceError` in `testAiServerHealth` and improved Options page URL toolbar layout.
- Updated default Fallback AI server origin resolution to published `https://juniors-hints.ai.studio/api/solve`.

## [2.0.0] - 2026-12-10

### Added
- User correction input box inside the hints popup and automatic downscaled screenshot capture on Dislike (up to 15 most recent).
- Dynamic near-challenge popup placement, free drag positioning, and automatic Duolingo Dark/Light theme matching.
- Full extension Options page (`options.html`) with feedback analytics, screenshot preview modal, and JSON export/import.

### Fixed
- Word Bank alignment for verb inflections, auxiliaries, idioms, and definite articles; two-column Match Pairs direction detection; Story Mode comprehension traps; and direction-agnostic 3x Dislike tracking.

## [1.7.1] - 2026-12-08

### Added
- Story Mode solver with IDF weighting, bilingual synonym groups, and negation handling.

## [1.6.0] - 2026-12-06

### Added
- Fill-in-the-blank smart copy extraction, strict Word Bank tile alignment, 1-to-1 bipartite Match Pairs, and quoted-header picture choice detection.
