# Changelog

All notable changes to **Junior's Hints — Study Helper for Duolingo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.6.21] - 2027-01-01

### Added
- **Unified Multi-Layer QA Gate (`npm run qa:fast`, `npm run qa:e2e`, `npm run qa`)**: Added extension/background/server contract tests (JS syntax validation across all generated files, ZIP integrity, `background.js` VM log compaction round-trip, and `dictionary.js` parity) and a 5-scenario real headless Chromium E2E runner covering isolated correction/bug-report `<iframe>` typing, `match_pairs` auto-click, `word_bank` capitalization, `fill_blank` extraction, and `Story Mode` standby/hold/release lifecycle.

### Fixed
- **Word-Bank Auto-Click Case Sensitivity (`Masukkan Jawaban`)**: Caught by the new Chromium E2E suite — updated `insertAnswerIntoDuolingo` to prefer exact case-sensitive tile matches (`"He"` vs `"he"`) before falling back to case-insensitive matching so auto-clicking respects sentence capitalization.

## [2.6.20] - 2026-12-29

### Added
- **Detailed `match_pairs` Auto-Click Debug Telemetry (`insertDebug`)**: Added compact, privacy-safe `insertDebug` diagnostics captured during `Masukkan Jawaban` (and pre-fill tile DOM structure snapshots on `match_pairs`) flowing from `content.js` → `background.js` `summarizeDomSnapshotForUpload` → Cloud SQL `dom_summary` (root attr, column split `L/R`, per-pair activation method `K/C/P/F`, disabled count, and sample tile DOM attributes), plus automatic diagnostic log recording if 0 tiles react.
- **Bundled EN↔IT Vocabulary Additions (`#643`, `#644`)**: Added `Let's exercise!` ↔ `Facciamo esercizio!` and `He likes exercising after work.` ↔ `A lui piace fare esercizio dopo il lavoro.`.
- **Automated `match_pairs` Auto-Click Regression Suite (`RUNTIME 19` & `RUNTIME 20`)**: Added tests simulating realistic Duolingo `challenge-match` CSS-class-only keyboard selection (verifying zero double-toggle deselections on cognates `puzzle -> puzzle` and `hobby -> hobby`), `.click()` fallback with `"reading"`/`"play"` tiles, and honest failure auto-debug logging.

### Fixed
- **`match_pairs` Auto-Click Double-Toggle Cancellation (`#652`, `#237`)**: Replaced `aria-pressed`-only selection checks with full DOM/class/computed-style/disabled state-diff detection (`captureTileVisualState`) before and after `pressKeyboardDigit`, stopping immediately when keyboard selection changes tile state instead of firing a redundant `.click()` that immediately deselected the tile.
- **`match_pairs` Word Filtering, Column Split, & Story Scoping (`#120`, `#652`)**: Unified `match_pairs` button collection with `getTapTokenButtonsClassified` (eliminating `isAudioOrIconButton` false-positives that dropped words like `"reading"`/`"play"`/`"speak"`), partitioned tiles by left/right column coordinates so cognates (`puzzle -> puzzle`, `hobby -> hobby`) match across columns cleanly, added `pointerdown`→`click` fallback (`dispatchPointerClick`), fixed Story Mode `match_pairs` LCA container scoping, and prevented false `"5 pasangan dipilih!"` toasts when 0 tiles reacted.

## [2.6.19] - 2026-12-29

### Added
- **Isolated Extension `<iframe>` Panel for Manual Correction & Bug Report (`feedback-modal.html`, `feedback-modal.js`, `feedback-modal.css`)**: Permanently decoupled all typing inputs (`Isi Benar` & `Lapor Bug`) out of `#juniors-hints-shadow-host` into a standalone cross-origin `chrome-extension://` `<iframe>` (`#juniors-hints-feedback-portal`) communicating via validated `instanceId` `postMessage` — making it physically impossible for Duolingo capture-phase keyboard listeners or main-card re-renders to steal focus or block typing, while freezing the target question snapshot so users can finish typing even if Duolingo advances.
- **Hidden Collapsible Bug Report / Note Entry (`Lapor Bug`)**: Added a subtle `Lapor Bug` button in the extension header (available on all screens including `Mode Story · Siaga` and `Kursus Belum Didukung`) that opens the isolated panel directly on the `Lapor Bug / Catatan` tab, logging `userNote` into `feedbackLogs` and Cloud SQL `domSummary` (clamped up to 1200 chars) without ever polluting Auto-Learn or `userCorrectAnswer`.
- **Automated Manual Correction, Typing & Lifecycle Regression Suite (`correctionTyping.test.ts`)**: Added static invariants and real isolated-iframe + Shadow DOM + event-propagation + async AI race + SPA lifecycle tests covering cross-origin typing isolation, frozen-snapshot submission, exercise transition unfreezing, non-lesson route closing, official-answer visibility, post-Check Dislike skip, `fill_blank` boundary extraction, Story answered-card hold, Story 4-word arrange vs `Complete the next phrase` fill-blank classification, full 36-line speaker-tagged Story context, and word-bank capitalization/synonym/article alignment.
- **Bundled EN↔IT Vocabulary Additions**: Added 27 verified phrases (including `The performer sings very well.` ↔ `L'interprete canta molto bene.`, `That young performer plays the piano.` ↔ `Quel giovane interprete suona il pianoforte.`, `a travel agency` ↔ `un'agenzia di viaggi`, `The event is fantastic, especially tonight's concert.`, `Try to answer the ad today.`, `a nice presenter`, `uno stile realistico`, `un momento unico`, etc.) and 41 missing glossary terms.

### Fixed
- **Auto-Versioning Script Skipped Under Bun Builds**: Chained `tsx scripts/bump-version.ts --auto` directly inside `package.json` `"build"` and `"build:extension"` scripts (instead of npm-only `prebuild`) and added `src/core/storyHelpers.ts` to tracked files so every core edit bumps the patch version deterministically across `src/core/version.ts`, `package.json`, `CHANGELOG.md`, and generated extension packages.
- **Story Mode `"Complete the next phrase"` Misclassified as Arrange Words (`#638`)**: Updated `classifyStoryInstruction` and `shouldTreatTokensAsArrange` (core + `dictionary.js`) so `"Complete the next phrase"` / `"Completa la prossima frase"` classifies strictly as `fill_blank` instead of `word_bank` (`arrange_words`).
- **Word-Bank Synonym & Italian Indefinite Article Alignment (`#576`, `#579`, `#590`)**: Added curated word-bank synonym rescue (`interpreter`/`artist` ↔ `performer`, `interprete` ↔ `artista`, `host`/`announcer` → `presenter`, `advertisement`/`commercial` → `ad`, `tune` → `melody`) and Italian indefinite article rescue (`un'`/`un`/`una`/`uno` → `"a"`/`"an"`) in `alignWordBankToTiles` (core + `background.js`).
- **Story Mode Comprehension AI Accuracy & Full Transcript Context**: Expanded Story transcript capture from 14–16 lines up to 36 lines (and raised `/api/solve` JSON body limit to `32kb`), inferred missing speaker names from Duolingo avatar `img[alt]`/`src`/`[aria-label]`/`[data-character]`, removed misleading `Course direction` headers on Story comprehension prompts, and required `storyEvidence` before `primaryAnswer` in `/api/solve` schema so Gemini verifies exact dialogue evidence before choosing an answer.
- **Story 4-Word Arrange vs Empty Drop-Zone Misclassification**: Updated `shouldTreatTokensAsArrange` and `detectStoryMode` to distinguish standalone empty Story drop-zones (`"___"` / `"Lin: ___"`, `blankFixedWordCount < 2`) from genuine cloze sentences and guard against outer stray text inputs, so 4-word arrange tasks (`["Vik,", "la", "gente", "se ne va"]`) classify as `word_bank` (`Susun Kata`) instead of 1-word `fill_blank`.
- **Story Card Reverting Immediately to `Mode Story · Siaga` on Answer**: Held active/answered Story challenge cards (including Dislike, `Isi Benar`, and `Buka Panel Koreksi Terpisah`) while `storyElementCount` remains unchanged after tapping an answer, releasing cleanly to `Mode Story · Siaga` once `Continue` appends the next Story element.
- **Story Same-Language Inline Tap-Word Fallback & Duplicate Choices**: Deduplicated duplicate Story inline choice buttons (`["mezzo", "Nessuno", "mezzo", "cornetto"]`) and enhanced `queryPublicTranslationFallback` with same-language translation comparison and semantic synonym expansion (`zero people` ↔ `nobody`/`Nessuno`, `music` ↔ `melody`/`melodia`).
- **Word-Bank Capitalization Selection**: Updated `alignWordBankToTiles` (core + `background.js`) and `matchWordBankLocally` (`dictionary.js`) to prefer capitalized tiles at sentence position 0 and lowercase tiles mid-sentence (`"He said he had finished"` instead of `"he said He had finished"`).
- **Popup Freeze on Exercise Transition & Stuck Overlay on Non-Lesson Routes**: Removed inline Shadow DOM inputs so the main overlay can never freeze `scanAndRender()` on exercise transitions, checked real visibility in `isCheckBannerVisible()`, and added SPA route exit monitoring (`isNonLessonDuolingoRoute` + `popstate`/`hashchange`/1s URL heartbeat) so leaving `/lesson` to `/learn` immediately flushes logs and closes the main popup while keeping an open isolated feedback portal intact until the user finishes submitting.
- **Dislike After Official Solution & Official Solution Visibility**: Skipped redundant AI re-evaluation when `session.duolingoOfficialAnswer` is already captured or the Check banner is visible (while still recording Dislike & optional screenshot), and ensured `scanDuolingoCheckBanner()` records and visibly renders `Solusi resmi Duolingo: ...` in `#pd-context` for both `correct` and `incorrect` verdicts (including in-place updates).
- **`fill_blank` Full-Sentence Leak**: Added Strategy 1.5 (Boundary-Anchor Span Extraction) in `solverEngine.ts`, `background.js`, and `dictionary.js` so sentences with optional pronouns/possessives (`"Uso la sedia come meglio posso."` vs `"Io uso la mia sedia ___ che posso."`) extract only the missing blank (`"come meglio"`), plus a strict `queryPublicTranslationFallback` safety net that never returns a full sentence as `primaryAnswer` for `fill_blank`.
- **Gemini AI Timeout Failover (`/api/solve`)**: Added per-model attempt timeouts (`10.5s` primary / `15s` final) and `TIMEOUT` transient error matching in `server.ts` so a stalled primary model fails over to the next configured model before the extension's 20s fetch aborts.
- **Real Duolingo `/lesson` Story Interactive Widget Detection**: Extended `detectStoryMode` and `findActiveChallengeRootForFill` to detect live trailing interactive widgets (`*-challenge-tap-token`, choices, text inputs, match pairs) mounted as siblings outside `[data-test="stories-element"]` while ignoring previously answered blocks above trailing dialogue (`hasFollowingDialogueElement`).
- **Story Mode Dislike on `story_line`**: Prevented `handleDislikeFeedback` on `story_line` from downgrading back to `story_standby`.

### Changed
- **Story Mode Overhaul (Interactive-Only + Active-Block Isolation)**: Stopped automatic Gemini API calls on passive dialogue lines; while reading dialogue, the floating card now enters a calm zero-API standby state (`Mode Story · Siaga`) with an optional **`Terjemahkan Dialog Ini`** button for on-demand dialogue translation.
- **Explicit 5-Type Story Classification & Active-Block Scoping**: Locked Story DOM scanning and `Masukkan Jawaban` strictly to the active trailing Story block, added `classifyStoryInstruction` and `shouldTreatTokensAsArrange` so unlabelled word-arrange chips (`pagine / Sono / solo / quaranta`) are classified as `word_bank` instead of multiple choice, prevented `tap_word_meaning` from bleeding `blankTemplate` from earlier dialogue, and ignored dotted/dashed hover-hint underlines in blank detection.
- **Story Mode DOM Black-Box Diagnostics & Stability**: Added compact privacy-safe Story DOM skeleton capture (`storySkeleton`, plus outer sibling-widget summaries, up to 1200 chars in `domSummary`) on Story feedback/Dislike logs, added Story word-reordering prompt rules on `/api/solve`, and smoothed Story scan debounce (`380ms`) and route/Story heartbeat (`1000ms`).

## [2.6.17] - 2026-12-21

### Changed
- Pembaruan otomatis kode inti dan sinkronisasi paket ekstensi.

## [2.6.16] - 2026-12-21

### Added
- **Auto-pause for unsupported Duolingo language courses**: Detects non-EN↔IT courses via challenge `lang` attributes, non-Latin scripts (Hangul, Kana/CJK, Cyrillic, Arabic, etc.), explicit target-language headers, and Story URLs, pausing AI calls, Auto-Learn, and logging while displaying a calm info card.
- Added 9 verified EN↔IT phrases (`un modulo breve`, `Ti divertivi con la tua famiglia?`, `Sono solo quaranta pagine.`, etc.) and 13 missing glossary words (including `german` ↔ `tedesco`) to the bundled dictionary.

### Fixed
- **Match Pairs auto-answer (`Masukkan Jawaban`)**: Fixed `canInsertAnswerForData` and `insertAnswerIntoDuolingo` reading `data.pairs` instead of `data.matchedPairs`, enabling one-click pair matching in standard lessons and Story Mode.
- **Manual correction typing isolation**: Stopped Duolingo global keyboard listeners from intercepting keystrokes in `#pd-correct-input`, paused `scanAndRender` and Story Mode's 1.1s heartbeat while typing, stopped `session.gaveUp` from recreating the input, and auto-focused `#pd-correct-input` when opened.
- **Glued `tapComplete` hidden sizing spans & `userSub` pollution**: Stripped concatenated option tokens (`daycouchjuicename`, `firecheesesoaptime`, `surfsellswimsee`, `jewelrylaundrypainrest`) into clean `___` blanks and excluded bottom choice-bank buttons when `[data-test="word-bank"]` is absent.
- **Story Mode Italian & arrange challenges**: Added Italian tap-word keywords (`seleziona`, `significa`, `opzione`) and prevented `findActiveStoryChoiceGroup` from stealing Story arrange tap-tokens (`pagine Sono solo quaranta`) as single-choice options.

## [2.6.15] - 2026-12-20

### Fixed
- Preserved single-space word separators across empty horizontal layout spacer spans in `extractGapFillBlankTemplate` (`"We clean ___ day."`) and allowed `detectChallenge` to fall back to extracted `tapComplete`/`gapFill` templates when Duolingo omits `dir="ltr"` on the prompt container.

## [2.6.14] - 2026-12-20

### Fixed
- **Dislike UX (instant & non-blocking)**: Clicking **Dislike** no longer waits for tab screenshot capture or hides **Like**, **Dislike**, **Isi Benar**, **Masukkan Jawaban**, or **Salin Jawaban**. The manual correction box now opens immediately (0ms), captures screenshots asynchronously in the background, preserves typed drafts across re-renders, and discards stale AI retry responses if the user submits a manual correction or clicks **Like** first.
- **False `eval_mismatch` on `fill_blank` and "Another correct solution" banners**: Kept `blankTemplate` intact when Duolingo disables inputs post-Check, paused post-Check DOM re-detection while the Check banner is visible, and updated `evaluatePassiveShadowOutcome` so `verdict === 'correct'` with a matching user submission always evaluates as `eval_match` even when Duolingo displays *"Another correct solution"* or *"Meaning:"*.
- **`challenge-tapComplete` ("Riempi gli spazi vuoti" with word-bank tokens)**: Added dedicated detection and blank-template extraction (`extractTapCompleteBlankTemplate`) that strips hidden sizing spans (`did didn'tnot`), supports **Masukkan Jawaban** tapping tiles in order, aligns tap-complete blanks on `/api/solve`, and prevents Auto-Learn pollution.
- **`challenge-gapFill` triple fake blanks**: Removed overly broad empty-element matching in `extractGapFillBlankTemplate` so layout spacer nodes no longer produce fake `___` slots (fixing `"We ___ clean ___ day ___."` -> `"We clean ___ day."`).
- **`word_bank` tile coverage & transient AI retry**: Added idiomatic tile rewrites (`penso di no`, `a lot`, `As for`), multi-candidate server-side tile alignment, dangling-word confidence guards, and 1 fast retry on transient 5xx/network errors in `queryGeminiServer`.

### Added
- Promoted 37 clean verified bilingual phrase pairs and 29 vocabulary words (including `habit` → `abitudine`) from live v2.6.13 sessions into the bundled `BILINGUAL_LEXICON` and `WORD_GLOSSARY_EN_TO_IT`.

## [2.6.13] - 2026-12-20

### Fixed
- Fixed `isNodeTextVisiblyHidden` alpha regex matching 3-channel `rgb(0, 0, 0)` black text as transparent and `isDuolingoInputMirrorNode` skipping `<label>` wrappers containing active `<input>` fields, verified end-to-end in headless Chromium.

## [2.6.12] - 2026-12-20

### Fixed
- Fixed `extractBlankTemplate` on Duolingo `challenge-completeReverseTranslation` capturing hidden sizing-mirror nodes (`_word_`) instead of climbing to the real visible sentence container, which caused `fill_blank` extraction to fail and **Masukkan Jawaban** to type the entire sentence into single-word blank inputs.
- Added strict missing-word-only isolation and a full-sentence safety guardrail in **Masukkan Jawaban** (while keeping full sentence context displayed underneath in the popup), supporting both single-blank and multi-blank inputs.
- Fixed Duolingo `challenge-gapFill` ("Fill in the blank" / "Riempi lo spazio vuoto" with 3 choices) by extracting a stable `___` cloze template and instructing `/api/solve` to choose the exact in-language option instead of translating the gapped sentence.
- Prevented Auto-Learn pollution from single-word fill-in-the-blank answers, `gapFill` choices, and `_mirror_` / `___` artifacts across both passive Duolingo banner capture and manual user corrections (reconstructing complete sentences before saving).
- Eliminated redundant Gemini timeouts on `match_pairs` / `listen_match` via a `<400ms` online bipartite fast-path on first attempt and raised server AI request timeout from 12s to 20s.

### Added
- Promoted 46 verified bilingual phrase pairs and 47 verified vocabulary words from live production logs & Auto-Learn directly into the bundled `BILINGUAL_LEXICON` and `WORD_GLOSSARY_EN_TO_IT`.

### Removed
- Removed the unused optional **Nama Perangkat** (`deviceLabel`) input and button from the extension popup, options page, sync upload payload, and web dashboard device selector.

## [2.6.11] - 2026-12-20

### Changed
- Polished remaining "offline" / "Permanen" wording in Auto-Learn labels across the extension dictionary notes and web companion popup/dictionary views.

## [2.6.10] - 2026-12-20

### Changed
- Renamed **Auto-Learn Offline** to **Auto-Learn** across the Chromium extension (popup, options page, floating overlay) and web companion app.

### Added
- Bundled **Auto-Learn** vocabulary entries (`learnedEntries`) into the extension's automatic cloud sync (`POST /api/logs/upload`), persisted them in Cloud SQL (`auto_learn_entries`), and exposed anonymized paginated Auto-Learn entries in `GET /api/logs/public-report` (`autoLearnLimit` / `autoLearnOffset`) as well as the dashboard summary and JSON export.
- Added immediate lesson-completion log flushing (`FLUSH_LOGS_ON_LESSON_COMPLETE`) whenever a Duolingo lesson finishes (plus `pagehide` and `visibilitychange` safety-net flushes) so trailing logs and newly learned pairs upload immediately without waiting for debounce timers.

## [2.6.9] - 2026-12-20

### Added
- Added a rate-limited, strictly anonymized read-only analysis endpoint (`GET /api/logs/public-report`) with full `offset`/`limit` pagination (up to 500 logs per pull, returning `totalMatched`, `hasMore`, and `nextOffset`) that strips device IDs, device labels, user IDs, and tokens so live extension logs can be read and analyzed sequentially without sharing secrets.
- Added 1-click **Salin JSON** and **Unduh JSON** buttons in `CloudSyncPanel`.

## [2.6.8] - 2026-12-20

### Added
- Added an optional manual **Masukkan Jawaban** button to the Duolingo floating popup (with live **Batal** cancel support and an `enableAnswerInsert` toggle in Popup and Options): types character-by-character via the browser's native text input pipeline (`document.execCommand('insertText')`) without tampering with Duolingo/React internals, prioritizes Duolingo's keyboard number shortcuts (`1`–`9`/`0`) for Multiple Choice, Story choices, Word Bank, and Match Pairs with paced click fallback, hides automatically on Speaking / Listen Match / passive Story dialogue, and never presses Check/Continue.

## [2.6.7] - 2026-12-20

### Changed
- Reorganized the Extension Options page (`options.html`, `options.css`, `options.js`) into dedicated tabbed sub-views (`Pengaturan Umum`, `Laporan Umpan Balik`, `Kamus Kustom`, `Auto-Learn Offline`) with URL hash navigation, summary launcher cards, search/category filtering, page-size selectors, and pagination (lifting the previous 30-item feedback display cap) in both light and dark modes.

## [2.6.6] - 2026-12-19

### Changed
- Hardened custom popup scrollbar styling with explicit light and dark `::-webkit-scrollbar` track/thumb rules across `content.js`, `popup.css`, `options.css`, and `src/index.css` for consistent rendering across Chromium desktop browsers.

## [2.6.5] - 2026-12-19

### Changed
- Added custom slim, rounded, theme-matched scrollbars (light & dark mode, arrow-free in Chromium with Firefox fallback) across the floating Duolingo overlay popup (`content.js`), extension action popup (`popup.css`), extension options page (`options.css`), and web preview popup (`AutoSuggestPopup.tsx`).

## [2.6.4] - 2026-12-19

### Fixed
- Fixed Story Mode multi-blank (`aaa ... bbb ...`) regression where the second blank failed to resolve and suggestions kept repeating the first blank: added `inspectStoryBlankSlot` and visible-text inspection (`collectVisibleText`/`isNodeTextVisiblyHidden`) in `content.js` so already-filled Story blank slots and locked inputs preserve their filled word instead of being reset to `___`, while hidden-width placeholder slots remain recognized as unfilled blanks.
- Fixed mixed and trailing ellipsis template handling (`aaa ... bbb ...`, `aaa ___ bbb ...`, `aaa word1 bbb ...?`) across `solverEngine.ts`, `server.ts`, `dictionary.js`, `background.js`, and `content.js` while keeping dramatic pause ellipses (e.g. `Aspetta...`) untouched.
- Improved Story Mode blank/choice pairing: excluded tap-token and choice button text from `extractStoryBlankTemplateFromElement`, widened preceding-element blank lookup for progressive 2-blank flows, expanded `MutationObserver` attribute filters (`aria-checked`, `aria-pressed`, `aria-selected`, `readonly`), and updated `/api/solve` + `background.js` guardrails to handle both all-blank word trays and single-active-blank progressive choices cleanly.

## [2.6.3] - 2026-12-18

### Fixed
- Restored full dark mode support across the Chromium extension action popup (`popup.css`/`popup.js`), extension options page (`options.css`/`options.js`), and web toolbar preview (`ExtensionToolbarPopup.tsx`), automatically respecting both manual **Tema Popup Hints** selection and browser `prefers-color-scheme: dark`.
- Fixed dark mode detection regressions in `content.js` and `popupLayout.ts`: inspected active challenge / `#root` / `main` stage containers before `body`/`html`, added CSS Color 4 `color(srgb ...)` luminance parsing, prevented `color-scheme: light dark` false positives, and re-synced theme state on DOM/root mutations.
- Replaced hardcoded light inline styles on low-confidence hints, official Duolingo solution callouts, and extension options status banners with theme-aware CSS classes, and enabled `color-scheme: dark` on dark Shadow DOM popup cards for matching dark scrollbars.

## [2.6.2] - 2026-12-18

### Fixed
- Fixed critical regression where `max-width: 100vw` on `body` in `popup.css` collapsed the Chromium extension action popup into a narrow vertical column; restored explicit `width: 360px; min-width: 360px;` on `html, body` and switched normal text labels from `overflow-wrap: anywhere` to `break-word`.

## [2.6.1] - 2026-12-18

### Fixed
- Prevented header controls, feedback buttons, action buttons, choice chips, and long text from overflowing outside the popup frame in the floating Duolingo overlay (`content.js`), extension action popup (`popup.css`), and web preview popup (`AutoSuggestPopup.tsx`).
- Scoped extension Shadow DOM button sizing to `.actions > button`, added `overflow: hidden` / `overflow-x: hidden` and `overflow-wrap: anywhere`, enabled wrapping on header/feedback/action bars, aligned anchored viewport margin (`16px`) with `max-width: calc(100vw - 32px)`, and moved edge resize handles strictly inside the popup boundary.

## [2.6.0] - 2026-12-18

### Changed
- Enabled zero-config automatic compact log upload by default for all installed extensions (with a simple opt-out checkbox in Popup and Options), removing the requirement for end users to paste a secret token into the browser extension.
- Kept the server's private secret token strictly for owner-only log viewing and token management in the web dashboard (`GET /api/logs/cloud`, `/api/sync/tokens`).

### Added
- `POST /api/logs/ping` endpoint and extension **Tes Koneksi Log** check for verifying log server connectivity without exposing private tokens.
- Per-device `client_log_id` namespacing (`deviceId:clientLogId`) in Cloud SQL so logs from different users and devices never overwrite each other while preserving idempotent per-device updates.

### Security
- Protected write-only extension log ingestion (`POST /api/logs/upload`, `POST /api/logs/ping`) with required `X-Juniors-Client: juniors-hints-ext` client header, strict extension/Duolingo/same-host origin validation, per-IP request rate limiting (30 req/min), hourly log volume caps (400 logs/hr per IP, 250 logs/hr per device), 128 KB payload limit, and server-side screenshot stripping.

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
