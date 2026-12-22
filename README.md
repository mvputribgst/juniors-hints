# Junior's Hints — Study Helper for Duolingo

> *Don't tell Duo.* A local-first Manifest V3 Chrome & Brave study assistant extension—paired with a full-stack web studio, server-side Gemini AI fallback, and PostgreSQL log analytics backend—built specifically for **English ↔ Italian (`EN ↔ IT`)** Duolingo learners.

[![Release Extension ZIP](../../actions/workflows/release-extension.yml/badge.svg)](../../actions/workflows/release-extension.yml)

---

## Table of Contents

1. [Overview](#overview)
2. [Key Features](#key-features)
3. [Architecture](#architecture)
4. [Project Structure](#project-structure)
5. [Generated Extension Bundle](#generated-extension-bundle)
6. [Tech Stack](#tech-stack)
7. [Getting Started](#getting-started)
8. [Environment Variables](#environment-variables)
9. [Building & Installing the Extension](#building--installing-the-extension)
10. [HTTP API Reference](#http-api-reference)
11. [Database Schema](#database-schema)
12. [Testing & Quality Assurance](#testing--quality-assurance)
13. [Versioning & Automated Releases](#versioning--automated-releases)
14. [Privacy, Security & Current Scope](#privacy-security--current-scope)
15. [Changelog](#changelog)

---

## Overview

**Junior's Hints** combines two tightly integrated parts in a single repository:

1. **Manifest V3 Browser Extension (Chrome & Brave)** — Injects an isolated Shadow DOM floating study card into `duolingo.com`, detects active lessons and Story Mode challenges, resolves answers locally first via a bundled bilingual lexicon + Auto-Learn dictionary, falls back to a server-side Gemini solver only when needed, and optionally types/clicks answers naturally without ever pressing Duolingo's **Check** button.
2. **Full-Stack Web Studio & Analytics Backend** — Serves:
   - An interactive **Duolingo Simulator**, **EN ↔ IT Dictionary Browser**, **Extension Source Inspector**, **One-Click Extension ZIP Builder**, and **Installation Guide** at `/`.
   - A dedicated **Analytics & Cloud Log Sync Console** at `/analytics`.
   - A server-side **Express API** (`/api/solve`, `/api/logs/*`, `/api/sync/*`) backed by **PostgreSQL (Drizzle ORM)** and the **`@google/genai`** SDK so API keys never ship inside the extension.

---

## Key Features

### Browser Extension (Manifest V3)

- **Local-First Bilingual Engine (`EN ↔ IT`)**
  - Ships with **160 verified bilingual phrase pairs** and **277 glossary vocabulary entries** bundled directly into `dictionary.js`.
  - Automatically detects language direction (`auto`, `en-it`, or `it-en`) using challenge instructions, input `lang` attributes, and token heuristics.
  - Supports user-defined **Custom Dictionary** entries and an automatic **Auto-Learn** store persisted in `chrome.storage.local`.
- **Comprehensive Duolingo Lesson Detection**
  - **Text Translation (`translate_text`)** — Typing translation prompts with natural human-like character pacing.
  - **Word Bank (`word_bank`)** — Reorders and matches available tap-tokens, including idiomatic rewrites and shortcut-digit awareness.
  - **Multiple Choice (`multiple_choice`)** — Selects choices via local matching or AI reasoning with choice-index verification.
  - **Fill-in-the-Blank (`fill_blank`)** — Handles single and multi-blank text inputs, `challenge-gapFill` cloze sentences, and `challenge-tapComplete` token blanks (stripping Duolingo's hidden sizing spans).
  - **Match Pairs (`match_pairs`)** — Detects left/right word columns and matches pairs sequentially in standard lessons and Story Mode.
  - **Listening & Speaking (`listen_match`, `speaking`)** — Safely identifies listening/speaking challenges without injecting bogus answers.
- **Interactive-Only Story Mode (`story_standby` + Active-Block Isolation)**
  - **Zero-API Standby While Reading Dialogue**: Stops automatic AI calls on passive narrative/dialogue lines, displaying a calm standby card (`Mode Story · Siaga`) with an on-demand **Translate This Dialogue** (`Terjemahkan Dialog Ini`) button.
  - **Strict Active-Block Scoping**: Locks DOM extraction and answer insertion strictly to the trailing visible `[data-test="stories-element"]` block so prior dialogue or earlier answered blanks never bleed into the active question.
  - **Explicit 5-Type Story Classifier**: Cleanly distinguishes `tap_word_meaning` (EN & IT instructions), `arrange_words` (including unlabelled word-chip trays), `match_pairs`, `fill_blank`, and `comprehension`, while ignoring dotted/dashed hover-hint underlines.
  - **Compact Black-Box Story DOM Diagnostics**: On Dislike in Story Mode, captures a privacy-safe structural skeleton of the last 3 visible Story blocks + `Continue` button state (`storySkeleton`, up to 900 chars in `domSummary`) for rapid debugging.
- **Unsupported Course Auto-Pause**
  - Detects non-EN↔IT courses via element `lang` attributes, non-Latin scripts (Hangul, Kana/CJK, Cyrillic, Arabic, etc.), explicit target-language instructions, and Story URLs.
  - Automatically pauses AI fallback, Auto-Learn, and logging while showing a calm pause notice so dictionary data stays clean.
- **Non-Intrusive Floating UI (Shadow DOM)**
  - Draggable, resizable, collapsible into a floating icon, and supports **Study Mode Auto-Collapse** (auto-folds on every new question to avoid spoilers and save API quota).
  - Automatically mirrors Duolingo's light/dark theme (`prefers-color-scheme`, page classes, and `color(srgb)` luminance checks) with themed scrollbars.
  - **Optional Answer Insertion (`Masukkan Jawaban`)**: Simulates natural typing and button clicks (keyboard digits `1–9` or direct clicks), pauses DOM re-scans mid-fill, and **never** clicks Duolingo's Check/Continue button.
- **Instant Non-Blocking Feedback & Verified-Only Auto-Learn**
  - Clicking **Dislike** immediately opens the manual correction box (`#pd-correct-input`) without hiding action buttons or blocking on screenshot capture.
  - Full keyboard-event shielding prevents Duolingo's global shortcuts from hijacking keystrokes while typing corrections.
  - Triggers up to **3 AI re-evaluation attempts** while tracking rejected answers (and trying the alternate language direction on retry 2 if unlocked).
  - **Passive Shadow Self-Evaluation**: Observes Duolingo's official Check banners (`blame-correct` / `blame-incorrect`) to record official ground-truth answers, score `eval_match` vs `eval_mismatch`, and save verified pairs to Auto-Learn.

### Web Studio & Cloud Log Sync

- **Public Studio (`/`)** — Four interactive views:
  1. **Simulator**: Live Duolingo challenge sandbox testing the floating hint card and toolbar popup.
  2. **Dictionary (`Kamus EN ↔ IT`)**: Searchable bilingual lexicon and glossary explorer.
  3. **Extension Source (`Kode Ekstensi`)**: Inspect all generated Manifest V3 files and download a ready-to-load ZIP directly from the browser.
  4. **Install Guide (`Cara Pasang`)**: Step-by-step Chrome & Brave setup instructions.
- **Analytics Console (`/analytics`)** — Sync token bootstrap/management, multi-device compact learning log viewer, extension version breakdown, Auto-Learn cloud sync status, and anonymized JSON report export.

---

## Architecture

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                        Browser (duolingo.com)                            │
│                                                                          │
│  ┌──────────────────────────┐        ┌────────────────────────────────┐  │
│  │ content.js + dictionary  │◄──────►│ background.js (Service Worker) │  │
│  │  • DOM challenge scanner │ chrome │  • /api/solve proxy            │  │
│  │  • Story active-block    │ runtime│  • Compact log batch uploader  │  │
│  │  • Shadow DOM overlay    │        │  • Auto-Learn cloud sync       │  │
│  │  • Answer insertion      │        │  • Local-only screenshot cap   │  │
│  └──────────────────────────┘        └──────────────┬─────────────────┘  │
└─────────────────────────────────────────────────────┼────────────────────┘
                                                      │ HTTPS + Bearer Sync Token
                                                      ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                     Express Server (server.ts :3000)                     │
│                                                                          │
│  • Serves React 19 + Vite SPA (/ and /analytics)                         │
│  • POST /api/solve          ──► Gemini AI (@google/genai) + tile/choice  │
│                                 alignment & Story reorder guardrails     │
│  • POST /api/logs/upload    ──► Compact log & Auto-Learn upsert          │
│  • GET  /api/logs/cloud     ──► Authenticated analytics query            │
│  • GET  /api/logs/public-report ► Anonymized paginated diagnostic feed   │
│  • /api/sync/*              ──► SHA-256 hashed multi-device sync tokens  │
└──────────────────────────────┬───────────────────────────────────────────┘
                               │ Drizzle ORM (pg Pool)
                               ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                        PostgreSQL Database                               │
│  Tables: users · sync_tokens · learning_logs · auto_learn_entries        │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## Project Structure

```text
.
├── .github/workflows/
│   └── release-extension.yml     # CI: typecheck, unit tests, build MV3 ZIP, publish GitHub Release
├── scripts/
│   ├── build-extension.ts        # Validates JS syntax & packages extension ZIP into release/
│   └── bump-version.ts           # SemVer 2.0.0 + Keep a Changelog auto-bumper via SHA-256 fingerprint
├── src/
│   ├── App.tsx                   # Root SPA shell handling / and /analytics routing
│   ├── main.tsx                  # React 19 entry point
│   ├── index.css                 # Global Tailwind CSS v4 styles
│   ├── components/
│   │   ├── AnalyticsView.tsx     # Dedicated /analytics page layout
│   │   ├── AutoSuggestPopup.tsx  # Interactive preview of the floating hint card
│   │   ├── CloudSyncPanel.tsx    # Sync token bootstrap, cloud log metrics, & JSON report export
│   │   ├── DictionaryView.tsx    # Searchable EN ↔ IT dictionary explorer
│   │   ├── DuolingoSimulator.tsx # Interactive multi-mode Duolingo challenge sandbox
│   │   ├── ExtensionCodeView.tsx # Generated MV3 file viewer & browser ZIP downloader
│   │   ├── ExtensionToolbarPopup.tsx # Preview of the browser toolbar popup
│   │   ├── InstallGuideView.tsx  # Chrome/Brave unpacked installation walkthrough
│   │   └── TopBar.tsx            # Navigation header & view switcher
│   ├── core/
│   │   ├── bilingualData.ts      # 160 verified EN ↔ IT phrase pairs & 277 glossary entries
│   │   ├── customDictionary.ts   # Custom & Auto-Learn entry normalization/merging helpers
│   │   ├── extensionGenerator.ts # Single-source generator producing all 11 MV3 extension files + ZIP
│   │   ├── extensionIcons.ts     # Programmatic PNG icon generator (16/32/48/128px)
│   │   ├── feedbackStore.ts      # Like/Dislike session state, rejected answers, & report builders
│   │   ├── languageDetector.ts   # EN ↔ IT direction & unsupported-course detection
│   │   ├── logSyncPayload.ts     # Compact log sanitization (strips screenshots, clamps domSummary)
│   │   ├── popupLayout.ts        # Theme luminance detection & safe dynamic popup coordinates
│   │   ├── replayBenchmark.ts    # Golden Replay Benchmark harness & failure taxonomy
│   │   ├── routes.ts             # Route resolution (/ and /analytics) & document title mapping
│   │   ├── solverEngine.ts       # Local solver for text, word bank, choice, blank, & match pairs
│   │   ├── storyHelpers.ts       # Pure Story Mode instruction classifier, arrange check, & skeleton formatter
│   │   ├── version.ts            # Single source of truth for APP_VERSION & SemVer/Changelog helpers
│   │   ├── zipBuilder.ts         # Zero-dependency in-memory ZIP archive writer (CRC32 + store)
│   │   ├── routes.test.ts        # Unit tests for URL routing & titles
│   │   ├── solverEngine.test.ts  # Comprehensive regression & extension contract test suite
│   │   └── storyHelpers.test.ts  # Unit tests for Story Mode Option 1 classifiers & diagnostics
│   ├── db/
│   │   ├── drizzle.config.ts     # Drizzle Kit PostgreSQL configuration
│   │   ├── index.ts              # PostgreSQL pg.Pool & Drizzle client setup
│   │   ├── schema.ts             # Relational schema: users, sync_tokens, learning_logs, auto_learn_entries
│   │   └── syncStore.ts          # Token hashing/auth, compact log upsert, & analytics/public-report queries
│   ├── lib/
│   │   ├── firebase.ts           # Client Firebase initialization
│   │   └── firebase-admin.ts     # Server Firebase Admin SDK initialization
│   └── middleware/
│       └── auth.ts               # Auth / token verification middleware helpers
├── server.ts                     # Express backend + Vite middleware (dev) / static dist (prod)
├── CHANGELOG.md                  # Release history (Keep a Changelog 1.1.0)
├── package.json                  # Dependencies & npm scripts
├── tsconfig.json                 # TypeScript configuration
└── vite.config.ts                # Vite 8 build configuration
```

---

## Generated Extension Bundle

Running `npm run build:extension` (or clicking **Download ZIP** in the web studio) generates a complete Manifest V3 archive containing 11 files (plus PNG icons):

| File | Responsibility |
| :--- | :--- |
| `manifest.json` | Manifest V3 metadata, permissions (`storage`, `activeTab`), host permissions for `duolingo.com`, icons, and service worker declaration. |
| `dictionary.js` | Bundled EN ↔ IT lexicon, glossary, local solvers, unsupported-course detector, and Story Mode classifiers (`window.JuniorsHintsDict`). |
| `content.js` | Duolingo DOM challenge & Story Mode detector, Shadow DOM floating card, answer insertion engine, passive Check-banner observer, and Dislike diagnostic logger. |
| `background.js` | MV3 service worker handling `/api/solve` requests, batched compact log & Auto-Learn cloud uploads, local tab screenshot capture, and options page routing. |
| `popup.html` / `popup.js` / `popup.css` | Browser toolbar popup for toggling the helper, language direction, AI fallback, Auto-Learn, Study Mode Auto-Collapse, Answer Insertion, and quick links. |
| `options.html` / `options.js` / `options.css` | Dedicated settings console with tabbed **Feedback Logs**, **Custom Dictionary**, and **Auto-Learn** managers (search + pagination), JSON backup/import, Server Health Tester, and Cloud Sync token setup. |
| `README.txt` | Quick offline installation & usage note bundled inside the ZIP. |

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide React, Motion
- **Backend**: Node.js 22+, Express 4, `tsx`, `@google/genai` (server-side Gemini API)
- **Database**: PostgreSQL (`pg`) + Drizzle ORM (`drizzle-orm`, `drizzle-kit`)
- **Extension**: Chrome / Brave Manifest V3 (Vanilla JS + Shadow DOM, zero external runtime dependencies)
- **Testing & CI**: Node built-in test runner (`node:test` via `tsx --test`), TypeScript strict checking (`tsc --noEmit`), GitHub Actions

---

## Getting Started

### Prerequisites

- **Node.js 22+** (recommended) and `npm`
- A **PostgreSQL** instance (e.g., local Postgres or Google Cloud SQL) for cloud log sync & analytics
- A **Gemini API Key** (`GEMINI_API_KEY`) for server-side AI fallback on `/api/solve`

### Installation & Local Development

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   Copy `.env.example` to `.env` and fill in your values (see [Environment Variables](#environment-variables)):

   ```bash
   cp .env.example .env
   ```

3. **Push the PostgreSQL schema** (first-time DB setup)

   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```

4. **Start the full-stack development server** (Express + Vite middleware on port `3000`)

   ```bash
   npm run dev
   ```

   - Web Studio: `http://localhost:3000/`
   - Analytics & Cloud Log Sync Console: `http://localhost:3000/analytics`
   - Health check: `http://localhost:3000/api/health`

### Production Build & Run

```bash
npm run build
npm start
```

> `npm run build` automatically runs `prebuild` (`scripts/bump-version.ts --auto`) before building the Vite client bundle into `dist/`.

---

## Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Yes (for AI fallback) | Google Gemini API key used exclusively server-side inside `/api/solve`. Never exposed to the browser or extension bundle. |
| `APP_URL` | Optional | Public origin URL where the server is hosted (e.g. `https://your-service.run.app`). Used for default extension endpoint configuration. |
| `LOG_SYNC_TOKEN` | Optional | Pre-configured static sync token for single-owner deployments. If omitted, you can bootstrap and manage revocable database-backed sync tokens from `/analytics`. |
| `SQL_HOST` | Yes (for Cloud Sync) | PostgreSQL host address. |
| `SQL_USER` | Yes (for Cloud Sync) | PostgreSQL username. |
| `SQL_PASSWORD` | Yes (for Cloud Sync) | PostgreSQL password. |
| `SQL_DB_NAME` | Yes (for Cloud Sync) | PostgreSQL database name. |
| `EXTENSION_API_ORIGIN` | Optional (Build-time) | Default backend API origin baked into the packaged ZIP when running `npm run build:extension` (can also be overridden at runtime in Extension Options). |
| `PORT` | Optional | Server port (defaults to `3000`). |

---

## Building & Installing the Extension

### Option 1: Build Locally from Source

```bash
EXTENSION_API_ORIGIN="https://your-deployed-server.example.com" npm run build:extension
```

This runs `scripts/build-extension.ts`, validates the JavaScript syntax of every generated script via `new Function(...)`, verifies the ZIP binary header, and outputs:

- `release/juniors-hints-extension-mv3.zip` (latest alias)
- `release/juniors-hints-extension-v<VERSION>.zip` (versioned archive)
- `release/extension-meta.json` (build metadata)

### Option 2: Download from the Web Studio or GitHub Releases

- Open the running Web Studio at `/` and click **Download Extension ZIP**, or download `juniors-hints-extension-mv3.zip` from the latest GitHub Release.

### Load Unpacked in Chrome or Brave

1. Extract the downloaded `.zip` archive into a dedicated folder.
2. Open `chrome://extensions` (Chrome) or `brave://extensions` (Brave).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder.
5. Open the extension's **Options** page to verify the **API Endpoint**, test server health, and optionally paste your **Cloud Sync Token** from `/analytics`.

---

## HTTP API Reference

### Health & Solver

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Returns server status, app version, Gemini configuration state, and database connectivity. |
| `POST` | `/api/solve` | Public | Server-side Gemini solver for Duolingo challenges (`translate_text`, `word_bank`, `multiple_choice`, `fill_blank`, `match_pairs`, `story_mode`, `story_line`). Enforces word-bank tile alignment, multi-blank extraction, Story Mode word-reordering rules, rejected-answer avoidance, and returns structured candidates + confidence levels. |

### Sync Token Management

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/sync/status` | Public | Reports whether Cloud Sync is initialized and whether a bootstrap token can be created. |
| `POST` | `/api/sync/bootstrap` | One-time | Creates the initial sync token when none exists yet (returns plaintext token once; stores only SHA-256 hash). |
| `GET` | `/api/sync/tokens` | Bearer Sync Token | Lists active and revoked sync tokens (prefix + metadata only, never plaintext hashes). |
| `POST` | `/api/sync/tokens` | Bearer Sync Token | Issues an additional labeled sync token for another browser or device. |
| `DELETE` | `/api/sync/tokens/:id` | Bearer Sync Token | Revokes a sync token by ID. |

### Cloud Logs & Diagnostics

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/logs/verify-token` | Bearer Sync Token | Validates a sync token from the extension options page or `/analytics`. |
| `POST` | `/api/logs/ping` | Bearer Sync Token | Lightweight connectivity & extension version check. |
| `POST` | `/api/logs/upload` | Bearer Sync Token | Upserts batched compact `learning_logs` (screenshots stripped, `domSummary` capped at 900 chars) and `auto_learn_entries` from the extension. |
| `GET` | `/api/logs/cloud` | Bearer Sync Token | Queries cloud logs with filtering by extension version, outcome, vote, device, and pagination. |
| `GET` | `/api/logs/public-report` | Public (Anonymized) | Returns strictly anonymized diagnostic aggregates and paginated log slices (`limit` up to `500`, `offset`) with all user/device identifiers stripped. |

---

## Database Schema

Defined in `src/db/schema.ts` using Drizzle ORM (`pgTable`):

| Table | Purpose | Key Constraints & Indexes |
| :--- | :--- | :--- |
| `users` | Logical owner records scoping sync tokens, logs, and Auto-Learn entries. | `uid` (unique) |
| `sync_tokens` | Multi-device API tokens stored strictly as SHA-256 `token_hash` with `token_prefix`, `label`, `last_used_at`, and `revoked_at`. | `token_hash` (unique), `sync_tokens_user_id_idx` |
| `learning_logs` | Compact learning, feedback, passive shadow evaluation, and Story DOM skeleton (`dom_summary`) records. No base64 screenshots are ever stored. | Unique `(user_id, client_log_id)`, indexes on `(user_id, recorded_at)`, `extension_version`, `device_id`, `passive_outcome` |
| `auto_learn_entries` | Synced EN ↔ IT vocabulary/phrase pairs learned automatically across devices, with deduplicated `seen_count`. | Unique `(user_id, pair_key)`, indexes on `(user_id, uploaded_at)`, `extension_version` |

---

## Testing & Quality Assurance

Run TypeScript typechecking and all unit/contract test suites:

```bash
# Typecheck entire project
npm run lint

# Run core solver, extension contract, and Story Mode unit tests
npm test

# Run routing tests as well
npx tsx --test src/core/routes.test.ts
```

### What the Test Suites Cover

- **`src/core/solverEngine.test.ts`**: Bilingual lexicon & glossary lookups, word-bank alignment, multi-blank extraction & formatting, `tapComplete` / `gapFill` cloze edge cases, Match Pairs direction & auto-fill, passive shadow self-evaluation, Golden Replay Benchmark (`100%` pass requirement), unsupported-course detection, compact cloud log sanitization, dark-mode regression checks, SemVer/Changelog helpers, and `new Function(...)` syntax validation for all generated extension scripts.
- **`src/core/storyHelpers.test.ts`**: EN & IT Story instruction classification (`tap_word_meaning`, `arrange_words`, `match_pairs`, `fill_blank`, `comprehension`), unlabelled word-chip arrange disambiguation, compact Story diagnostic skeleton formatting (`<= 560` chars), 900-char log summary retention, and Option 1 Story Mode extension contracts.
- **`src/core/routes.test.ts`**: Path normalization and document title resolution for `/` and `/analytics`.

---

## Versioning & Automated Releases

This repository follows **[Semantic Versioning 2.0.0](https://semver.org/)** and **[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)**, with `src/core/version.ts` as the single source of truth.

### Version Scripts

| Command | Behavior |
| :--- | :--- |
| `npm run version:auto` | Computes a SHA-256 fingerprint (`SOURCE_FINGERPRINT`) over core source files. If code changed since the last build, automatically bumps the patch version, promotes `## [Unreleased]` entries in `CHANGELOG.md`, and syncs `package.json` + `src/core/version.ts`. |
| `npm run version:patch` | Forces a patch bump (`X.Y.Z+1`). |
| `npm run version:minor` | Forces a minor bump (`X.Y+1.0`). |
| `npm run version:major` | Forces a major bump (`X+1.0.0`). |

### GitHub Actions Release Pipeline

`.github/workflows/release-extension.yml` runs automatically on pushes to `main` (and via `workflow_dispatch`):

1. Installs dependencies on Node.js 22.
2. Runs `npm run lint` and `npm test`.
3. Builds the MV3 extension ZIP via `npm run build:extension` (using optional repository Actions variable `EXTENSION_API_ORIGIN`).
4. Publishes/updates the `latest` GitHub Release with both `juniors-hints-extension-mv3.zip` and `juniors-hints-extension-v<VERSION>.zip`.

---

## Privacy, Security & Current Scope

- **Never Auto-Submits Answers**: Even when **Answer Insertion (`Masukkan Jawaban`)** is enabled, the extension only fills text inputs or selects choices/tiles; the learner always reviews and presses Duolingo's **Check** or **Continue** button manually.
- **Zero Secrets in the Extension**: `GEMINI_API_KEY` stays exclusively on the server. Cloud Sync tokens are stored as SHA-256 hashes in PostgreSQL, kept out of local JSON backups, and stored only in `window.sessionStorage` when entered in `/analytics`.
- **Local-Only Screenshots**: Dislike diagnostic screenshots stay strictly inside `chrome.storage.local` on the user's machine and are stripped before any compact log upload.
- **Language Scope**: Currently tailored for **English ↔ Italian (`EN ↔ IT`)** Duolingo courses. Non-EN↔IT courses are automatically paused so Auto-Learn and logs remain accurate.

---

## Changelog

See [CHANGELOG.md](./CHANGELOG.md) for the complete version-by-version release history.
