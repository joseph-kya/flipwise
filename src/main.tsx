import { bulkEdit, type BulkAction } from './search/bulkCards';
import { PracticeEntries } from './ai/AskEntry';
import { parseChatRoute } from './ai/chatScope';
import { openRouterReturnHash } from './ai/connect';
import { useGame } from './game/store';
import { applyModeChoice, currentChoice } from './game/ui/applyChoice';
import { bossScopeId } from './game/catalog';
import { clearedBossScopes, HUNGRY_FULLNESS } from './game/state';
import {
  bossHref,
  canLaunchLectureBoss,
  canLaunchSubjectBoss,
  recommendBossTarget,
} from './game/ui/bossTarget';

/** The warm, orange-leaning palette game mode switches gradients to. */
const GAME_PALETTE = 'ember';
import { PracticeBackdrop, isImmersivePractice } from './quiz/PracticeBackdrop';
import { State } from 'ts-fsrs';
import { ErrorBoundary } from './ErrorBoundary';
import { plural } from './plural';
import { mediaType } from './anki/mediaType';
import { ContentContext } from './contentCatalog';
import { stableCardId, mergeImport, type ImportedData } from './anki/types';
import type { CardStatus } from './cardStatus';
import { isStudyEligible, studyDay, queue, queueCounts, replay } from './scheduler';
import { secondsPerAnswer } from './answerTime';
import {
  applyDemoStudy,
  loadDemoStudy,
  queueLimits,
  saveDemoStudy,
  type DemoStudyStore,
  type StudyLimits,
} from './studyOptions';
import { StudyLoadingPlaceholder } from './study/StudyLoadingPlaceholder';
import { openReviewStorage, type LogStorage } from './reviewStorage';
import { AccountController } from './sync/account';
import { hasRealDecks, restoreProgress, isOnboardingComplete, markOnboardingComplete, shouldShowOnboarding } from './onboarding/flow';
import { Onboarding, useOnline } from './onboarding/Onboarding';
import { starterImport } from './onboarding/starterPack';
import { CATCHUP_BACKLOG, dueCount } from './catchup';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
} from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { type Subject } from './demoSubjects';
import './style.css';
import './gradient/gradient.css';
import { Ambient, installPageVisibility, useGradientState } from './gradient/Ambient';
import './pwa/runtime';
import { UpdatePrompt } from './pwa/InstallApp';
import { type ReviewEvent } from './reviewLog';
import { aggregateByDay, MIN_STREAK, streak, toStudyDateKey } from './calendar/dailyStats';
import type { RangeKey, SubjectFilter } from './insights/aggregate';
import {
  applyAppearance,
  loadSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  type AppearanceSettings,
  type EffectiveMotion,
} from './settings';
import {
  dismissPersistWarning,
  getPersistenceStatus,
  isPersistWarningDismissed,
  requestPersistentStorage,
  subscribePersistence,
} from './sync/persist';
import type { LibraryBackup } from './anki/backup';
import { dailyBackups } from './safety/dailyBackup';
import { checkLibraryIntegrity, shouldSkipAutoBackup, type IntegrityReport } from './safety/integrity';
import { SafetyBanner } from './safety/SafetyBanner';
import { AnimatedNumber } from './motion';
import {
  Button,
  CalendarTabIcon,
  CheckIcon,
  FlameIcon,
  Group,
  NotesTabIcon,
  PageHeader,
  PlusIcon,
  SectionHeader,
  SettingsTabIcon,
  SlidersIcon,
  SubjectTile,
  subjectColor,
  SubjectsTabIcon,
  TodayTabIcon,
} from './ui';
import { LessonRows, SubjectGroup } from './SubjectsGroup';
import { SubjectNotes } from './notes/SubjectNotes';
import {
  findScrollContainer,
  isSubjectsIndexHash,
  loadOpenSubjectIds,
  pruneOpenSubjectIds,
  readScrollTop,
  saveOpenSubjectIds,
  shouldKeepSubjectsSnapshot,
  type SubjectsReturnSnapshot,
} from './subjectsState';
import { canonicalize, findByRouteParam, resolve as resolveRoute, safeDecodeParam, splitRouteHash } from './routes';
import { usesBundledNotes } from './notes/bundled';
import { fetchNoteDocument, fetchNotesIndex, NoteOpenContext, parseNotesHash, peekNoteDocument, prefetchNoteDocument, type NoteOpenTarget } from './notes/sourceLink';

const loadNotesApp = () => import('./notes/NotesApp');
const loadStudySession = () => import('./study/StudySession');
const loadStudyOptionsSheet = () => import('./study/StudyOptionsSheet');
const loadProgressPage = () => import('./progress/ProgressPage');
const loadInsightsRoute = () => import('./insights/InsightsRoute');
const loadCatchupPage = () => import('./CatchupPage');
const loadSettingsScreen = () => import('./settingsPages');
const loadImportPage = () => import('./anki/ImportPage');
const loadAiGuidePage = () => import('./AiGuidePage');
const loadAiImportSheet = () => import('./ai-import/AiImportSheet');
const loadAiImportFlow = () => import('./ai-import/AiImportFlow');
const loadHowItWorksPage = () => import('./onboarding/HowItWorksPage');
const loadGameHome = () => import('./game/ui/GameHome');
const loadBossRoundPage = () => import('./game/ui/BossRoundPage');
const loadModePicker = () => import('./game/ui/ModePicker');
const loadChatPage = () => import('./ai/ChatPage');
const loadPracticePage = () => import('./quiz/PracticePage');
const loadPowerUpPage = () => import('./ai/PowerUpPage');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function preloadableLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  let Resolved: T | null = null;
  let promise: Promise<{ default: T }> | null = null;
  const preload = () => {
    if (!promise) {
      promise = loader()
        .then((mod) => {
          Resolved = mod.default;
          return mod;
        })
        .catch((err) => {
          promise = null;
          throw err;
        });
    }
    return promise;
  };
  const Lazy = lazy(preload);
  const Component = (props: ComponentProps<T>) =>
    Resolved ? <Resolved {...props} /> : <Lazy {...props} />;
  return Object.assign(Component, {
    preload,
    isLoaded: () => Resolved !== null,
  });
}

const NotesApp = preloadableLazy(loadNotesApp);
const NotesOverlay = preloadableLazy(() => loadNotesApp().then((m) => ({ default: m.NotesOverlay })));
const StudySession = preloadableLazy(() => loadStudySession().then((m) => ({ default: m.StudySession })));
const StudyOptionsSheet = preloadableLazy(() => loadStudyOptionsSheet().then((m) => ({ default: m.StudyOptionsSheet })));
const ProgressPage = preloadableLazy(() => loadProgressPage().then((m) => ({ default: m.ProgressPage })));
const InsightsRoute = preloadableLazy(() => loadInsightsRoute().then((m) => ({ default: m.InsightsRoute })));
const CatchupPage = preloadableLazy(() => loadCatchupPage().then((m) => ({ default: m.CatchupPage })));
const SettingsScreen = preloadableLazy(() => loadSettingsScreen().then((m) => ({ default: m.SettingsScreen })));
const ImportPage = preloadableLazy(() => loadImportPage().then((m) => ({ default: m.ImportPage })));
const AiGuidePage = preloadableLazy(() => loadAiGuidePage().then((m) => ({ default: m.AiGuidePage })));
const AiImportSheet = preloadableLazy(() => loadAiImportSheet().then((m) => ({ default: m.AiImportSheet })));
const AiImportFlow = preloadableLazy(() => loadAiImportFlow().then((m) => ({ default: m.AiImportFlow })));
const HowItWorksPage = preloadableLazy(() => loadHowItWorksPage().then((m) => ({ default: m.HowItWorksPage })));
const GameHome = preloadableLazy(() => loadGameHome().then((m) => ({ default: m.GameHome })));
const BossRoundPage = preloadableLazy(() => loadBossRoundPage().then((m) => ({ default: m.BossRoundPage })));
const GameSoundSetting = lazy(() => import('./game/ui/GameSound').then((m) => ({ default: m.GameSoundSetting })));
const ModePicker = preloadableLazy(() => loadModePicker().then((m) => ({ default: m.ModePicker })));
const ChatPage = preloadableLazy(() => loadChatPage().then((m) => ({ default: m.ChatPage })));
const PracticePage = preloadableLazy(() => loadPracticePage().then((m) => ({ default: m.PracticePage })));
const PowerUpPage = preloadableLazy(() => loadPowerUpPage().then((m) => ({ default: m.PowerUpPage })));

const todayWeekdayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const todayDateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

function formatTodayLabel(): string {
  const today = new Date();
  return `${todayWeekdayFmt.format(today)}, ${todayDateFmt.format(today)}`;
}

const preloadStudy = () => {
  void StudySession.preload();
};
const preloadBoss = () => {
  void BossRoundPage.preload();
};

const noSubscribe = () => () => undefined;
const noSnapshot = () => null;

export function App() {
  /** The .app root: pointer target for the full-screen Home and practice gradients (as onboarding). */
  const appRef = useRef<HTMLDivElement>(null);
  const { reduced: gradientReduced } = useGradientState();
  const [imported, setImported] = useState<ImportedData | null>(null);
  // Demo decks: an explicit choice wins; otherwise they show only until real decks exist.
  const [showDemoPref, setShowDemoPref] = useState<boolean | null>(() => {
    try { const v = localStorage.getItem('flipwise.showDemo'); return v === 'true' ? true : v === 'false' ? false : null; } catch { return null; }
  });
  const realDecks = hasRealDecks(imported);
  const showDemo = showDemoPref ?? !realDecks;
  const setShowDemo = (value: boolean) => {
    setShowDemoPref(value);
    try { localStorage.setItem('flipwise.showDemo', String(value)); } catch { /* preference stays in memory */ }
  };
  const [demoList, setDemoList] = useState<Subject[]>([]);
  const [demoStudy, setDemoStudy] = useState<DemoStudyStore>(() => loadDemoStudy());
  const showDemoPrefRef = useRef(showDemoPref);
  showDemoPrefRef.current = showDemoPref;
  const demoStudyRef = useRef(demoStudy);
  demoStudyRef.current = demoStudy;
  const [studySheet, setStudySheet] = useState<{ subjectId: string; lectureId?: string } | null>(null);
  const [retainedStudySheet, setRetainedStudySheet] = useState<{ subjectId: string; lectureId?: string } | null>(null);
  const openStudySheet = useCallback((target: { subjectId: string; lectureId?: string }) => {
    setStudySheet(target);
    setRetainedStudySheet(target);
  }, []);
  const [chatDraft, setChatDraft] = useState<string>();
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [retainedAiSheet, setRetainedAiSheet] = useState(false);
  const openAiSheet = useCallback(() => {
    void AiImportSheet.preload();
    setAiSheetOpen(true);
    setRetainedAiSheet(true);
  }, []);
  const subjects = useMemo(
    () => [...(imported?.subjects ?? []), ...(!realDecks || showDemo ? applyDemoStudy(demoList, demoStudy) : [])],
    [imported, realDecks, showDemo, demoList, demoStudy],
  );
  const [likelyOnboarding] = useState(() => !isOnboardingComplete());
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [catchupActive, setCatchupActive] = useState(false);
  const [noteOverlay, setNoteOverlay] = useState<NoteOpenTarget | null>(null);
  const online = useOnline();
  const media = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(imported?.media ?? {}).map(([name, bytes]) => [
          name,
          URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mediaType(name) })),
        ]),
      ),
    [imported],
  );
  useEffect(
    () => () => {
      Object.values(media).forEach(URL.revokeObjectURL);
    },
    [media],
  );

  const [hash, setHash] = useState(() => new URLSearchParams(location.search).has('code') ? openRouterReturnHash() : canonicalHashNow());
  // The screen we came from, so pages with more than one way in (Import, AI guide) can go back to it.
  const [prevHash, setPrevHash] = useState<string | null>(null);
  const [openSubjectIds, setOpenSubjectIds] = useState<Set<string>>(() => loadOpenSubjectIds());
  const subjectsReturnSnapshotRef = useRef<SubjectsReturnSnapshot | null>(null);
  const [subjectsReturning, setSubjectsReturning] = useState(false);

  const toggleSubjectOpen = useCallback((id: string) => {
    setOpenSubjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveOpenSubjectIds(next);
      return next;
    });
  }, []);

  const captureSubjectsBeforeNavigate = useCallback(
    (info: { anchorHref: string; subjectId: string; element: HTMLElement }) => {
      if (!isSubjectsIndexHash(location.hash || '#/')) return;
      const container = findScrollContainer(info.element);
      subjectsReturnSnapshotRef.current = {
        scrollTop: readScrollTop(container),
        anchorHref: info.anchorHref,
        subjectId: info.subjectId,
      };
    },
    [],
  );

  const [settings, setSettings] = useState<AppearanceSettings>(() => loadSettings());
  const [osReducedMotion, setOsReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const effectiveMotion: EffectiveMotion = useMemo(
    () => applyAppearance(settings, osReducedMotion),
    [settings, osReducedMotion],
  );

  const [log, setLog] = useState<ReviewEvent[]>([]);
  const storageRef = useRef<LogStorage | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const storageReadyRef = useRef(false);
  storageReadyRef.current = storageReady;
  const [storageNotice, setStorageNotice] = useState('');
  const persistenceStatus = useSyncExternalStore(subscribePersistence, getPersistenceStatus);
  const [persistDismissed, setPersistDismissed] = useState(() => isPersistWarningDismissed());
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport | null>(null);
  const [integrityDismissed, setIntegrityDismissed] = useState(false);
  const [completedStudyKey, setCompletedStudyKey] = useState<string | null>(null);
  const [insightsRange, setInsightsRange] = useState<RangeKey>('90d');
  const [insightsSubject, setInsightsSubject] = useState<SubjectFilter>('all');

  const accountRef = useRef<AccountController | null>(null);
  const [accountVersion, setAccountVersion] = useState(0);
  /** First real decks (import, starter set or sync): the generated demo history has served its purpose. */
  const retireDemoHistory = async (events: ReviewEvent[]) => {
    const demoIds = events.filter((e) => e.demo).map((e) => e.id);
    if (!demoIds.length || !storageRef.current) return events;
    const { markDemoCleared } = await import('./insights/seedDemoHistory');
    markDemoCleared(true);
    return storageRef.current.remove(demoIds);
  };
  const seedDemoIfNeeded = async (
    storage: LogStorage,
    currentEvents: ReviewEvent[],
    decks: ImportedData | null,
    retention: number,
  ): Promise<ReviewEvent[]> => {
    if (currentEvents.length > 0 || hasRealDecks(decks)) return currentEvents;
    const { seedDemoHistoryIfEmpty } = await import('./insights/seedDemoHistory');
    const { events: initialEvents, seeded } = seedDemoHistoryIfEmpty(
      currentEvents,
      new Date(),
      retention,
    );
    if (seeded) {
      try {
        // A union, never a replace: another tab may have stored real reviews meanwhile.
        return await storage.appendMany(initialEvents);
      } catch {
        // Keep seeded demo events in memory if persistence fails.
      }
    }
    return initialEvents;
  };
  const readLibraryBackup = async (): Promise<LibraryBackup> => {
    const storage = storageRef.current!;
    const snapshot = await storage.sync?.load();
    return {
      data: snapshot ? snapshot.data : await storage.readDecks(),
      events: snapshot ? snapshot.events : await storage.read(),
      settings: snapshot?.settings ?? loadSettings(),
      showDemo: showDemoPrefRef.current,
      demoStudy: demoStudyRef.current,
      sources: await (await import('./sources/store')).loadSources(),
    };
  };
  const applySynced = (next: { data: ImportedData | null; events: ReviewEvent[] }) => {
    const firstRealDecks = !hasRealDecks(importedRef.current) && hasRealDecks(next.data);
    setImported(next.data);
    setLog(next.events);
    setSettings(loadSettings());
    const report = checkLibraryIntegrity({ decks: next.data, events: next.events });
    setIntegrityReport(report);
    if (firstRealDecks) void retireDemoHistory(next.events).then(setLog).catch(() => undefined);
    if (hasRealDecks(next.data) && !shouldSkipAutoBackup(report, next.data)) {
      void dailyBackups.runIfDue(readLibraryBackup).catch(() => undefined);
    }
  };
  const importedRef = useRef(imported);
  importedRef.current = imported;
  /**
   * `base` is the blob `data` was derived from (import pages derive from the `imported` of the
   * render that gave them this callback). Storage applies only that change on top of what is
   * stored now, so a stale copy can never delete what another tab or a sync added meanwhile.
   */
  const commitImport = async (data: ImportedData, events: ReviewEvent[], base: ImportedData | null = imported) => {
    const storage = storageRef.current;
    if (!storage) throw new Error('Storage is not ready.');
    const firstRealDecks = !hasRealDecks(importedRef.current) && hasRealDecks(data);
    let stored = await storage.importDecks(data, events, base);
    if (firstRealDecks) stored = await retireDemoHistory(stored);
    const savedDecks = (await storage.readDecks()) ?? data;
    setImported(savedDecks);
    setLog(stored);
    const report = checkLibraryIntegrity({ decks: savedDecks, events: stored });
    setIntegrityReport(report);
    void requestPersistentStorage();
    if (!shouldSkipAutoBackup(report, savedDecks)) {
      void dailyBackups.runIfDue(readLibraryBackup).catch(() => undefined);
    }
  };
  const updateCardStatus = async (ids: readonly string[], patch: CardStatus) => {
    const base = importedRef.current;
    if (!base) return;
    const selected = new Set(ids);
    const subjects = base.subjects.map(s => ({
      ...s,
      lectures: s.lectures.map(l => ({
        ...l,
        cards: l.cards.map(c => selected.has(stableCardId(s.id, l.id, c)) ? { ...c, ...patch } : c),
      })),
    }));
    await commitImport({ ...base, subjects }, [], base);
  };
  const applyBulkAction = async (ids: readonly string[], action: BulkAction) => {
    const storage = storageRef.current;
    if (!storage) throw new Error('Storage is not ready.');
    const edit = async (mutate: (current: ImportedData) => ImportedData) => {
      await storage.importDecks(mutate, []);
      setImported(await storage.readDecks());
    };
    let undo: ((current: ImportedData) => ImportedData) | undefined;
    await edit(current => {
      const result = bulkEdit(current, ids, action);
      undo = result.undo;
      return result.data;
    });
    return () => edit(undo!);
  };
  const reloadFromStorage = async () => {
    const storage = storageRef.current;
    if (!storage) return;
    applySynced({ data: await storage.readDecks(), events: await storage.read() });
  };

  useEffect(() => {
    void openReviewStorage()
      .then(async ({ storage, fallback }) => {
        storageRef.current = storage;
        const loaded = await storage.read();
        const decks = await storage.readDecks();
        const showOnboard = shouldShowOnboarding({
          completed: isOnboardingComplete(),
          realDecks: hasRealDecks(decks),
          progress: restoreProgress().step,
        });
        setImported(decks);
        setOnboardingOpen(showOnboard);
        const needsDemo = !showOnboard && (!hasRealDecks(decks) || showDemoPref === true);
        if (needsDemo) {
          const { subjects: builtIn } = await import('./demoSubjects');
          setDemoList(builtIn);
        }
        const initialEvents = showOnboard
          ? loaded
          : await seedDemoIfNeeded(storage, loaded, decks, settings.retention);
        setLog(initialEvents);
        setStorageReady(true);
        const account = new AccountController(storage, {
          onApplied: (state) => applySynced(state),
          onReplaced: () => void reloadFromStorage(),
        });
        accountRef.current = account;
        setAccountVersion((v) => v + 1);
        account.start();
        // Another tab changed decks, history or settings (a rating, an import, its sync): show it.
        storage.subscribeExternal(() => void reloadFromStorage());
        window.addEventListener('storage', (e) => {
          if (e.key === SETTINGS_STORAGE_KEY) setSettings(loadSettings());
        });
        if (fallback) {
          setStorageNotice('Using local browser storage because IndexedDB is unavailable.');
        }
        // Deferred so startup renders immediately and integrity / backup never block the UI.
        setTimeout(() => {
          const report = checkLibraryIntegrity({ decks, events: initialEvents });
          setIntegrityReport(report);
          const hasUserData = hasRealDecks(decks) || initialEvents.some((e) => !e.demo);
          if (!showOnboard && hasUserData) {
            void requestPersistentStorage();
          }
          if (!fallback && !showOnboard && !shouldSkipAutoBackup(report, decks)) {
            void dailyBackups.runIfDue(readLibraryBackup).catch(() => undefined);
          }
        }, 0);
      })
      .catch(() => setStorageNotice('Study storage is unavailable. Please reload before studying.'),
      );
  }, []);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!storageReady || onboardingOpen || demoList.length > 0) return;
    if (realDecks && !showDemo) return;
    let active = true;
    void import('./demoSubjects').then(({ subjects: builtIn }) => {
      if (active) setDemoList(builtIn);
    });
    return () => {
      active = false;
    };
  }, [storageReady, onboardingOpen, demoList.length, realDecks, showDemo]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const updateSettings = (patch: Partial<AppearanceSettings>) => {
    setSettings(() => {
      // Patch what is stored, not this tab's copy: another tab may have changed other fields.
      const next = { ...loadSettings(), ...patch };
      saveSettings(next);
      void storageRef.current?.noteSettings(next).catch(() => undefined);
      return next;
    });
  };

  const persistImportedDecks = (nextData: ImportedData, base: ImportedData | null) => {
    importedRef.current = nextData;
    setImported(nextData);
    void storageRef.current?.importDecks(nextData, [], base).catch(() => {
      setStorageNotice('Could not save study options. Please try again.');
    });
  };

  const saveCourseStudy = (subjectId: string, next: StudyLimits | undefined) => {
    const cur = importedRef.current;
    if (cur?.subjects.some((s) => s.id === subjectId)) {
      const updated: ImportedData = {
        ...cur,
        subjects: cur.subjects.map((s) => {
          if (s.id !== subjectId) return s;
          const { study: _old, ...rest } = s;
          return next ? { ...rest, study: next } : rest;
        }),
      };
      persistImportedDecks(updated, cur);
      return;
    }
    setDemoStudy((prev) => {
      const courses = { ...prev.courses };
      if (next) courses[subjectId] = next;
      else delete courses[subjectId];
      const updated = { ...prev, courses };
      saveDemoStudy(updated);
      return updated;
    });
  };

  const saveLectureStudy = (subjectId: string, lectureId: string, next: StudyLimits | undefined) => {
    const cur = importedRef.current;
    if (cur?.subjects.some((s) => s.id === subjectId)) {
      const updated: ImportedData = {
        ...cur,
        subjects: cur.subjects.map((s) => {
          if (s.id !== subjectId) return s;
          return {
            ...s,
            lectures: s.lectures.map((l) => {
              if (l.id !== lectureId) return l;
              const { study: _old, ...rest } = l;
              return next ? { ...rest, study: next } : rest;
            }),
          };
        }),
      };
      persistImportedDecks(updated, cur);
      return;
    }
    const key = `${subjectId}/${lectureId}`;
    setDemoStudy((prev) => {
      const lectures = { ...prev.lectures };
      if (next) lectures[key] = next;
      else delete lectures[key];
      const updated = { ...prev, lectures };
      saveDemoStudy(updated);
      return updated;
    });
  };

  const saveCourseReadGate = (subjectId: string, enabled: boolean) => {
    const cur = importedRef.current;
    if (cur?.subjects.some((s) => s.id === subjectId)) {
      const updated: ImportedData = {
        ...cur,
        subjects: cur.subjects.map((s) => {
          if (s.id !== subjectId) return s;
          const { requireLectureRead: _old, ...rest } = s;
          return enabled ? { ...rest, requireLectureRead: true } : rest;
        }),
      };
      persistImportedDecks(updated, cur);
      return;
    }
    setDemoStudy((prev) => {
      const requireLectureRead = { ...(prev.requireLectureRead ?? {}) };
      if (enabled) requireLectureRead[subjectId] = true;
      else delete requireLectureRead[subjectId];
      const updated: DemoStudyStore = {
        courses: prev.courses,
        lectures: prev.lectures,
        ...(Object.keys(requireLectureRead).length > 0 ? { requireLectureRead } : {}),
        ...(prev.readLectures && Object.keys(prev.readLectures).length > 0 ? { readLectures: prev.readLectures } : {}),
      };
      saveDemoStudy(updated);
      return updated;
    });
  };

  const saveLectureRead = (subjectId: string, lectureId: string, read: boolean) => {
    const cur = importedRef.current;
    if (cur?.subjects.some((s) => s.id === subjectId)) {
      const updated: ImportedData = {
        ...cur,
        subjects: cur.subjects.map((s) => {
          if (s.id !== subjectId) return s;
          return {
            ...s,
            lectures: s.lectures.map((l) => {
              if (l.id !== lectureId) return l;
              const { read: _old, ...rest } = l;
              return read ? { ...rest, read: true } : rest;
            }),
          };
        }),
      };
      persistImportedDecks(updated, cur);
      return;
    }
    const key = `${subjectId}/${lectureId}`;
    setDemoStudy((prev) => {
      const readLectures = { ...(prev.readLectures ?? {}) };
      if (read) readLectures[key] = true;
      else delete readLectures[key];
      const updated: DemoStudyStore = {
        courses: prev.courses,
        lectures: prev.lectures,
        ...(prev.requireLectureRead && Object.keys(prev.requireLectureRead).length > 0
          ? { requireLectureRead: prev.requireLectureRead }
          : {}),
        ...(Object.keys(readLectures).length > 0 ? { readLectures } : {}),
      };
      saveDemoStudy(updated);
      return updated;
    });
  };

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  // Warm the most common lazy routes + notes index during idle once past onboarding,
  // so tab switches and deck opens never flash a chunk-loading fallback.
  useEffect(() => {
    if (!storageReady || onboardingOpen) return;
    let cancelled = false;
    const warm = () => {
      if (cancelled) return;
      void fetchNotesIndex();
      void NotesApp.preload();
      void StudySession.preload();
      void ProgressPage.preload();
      void InsightsRoute.preload();
      void SettingsScreen.preload();
      void StudyOptionsSheet.preload();
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 1500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(id);
      };
    }
    const id = window.setTimeout(warm, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [storageReady, onboardingOpen]);

  useEffect(() => {
    if (!storageReady) return;
    if (subjects.length === 0 && !realDecks && showDemo) return;
    const validIds = new Set(subjects.map((s) => s.id));
    setOpenSubjectIds((prev) => {
      const pruned = pruneOpenSubjectIds(prev, validIds);
      if (pruned.size === prev.size) return prev;
      saveOpenSubjectIds(pruned);
      return pruned;
    });
  }, [storageReady, subjects, realDecks, showDemo]);

  const hashRef = useRef(hash);
  hashRef.current = hash;

  useEffect(() => {
    const commitHash = (nextHash: string) => {
      const currentHash = hashRef.current;
      const prevRoute = currentHash.split('/').slice(0, 3).join('/');
      const nextRoute = nextHash.split('/').slice(0, 3).join('/');
      const isNoteAnchorJump =
        nextHash.startsWith('#/notes/') &&
        currentHash.startsWith('#/notes/') &&
        currentHash.split('#').slice(0, 2).join('#') === nextHash.split('#').slice(0, 2).join('#');

      const leavingSubjects = isSubjectsIndexHash(currentHash) && !isSubjectsIndexHash(nextHash);
      if (leavingSubjects && shouldKeepSubjectsSnapshot(nextHash) && !subjectsReturnSnapshotRef.current) {
        const mainEl = document.getElementById('main');
        subjectsReturnSnapshotRef.current = {
          scrollTop: readScrollTop(findScrollContainer(mainEl)),
        };
      } else if (!shouldKeepSubjectsSnapshot(nextHash)) {
        subjectsReturnSnapshotRef.current = null;
      }

      const isSubjectsReturn =
        isSubjectsIndexHash(nextHash) && subjectsReturnSnapshotRef.current !== null;

      hashRef.current = nextHash;
      flushSync(() => {
        if (prevRoute !== nextRoute) {
          setCompletedStudyKey(null);
        }
        setSubjectsReturning(isSubjectsReturn);
        if (prevRoute !== nextRoute) setPrevHash(currentHash);
        // Modals/sheets live in React state; never let them outlive a route change.
        setNoteOverlay(null);
        setStudySheet(null);
        setAiSheetOpen(false);
        setHash(nextHash);
      });
      if (!isNoteAnchorJump && !isSubjectsReturn) {
        window.scrollTo(0, 0);
      }
    };

    const syncLocationHash = () => {
      const nextHash = canonicalHashNow();
      if (nextHash === hashRef.current) return;
      // When warm data is already in memory and the StudySession chunk is still resolving,
      // keep the current screen (e.g. lecture list) painted instead of flashing a skeleton,
      // then paint the real card on the first frame after the chunk resolves.
      if (nextHash.startsWith('#/study/') && storageReadyRef.current && !StudySession.isLoaded()) {
        void StudySession.preload().finally(() => {
          if (canonicalize(location.hash || '#/') === nextHash) {
            commitHash(nextHash);
          }
        });
        return;
      }
      // Keep the notes list painted until the lecture document is in memory, then
      // paint the reader with content on the first frame (no empty index or skeleton).
      if (nextHash.startsWith('#/notes/')) {
        const noteRoute = parseNotesHash(nextHash);
        if (noteRoute.courseSlug && noteRoute.noteSlug && !peekNoteDocument(noteRoute.courseSlug, noteRoute.noteSlug)) {
          void fetchNoteDocument(noteRoute.courseSlug, noteRoute.noteSlug).finally(() => {
            if (canonicalize(location.hash || '#/') === nextHash) {
              commitHash(nextHash);
            }
          });
          return;
        }
      }
      commitHash(nextHash);
    };

    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      // Restored from bfcache: re-sync hash and drop any stale transient overlays.
      setNoteOverlay(null);
      setStudySheet(null);
      setAiSheetOpen(false);
      syncLocationHash();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncLocationHash();
      }
    };

    window.addEventListener('hashchange', syncLocationHash);
    window.addEventListener('popstate', syncLocationHash);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('hashchange', syncLocationHash);
      window.removeEventListener('popstate', syncLocationHash);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const inOnboardingFlow = onboardingOpen || (!storageReady && likelyOnboarding);
  const parts = useMemo(() => splitRouteHash(hash), [hash]);
  const route = useMemo(() => resolveRoute(hash), [hash]);
  const dataReady = storageReady && !(subjects.length === 0 && !realDecks && showDemo);
  const back = route.parent(prevHash);
  // Notes earns a tab only when imported decks link to the bundled lecture notes (or while on it).
  const bundledNotes = useMemo(() => usesBundledNotes(imported?.subjects ?? []), [imported]);
  const showNotesTab = bundledNotes || route.tab === 'notes';
  // #/add/ai opens the "Import with your AI" sheet over Add cards on arrival.
  useEffect(() => {
    if (hash === '#/add/ai' && storageReady && !onboardingOpen) openAiSheet();
  }, [hash, storageReady, onboardingOpen, openAiSheet]);

  // Preload StudySession + StudyOptionsSheet as soon as user enters Today/Subjects/Study.
  useEffect(() => {
    if (!storageReady || onboardingOpen) return;
    if (parts[0] === '' || parts[0] === 'subjects' || parts[0] === 'study') {
      void StudySession.preload();
    }
    if (parts[0] === 'study' || parts[0] === 'subjects') {
      void StudyOptionsSheet.preload();
    }
  }, [storageReady, onboardingOpen, parts[0]]);
  const catalog = useMemo(
    () =>
      inOnboardingFlow
        ? []
        : subjects.flatMap((s) =>
            s.lectures.flatMap((l, li) =>
              l.cards.map((c, ci) => ({
                ...c,
                cardId: stableCardId(s.id, l.id, c),
                subjectId: s.id,
                lessonId: l.id,
                queuePosition: c.queuePosition ?? li * 1000 + ci,
                dailyNew: s.dailyNew,
              })),
            ),
          ),
    [inOnboardingFlow, subjects],
  );
  // Queue and live counts are memoised on the log and a 15 s time bucket.
  // Answer-button previews never use this bucket (StudySession freezes one timestamp per card presentation).
  const tick = Math.floor(now / 15_000);
  const queueAt = useMemo(() => new Date(tick * 15_000 + 14_999), [tick]);
  const visibleIds = useMemo(() => new Set(catalog.map((c) => c.cardId)), [catalog]);
  const studyLog = useMemo(
    () => (inOnboardingFlow ? [] : log.filter((e) => visibleIds.has(e.cardId))),
    [inOnboardingFlow, visibleIds, log],
  );
  const states = useMemo(
    () => (inOnboardingFlow ? new Map() : replay(log)),
    [inOnboardingFlow, log],
  );
  const editableCardIds = useMemo(() => new Set((imported?.subjects ?? []).flatMap(s =>
    s.lectures.flatMap(l => l.cards.map(c => stableCardId(s.id, l.id, c))),
  )), [imported]);
  const activeStudyDay = studyDay(queueAt);
  const unseenBySubject = useMemo(() => {
    const map = new Map<string, number>();
    if (inOnboardingFlow) return map;
    for (const s of subjects) map.set(s.id, 0);
    for (let i = 0; i < catalog.length; i++) {
      const c = catalog[i];
      if (!isStudyEligible(c, activeStudyDay)) continue;
      const st = states.get(c.cardId);
      if (!st || st.state === State.New) map.set(c.subjectId, (map.get(c.subjectId) ?? 0) + 1);
    }
    return map;
  }, [inOnboardingFlow, subjects, catalog, states, activeStudyDay]);
  const limits = useMemo(
    () => queueLimits(subjects, settings, unseenBySubject, queueAt),
    [subjects, settings, unseenBySubject, queueAt],
  );
  const scheduleBalance = useMemo(
    () => ({ loadBalance: settings.loadBalance, easyDays: settings.easyDays }),
    [settings.loadBalance, settings.easyDays],
  );
  const secPerAnswer = useMemo(
    () => (studySheet ? secondsPerAnswer(log) : 8),
    [studySheet, log],
  );
  const logSignature = `${log.length}:${log.at(-1)?.id ?? ''}`;
  const isStudyRoute = parts[0] === 'study';
  const globalStudy = parts[1] === 'global';
  const routeSubject = useMemo(() => findByRouteParam(subjects, parts[1]), [subjects, parts[1]]);
  const routeLecture = useMemo(
    () => findByRouteParam(routeSubject?.lectures, parts[2]),
    [routeSubject, parts[2]],
  );
  const resolvedSubjectId = routeSubject?.id ?? parts[1] ?? '';
  const resolvedLectureId = routeLecture?.id ?? parts[2] ?? 'all';
  const studySessionKey = isStudyRoute ? `${resolvedSubjectId}/${resolvedLectureId}` : '';
  const available = useMemo(
    () =>
      !isStudyRoute || inOnboardingFlow
        ? []
        : queue(
            catalog.filter(
              (c) =>
                globalStudy ||
                (c.subjectId === resolvedSubjectId && (!parts[2] || parts[2] === 'all' || c.lessonId === resolvedLectureId)),
            ),
            studyLog,
            queueAt,
            limits,
          ),
    [
      isStudyRoute,
      inOnboardingFlow,
      catalog,
      studyLog,
      globalStudy,
      resolvedSubjectId,
      parts[2],
      resolvedLectureId,
      queueAt,
      limits,
    ],
  );
  const cards = storageReady ? available : [];
  const isHomeRoute = parts[0] === '' && !inOnboardingFlow;
  // Today: one queue() pass gives the due counts for the Home focus canvas.
  const todayQueue = useMemo(
    () => (inOnboardingFlow || parts[0] !== '' ? [] : queue(catalog, studyLog, queueAt, limits)),
    [inOnboardingFlow, parts[0], catalog, studyLog, queueAt, limits],
  );
  const todayCounts = useMemo(
    () =>
      todayQueue.length === 0
        ? { total: 0, new: 0, review: 0, learning: 0 }
        : queueCounts(todayQueue, log, states),
    [todayQueue, log, states],
  );
  const backlog = useMemo(
    () => (!inOnboardingFlow && parts[0] === '' ? dueCount(catalog, studyLog, queueAt, states) : 0),
    [inOnboardingFlow, parts[0], catalog, studyLog, states, queueAt],
  );
  const subjectPageQueueCount = useMemo(
    () =>
      parts[0] === 'subjects' && routeSubject && !inOnboardingFlow
        ? queue(catalog.filter((c) => c.subjectId === routeSubject.id), studyLog, queueAt, limits).length
        : 0,
    [parts[0], routeSubject, inOnboardingFlow, catalog, studyLog, queueAt, limits],
  );
  const subjectPageBacklog = useMemo(
    () =>
      parts[0] === 'subjects' && routeSubject && !inOnboardingFlow
        ? dueCount(catalog.filter((c) => c.subjectId === routeSubject.id), studyLog, queueAt, states)
        : 0,
    [parts[0], routeSubject, inOnboardingFlow, catalog, studyLog, queueAt, states],
  );

  const todayKey = toStudyDateKey(new Date(now));
  // Streak is only rendered on Home and the Session Complete screen — skip full daily aggregation on every active study rating.
  const needsStreak =
    (parts[0] === '' || (isStudyRoute && (cards.length === 0 || completedStudyKey === studySessionKey))) &&
    !inOnboardingFlow;
  const dailyAggregate = useMemo(
    () => (needsStreak ? aggregateByDay(log) : new Map()),
    [needsStreak, log],
  );
  const streakStats = useMemo(
    () => (needsStreak ? streak(dailyAggregate, todayKey) : { current: 0, longest: 0 }),
    [needsStreak, dailyAggregate, todayKey],
  );

  // Game mode: paws come from real (non-demo) reviews only.
  const gameLog = useMemo(() => log.filter((e) => !e.demo), [log]);
  const game = useGame(gameLog);
  const gameOn = game.state.mode === 'game' && !!game.state.puppy;
  const gameHome = isHomeRoute && gameOn;
  const puppy = gameOn ? game.state.puppy : undefined;
  const gameReward = puppy ? {
    name: puppy.name,
    hungry: (game.condition?.fullness ?? Infinity) < HUNGRY_FULLNESS,
    earnedTotal: game.earnedTotal,
  } : undefined;
  const clearedBosses = useMemo(
    () => (gameOn ? clearedBossScopes(game.state) : new Set<string>()),
    [gameOn, game.state],
  );
  const bossTarget = useMemo(
    () => (gameHome && dataReady ? recommendBossTarget(subjects, states, clearedBosses, queueAt) : null),
    [gameHome, dataReady, subjects, states, clearedBosses, queueAt],
  );
  const isBossRoute = route.screen === 'boss';
  const bossSubject = useMemo(
    () => (isBossRoute ? findByRouteParam(subjects, route.params[1]) : undefined),
    [isBossRoute, subjects, route.params],
  );
  const bossLecture = useMemo(
    () =>
      isBossRoute && route.params[2] && route.params[2] !== 'all'
        ? findByRouteParam(bossSubject?.lectures, route.params[2])
        : undefined,
    [isBossRoute, bossSubject, route.params],
  );
  const bossSubjectId = bossSubject?.id ?? (route.params[1] ? safeDecodeParam(route.params[1]) : '');
  const bossLectureId = bossLecture?.id ?? (route.params[2] ? safeDecodeParam(route.params[2]) : 'all');

  // Game mode wears a warm palette and orange accent everywhere (sheets, heroes, practice) without touching the
  // saved choice: switching back to Focus restores the user's own palette.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.gradientPalette = gameOn ? GAME_PALETTE : settings.gradientPalette;
    root.dataset.accent = gameOn ? 'orange' : settings.accent;
  }, [gameOn, settings, effectiveMotion]);

  useEffect(() => {
    const root = document.documentElement;
    if (isHomeRoute && !gameOn) root.dataset.homeBg = 'on';
    else delete root.dataset.homeBg;
    if (gameHome) root.dataset.game = 'on';
    else delete root.dataset.game;
    return () => {
      delete root.dataset.homeBg;
      delete root.dataset.game;
    };
  }, [isHomeRoute, gameOn, gameHome]);

  const demoReviewCount = useMemo(
    () => (route.screen === 'settings' && route.params[0] === 'data' ? log.reduce((sum, e) => sum + (e.demo ? 1 : 0), 0) : 0),
    [route, log],
  );

  const clearDemoHistory = async () => {
    const { markDemoCleared } = await import('./insights/seedDemoHistory');
    markDemoCleared(true);
    setLog(log.filter((e) => !e.demo));
    if (storageRef.current) {
      try {
        setLog(await storageRef.current.remove(log.filter((e) => e.demo).map((e) => e.id)));
      } catch {
        setStorageNotice('Could not clear demo history. Please try again.');
      }
    }
  };

  const accountSnapshot = useSyncExternalStore(
    accountRef.current?.subscribe ?? noSubscribe,
    accountRef.current?.getSnapshot ?? noSnapshot,
  );
  void accountVersion;
  const studyLoading = isStudyRoute && !storageReady;
  const studyActiveOrLoading =
    studyLoading ||
    (isStudyRoute && storageReady && (globalStudy || Boolean(routeSubject)) && cards.length > 0) ||
    (isStudyRoute && completedStudyKey === studySessionKey);
  const notesRoute = useMemo(() => parseNotesHash(hash), [hash]);
  const isNotesReader = parts[0] === 'notes' && Boolean(notesRoute.noteSlug);
  const notesWashColor =
    parts[0] === 'notes' && notesRoute.courseSlug && !notesRoute.noteSlug
      ? subjectColor(notesRoute.courseSlug)
      : undefined;
  // Subject pages, study and catch-up carry the subject's colour (top wash, progress).
  const washSubject = (parts[0] === 'subjects' || parts[0] === 'study' || parts[0] === 'catchup') && routeSubject && !globalStudy
    ? routeSubject
    : undefined;
  const washColor = washSubject ? subjectColor(washSubject.id, washSubject.name) : notesWashColor;
  // Quiz, Test me and chat are full-screen: no tab bar, no desktop top bar (the back link is the way out).
  const immersive = isImmersivePractice(parts);
  const showTabBar = !studyActiveOrLoading && !(catchupActive && parts[0] === 'catchup') && !isBossRoute && !noteOverlay && !immersive;
  const isTopTabRoute = route.isTabRoot;
  const routeScreenKey =
    parts[0] === 'notes'
      ? `notes:${notesRoute.courseSlug ?? ''}:${notesRoute.noteSlug ?? ''}`
      : isStudyRoute
        ? `study:${studySessionKey}`
        : isBossRoute
          ? `boss:${bossSubjectId}/${bossLectureId}`
          : route.screen === 'add'
            ? 'add'
            : parts.slice(0, 3).join('/') || 'today';

  if (!storageReady && likelyOnboarding) {
    return <div className="onboarding" aria-busy="true" />;
  }

  if (onboardingOpen && storageReady) {
    const account = accountRef.current && accountSnapshot && accountSnapshot.phase !== 'unavailable'
      ? { controller: accountRef.current, snapshot: accountSnapshot } : null;
    return (
      <ContentContext.Provider value={subjects}>
        <Onboarding
          account={account}
          online={online}
          imported={imported}
          appearance={settings}
          onAppearance={updateSettings}
          renderMode={(onDone) => (
            <Suspense fallback={<div className="section-stack" aria-busy="true" />}>
              <ModePicker
                initial={currentChoice(game)}
                onDone={(choice) => {
                  applyModeChoice(game, choice);
                  onDone();
                }}
              />
            </Suspense>
          )}
          onAddStarter={async (pack, ids) => {
            const base = importedRef.current;
            const { data } = mergeImport(base, starterImport(pack, ids), log);
            await commitImport(data, log, base);
          }}
          renderImport={(onDone) => (
            <Suspense fallback={<div className="section-stack" />}>
              <ImportPage existing={imported} events={log} onCommit={commitImport} onDone={onDone} plainHero />
            </Suspense>
          )}
          renderAiImport={(onDone, onAdvanced) => (
            <Suspense fallback={<div className="section-stack" />}>
              <AiImportFlow
                existing={imported}
                events={log}
                onCommit={commitImport}
                onDone={onDone}
                doneLabel="Continue"
                onOpenAdvanced={onAdvanced}
                plainHero
              />
            </Suspense>
          )}
          renderAiGuide={(onImport) => (
            <Suspense fallback={<div className="section-stack" />}>
              <AiGuidePage onImport={onImport} />
            </Suspense>
          )}
          onFinish={() => {
            markOnboardingComplete();
            setOnboardingOpen(false);
            if (location.hash !== '#/') location.hash = '#/';
            window.scrollTo(0, 0);
            if (storageRef.current && log.length === 0 && !hasRealDecks(importedRef.current)) {
              void seedDemoIfNeeded(storageRef.current, log, importedRef.current, settings.retention)
                .then((seeded) => {
                  if (seeded.length > 0) setLog(seeded);
                })
                .catch(() => undefined);
            }
          }}
        />
        {/* Offer service-worker updates after setup; an auth popup must not be interrupted by Reload. */}
      </ContentContext.Provider>
    );
  }

  if (parts[0] === 'how-it-works' || parts[0] === 'intro') {
    return (
      <ContentContext.Provider value={subjects}>
        <ErrorBoundary
          scope={`route:${routeScreenKey}`}
          resetKey={routeScreenKey}
          variant="route"
          onGoHome={() => {
            if (location.hash !== '#/') location.hash = '#/';
          }}
        >
          <Suspense fallback={<main id="main" className="onboarding" aria-busy="true" />}>
            <HowItWorksPage
              appearance={settings}
              onAppearance={updateSettings}
              startAt={parts[1]}
              account={accountRef.current && accountSnapshot && accountSnapshot.phase !== 'unavailable'
                ? { controller: accountRef.current, snapshot: accountSnapshot } : null}
              imported={imported}
              online={online}
            />
          </Suspense>
        </ErrorBoundary>
      </ContentContext.Provider>
    );
  }

  const activeStudySheet = studySheet ?? retainedStudySheet;
  const sheetSubject = activeStudySheet ? subjects.find((s) => s.id === activeStudySheet.subjectId) : undefined;
  const sheetLecture = sheetSubject && activeStudySheet?.lectureId
    ? sheetSubject.lectures.find((l) => l.id === activeStudySheet.lectureId)
    : undefined;

  const homeStage = isHomeRoute ? (
    <section className="home-stage" aria-label="Today">
      <p className="home-date">{formatTodayLabel()}</p>
      {(!storageReady || (subjects.length === 0 && !realDecks && showDemo)) ? (
        <div className="home-center" aria-busy="true">
          <div className="home-count tabular" aria-hidden="true">—</div>
          <p className="home-sub">Loading your cards…</p>
        </div>
      ) : subjects.length === 0 ? (
        <div className="home-center">
          <h1 className="home-headline">Add your first deck</h1>
          <p className="home-sub">
            Turn lecture slides into flashcards with your AI, or import an Anki package.
          </p>
          <div className="home-actions">
            <Button variant="primary" className="home-cta" onClick={openAiSheet}>
              Import with your AI
            </Button>
            <Button variant="secondary" className="home-secondary" href="#/add">
              Import .apkg
            </Button>
          </div>
        </div>
      ) : todayCounts.total === 0 ? (
        <div className="home-center">
          <span className="home-done-mark" aria-hidden="true">
            <CheckIcon size={26} />
          </span>
          <h1 className="home-headline">All caught up</h1>
          <p className="home-sub">Nothing left to review today.</p>
          {streakStats.current >= MIN_STREAK && (
            <div className="home-streak-pill tabular">
              <FlameIcon size={15} className="streak-flame" />
              <span>{plural(streakStats.current, 'day')} streak</span>
            </div>
          )}
          <div className="home-actions">
            <Button variant="secondary" className="home-secondary" href="#/subjects">
              Browse subjects
            </Button>
          </div>
        </div>
      ) : (
        <div className="home-center">
          <h1 className="sr-only">Today</h1>
          <div className="home-count tabular" aria-live="polite">
            <AnimatedNumber value={todayCounts.total} motion={effectiveMotion} />
          </div>
          <p className="home-label">
            {todayCounts.total === 1 ? 'card due today' : 'cards due today'}
          </p>
          <p className="home-breakdown tabular">
            {[
              todayCounts.new > 0 ? `${todayCounts.new} new` : null,
              todayCounts.review > 0 ? `${todayCounts.review} review` : null,
              todayCounts.learning > 0 ? `${todayCounts.learning} learning` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {streakStats.current >= MIN_STREAK && (
            <div className="home-streak-pill tabular">
              <FlameIcon size={15} className="streak-flame" />
              <span>{plural(streakStats.current, 'day')} streak</span>
            </div>
          )}
          <div className="home-actions">
            <a
              className="btn btn-primary home-cta"
              href="#/study/global/all"
              onPointerEnter={preloadStudy}
              onPointerDown={preloadStudy}
              onFocus={preloadStudy}
            >
              Study
            </a>
            {backlog > CATCHUP_BACKLOG && (
              <a className="home-catchup" href="#/catchup/global/all">
                Catch up on {plural(backlog, 'due card')}
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  ) : null;

  return (
    <ContentContext.Provider value={subjects}>
      <NoteOpenContext.Provider value={(target) => { prefetchNoteDocument(target.courseSlug, target.noteSlug); setNoteOverlay(target); }}>
      <div ref={appRef} className={`app${immersive ? ' app-immersive' : ''}${isHomeRoute ? ' app-home' : ''}`} aria-hidden={Boolean(noteOverlay)}>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/">
            Flipwise
          </a>
          <nav className="nav" aria-label="Main navigation">
            <a
              className="nav-link"
              href="#/"
              aria-current={route.tab === 'today' ? 'page' : undefined}>
                Today
            </a>
            <a
              className="nav-link"
              href="#/subjects"
              aria-current={route.tab === 'subjects' ? 'page' : undefined}
            >
              Subjects
            </a>
            {showNotesTab && (
              <a
                className="nav-link"
                href="#/notes"
                aria-current={route.tab === 'notes' ? 'page' : undefined}
              >
                Notes
              </a>
            )}
            <a
              className="nav-link"
              href="#/progress"
              aria-current={route.tab === 'progress' ? 'page' : undefined}
              >
              Progress
            </a>
            <a
              className="icon-btn nav-settings-btn"
              href="#/settings"
              aria-label="Settings"
              aria-current={route.tab === 'settings' ? 'page' : undefined}
            >
              <SettingsTabIcon size={20} />
            </a>
          </nav>
        </div>
      </header>

      {storageNotice && (
          <p role="status" className="study-hint">
            {storageNotice}
          </p>
        )}
      {!studyActiveOrLoading && !immersive && (
        <SafetyBanner
          persistenceDenied={persistenceStatus === 'denied'}
          persistDismissed={persistDismissed}
          onDismissPersist={() => {
            dismissPersistWarning();
            setPersistDismissed(true);
          }}
          integrity={integrityReport}
          integrityDismissed={integrityDismissed}
          onDismissIntegrity={() => setIntegrityDismissed(true)}
        />
      )}
        <main
        id="main"
        className={`main${showTabBar ? ' main-above-tabbar' : ''}${immersive ? ' main-immersive' : ''}${isHomeRoute ? ' main-home' : ''}${washColor ? ' has-subject-wash' : ''}${isNotesReader ? ' main-notes-reader' : ''}`}
        style={washColor ? ({ '--subject': washColor } as CSSProperties) : undefined}>
        <div
          key={routeScreenKey}
          className={`route-screen${
            subjectsReturning
              ? ' route-screen-return'
              : isStudyRoute
                ? ' route-screen-study'
                : isNotesReader
                  ? ' route-screen-notes-reader'
                  : isTopTabRoute
                    ? ' route-screen-tab'
                    : ''
          }`}
        >
          <ErrorBoundary
            scope={`route:${routeScreenKey}`}
            resetKey={routeScreenKey}
            variant="route"
            onGoHome={() => {
              if (location.hash !== '#/') location.hash = '#/';
            }}
          >
          {parts[0] === '' ? (
          gameHome ? (
            <Suspense fallback={homeStage}>
              <GameHome game={game} bossTarget={bossTarget} onPreloadBoss={preloadBoss}>{homeStage}</GameHome>
            </Suspense>
          ) : homeStage
        ) : parts[0] === 'subjects' && !parts[1] ? (
          <div className="section-stack">
            <PageHeader
              title="Subjects"
              trailing={
                <div className="subjects-head-actions">
                  <Button variant="plain" className="btn-compact" href="#/practice/search">Search</Button>
                  <Button variant="secondary" className="btn-compact subjects-ai-btn" href="#/add" ariaLabel="Add cards">
                    <PlusIcon size={15} />
                    <span>Add<span className="subjects-add-suffix"> cards</span></span>
                  </Button>
                </div>
              }
            />
            <SubjectGroup
              log={log}
              openIds={openSubjectIds}
              onToggle={toggleSubjectOpen}
              preloadStudy={preloadStudy}
              onBeforeStudyNavigate={captureSubjectsBeforeNavigate}
              restoreSnapshotRef={subjectsReturnSnapshotRef}
              onOpenAiImport={openAiSheet}
              onOpenLectureOptions={(subjectId, lectureId) => openStudySheet({ subjectId, lectureId })}
              onToggleLectureRead={saveLectureRead}
              gameOn={gameOn}
              clearedBosses={clearedBosses}
              preloadBoss={preloadBoss}
              today={queueAt}
            />
          </div>
        ) : parts[0] === 'subjects' && !routeSubject && !dataReady ? (
          <div className="section-stack" aria-busy="true">
            <PageHeader backHref="#/subjects" backLabel="Subjects" title="Loading subject…" />
          </div>
        ) : parts[0] === 'subjects' && routeSubject ? (
          <div className="section-stack">
            <PageHeader
              backHref="#/subjects"
              backLabel="Subjects"
              title={routeSubject.name}
              subtitle={`${routeSubject.collectionLabel ? `${routeSubject.collectionLabel} · ` : ''}${plural(routeSubject.total, 'card')} · ${plural(routeSubject.lectures.length, 'lesson')}`}
              trailing={
                <Button
                  variant="secondary"
                  className="btn-compact"
                  onClick={() => openStudySheet({ subjectId: routeSubject.id })}
                >
                  <SlidersIcon size={16} />
                  Study options
                </Button>
              }
            />

            <Group divider={false} className="hero-surface subject-hero-surface">
              <Ambient scrim={0.7} scrimPx={360} />
              <div className="due-row">
                <SubjectTile subjectId={routeSubject.id} name={routeSubject.name} size="lg" />
                <div className="due-row-main">
                  <div className="row-title">All lessons</div>
                  <div className="row-sub tabular">
                    {subjectPageQueueCount > 0
                      ? `${plural(subjectPageQueueCount, 'card')} in queue`
                      : 'All caught up for today'}
                  </div>
                </div>
                <div className="due-row-actions">
                  {subjectPageBacklog > CATCHUP_BACKLOG && (
                    <Button
                      variant="secondary"
                      href={`#/catchup/${encodeURIComponent(routeSubject.id)}/all`}
                    >
                      Catch up
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    href={`#/study/${encodeURIComponent(routeSubject.id)}/all`}
                  >
                    Study all
                  </Button>
                </div>
              </div>
            </Group>

            <section aria-label="Practice">
              <SectionHeader title="Practice" />
              <PracticeEntries
                subjectId={routeSubject.id}
                bossHref={gameOn && canLaunchSubjectBoss(routeSubject, queueAt) ? bossHref(routeSubject.id, 'all') : undefined}
                bossCleared={clearedBosses.has(bossScopeId(routeSubject.id))}
                onPreloadBoss={preloadBoss}
              />
            </section>

            <section aria-label="Lessons">
              <SectionHeader
                title="Lessons"
                action={
                  routeSubject.requireLectureRead ? (
                    <span className="section-meta tabular">
                      {routeSubject.lectures.filter((l) => l.read).length} of {routeSubject.lectures.length} read
                    </span>
                  ) : undefined
                }
              />
              <Group inset="lessons" divider={false}>
                <LessonRows
                  subject={routeSubject}
                  log={log}
                  preloadStudy={preloadStudy}
                  onOpenLectureOptions={(lectureId) => openStudySheet({ subjectId: routeSubject.id, lectureId })}
                  onToggleLectureRead={(lectureId, read) => saveLectureRead(routeSubject.id, lectureId, read)}
                />
              </Group>
            </section>

            <SubjectNotes subjectId={routeSubject.id} />
          </div>
        ) : parts[0] === 'practice' && parts[1] === 'chat' ? (
          (() => {
            const parsed = parseChatRoute(parts.slice(2));
            const normalizedScope =
              parsed.kind === 'subject'
                ? (() => {
                    const matchedSubject = findByRouteParam(subjects, parsed.subjectId);
                    const matchedLecture = findByRouteParam(matchedSubject?.lectures, parsed.lectureId);
                    return {
                      kind: 'subject' as const,
                      subjectId: matchedSubject?.id ?? parsed.subjectId,
                      lectureId: matchedLecture?.id ?? parsed.lectureId,
                    };
                  })()
                : parsed;
            return (
              <Suspense fallback={<div className="section-stack" aria-busy="true" />}>
                <ChatPage key={hash} subjects={subjects} scope={normalizedScope} onDraft={draft => {
                  setChatDraft(draft);
                  openAiSheet();
                }} />
              </Suspense>
            );
          })()
        ) : parts[0] === 'practice' ? (
          (() => {
            const mode = parts[1] || 'search';
            const practiceSubject = mode === 'card' ? undefined : findByRouteParam(subjects, parts[2]);
            const practiceLecture = findByRouteParam(practiceSubject?.lectures, parts[3]);
            const practiceSubjectId =
              mode === 'card'
                ? (parts[2] ? safeDecodeParam(parts[2]) : undefined)
                : (practiceSubject?.id ?? (parts[2] ? safeDecodeParam(parts[2]) : undefined));
            const practiceLectureId =
              practiceLecture?.id ?? (parts[3] ? safeDecodeParam(parts[3]) : undefined);
            return (
              <Suspense fallback={<div className="section-stack" aria-busy="true" />}>
                <PracticePage applyBulkAction={applyBulkAction} editableCardIds={editableCardIds} today={activeStudyDay} key={JSON.stringify([hash, accountSnapshot?.user?.uid])} subjects={subjects} mode={mode} subjectId={practiceSubjectId} lectureId={practiceLectureId} log={log} retention={settings.retention} scheduleBalance={scheduleBalance} media={media} onAppend={async event => { if (!storageRef.current) throw new Error('Storage unavailable'); const next = await storageRef.current.append(event); setLog(next); }} />
              </Suspense>
            );
          })()
        ) : isStudyRoute ? (
          <Suspense
            fallback={
              dataReady && cards.length > 0 ? null : (
                <StudyLoadingPlaceholder
                  globalStudy={globalStudy}
                  routeSubject={routeSubject}
                  routeLecture={routeLecture}
                />
              )
            }
          >
            <StudySession
              key={studySessionKey}
              storageReady={dataReady}
              globalStudy={globalStudy}
              subjectId={resolvedSubjectId}
              lectureId={resolvedLectureId}
              subjects={subjects}
              catalog={catalog}
              cards={cards}
              log={log}
              studyLog={studyLog}
              states={states}
              queueAt={queueAt}
              now={now}
              retention={settings.retention}
              scheduleBalance={scheduleBalance}
              media={media}
              effectiveMotion={effectiveMotion}
              gameReward={gameReward}
              streakDays={streakStats.current}
              noteOverlayOpen={Boolean(noteOverlay)}
              hasStorage={Boolean(storageRef.current)}
              onAppendEvent={async (event) => {
                const next = await storageRef.current!.append(event);
                setLog(next);
                return next;
              }}
              onRemoveEvents={async (ids) => {
                const next = await storageRef.current!.remove(ids);
                setLog(next);
                return next;
              }}
              canEditCard={(cardId) => Boolean(storageRef.current?.sync && editableCardIds.has(cardId))}
              onEditCard={async (cardId, edit) => {
                const next = await storageRef.current!.editCard(cardId, edit);
                setImported(next);
              }}
              onCardStatus={cardId => editableCardIds.has(cardId) ? updateCardStatus : undefined}
              onStorageError={setStorageNotice}
              onOpenStudySheet={openStudySheet}
              onToggleLectureRead={saveLectureRead}
              onCompleteChange={(complete) => setCompletedStudyKey(complete ? studySessionKey : null)}
            />
          </Suspense>
        ) : parts[0] === 'notes' ? (
          <Suspense
            fallback={
              notesRoute.noteSlug ? (
                <div className="notes-reader-state" role="status" aria-busy="true">
                  <div className="notes-skeleton notes-skeleton-title" />
                  <div className="notes-skeleton notes-skeleton-line" />
                  <div className="notes-skeleton notes-skeleton-line short" />
                </div>
              ) : (
                <div className="section-stack notes-fallback" aria-busy="true">
                  <PageHeader eyebrow="Semester 1" title="Notes" />
                </div>
              )
            }
          >
            <NotesApp
              courseSlug={notesRoute.courseSlug}
              noteSlug={notesRoute.noteSlug}
              headingId={notesRoute.headingId}
              motion={effectiveMotion}
            />
          </Suspense>
        ) : route.screen === 'progress' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Progress" /></div>}>
            <ProgressPage
              log={log}
              subjects={subjects}
              settings={settings}
              states={states}
              unseenBySubject={unseenBySubject}
              today={queueAt}
              motion={effectiveMotion}
              onOpenStudySheet={(subjectId) => openStudySheet({ subjectId })}
            />
          </Suspense>
        ) : route.screen === 'stats' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader backHref="#/progress" backLabel="Progress" title="More stats" /></div>}>
            <InsightsRoute
              chartId={route.params[1]}
              log={log}
              studyLog={studyLog}
              catalog={catalog}
              subjects={subjects}
              retention={settings.retention}
              range={insightsRange}
              subjectId={insightsSubject}
              motion={effectiveMotion}
              onRangeChange={setInsightsRange}
              onSubjectChange={setInsightsSubject}
            />
          </Suspense>
        ) : isBossRoute && !dataReady ? (
          <div className="section-stack" aria-busy="true">
            <PageHeader backHref="#/subjects" backLabel="Subjects" title="Loading Boss round…" />
          </div>
        ) : isBossRoute ? (
          <Suspense fallback={<div className="section-stack" aria-busy="true"><PageHeader backHref="#/subjects" backLabel="Subjects" title="Boss round" /></div>}>
            <BossRoundPage
              key={`${bossSubjectId}/${bossLectureId}`}
              subject={bossSubject}
              lecture={bossLecture}
              subjectId={bossSubjectId}
              lessonId={bossLectureId}
              log={log}
              states={states}
              media={media}
              motion={effectiveMotion}
              game={game}
            />
          </Suspense>
        ) : parts[0] === 'catchup' && !dataReady ? (
          <div className="section-stack" aria-busy="true">
            <PageHeader title="Catch up" />
          </div>
        ) : parts[0] === 'catchup' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Catch up" /></div>}>
            <CatchupPage
              scope={{
                subjectId: parts[1] === 'global' || !parts[1] ? 'global' : resolvedSubjectId,
                lessonId: parts[2] === 'all' || !parts[2] ? 'all' : resolvedLectureId,
              }}
              subjects={subjects}
              catalog={catalog}
              log={studyLog}
              retention={settings.retention}
              scheduleBalance={scheduleBalance}
              media={media}
              motion={effectiveMotion}
              gameReward={gameReward}
              onActiveChange={setCatchupActive}
              onAppend={async (event) => { const next = await storageRef.current!.append(event); setLog(next); return next; }}
              onRemove={async (ids) => { const next = await storageRef.current!.remove(ids); setLog(next); return next; }}
            />
          </Suspense>
        ) : route.screen === 'addAdvanced' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Make decks with AI" /></div>}>
            <AiGuidePage back={back ?? undefined} />
          </Suspense>
        ) : route.screen === 'add' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Add cards" /></div>}>
            <ImportPage
              existing={imported}
              events={log}
              onCommit={commitImport}
              onOpenAiImport={openAiSheet}
              back={back ?? undefined}
            />
          </Suspense>
        ) : route.screen === 'settings' && route.params[0] === 'game' ? (
          <div className="section-stack settings-page settings-subpage gm-settings">
            <PageHeader backHref="#/settings" backLabel="Settings" title="Game mode" />
            <Suspense fallback={null}>
              <ModePicker
                heading={false}
                initial={currentChoice(game)}
                onDone={(choice) => {
                  applyModeChoice(game, choice);
                  location.hash = '#/';
                }}
              />
              <GameSoundSetting />
            </Suspense>
          </div>
        ) : route.screen === 'settings' && route.params[0] === 'ai' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader backHref="#/settings" backLabel="Settings" title="AI" /></div>}>
            <PowerUpPage subjects={subjects} />
          </Suspense>
        ) : route.screen === 'settings' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Settings" /></div>}>
            <SettingsScreen
              area={route.params[0]}
              settings={settings}
              effectiveMotion={effectiveMotion}
              osReducedMotion={osReducedMotion}
              onChange={updateSettings}
              data={{ ...(imported ?? { subjects, media: {}, packageName: 'Flipwise', notes: 0, warnings: [] }), revlog: log }}
              backup={dataReady ? {
                read: readLibraryBackup,
                restore: async (backup) => {
                  const storage = storageRef.current!;
                  await storage.restoreBackup(backup);
                  setSettings(backup.settings);
                  setDemoStudy(backup.demoStudy);
                  saveDemoStudy(backup.demoStudy);
                  if (backup.showDemo !== null) setShowDemo(backup.showDemo);
                  else {
                    setShowDemoPref(null);
                    try { localStorage.removeItem('flipwise.showDemo'); } catch { /* preference stays in memory */ }
                  }
                  const nextDecks = await storage.readDecks();
                  const nextLog = await storage.read();
                  setImported(nextDecks);
                  setLog(nextLog);
                  await (await import('./sources/store')).replaceSources(backup.sources);
                  setIntegrityReport(checkLibraryIntegrity({ decks: nextDecks, events: nextLog }));
                  setIntegrityDismissed(false);
                },
                daily: {
                  list: () => dailyBackups.list(),
                  readPayload: (day) => dailyBackups.readPayload(day),
                  subscribe: (listener) => dailyBackups.subscribe(listener),
                },
              } : undefined}
              persistenceStatus={persistenceStatus}
              showDemo={showDemo}
              onShowDemo={setShowDemo}
              demoReviewCount={demoReviewCount}
              onClearDemoHistory={() => void clearDemoHistory()}
              account={accountRef.current && accountSnapshot ? { controller: accountRef.current, snapshot: accountSnapshot } : undefined}
              unseenBySubject={unseenBySubject}
              hasLibrary={hasRealDecks(imported)}
              today={queueAt}
              onOpenCourseOptions={(subjectId) => openStudySheet({ subjectId })}
            />
          </Suspense>
          ) : (
          <div className="section-stack">
            <PageHeader
              backHref="#/"
              backLabel="Today"
              title="Page not found"
              subtitle="This link or screen isn’t available anymore."
            />
            <div className="not-found-actions">
              <Button variant="primary" href="#/">
                Go to Today
              </Button>
              <Button variant="secondary" href="#/subjects">
                Browse subjects
              </Button>
            </div>
          </div>
        )}
          </ErrorBoundary>
        </div>
      </main>
      {isHomeRoute && !gameOn && (
        <>
          {gradientReduced ? (
            // Reduced gradient: the calm even field with an even 0.75 scrim and a soft radial veil.
            <>
              <Ambient variant="full" scrim={0.75} pointerTarget={appRef} className="home-backdrop" />
              <div className="home-backdrop-scrim is-reduced" aria-hidden="true" />
            </>
          ) : (
            // Default: the same field as onboarding (OnboardingStage): no shader scrim, so the ramp
            // isn't pushed to the right edge; .app is the pointer target so drags on empty page swirl
            // it. Readability comes from the edge veils and the local veil under the text block.
            <>
              <Ambient scrim={0} scrimPx={0} pointerTarget={appRef} className="home-backdrop" />
              <div className="home-backdrop-scrim" aria-hidden="true" />
            </>
          )}
        </>
      )}
      <PracticeBackdrop active={immersive} pointerTarget={appRef} />

      {showTabBar && (() => {
        const mobileTabIds: ReadonlyArray<Exclude<typeof route.tab, null>> = showNotesTab
          ? ['today', 'subjects', 'notes', 'progress', 'settings']
          : ['today', 'subjects', 'progress', 'settings'];
        const activeTabIndex = route.tab ? mobileTabIds.indexOf(route.tab) : -1;
        return (
          <nav className="tabbar" aria-label="Tab navigation">
            <div
              className="tabbar-inner"
              style={{ '--tab-count': mobileTabIds.length } as CSSProperties}
            >
              {activeTabIndex >= 0 && (
                <span
                  className="tabbar-indicator"
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${activeTabIndex * 100}%, 0, 0)`,
                  }}
                />
              )}
              <a
                className="tab-item"
                href="#/"
                aria-current={route.tab === 'today' ? 'page' : undefined}
              >
                <span className="tab-icon">
                  <TodayTabIcon />
                </span>
                <span className="tab-label">Today</span>
              </a>
              <a
                className="tab-item"
                href="#/subjects"
                aria-current={route.tab === 'subjects' ? 'page' : undefined}
              >
                <span className="tab-icon">
                  <SubjectsTabIcon />
                </span>
                <span className="tab-label">Subjects</span>
              </a>
              {showNotesTab && (
                <a
                  className="tab-item"
                  href="#/notes"
                  aria-current={route.tab === 'notes' ? 'page' : undefined}
                >
                  <span className="tab-icon">
                    <NotesTabIcon />
                  </span>
                  <span className="tab-label">Notes</span>
                </a>
              )}
              <a
                className="tab-item"
                href="#/progress"
                aria-current={route.tab === 'progress' ? 'page' : undefined}
              >
                <span className="tab-icon">
                  <CalendarTabIcon />
                </span>
                <span className="tab-label">Progress</span>
              </a>
              <a
                className="tab-item"
                href="#/settings"
                aria-current={route.tab === 'settings' ? 'page' : undefined}
              >
                <span className="tab-icon">
                  <SettingsTabIcon />
                </span>
                <span className="tab-label">Settings</span>
              </a>
            </div>
          </nav>
        );
      })()}
      </div>
    {sheetSubject && (
      <ErrorBoundary
        scope="sheet:study-options"
        resetKey={`${sheetSubject.id}:${sheetLecture?.id ?? 'course'}:${Boolean(studySheet)}`}
        variant="sheet"
        onGoHome={() => {
          setStudySheet(null);
          setRetainedStudySheet(null);
          if (location.hash !== '#/') location.hash = '#/';
        }}
      >
        <Suspense fallback={null}>
          <StudyOptionsSheet
            open={Boolean(studySheet)}
            onClose={() => setStudySheet(null)}
            onExited={() => setRetainedStudySheet(null)}
            subject={sheetSubject}
            lecture={sheetLecture}
            global={settings}
            retention={settings.retention}
            states={states}
            logSignature={logSignature}
            secPerAnswer={secPerAnswer}
            today={queueAt}
            onSaveCourse={saveCourseStudy}
            onSaveLecture={saveLectureStudy}
            onSaveCourseReadGate={saveCourseReadGate}
            onToggleLectureRead={saveLectureRead}
            bossHref={
              gameOn
                ? sheetLecture
                  ? canLaunchLectureBoss(sheetSubject.id, sheetLecture, queueAt)
                    ? bossHref(sheetSubject.id, sheetLecture.id)
                    : undefined
                  : canLaunchSubjectBoss(sheetSubject, queueAt)
                    ? bossHref(sheetSubject.id, 'all')
                    : undefined
                : undefined
            }
            bossCleared={clearedBosses.has(bossScopeId(sheetSubject.id, sheetLecture?.id))}
            onPreloadBoss={preloadBoss}
          />
        </Suspense>
      </ErrorBoundary>
    )}
    {(aiSheetOpen || retainedAiSheet) && (
      <ErrorBoundary
        scope="sheet:ai-import"
        resetKey={String(aiSheetOpen)}
        variant="sheet"
        onGoHome={() => {
          setAiSheetOpen(false);
          setRetainedAiSheet(false);
          if (location.hash !== '#/') location.hash = '#/';
        }}
      >
        <Suspense fallback={null}>
          <AiImportSheet
            open={aiSheetOpen}
            initialDraft={chatDraft}
            onClose={() => {
              setAiSheetOpen(false);
              // Arrived via #/add/ai: closing the sheet leaves plain #/add (no extra history entry).
              if (hash === '#/add/ai') {
                history.replaceState(history.state, '', '#/add');
                setHash('#/add');
              }
            }}
            onExited={() => { setRetainedAiSheet(false); setChatDraft(undefined); }}
            existing={imported}
            events={log}
            onCommit={commitImport}
            onOpenApkg={() => {
              setAiSheetOpen(false);
              if (location.hash !== '#/add') location.hash = '#/add';
            }}
          />
        </Suspense>
      </ErrorBoundary>
    )}
    {noteOverlay && (
      <ErrorBoundary
        scope="overlay:notes"
        resetKey={`${noteOverlay.courseSlug}:${noteOverlay.noteSlug}`}
        variant="sheet"
        onGoHome={() => {
          setNoteOverlay(null);
          if (location.hash !== '#/') location.hash = '#/';
        }}
      >
        <Suspense fallback={null}>
          <NotesOverlay
            target={noteOverlay}
            motion={effectiveMotion}
            onClose={() => setNoteOverlay(null)}
            onNavigate={(next) => setNoteOverlay(next)}
          />
        </Suspense>
      </ErrorBoundary>
    )}
    <UpdatePrompt />
    </NoteOpenContext.Provider>
    </ContentContext.Provider>
  );
}

/** The current hash in canonical form; an alias is rewritten in place (no history entry, no hashchange). */
function canonicalHashNow(): string {
  const raw = location.hash;
  const canonical = canonicalize(raw || '#/');
  if (raw && raw !== canonical) history.replaceState(history.state, '', canonical);
  return canonical;
}

installPageVisibility();
const rootEl = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary scope="app" variant="page">
      <App />
    </ErrorBoundary>,
  );
}
