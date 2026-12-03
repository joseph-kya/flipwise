import { ChatPage } from './ai/ChatPage';
import { PowerUpPage } from './ai/PowerUpPage';
import { PracticePage } from './quiz/PracticePage';
import { State } from 'ts-fsrs';
import { ErrorBoundary } from './ErrorBoundary';
import { plural } from './plural';
import { mediaType } from './anki/mediaType';
import { ContentContext } from './contentCatalog';
import { stableCardId, mergeImport, type ImportedData } from './anki/types';
import { queue, queueCounts, replay } from './scheduler';
import { secondsPerAnswer } from './answerTime';
import {
  applyDemoStudy,
  applyPresetToAll,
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
import { Ambient, installPageVisibility } from './gradient/Ambient';
import './pwa/runtime';
import { UpdatePrompt } from './pwa/InstallApp';
import { type ReviewEvent } from './reviewLog';
import { aggregateByDay, streak, toStudyDateKey } from './calendar/dailyStats';
import type { RangeKey, SubjectFilter } from './insights/aggregate';
import {
  applyAppearance,
  loadSettings,
  saveSettings,
  type AppearanceSettings,
  type EffectiveMotion,
} from './settings';
import { AnimatedNumber } from './motion';
import {
  Button,
  CalendarTabIcon,
  Group,
  NavRow,
  NotesTabIcon,
  PageHeader,
  SectionHeader,
  Segmented,
  SettingsTabIcon,
  SlidersIcon,
  SparklesIcon,
  SubjectTile,
  subjectColor,
  SubjectsTabIcon,
  TodayTabIcon,
} from './ui';
import { LessonRows, SubjectGroup } from './SubjectsGroup';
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
import { fetchNoteDocument, fetchNotesIndex, NoteOpenContext, parseNotesHash, peekNoteDocument, prefetchNoteDocument, type NoteOpenTarget } from './notes/sourceLink';

const loadNotesApp = () => import('./notes/NotesApp');
const loadStudySession = () => import('./study/StudySession');
const loadStudyOptionsSheet = () => import('./study/StudyOptionsSheet');
const loadCalendarPage = () => import('./calendar/CalendarPage');
const loadInsightsRoute = () => import('./insights/InsightsRoute');
const loadCatchupPage = () => import('./CatchupPage');
const loadAppearancePage = () => import('./AppearancePage');
const loadImportPage = () => import('./anki/ImportPage');
const loadAiGuidePage = () => import('./AiGuidePage');
const loadAiImportSheet = () => import('./ai-import/AiImportSheet');
const loadAiImportFlow = () => import('./ai-import/AiImportFlow');
const loadHowItWorksPage = () => import('./onboarding/HowItWorksPage');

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
const CalendarPage = preloadableLazy(() => loadCalendarPage().then((m) => ({ default: m.CalendarPage })));
const InsightsRoute = preloadableLazy(() => loadInsightsRoute().then((m) => ({ default: m.InsightsRoute })));
const CatchupPage = preloadableLazy(() => loadCatchupPage().then((m) => ({ default: m.CatchupPage })));
const AppearancePage = preloadableLazy(() => loadAppearancePage().then((m) => ({ default: m.AppearancePage })));
const ImportPage = preloadableLazy(() => loadImportPage().then((m) => ({ default: m.ImportPage })));
const AiGuidePage = preloadableLazy(() => loadAiGuidePage().then((m) => ({ default: m.AiGuidePage })));
const AiImportSheet = preloadableLazy(() => loadAiImportSheet().then((m) => ({ default: m.AiImportSheet })));
const AiImportFlow = preloadableLazy(() => loadAiImportFlow().then((m) => ({ default: m.AiImportFlow })));
const HowItWorksPage = preloadableLazy(() => loadHowItWorksPage().then((m) => ({ default: m.HowItWorksPage })));

const todayWeekdayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });
const todayDateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

function formatTodayLabel(): string {
  const today = new Date();
  return `${todayWeekdayFmt.format(today)}, ${todayDateFmt.format(today)}`;
}

const preloadStudy = () => {
  void StudySession.preload();
};

const noSubscribe = () => () => undefined;
const noSnapshot = () => null;

export function App() {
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

  const [hash, setHash] = useState(() => new URLSearchParams(location.search).has('code') ? '#/settings/ai' : location.hash || '#/');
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
        await storage.write(initialEvents);
      } catch {
        // Keep seeded demo events in memory if persistence fails.
      }
    }
    return initialEvents;
  };
  const applySynced = (next: { data: ImportedData | null; events: ReviewEvent[] }) => {
    const firstRealDecks = !hasRealDecks(importedRef.current) && hasRealDecks(next.data);
    setImported(next.data);
    setLog(next.events);
    setSettings(loadSettings());
    if (firstRealDecks) void retireDemoHistory(next.events).then(setLog).catch(() => undefined);
  };
  const importedRef = useRef(imported);
  importedRef.current = imported;
  const commitImport = async (data: ImportedData, events: ReviewEvent[]) => {
    if (!storageRef.current) throw new Error('Storage is not ready.');
    const firstRealDecks = !hasRealDecks(importedRef.current) && hasRealDecks(data);
    let stored = await storageRef.current.importDecks(data, events);
    if (firstRealDecks) stored = await retireDemoHistory(stored);
    setImported(data);
    setLog(stored);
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
        if (fallback) {
          setStorageNotice('Using local browser storage because IndexedDB is unavailable.');
        }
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
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      void storageRef.current?.noteSettings(next).catch(() => undefined);
      return next;
    });
  };

  const persistImportedDecks = (nextData: ImportedData) => {
    setImported(nextData);
    void storageRef.current?.importDecks(nextData, []).catch(() => {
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
      persistImportedDecks(updated);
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
      persistImportedDecks(updated);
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

  const applyGlobalPace = (preset: 'slow' | 'medium' | 'aggressive') => {
    const { globalNew, pace, bySubject } = applyPresetToAll(subjects, preset, unseenBySubject, previewAt);
    const cur = importedRef.current;
    const importedIds = new Set(cur?.subjects.map((s) => s.id) ?? []);
    if (cur && cur.subjects.length > 0) {
      const updated: ImportedData = {
        ...cur,
        subjects: cur.subjects.map((s) => {
          const study = bySubject.get(s.id);
          return study ? { ...s, study } : s;
        }),
      };
      persistImportedDecks(updated);
    }
    const demoEntries = [...bySubject.entries()].filter(([id]) => !importedIds.has(id));
    if (demoEntries.length > 0) {
      setDemoStudy((prev) => {
        const courses = { ...prev.courses };
        for (const [id, study] of demoEntries) courses[id] = study;
        const updated = { ...prev, courses };
        saveDemoStudy(updated);
        return updated;
      });
    }
    updateSettings({ newPerDay: globalNew, pace });
  };

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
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
      void CalendarPage.preload();
      void InsightsRoute.preload();
      void AppearancePage.preload();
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

  useEffect(() => {
    const commitHash = (nextHash: string) => {
      const prevRoute = hash.split('/').slice(0, 3).join('/');
      const nextRoute = nextHash.split('/').slice(0, 3).join('/');
      const isNoteAnchorJump =
        nextHash.startsWith('#/notes/') &&
        hash.startsWith('#/notes/') &&
        hash.split('#').slice(0, 2).join('#') === nextHash.split('#').slice(0, 2).join('#');

      const leavingSubjects = isSubjectsIndexHash(hash) && !isSubjectsIndexHash(nextHash);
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

      flushSync(() => {
        if (prevRoute !== nextRoute) {
          setCompletedStudyKey(null);
        }
        setSubjectsReturning(isSubjectsReturn);
        if (prevRoute !== nextRoute) setPrevHash(hash);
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

    const onHashChange = () => {
      const nextHash = location.hash || '#/';
      if (nextHash === hash) return;
      // When warm data is already in memory and the StudySession chunk is still resolving,
      // keep the current screen (e.g. lecture list) painted instead of flashing a skeleton,
      // then paint the real card on the first frame after the chunk resolves.
      if (nextHash.startsWith('#/study/') && storageReadyRef.current && !StudySession.isLoaded()) {
        void StudySession.preload().finally(() => {
          if ((location.hash || '#/') === nextHash) {
            commitHash(nextHash);
          }
        });
        return;
      }
      // Keep the notes list painted until the lecture document is in memory, then
      // paint the reader with content on the first frame (no empty index or skeleton).
      if (nextHash.startsWith('#/notes/')) {
        const route = parseNotesHash(nextHash);
        if (route.courseSlug && route.noteSlug && !peekNoteDocument(route.courseSlug, route.noteSlug)) {
          void fetchNoteDocument(route.courseSlug, route.noteSlug).finally(() => {
            if ((location.hash || '#/') === nextHash) {
              commitHash(nextHash);
            }
          });
          return;
        }
      }
      commitHash(nextHash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [hash]);

  const inOnboardingFlow = onboardingOpen || (!storageReady && likelyOnboarding);
  const parts = hash.replace(/^#\//, '').split('/');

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
  // Queue math is memoised on the log and a 15 s time bucket.
  const tick = Math.floor(now / 15_000);
  const previewAt = useMemo(() => new Date(tick * 15_000 + 14_999), [tick]);
  const visibleIds = useMemo(() => new Set(catalog.map((c) => c.cardId)), [catalog]);
  const studyLog = useMemo(
    () => (inOnboardingFlow ? [] : log.filter((e) => visibleIds.has(e.cardId))),
    [inOnboardingFlow, visibleIds, log],
  );
  const states = useMemo(
    () => (inOnboardingFlow ? new Map() : replay(log)),
    [inOnboardingFlow, log],
  );
  const unseenBySubject = useMemo(() => {
    const map = new Map<string, number>();
    if (inOnboardingFlow) return map;
    for (const s of subjects) {
      let unseen = 0;
      for (const l of s.lectures) {
        for (const c of l.cards) {
          const st = states.get(stableCardId(s.id, l.id, c));
          if (!st || st.state === State.New) unseen++;
        }
      }
      map.set(s.id, unseen);
    }
    return map;
  }, [inOnboardingFlow, subjects, states]);
  const limits = useMemo(
    () => queueLimits(subjects, settings, unseenBySubject, previewAt),
    [subjects, settings, unseenBySubject, previewAt],
  );
  const secPerAnswer = useMemo(
    () => (studySheet || parts[0] === 'settings' ? secondsPerAnswer(log) : 8),
    [studySheet, parts[0], log],
  );
  const logSignature = `${log.length}:${log.at(-1)?.id ?? ''}`;
  const isStudyRoute = parts[0] === 'study';
  const globalStudy = parts[1] === 'global';
  const studySessionKey = isStudyRoute ? `${parts[1] ?? ''}/${parts[2] ?? ''}` : '';
  const available = useMemo(
    () =>
      !isStudyRoute || inOnboardingFlow
        ? []
        : queue(
            catalog.filter(
              (c) => globalStudy || (c.subjectId === parts[1] && (parts[2] === 'all' || c.lessonId === parts[2])),
            ),
            studyLog,
            previewAt,
            limits,
          ),
    [isStudyRoute, inOnboardingFlow, catalog, studyLog, globalStudy, parts[1], parts[2], previewAt, limits],
  );
  const cards = storageReady ? available : [];
  const routeSubject = subjects.find((s) => s.id === parts[1]);
  const routeLecture = routeSubject?.lectures.find((l) => l.id === parts[2]);
  const todayCounts = useMemo(
    () =>
      inOnboardingFlow || parts[0] !== ''
        ? { total: 0, new: 0, review: 0, learning: 0 }
        : queueCounts(queue(catalog, studyLog, previewAt, limits), log, states),
    [inOnboardingFlow, parts[0], catalog, studyLog, log, states, previewAt, limits],
  );
  const backlog = useMemo(
    () => (!inOnboardingFlow && parts[0] === '' ? dueCount(catalog, studyLog, previewAt, states) : 0),
    [inOnboardingFlow, parts[0], catalog, studyLog, states, previewAt],
  );

  const todayKey = toStudyDateKey(new Date(now));
  const dailyAggregate = useMemo(
    () => (isStudyRoute && !inOnboardingFlow ? aggregateByDay(log) : new Map()),
    [isStudyRoute, inOnboardingFlow, log],
  );
  const streakStats = useMemo(
    () => (isStudyRoute && !inOnboardingFlow ? streak(dailyAggregate, todayKey) : { current: 0, longest: 0 }),
    [isStudyRoute, inOnboardingFlow, dailyAggregate, todayKey],
  );

  const demoReviewCount = useMemo(
    () => (parts[0] === 'settings' ? log.reduce((sum, e) => sum + (e.demo ? 1 : 0), 0) : 0),
    [parts[0], log],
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

  const calendarModeControl = (
    <div className="cal-mode-switch">
      <Segmented
        ariaLabel="Calendar or Insights"
        options={[
          { value: 'calendar', label: 'Calendar' },
          { value: 'insights', label: 'Insights' },
        ]}
        value={parts[0] === 'insights' ? 'insights' : 'calendar'}
        onChange={(next) => {
          const target = next === 'insights' ? '#/insights' : '#/calendar';
          if (location.hash !== target) {
            location.hash = target;
          }
        }}
      />
    </div>
  );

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
  const showTabBar = !studyActiveOrLoading && !(catchupActive && parts[0] === 'catchup') && !noteOverlay;
  const isTopTabRoute =
    !parts[1] &&
    (parts[0] === '' || parts[0] === 'subjects' || parts[0] === 'notes' || parts[0] === 'calendar' || parts[0] === 'settings');
  const routeScreenKey =
    parts[0] === 'notes'
      ? `notes:${notesRoute.courseSlug ?? ''}:${notesRoute.noteSlug ?? ''}`
      : isStudyRoute
        ? `study:${studySessionKey}`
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
          onAddStarter={async (pack, ids) => {
            const { data } = mergeImport(importedRef.current, starterImport(pack, ids), log);
            await commitImport(data, log);
          }}
          renderImport={(onDone) => (
            <Suspense fallback={<div className="section-stack" />}>
              <ImportPage existing={imported} events={log} onCommit={commitImport} onDone={onDone} />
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

  const activeStudySheet = studySheet ?? retainedStudySheet;
  const sheetSubject = activeStudySheet ? subjects.find((s) => s.id === activeStudySheet.subjectId) : undefined;
  const sheetLecture = sheetSubject && activeStudySheet?.lectureId
    ? sheetSubject.lectures.find((l) => l.id === activeStudySheet.lectureId)
    : undefined;

  return (
    <ContentContext.Provider value={subjects}>
      <NoteOpenContext.Provider value={(target) => { prefetchNoteDocument(target.courseSlug, target.noteSlug); setNoteOverlay(target); }}>
      <div className="app" aria-hidden={Boolean(noteOverlay)}>
        <div className="app-wash" aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/">
            Flipwise
          </a>
          <nav className="nav" aria-label="Main navigation">
            <a
              className="nav-link"
              href="#/"
              aria-current={parts[0] === '' ? 'page' : undefined}>
                Today
            </a>
            <a
              className="nav-link"
              href="#/subjects"
              aria-current={parts[0] === 'subjects' ? 'page' : undefined}
            >
              Subjects
            </a>
            <a
              className="nav-link"
              href="#/notes"
              aria-current={parts[0] === 'notes' ? 'page' : undefined}
            >
              Notes
            </a>
            <a
              className="nav-link"
              href="#/calendar"
              aria-current={
                  parts[0] === 'calendar' || parts[0] === 'insights' ? 'page' : undefined
                }
              >
              Calendar
            </a>
            <a
              className="icon-btn nav-settings-btn"
              href="#/settings"
              aria-label="Settings"
              aria-current={parts[0] === 'settings' ? 'page' : undefined}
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
        <main
        id="main"
        className={`main${washColor ? ' has-subject-wash' : ''}${isNotesReader ? ' main-notes-reader' : ''}`}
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
          <div className="section-stack">
            <PageHeader eyebrow={formatTodayLabel()} title="Today" />

            <section aria-label="Due summary">
              <Group divider={false} className="hero-surface">
                <Ambient scrim={0.7} />
                <div className="due-row">
                  <div>
                    <div className="due-figure"><AnimatedNumber value={todayCounts.total} motion={effectiveMotion} /></div>
                    <div className="due-label">Cards available</div>
                    <div className="due-label">
                      {todayCounts.new} new · {todayCounts.review} review · {todayCounts.learning}{' '}
                      learning
                    </div>
                  </div>
                  <Button variant="primary" href="#/study/global/all">
                    Study
                  </Button>
                </div>
              </Group>
            </section>

            {backlog > CATCHUP_BACKLOG && (
              <Group ariaLabel="Catch up">
                <NavRow
                  href="#/catchup/global/all"
                  title={`Catch up on ${plural(backlog, 'due card')}`}
                  subtitle="A fast pass: knew it or didn’t, nothing else"
                />
              </Group>
            )}

            <section aria-label="Subjects">
              <SectionHeader
                title="Subjects"
                action={
                  <><Button variant="plain" className="btn-compact" href="#/practice/search">Search</Button>
                  <Button variant="plain" className="btn-compact" href="#/subjects">
                    See all
                  </Button></>
                }
              />
              <SubjectGroup
                log={log}
                openIds={openSubjectIds}
                onToggle={toggleSubjectOpen}
                preloadStudy={preloadStudy}
                onOpenAiImport={openAiSheet}
              />
            </section>
          </div>
        ) : parts[0] === 'subjects' && !parts[1] ? (
          <div className="section-stack">
            <PageHeader
              title="Subjects"
              trailing={
                <div className="subjects-head-actions">
                  <Button variant="plain" className="btn-compact" href="#/import">
                    Import
                  </Button>
                  <Button
                    variant="secondary"
                    className="btn-compact subjects-ai-btn"
                    onClick={openAiSheet}
                  >
                    <SparklesIcon size={15} />
                    Add cards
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
            />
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
                    {plural(queue(catalog.filter(c=>c.subjectId===routeSubject.id), studyLog, previewAt, limits).length, 'card')} in queue
                  </div>
                </div>
                <div className="due-row-actions">
                  <Button variant="secondary" href={`#/catchup/${routeSubject.id}/all`}>
                    Catch up
                  </Button>
                  <Button
                    variant="primary"
                    href={`#/study/${routeSubject.id}/all`}
                  >
                    Study all
                  </Button>
                </div>
              </div>
            </Group>

            <div className="practice-actions"><Button variant="secondary" href={`#/practice/quiz/${routeSubject.id}/all`}>Quick quiz</Button><Button variant="secondary" href={`#/practice/test/${routeSubject.id}/all`}>Test me</Button><Button variant="plain" href="#/practice/search">Search cards and notes</Button><Button variant="plain" href={`#/practice/chat/${encodeURIComponent(routeSubject.id)}`}>Chat with cards</Button></div>
            <section aria-label="Lessons">
              <SectionHeader title="Lessons" />
              <Group inset="lessons" divider={false}>
                <LessonRows
                  subject={routeSubject}
                  log={log}
                  preloadStudy={preloadStudy}
                  onOpenLectureOptions={(lectureId) => openStudySheet({ subjectId: routeSubject.id, lectureId })}
                />
              </Group>
            </section>
          </div>
        ) : parts[0] === 'practice' && parts[1] === 'chat' ? (
          <ChatPage key={hash} subjects={subjects} subjectId={parts[2] ? decodeURIComponent(parts[2]) : undefined} onDraft={draft => {
            setChatDraft(draft);
            openAiSheet();
          }} />
        ) : parts[0] === 'practice' ? (
          <PracticePage key={hash} subjects={subjects} mode={parts[1] || 'search'} subjectId={parts[2] ? decodeURIComponent(parts[2]) : undefined} lectureId={parts[3] ? decodeURIComponent(parts[3]) : undefined} log={log} retention={settings.retention} media={media} onAppend={async event => { if (!storageRef.current) throw new Error('Storage unavailable'); const next = await storageRef.current.append(event); setLog(next); }} />
        ) : isStudyRoute ? (
          <Suspense
            fallback={
              storageReady && cards.length > 0 ? null : (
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
              storageReady={storageReady}
              globalStudy={globalStudy}
              subjectId={parts[1] || ''}
              lectureId={parts[2] || 'all'}
              subjects={subjects}
              catalog={catalog}
              visibleIds={visibleIds}
              cards={cards}
              log={log}
              studyLog={studyLog}
              states={states}
              limits={limits}
              previewAt={previewAt}
              now={now}
              retention={settings.retention}
              media={media}
              effectiveMotion={effectiveMotion}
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
              onStorageError={setStorageNotice}
              onOpenStudySheet={openStudySheet}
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
        ) : parts[0] === 'calendar' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Calendar" trailing={calendarModeControl} /></div>}>
            <CalendarPage
              events={log}
              motion={effectiveMotion}
              headerAccessory={calendarModeControl}
            />
          </Suspense>
        ) : parts[0] === 'insights' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Insights" trailing={calendarModeControl} /></div>}>
            <InsightsRoute
              chartId={parts[1]}
              log={log}
              subjects={subjects}
              retention={settings.retention}
              range={insightsRange}
              subjectId={insightsSubject}
              motion={effectiveMotion}
              headerAccessory={calendarModeControl}
              onRangeChange={setInsightsRange}
              onSubjectChange={setInsightsSubject}
            />
          </Suspense>
        ) : parts[0] === 'catchup' && storageReady ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Catch up" /></div>}>
            <CatchupPage
              scope={{ subjectId: parts[1] || 'global', lessonId: parts[2] || 'all' }}
              subjects={subjects}
              catalog={catalog}
              log={studyLog}
              retention={settings.retention}
              media={media}
              motion={effectiveMotion}
              onActiveChange={setCatchupActive}
              onAppend={async (event) => { const next = await storageRef.current!.append(event); setLog(next); return next; }}
              onRemove={async (ids) => { const next = await storageRef.current!.remove(ids); setLog(next); return next; }}
            />
          </Suspense>
        ) : parts[0] === 'how-it-works' || parts[0] === 'intro' ? (
          <div className="section-stack">
            <PageHeader
              backHref="#/settings"
              backLabel="Settings"
              title={parts[0] === 'intro' ? 'Intro walkthrough' : 'How Flipwise works'}
            />
            <Suspense fallback={<div className="section-stack" />}>
              <HowItWorksPage />
            </Suspense>
          </div>
        ) : parts[0] === 'ai-guide' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Make decks with AI" /></div>}>
            <AiGuidePage back={backTo(prevHash, ['#/import', '#/settings'], '#/settings')} />
          </Suspense>
        ) : parts[0] === 'import' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Add cards" /></div>}>
            <ImportPage
              existing={imported}
              events={log}
              onCommit={commitImport}
              onOpenAiImport={openAiSheet}
              back={backTo(prevHash, ['#/subjects', '#/settings'], '#/subjects')}
            />
          </Suspense>
        ) : parts[0] === 'settings' && parts[1] === 'ai' ? (
          <PowerUpPage subjects={subjects} />
        ) : parts[0] === 'settings' ? (
          <Suspense fallback={<div className="section-stack"><PageHeader title="Settings" /></div>}>
            <AppearancePage
              settings={settings}
              effectiveMotion={effectiveMotion}
              osReducedMotion={osReducedMotion}
              onChange={updateSettings}
              data={
                imported ?? {
                  subjects,
                  media: {},
                  packageName: 'Flipwise',
                  notes: 0,
                  revlog: [],
                  warnings: [],
                }
              }
              showDemo={showDemo}
              onShowDemo={setShowDemo}
              onShowWelcome={() => {
                if (location.hash !== '#/intro') location.hash = '#/intro';
              }}
              demoReviewCount={demoReviewCount}
              onClearDemoHistory={() => void clearDemoHistory()}
              account={accountRef.current && accountSnapshot ? { controller: accountRef.current, snapshot: accountSnapshot } : undefined}
              states={states}
              unseenBySubject={unseenBySubject}
              logSignature={logSignature}
              secPerAnswer={secPerAnswer}
              today={previewAt}
              onApplyPresetAll={applyGlobalPace}
              onOpenCourseOptions={(subjectId) => openStudySheet({ subjectId })}
            />
          </Suspense>
          ) : (
          <div className="section-stack">
            <PageHeader title="Page not found" />
            <div>
              <Button variant="secondary" href="#/subjects">
                Browse subjects
              </Button>
            </div>
          </div>
        )}
          </ErrorBoundary>
        </div>
      </main>

      {showTabBar && (
        <footer className={`app-footer${showTabBar ? ' app-footer-above-tabbar' : ''}`}>
          {accountSnapshot?.phase === 'signedIn' ? 'Saved on this device and synced to your account' : 'Saved locally on this device'}
        </footer>
      )}

      {showTabBar && (
        <nav className="tabbar" aria-label="Tab navigation">
          <div className="tabbar-inner">
            <a
              className="tab-item"
              href="#/"
              aria-current={parts[0] === '' ? 'page' : undefined}>
                <span className="tab-icon">
                <TodayTabIcon />
              </span>
              <span>Today</span>
            </a>
            <a
              className="tab-item"
              href="#/subjects"
              aria-current={parts[0] === 'subjects' ? 'page' : undefined}
            >
              <span className="tab-icon">
                <SubjectsTabIcon />
              </span>
              <span>Subjects</span>
            </a>
            <a
              className="tab-item"
              href="#/notes"
              aria-current={parts[0] === 'notes' ? 'page' : undefined}
            >
              <span className="tab-icon">
                <NotesTabIcon />
              </span>
              <span>Notes</span>
            </a>
            <a
              className="tab-item"
              href="#/calendar"
              aria-current={
                  parts[0] === 'calendar' || parts[0] === 'insights' ? 'page' : undefined
                }
              >
              <span className="tab-icon">
                  <CalendarTabIcon />
              </span>
              <span>Calendar</span>
            </a>
            <a
              className="tab-item"
              href="#/settings"
              aria-current={parts[0] === 'settings' ? 'page' : undefined}
            >
              <span className="tab-icon">
                <SettingsTabIcon />
              </span>
              <span>Settings</span>
            </a>
          </div>
        </nav>
      )}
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
            today={previewAt}
            onSaveCourse={saveCourseStudy}
            onSaveLecture={saveLectureStudy}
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
            onClose={() => setAiSheetOpen(false)}
            onExited={() => { setRetainedAiSheet(false); setChatDraft(undefined); }}
            existing={imported}
            events={log}
            onCommit={commitImport}
            onOpenApkg={() => {
              setAiSheetOpen(false);
              if (location.hash !== '#/import') location.hash = '#/import';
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

/** Back target for a page with several parents: the screen we came from if it is one of them. */
function backTo(prev: string | null, parents: readonly string[], fallback: string): { href: string; label: string } {
  const href = prev && parents.includes(prev) ? prev : fallback;
  const labels: Record<string, string> = { '#/subjects': 'Subjects', '#/settings': 'Settings', '#/import': 'Import' };
  return { href, label: labels[href] ?? 'Back' };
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
