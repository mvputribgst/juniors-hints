import { useCallback, useEffect, useState } from 'react';
import {
  CourseDirection,
  getSimulatorLessons,
  LessonChallenge,
  LexiconEntry,
} from './core/bilingualData';
import {
  buildBackupPayload,
  createCustomLexiconEntry,
  loadCustomEntries,
  loadLearnedEntries,
  mergeLexiconLists,
  parseAndValidateBackupJson,
  saveCustomEntries,
  saveLearnedEntries,
  upsertLearnedEntry,
} from './core/customDictionary';
import {
  AiTraceStatus,
  ConfidenceLevel,
  DislikedAnswersMap,
  DuolingoVerdict,
  FeedbackRecord,
  MAX_FEEDBACK_LOGS,
  addRejectedAnswer,
  applyOfficialDuolingoVerdictToLogs,
  applyUserCorrectionToLogs,
  buildFeedbackAnalysisReport,
  createFeedbackRecord,
  loadDislikedAnswers,
  loadFeedbackLogs,
  makeFeedbackChallengeKey,
  mergeDislikedAnswersMaps,
  mergeFeedbackLogs,
  normalizeFeedbackText,
  pruneOldScreenshots,
  saveDislikedAnswers,
  saveFeedbackLogs,
} from './core/feedbackStore';
import { createExtensionZipBytes } from './core/extensionGenerator';
import { APP_VERSION, EXTENSION_ZIP_FILENAME } from './core/version';
import {
  POPUP_MAX_HEIGHT,
  POPUP_MAX_WIDTH,
  POPUP_MIN_HEIGHT,
  POPUP_MIN_WIDTH,
  sanitizePopupDimension,
  sanitizePopupPosition,
  sanitizeThemeMode,
} from './core/popupLayout';
import {
  ANALYTICS_PATH,
  HOME_PATH,
  PageRoute,
  getDocumentTitleForRoute,
  resolveRouteFromPathname,
} from './core/routes';
import { AppView, TopBar } from './components/TopBar';
import { copyTextToClipboard } from './components/AutoSuggestPopup';
import {
  DuolingoSimulator,
  SimulatorFeedbackEvent,
} from './components/DuolingoSimulator';
import {
  ExtensionSettings,
  ExtensionToolbarPopup,
} from './components/ExtensionToolbarPopup';
import { DictionaryView } from './components/DictionaryView';
import { AnalyticsView } from './components/AnalyticsView';
import { ExtensionCodeView } from './components/ExtensionCodeView';
import { InstallGuideView } from './components/InstallGuideView';

export default function App() {
  const [pageRoute, setPageRoute] = useState<PageRoute>(() =>
    typeof window !== 'undefined'
      ? resolveRouteFromPathname(window.location.pathname)
      : 'home'
  );
  const [activeView, setActiveView] = useState<AppView>('simulator');
  const [activeLessonIndex, setActiveLessonIndex] = useState(0);
  const [customEntries, setCustomEntries] = useState<LexiconEntry[]>(() =>
    loadCustomEntries()
  );
  const [learnedEntries, setLearnedEntries] = useState<LexiconEntry[]>(() =>
    loadLearnedEntries()
  );
  const [feedbackLogs, setFeedbackLogs] = useState<FeedbackRecord[]>(() =>
    loadFeedbackLogs()
  );
  const [dislikedAnswers, setDislikedAnswers] = useState<DislikedAnswersMap>(() =>
    loadDislikedAnswers()
  );
  const [settings, setSettings] = useState<ExtensionSettings>(() => {
    const defaults: ExtensionSettings = {
      autoSuggest: true,
      showGrammar: true,
      compactMode: false,
      aiFallback: true,
      autoLearn: true,
      direction: 'auto',
      popupPosition: 'near-challenge',
      popupWidth: null,
      popupHeight: null,
      themeMode: 'auto',
      captureScreenshotOnDislike: true,
    };
    try {
      const raw = window.localStorage.getItem('juniors_hints_ui_prefs_v1');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        ...defaults,
        popupPosition: sanitizePopupPosition(
          parsed?.popupPosition,
          defaults.popupPosition
        ),
        popupWidth: sanitizePopupDimension(
          parsed?.popupWidth,
          POPUP_MIN_WIDTH,
          POPUP_MAX_WIDTH
        ),
        popupHeight: sanitizePopupDimension(
          parsed?.popupHeight,
          POPUP_MIN_HEIGHT,
          POPUP_MAX_HEIGHT
        ),
        themeMode: sanitizeThemeMode(parsed?.themeMode, defaults.themeMode),
        captureScreenshotOnDislike:
          typeof parsed?.captureScreenshotOnDislike === 'boolean'
            ? parsed.captureScreenshotOnDislike
            : defaults.captureScreenshotOnDislike,
      };
    } catch {
      return defaults;
    }
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    saveCustomEntries(customEntries);
  }, [customEntries]);

  useEffect(() => {
    saveLearnedEntries(learnedEntries);
  }, [learnedEntries]);

  useEffect(() => {
    saveFeedbackLogs(feedbackLogs);
  }, [feedbackLogs]);

  useEffect(() => {
    saveDislikedAnswers(dislikedAnswers);
  }, [dislikedAnswers]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'juniors_hints_ui_prefs_v1',
        JSON.stringify({
          popupPosition: settings.popupPosition,
          popupWidth: settings.popupWidth ?? null,
          popupHeight: settings.popupHeight ?? null,
          themeMode: settings.themeMode,
          captureScreenshotOnDislike: settings.captureScreenshotOnDislike,
        })
      );
    } catch {
      // ignore storage quota failures
    }
  }, [
    settings.popupPosition,
    settings.popupWidth,
    settings.popupHeight,
    settings.themeMode,
    settings.captureScreenshotOnDislike,
  ]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<ExtensionSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (patch.direction) {
        setActiveLessonIndex(0);
      }
    },
    []
  );

  const handleAddCustomEntry = useCallback(
    (en: string, it: string, grammarNote?: string) => {
      const entry = createCustomLexiconEntry({ en, it, grammarNote });
      setCustomEntries((prev) => [entry, ...prev]);
      showToast(`Tersimpan di Kamus Kustom: "${entry.en}" ↔ "${entry.it}"`);
    },
    [showToast]
  );

  const handleRemoveCustomEntry = useCallback(
    (id: string) => {
      setCustomEntries((prev) => prev.filter((item) => item.id !== id));
      showToast('Entri dihapus dari Kamus Kustom.');
    },
    [showToast]
  );

  const handleAutoLearnEntry = useCallback(
    (en: string, it: string, grammarNote?: string) => {
      setLearnedEntries((prev) =>
        upsertLearnedEntry(prev, { en, it, grammarNote })
      );
    },
    []
  );

  const handleRemoveLearnedEntry = useCallback(
    (id: string) => {
      setLearnedEntries((prev) => prev.filter((item) => item.id !== id));
      showToast('Entri dihapus dari Auto-Learn.');
    },
    [showToast]
  );

  const handleClearLearnedEntries = useCallback(() => {
    setLearnedEntries([]);
    showToast('Riwayat Auto-Learn telah dibersihkan.');
  }, [showToast]);

  const handleRemoveLearnedPair = useCallback(
    (prompt: string, answer: string, direction: CourseDirection) => {
      const enNorm = normalizeFeedbackText(direction === 'en-it' ? prompt : answer);
      const itNorm = normalizeFeedbackText(direction === 'en-it' ? answer : prompt);
      if (!enNorm || !itNorm) return;
      setLearnedEntries((prev) =>
        prev.filter(
          (entry) =>
            !(
              normalizeFeedbackText(entry.en) === enNorm &&
              normalizeFeedbackText(entry.it) === itNorm
            )
        )
      );
    },
    []
  );

  const handleRecordFeedback = useCallback(
    (event: SimulatorFeedbackEvent) => {
      const { challenge } = event;
      const record = createFeedbackRecord({
        vote: event.vote,
        attemptNumber: event.attemptNumber,
        gaveUp: event.gaveUp,
        challengeType: challenge.type,
        directionMode: event.directionMode,
        resolvedDirection: challenge.direction,
        promptText: challenge.prompt,
        suggestedAnswer: event.suggestedAnswer,
        rejectedAnswers: event.rejectedAnswers,
        source: event.source,
        choiceIndex: event.choiceIndex,
        choices: challenge.choices,
        wordBank: challenge.wordBank,
        leftColumn: challenge.leftColumn,
        rightColumn: challenge.rightColumn,
        storyContext: challenge.storyLines?.map((l) => `${l.speaker}: ${l.text}`),
        aiStatus: event.aiStatus,
        rawCandidates: event.rawCandidates,
        confidenceLevel: event.confidenceLevel,
        screenshotDataUrl: event.screenshotDataUrl,
        screenshotMeta: event.screenshotMeta,
      });

      setFeedbackLogs((prev) =>
        pruneOldScreenshots([record, ...prev].slice(0, MAX_FEEDBACK_LOGS))
      );

      if (event.vote === 'dislike' && event.suggestedAnswer.trim()) {
        const key = makeFeedbackChallengeKey(
          challenge.type,
          challenge.direction,
          challenge.prompt
        );
        setDislikedAnswers((prev) =>
          addRejectedAnswer(prev, key, event.suggestedAnswer)
        );
      }

      if (event.vote === 'like') {
        if (
          settings.autoLearn &&
          event.suggestedAnswer.trim() &&
          challenge.prompt.trim() &&
          challenge.type !== 'match_pairs' &&
          challenge.type !== 'story_mode'
        ) {
          const en =
            challenge.direction === 'en-it'
              ? challenge.prompt
              : event.suggestedAnswer;
          const it =
            challenge.direction === 'en-it'
              ? event.suggestedAnswer
              : challenge.prompt;
          handleAutoLearnEntry(en, it, 'Terverifikasi oleh klik Like pengguna');
        }
        showToast('Terima kasih! Jawaban ditandai benar (Like) & disimpan.');
      } else if (event.gaveUp) {
        showToast(
          '3× Dislike tercatat — laporan diagnostik tersedia di halaman Analytics.'
        );
      }
    },
    [settings.autoLearn, handleAutoLearnEntry, showToast]
  );

  const handleDuolingoVerdict = useCallback(
    (params: {
      challenge: LessonChallenge;
      verdict: DuolingoVerdict;
      officialAnswer?: string;
      suggestedAnswer: string;
      source: string;
      aiStatus?: AiTraceStatus;
      rawCandidates?: string[];
      confidenceLevel?: ConfidenceLevel;
    }) => {
      const { challenge, verdict, officialAnswer, suggestedAnswer, source } = params;
      const cleanOfficial = (officialAnswer || '').trim();
      const canLearn =
        settings.autoLearn &&
        challenge.type !== 'match_pairs' &&
        challenge.type !== 'story_mode' &&
        challenge.prompt.trim().length > 0;

      setFeedbackLogs((prev) =>
        applyOfficialDuolingoVerdictToLogs(prev, {
          challengeType: challenge.type,
          directionMode: settings.direction,
          resolvedDirection: challenge.direction,
          promptText: challenge.prompt,
          suggestedAnswer,
          source,
          verdict,
          officialAnswer: cleanOfficial || undefined,
          learnedToDictionary: Boolean(canLearn && (cleanOfficial || (verdict === 'correct' && suggestedAnswer.trim()))),
          choices: challenge.choices,
          wordBank: challenge.wordBank,
          aiStatus: params.aiStatus,
          rawCandidates: params.rawCandidates,
          confidenceLevel: params.confidenceLevel,
        })
      );

      if (verdict === 'correct') {
        if (canLearn && params.confidenceLevel !== 'low' && suggestedAnswer.trim()) {
          const en =
            challenge.direction === 'en-it' ? challenge.prompt : suggestedAnswer;
          const it =
            challenge.direction === 'en-it' ? suggestedAnswer : challenge.prompt;
          handleAutoLearnEntry(en, it, 'Terverifikasi benar oleh Duolingo Check');
        }
        return;
      }

      if (verdict === 'incorrect' && cleanOfficial) {
        if (
          suggestedAnswer.trim() &&
          normalizeFeedbackText(suggestedAnswer) !== normalizeFeedbackText(cleanOfficial)
        ) {
          handleRemoveLearnedPair(
            challenge.prompt,
            suggestedAnswer,
            challenge.direction
          );
        }
        if (canLearn) {
          const en =
            challenge.direction === 'en-it' ? challenge.prompt : cleanOfficial;
          const it =
            challenge.direction === 'en-it' ? cleanOfficial : challenge.prompt;
          handleAutoLearnEntry(en, it, 'Solusi resmi dari banner Duolingo');
        }
        showToast(`Solusi resmi Duolingo tertangkap otomatis: "${cleanOfficial}"`);
      }
    },
    [
      settings.autoLearn,
      settings.direction,
      handleAutoLearnEntry,
      handleRemoveLearnedPair,
      showToast,
    ]
  );

  const handleSubmitUserCorrection = useCallback(
    (params: {
      challenge: LessonChallenge;
      suggestedAnswer: string;
      source: string;
      correctAnswer: string;
    }) => {
      const { challenge, suggestedAnswer, source, correctAnswer } = params;
      const cleanCorrect = correctAnswer.trim();
      if (!cleanCorrect) return;

      setFeedbackLogs((prev) =>
        applyUserCorrectionToLogs(prev, {
          challengeType: challenge.type,
          directionMode: settings.direction,
          resolvedDirection: challenge.direction,
          promptText: challenge.prompt,
          suggestedAnswer,
          source,
          correctAnswer: cleanCorrect,
          choices: challenge.choices,
          wordBank: challenge.wordBank,
        })
      );

      if (suggestedAnswer.trim()) {
        handleRemoveLearnedPair(challenge.prompt, suggestedAnswer, challenge.direction);
      }

      const canLearn =
        settings.autoLearn &&
        challenge.type !== 'match_pairs' &&
        challenge.type !== 'story_mode' &&
        challenge.prompt.trim().length > 0;

      if (canLearn) {
        const en =
          challenge.direction === 'en-it' ? challenge.prompt : cleanCorrect;
        const it =
          challenge.direction === 'en-it' ? cleanCorrect : challenge.prompt;
        handleAutoLearnEntry(en, it, 'Koreksi jawaban benar oleh pengguna');
      }

      showToast(
        canLearn
          ? `Koreksi benar tersimpan ke log & Auto-Learn: "${cleanCorrect}"`
          : `Koreksi benar tersimpan ke log analisis: "${cleanCorrect}"`
      );
    },
    [
      settings.direction,
      settings.autoLearn,
      handleRemoveLearnedPair,
      handleAutoLearnEntry,
      showToast,
    ]
  );

  const handleExportCompactFeedbackReport = useCallback(() => {
    const report = buildFeedbackAnalysisReport(feedbackLogs, dislikedAnswers, {
      includeScreenshots: false,
    });
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `juniors-hints-feedback-analysis-v${report.extensionVersion}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(
      `Laporan ringkas v${report.extensionVersion} diekspor (${feedbackLogs.length} catatan).`
    );
  }, [feedbackLogs, dislikedAnswers, showToast]);

  const handleExportFeedbackReport = useCallback(() => {
    const report = buildFeedbackAnalysisReport(feedbackLogs, dislikedAnswers, {
      includeScreenshots: true,
    });
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `juniors-hints-feedback-full-v${report.extensionVersion}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(
      `Laporan lengkap (+screenshot) v${report.extensionVersion} diekspor (${feedbackLogs.length} catatan).`
    );
  }, [feedbackLogs, dislikedAnswers, showToast]);

  const handleCopyFeedbackReport = useCallback(async () => {
    const report = buildFeedbackAnalysisReport(feedbackLogs, dislikedAnswers, {
      includeScreenshots: false,
    });
    await copyTextToClipboard(JSON.stringify(report, null, 2));
    showToast(`Laporan JSON ringkas v${report.extensionVersion} disalin — siap ditempel untuk dianalisis.`);
  }, [feedbackLogs, dislikedAnswers, showToast]);

  const handleClearFeedbackLogs = useCallback(() => {
    setFeedbackLogs([]);
    setDislikedAnswers({});
    showToast('Laporan umpan balik Like/Dislike telah dibersihkan.');
  }, [showToast]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setPageRoute(resolveRouteFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = getDocumentTitleForRoute(pageRoute, activeView);
  }, [pageRoute, activeView]);

  const handleSelectPublicView = useCallback((view: AppView) => {
    setActiveView(view);
    setPageRoute((prev) => {
      if (prev !== 'home' && typeof window !== 'undefined') {
        if (window.location.pathname !== HOME_PATH) {
          window.history.pushState({ route: 'home' }, '', HOME_PATH);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return 'home';
    });
  }, []);

  const handleOpenAnalytics = useCallback((scrollToFeedback = false) => {
    setPageRoute('analytics');
    if (typeof window !== 'undefined') {
      if (resolveRouteFromPathname(window.location.pathname) !== 'analytics') {
        window.history.pushState({ route: 'analytics' }, '', ANALYTICS_PATH);
      }
      if (scrollToFeedback) {
        window.setTimeout(() => {
          const el = document.getElementById('feedback-analytics-panel');
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }, 60);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, []);

  const handleOpenFeedbackReport = useCallback(() => {
    handleOpenAnalytics(true);
  }, [handleOpenAnalytics]);

  const handleExportBackup = useCallback(() => {
    const payload = buildBackupPayload({
      preferences: settings,
      customEntries,
      learnedEntries,
      feedbackLogs,
      dislikedAnswers,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'juniors-hints-backup.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(
      `Cadangan diekspor (${customEntries.length} kustom, ${learnedEntries.length} auto-learn, ${feedbackLogs.length} umpan balik).`
    );
  }, [settings, customEntries, learnedEntries, feedbackLogs, dislikedAnswers, showToast]);

  const handleImportBackupFile = useCallback(
    async (file: File) => {
      try {
        if (file.size > 8_000_000) {
          showToast('Gagal impor: ukuran file melebihi batas 8 MB.');
          return;
        }
        const text = await file.text();
        const parsed = parseAndValidateBackupJson(text);
        if (!parsed.valid) {
          showToast(parsed.error ?? 'Berkas cadangan tidak valid.');
          return;
        }

        if (parsed.preferences) {
          setSettings((prev) => ({
            ...prev,
            autoSuggest: parsed.preferences?.autoSuggest ?? prev.autoSuggest,
            showGrammar: parsed.preferences?.showGrammar ?? prev.showGrammar,
            compactMode: parsed.preferences?.compactMode ?? prev.compactMode,
            aiFallback: parsed.preferences?.aiFallback ?? prev.aiFallback,
            autoLearn: parsed.preferences?.autoLearn ?? prev.autoLearn,
            direction: parsed.preferences?.direction ?? prev.direction,
            popupPosition: parsed.preferences?.popupPosition ?? prev.popupPosition,
            popupWidth:
              parsed.preferences?.popupWidth !== undefined
                ? parsed.preferences.popupWidth
                : prev.popupWidth,
            popupHeight:
              parsed.preferences?.popupHeight !== undefined
                ? parsed.preferences.popupHeight
                : prev.popupHeight,
            themeMode: parsed.preferences?.themeMode ?? prev.themeMode,
            captureScreenshotOnDislike:
              parsed.preferences?.captureScreenshotOnDislike ??
              prev.captureScreenshotOnDislike,
          }));
          if (parsed.preferences.direction) {
            setActiveLessonIndex(0);
          }
        }

        const importedCustom = parsed.customEntries ?? [];
        const importedLearned = parsed.learnedEntries ?? [];
        const importedFeedback = parsed.feedbackLogs ?? [];
        const importedDisliked = parsed.dislikedAnswers ?? {};

        if (importedCustom.length > 0) {
          setCustomEntries((prev) => mergeLexiconLists(prev, importedCustom, 2000));
        }
        if (importedLearned.length > 0) {
          setLearnedEntries((prev) => mergeLexiconLists(prev, importedLearned, 5000));
        }
        if (importedFeedback.length > 0) {
          setFeedbackLogs((prev) => mergeFeedbackLogs(prev, importedFeedback));
        }
        if (Object.keys(importedDisliked).length > 0) {
          setDislikedAnswers((prev) =>
            mergeDislikedAnswersMaps(prev, importedDisliked)
          );
        }

        showToast(
          `Data dipulihkan (${importedCustom.length} kustom, ${importedLearned.length} auto-learn, ${importedFeedback.length} umpan balik).`
        );
      } catch {
        showToast('Gagal membaca berkas JSON cadangan.');
      }
    },
    [showToast]
  );

  const handleScrollToSettingsPanel = useCallback(() => {
    const el = document.getElementById('extension-settings-panel');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleDownloadExtension = useCallback(() => {
    const zipBytes = createExtensionZipBytes(window.location.origin);
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    const blob = new Blob([copy], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = EXTENSION_ZIP_FILENAME;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Paket ${EXTENSION_ZIP_FILENAME} (v${APP_VERSION}) berhasil diunduh.`);
  }, [showToast]);

  const activeLessons = getSimulatorLessons(settings.direction);
  const activeChallenge =
    activeLessons[activeLessonIndex] ?? activeLessons[0];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeView={pageRoute === 'home' ? activeView : null}
        onSelectView={handleSelectPublicView}
        onDownloadExtension={handleDownloadExtension}
      />

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-5">
        {pageRoute === 'analytics' ? (
          <AnalyticsView
            feedbackLogs={feedbackLogs}
            dislikedAnswers={dislikedAnswers}
            onExportCompactFeedbackReport={handleExportCompactFeedbackReport}
            onExportFeedbackReport={handleExportFeedbackReport}
            onCopyFeedbackReport={handleCopyFeedbackReport}
            onClearFeedbackLogs={handleClearFeedbackLogs}
            onBackHome={() => handleSelectPublicView('simulator')}
            onCopied={(text) => showToast(`Tersalin: "${text}"`)}
          />
        ) : (
          <>
            {activeView === 'simulator' && (
              <div className="space-y-4">
                {/* Concise Workbench Header */}
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                      Junior's Hints — Study Helper for Duolingo
                    </h1>
                    <p className="text-sm text-slate-600 mt-1 max-w-3xl">
                      <span className="font-semibold text-orange-600">Don't tell Duo.</span>{' '}
                      Ekstensi Chrome & Brave untuk Duolingo Inggris ↔ Italia—dengan deteksi bahasa otomatis per soal, Kamus Kustom, Fallback AI + Auto-Learn, dan tombol salin instan.
                    </p>
                  </div>
                  <p className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                    8 skenario lesson · Mode Story · Manifest V3
                  </p>
                </div>

                {/* Two-Zone Educational Sandbox Layout */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  <div className="lg:col-span-8">
                    <DuolingoSimulator
                      settings={settings}
                      customEntries={customEntries}
                      learnedEntries={learnedEntries}
                      dislikedAnswers={dislikedAnswers}
                      activeLessonIndex={activeLessonIndex}
                      onSelectLessonIndex={setActiveLessonIndex}
                      onAddCustomEntry={handleAddCustomEntry}
                      onAutoLearnEntry={handleAutoLearnEntry}
                      onRemoveLearnedPair={handleRemoveLearnedPair}
                      onRecordFeedback={handleRecordFeedback}
                      onDuolingoVerdict={handleDuolingoVerdict}
                      onSubmitUserCorrection={handleSubmitUserCorrection}
                      onOpenFeedbackReport={handleOpenFeedbackReport}
                      onOpenSettings={handleScrollToSettingsPanel}
                      onUpdateSettings={handleUpdateSettings}
                      onCopied={(text) => showToast(`Tersalin: "${text}"`)}
                    />
                  </div>

                  <div className="lg:col-span-4 lg:sticky lg:top-20">
                    <ExtensionToolbarPopup
                      settings={settings}
                      activeChallenge={activeChallenge}
                      customEntries={customEntries}
                      learnedEntries={learnedEntries}
                      onUpdateSettings={handleUpdateSettings}
                      onAddCustomEntry={handleAddCustomEntry}
                      onAutoLearnEntry={handleAutoLearnEntry}
                      onClearLearnedEntries={handleClearLearnedEntries}
                      onExportBackup={handleExportBackup}
                      onImportBackupFile={handleImportBackupFile}
                      onOpenSettingsPage={() => handleSelectPublicView('dictionary')}
                      onCopied={(text) => showToast(`Tersalin: "${text}"`)}
                    />
                  </div>
                </div>
              </div>
            )}

            {activeView === 'dictionary' && (
              <DictionaryView
                customEntries={customEntries}
                learnedEntries={learnedEntries}
                onAddCustomEntry={handleAddCustomEntry}
                onRemoveCustomEntry={handleRemoveCustomEntry}
                onRemoveLearnedEntry={handleRemoveLearnedEntry}
                onClearLearnedEntries={handleClearLearnedEntries}
                onExportBackup={handleExportBackup}
                onImportBackupFile={handleImportBackupFile}
                onCopied={(text) => showToast(`Tersalin: "${text}"`)}
              />
            )}

            {activeView === 'code' && (
              <ExtensionCodeView
                onDownloadExtension={handleDownloadExtension}
                onCopied={(text) => showToast(`Kode ${text} tersalin ke papan klip.`)}
              />
            )}

            {activeView === 'install' && (
              <InstallGuideView
                onDownloadExtension={handleDownloadExtension}
                onCopied={(text) => showToast(`Alamat ${text} tersalin.`)}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <p>Junior's Hints — Don't tell Duo · Ekstensi belajar bahasa Inggris ↔ Italia untuk Duolingo di Chrome & Brave.</p>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => handleSelectPublicView('code')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Inspeksi Kode
            </button>
            <button
              type="button"
              onClick={() => handleSelectPublicView('install')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Panduan Pemasangan
            </button>
            <a
              href={ANALYTICS_PATH}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                handleOpenAnalytics(false);
              }}
              aria-current={pageRoute === 'analytics' ? 'page' : undefined}
              className={`transition-colors ${
                pageRoute === 'analytics'
                  ? 'text-slate-900 font-medium underline underline-offset-4'
                  : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              Analytics
            </a>
            <button
              type="button"
              onClick={handleDownloadExtension}
              className="font-semibold text-sky-700 hover:text-sky-800 transition-colors cursor-pointer"
            >
              Unduh ZIP
            </button>
          </div>
        </div>
      </footer>

      {/* Quiet Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg max-w-sm"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
