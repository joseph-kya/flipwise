import { flagNames, type CardFlag, type CardStatus } from '../cardStatus';
import { RatingButtons } from './RatingButtons';
import { Ambient } from '../gradient/Ambient';
import { CATCHUP_BACKLOG, dueCount } from '../catchup';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Card } from 'ts-fsrs';
import { CardContent, prewarmCardHtml, warmKatexFonts } from '../anki/content';
import type { DemoCard, Subject } from '../demoSubjects';
import { animateCardExit, ConfettiBurst, springSamples } from '../motion';
import type { Rating, ReviewEvent } from '../reviewLog';
import {
  effectiveReviewAt,
  isBalanceActive,
  isLeech,
  nextAvailableAt,
  previewRatings,
  ratingEvent,
  reviewDueCounts,
  sessionCounts,
  sessionOutcome,
  nextRollover,
  studyDay,
  type BalanceOptions,
  type CountBucket,
  type QueueCard,
  type SessionCounts,
} from '../scheduler';
import { sessionStats } from '../sessionStats';
import type { EffectiveMotion } from '../settings';
import { isLectureNewGated } from '../studyOptions';
import { MIN_STREAK } from '../calendar/dailyStats';
import type { CardContentEdit } from '../anki/types';
import { Button, CheckIcon, FlameIcon, Group, LayersIcon, PageHeader, ReplayIcon, Sheet, SlidersIcon } from '../ui';
import { StudyLoadingPlaceholder } from './StudyLoadingPlaceholder';
import { useAnswerTimer } from './answerTimer';
import { SessionPaws, type GameReward } from '../game/ui/SessionPaws';

export type StudyCard = DemoCard & QueueCard;

const OFFER_DISMISSED_KEY = 'flipwise.catchupOffer.dismissed';
function readOfferDismissed(): boolean {
  try { return sessionStorage.getItem(OFFER_DISMISSED_KEY) === '1'; } catch { return false; }
}

type SwipeHint = { label: string; rating: Rating } | null;

function formatElapsed(ms: number): string {
  const safe = Math.max(0, ms);
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor(safe / 1000) % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function SessionElapsed({ started, paused = false }: { started: number; paused?: boolean }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [paused]);
  return <>{formatElapsed(tick - started)}</>;
}

const COUNT_LABELS: Record<CountBucket, string> = { new: 'new', learning: 'learning', review: 'review' };

/** Anki's three live counts: new + learning + review, the shown card's bucket underlined. */
function RemainingCounts({ counts, className = '' }: { counts: SessionCounts; className?: string }) {
  const buckets: CountBucket[] = ['new', 'learning', 'review'];
  return (
    <span className={`remaining-counts tabular ${className}`.trim()} role="group" aria-label="Cards left">
      {buckets.map((b) => (
        <span key={b} className="remaining-count-wrap">
          <span
            className={`remaining-count remaining-${b}${counts.current === b ? ' is-current' : ''}`}
            title={`${COUNT_LABELS[b]} cards left`}
          >
            {counts[b]}
            <span className="remaining-label">{` ${COUNT_LABELS[b]}`}</span>
            <span className="sr-only">
              {' cards left'}
              {counts.current === b ? ', including this card' : ''}
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}

function SessionStatsGroup({ stats, counts, started }: {
  stats: ReturnType<typeof sessionStats>;
  counts: SessionCounts;
  started: number;
}) {
  const progress = stats.done / Math.max(1, stats.done + stats.remaining);
  return (
    <Group as="div" divider={false} ariaLabel="Session statistics" className="session-panel tabular">
      <div className="session-heading">
        <h2 className="session-sidebar-title">Session</h2>
        <span className="session-time"><SessionElapsed started={started} /></span>
      </div>
      <div className="session-meter">
        <svg viewBox="0 0 112 112" aria-hidden="true">
          <circle cx="56" cy="56" r="51" />
          <circle className="session-meter-fill" cx="56" cy="56" r="51" pathLength="1"
            strokeDasharray="1" strokeDashoffset={1 - progress} />
        </svg>
        <strong>{stats.remaining}</strong>
        <span>{stats.remaining === 1 ? 'card left' : 'cards left'}</span>
      </div>
      <RemainingCounts counts={counts} />
      <dl className="session-record">
        <div><dt>Answered</dt><dd>{stats.done}</dd></div>
        <div><dt>Accuracy</dt><dd>{stats.done ? `${stats.accuracy}%` : '—'}</dd></div>
      </dl>
      {stats.done > 0 && (
        <dl className="session-breakdown">
          <div><dt>Correct</dt><dd>{stats.right}</dd></div>
          <div><dt>Hard</dt><dd>{stats.hard}</dd></div>
          <div><dt>Again</dt><dd>{stats.again}</dd></div>
        </dl>
      )}
    </Group>
  );
}

function ReviewContent({ card, media, revealed }: { card: StudyCard; media: Record<string, string>; revealed: boolean }) {
  return (
    <>
      <div className="card-meta"><span>Question</span><LayersIcon size={20} /></div>
      <div className="card-question">
        <CardContent card={card} side="front" media={media} />
      </div>
      {revealed && (
        <div className="card-answer">
          <p className="card-answer-label"><CheckIcon size={16} />Answer</p>
          <CardContent card={card} side="back" media={media} />
        </div>
      )}
    </>
  );
}

interface Departure {
  id: number;
  card: StudyCard;
  rating: Rating;
  transform?: string;
}

function readElementOffset(el: HTMLElement | null): { x: number; y: number } {
  if (!el || typeof window === 'undefined' || typeof DOMMatrixReadOnly === 'undefined') {
    return { x: 0, y: 0 };
  }
  const raw = window.getComputedStyle(el).transform;
  if (!raw || raw === 'none') return { x: 0, y: 0 };
  try {
    const m = new DOMMatrixReadOnly(raw);
    return {
      x: Number.isFinite(m.m41) ? m.m41 : 0,
      y: Number.isFinite(m.m42) ? m.m42 : 0,
    };
  } catch {
    return { x: 0, y: 0 };
  }
}

export interface StudySessionProps {
  storageReady: boolean;
  globalStudy: boolean;
  subjectId: string;
  lectureId: string;
  subjects: readonly Subject[];
  catalog: readonly StudyCard[];
  cards: readonly StudyCard[];
  log: readonly ReviewEvent[];
  studyLog: readonly ReviewEvent[];
  onCardStatus?: (cardId: string) => ((ids: readonly string[], patch: CardStatus) => Promise<void>) | undefined;
  states: ReadonlyMap<string, Card>;
  /** 15 s bucketed timestamp used only for queue/counts, never for button intervals or saved reviews. */
  queueAt: Date;
  now: number;
  retention: number;
  scheduleBalance?: BalanceOptions;
  media: Record<string, string>;
  effectiveMotion: EffectiveMotion;
  gameReward?: GameReward;
  streakDays: number;
  noteOverlayOpen: boolean;
  hasStorage: boolean;
  onAppendEvent: (event: ReviewEvent) => Promise<ReviewEvent[]>;
  onRemoveEvents: (ids: string[]) => Promise<ReviewEvent[]>;
  canEditCard?: (cardId: string) => boolean;
  onEditCard?: (cardId: string, edit: CardContentEdit) => Promise<void>;
  onStorageError: (message: string) => void;
  onOpenStudySheet: (target: { subjectId: string; lectureId?: string }) => void;
  onToggleLectureRead?: (subjectId: string, lectureId: string, read: boolean) => void;
  onCompleteChange: (complete: boolean) => void;
}

export function StudySession({
  storageReady,
  globalStudy,
  subjectId,
  lectureId,
  subjects,
  catalog,
  cards,
  log,
  studyLog,
  states,
  queueAt,
  now,
  retention,
  scheduleBalance,
  media,
  effectiveMotion,
  gameReward,
  streakDays,
  noteOverlayOpen,
  hasStorage,
  onAppendEvent,
  onRemoveEvents,
  canEditCard,
  onEditCard,
  onCardStatus,
  onStorageError,
  onOpenStudySheet,
  onToggleLectureRead,
  onCompleteChange,
}: StudySessionProps) {
  const [editing, setEditing] = useState<StudyCard | null>(null);
  const [revealedCardId, setRevealedCardId] = useState<string | null>(null);
  const [session, setSession] = useState<ReviewEvent[]>([]);
  const [started, setStarted] = useState(() => Date.now());
  const startingPaws = useRef(storageReady ? gameReward?.earnedTotal : undefined);
  // Bumped on every rating, undo and restart so the same card shown again is a new presentation.
  const [presentation, setPresentation] = useState(0);
  const [saving, setSaving] = useState(false);
  const [swipeHint, setSwipeHint] = useState<SwipeHint>(null);

  const pendingWrite = useRef(false);

  useEffect(() => {
    if (storageReady) startingPaws.current ??= gameReward?.earnedTotal;
  }, [storageReady, gameReward?.earnedTotal]);

  const cardShellRef = useRef<HTMLDivElement>(null);
  const cardAnimRef = useRef<Animation | null>(null);
  const departureRef = useRef<HTMLDivElement>(null);
  const [departure, setDeparture] = useState<Departure | null>(null);
  const tintRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    dx: number;
    dy: number;
    startTime: number;
    trail: Array<{ x: number; y: number; t: number }>;
    hint?: Rating | null;
    locked: 'none' | 'gesture' | 'scroll';
  } | null>(null);

  const routeSubject = globalStudy ? undefined : subjects.find((s) => s.id === subjectId);
  const routeLecture = routeSubject?.lectures.find((l) => l.id === lectureId);

  const card = storageReady ? cards[0] : undefined;
  const subject = subjects.find(
    (s) => s.id === (globalStudy ? (card?.subjectId ?? session.at(-1)?.subjectId) : subjectId),
  );
  const lecture = subject?.lectures.find((l) => l.id === (globalStudy ? card?.lessonId : lectureId));
  const studying = storageReady && (globalStudy || Boolean(subject));
  // Leaving study returns to where it started: Today for the global queue, else the subject page.
  const exitHref = globalStudy ? '#/' : subject ? `#/subjects/${subject.id}` : '#/subjects';
  const exitLabel = globalStudy ? 'Today' : subject?.name ?? 'Subjects';
  const revealed = Boolean(card && revealedCardId === card.cardId);

  const activeStudy = studying && Boolean(card);

  // A large backlog gets one quiet offer of the fast pass, measured once when the session starts.
  const scopeCards = useMemo(
    () => catalog.filter(
      (c) => globalStudy || (c.subjectId === subjectId && (lectureId === 'all' || c.lessonId === lectureId)),
    ),
    [catalog, globalStudy, subjectId, lectureId],
  );
  const behindRef = useRef<number | null>(null);
  if (behindRef.current === null && storageReady) {
    behindRef.current = dueCount(scopeCards, studyLog, queueAt, states);
  }
  const [offerDismissed, setOfferDismissed] = useState(() => readOfferDismissed());
  const catchupHref = globalStudy ? '#/catchup/global/all' : `#/catchup/${subjectId}/${lectureId || 'all'}`;
  const showCatchupOffer = !offerDismissed && (behindRef.current ?? 0) > CATCHUP_BACKLOG;
  // When the queue is empty: the next card in scope, if any. A learning card due later today means
  // waiting (calm countdown), never "Session complete". Unseen cards held back by the lecture
  // reading gate wait on the user marking the lecture read, not on the 4 AM rollover.
  const { nextAvailableScope, gatedNewCount } = useMemo(() => {
    if (!studying || card) return { nextAvailableScope: scopeCards, gatedNewCount: 0 };
    const bySubject = new Map(subjects.map((s) => [s.id, s]));
    let gated = 0;
    const eligible: StudyCard[] = [];
    for (const c of scopeCards) {
      if (!states.has(c.cardId)) {
        const s = bySubject.get(c.subjectId);
        const l = s?.lectures.find((x) => x.id === c.lessonId);
        if (s && l && isLectureNewGated(s, l)) {
          gated++;
          continue;
        }
      }
      eligible.push(c);
    }
    return { nextAvailableScope: eligible, gatedNewCount: gated };
  }, [studying, card, scopeCards, subjects, states]);
  const nextAvailable = useMemo(
    () =>
      studying && !card
        ? nextAvailableAt(nextAvailableScope, studyLog, new Date(now))
        : null,
    [studying, card, nextAvailableScope, studyLog, now],
  );
  const singleLectureGated = Boolean(
    !globalStudy && subject && lecture && isLectureNewGated(subject, lecture) && gatedNewCount > 0,
  );
  const learningPendingToday = nextAvailable !== null && studyDay(nextAvailable) === studyDay(new Date(now));
  const outcome = sessionOutcome(studying, cards.length, session.length, learningPendingToday);
  const sessionComplete = outcome === 'complete';
  const caughtUp = outcome === 'caught-up';
  const waiting = outcome === 'waiting';

  useEffect(() => {
    onCompleteChange(sessionComplete);
  }, [sessionComplete]);

  // One frozen timestamp per card presentation drives both the previews and the saved review.
  // Keyed on the card's current state revision too so a synced review for this card starts fresh.
  const cardState = card ? states.get(card.cardId) : undefined;
  const cardRev = cardState ? `${cardState.reps}:${cardState.last_review ? +cardState.last_review : ''}` : 'new';
  const timer = useAnswerTimer(`${card?.cardId ?? ''}#${cardRev}#${presentation}`);
  const presentedAt = timer.current!.timer.presentedAt;
  const balanceActive = isBalanceActive(scheduleBalance);
  const dueCounts = useMemo(
    () => (balanceActive && scheduleBalance?.loadBalance ? reviewDueCounts(states, card?.cardId) : undefined),
    [balanceActive, scheduleBalance?.loadBalance, states, card?.cardId],
  );
  const scheduleOpts = useMemo(
    () => (balanceActive ? { balance: scheduleBalance, dueCounts } : undefined),
    [balanceActive, scheduleBalance, dueCounts],
  );
  const ratingPreview = useMemo(
    () => (card ? previewRatings(cardState, presentedAt, retention, true, scheduleOpts) : null),
    [card?.cardId, cardState, presentedAt, retention, scheduleOpts],
  );
  const ratingIntervals = ratingPreview?.labels ?? null;

  // Warm KaTeX fonts once on session mount and pre-render the current card's back + next card's front
  // during idle so the first math card and rating→next never stall on font decoding or KaTeX parsing.
  useEffect(() => {
    warmKatexFonts();
  }, []);

  const nextCard = storageReady ? cards[1] : undefined;
  useEffect(() => {
    if (!storageReady || (!card && !nextCard)) return;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      if (card) prewarmCardHtml(card, 'back', media);
      if (nextCard) prewarmCardHtml(nextCard, 'front', media);
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run, { timeout: 250 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(id);
      };
    }
    const id = window.setTimeout(run, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [storageReady, card, nextCard, media]);

  // Cancel any running card WAAPI effect if motion mode changes or session unmounts.
  useEffect(() => {
    if (effectiveMotion !== 'full') {
      cardAnimRef.current?.cancel();
      cardAnimRef.current = null;
    }
    return () => {
      cardAnimRef.current?.cancel();
      cardAnimRef.current = null;
    };
  }, [effectiveMotion]);

  // A committed answer can glide away without holding up the next question or its timer.
  useLayoutEffect(() => {
    if (!departure) return;
    const layer = departureRef.current;
    if (!layer || effectiveMotion !== 'full') {
      setDeparture(null);
      return;
    }
    let current = true;
    void animateCardExit(layer, departure.rating, effectiveMotion, departure.transform).then(() => {
      if (current) setDeparture(null);
    });
    return () => {
      current = false;
      layer.getAnimations?.().forEach(animation => animation.cancel());
    };
  }, [departure, effectiveMotion]);

  // Keep the same question node (including math and media) through reveal. Read its
  // offset once per layout and animate just the distance it moved, never the card height.
  const questionTop = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const from = questionTop.current;
    questionTop.current = undefined;
    if (!revealed || effectiveMotion !== 'full' || from === undefined) return;
    const question = cardShellRef.current?.querySelector<HTMLElement>('.card-question');
    if (!question?.animate) return;
    const delta = from - question.offsetTop;
    if (!delta) return;
    const animation = question.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
      { duration: 260, easing: 'cubic-bezier(.2,.9,.28,1.04)' },
    );
    return () => animation.cancel();
  }, [revealed, effectiveMotion]);

  const revealCard = () => {
    if (!studying || !card || revealed) return;
    if (effectiveMotion === 'full') {
      questionTop.current = cardShellRef.current?.querySelector<HTMLElement>('.card-question')?.offsetTop;
    }
    setRevealedCardId(card.cardId);
  };

  const rate = async (rating: Rating, transform?: string) => {
    if (!subject || !card || !revealed || pendingWrite.current || !hasStorage) return;
    const earnedBeforeRating = gameReward?.earnedTotal;
    const at = ratingPreview?.at ?? effectiveReviewAt(cardState, timer.current!.timer.presentedAt);
    const event = ratingEvent(
      card,
      rating,
      log,
      at,
      timer.current!.timer.durationMs(),
      retention,
      crypto.randomUUID(),
      states,
      scheduleBalance,
      dueCounts,
    );
    pendingWrite.current = true;
    const slowTimer = window.setTimeout(() => {
      if (pendingWrite.current) setSaving(true);
    }, 120);
    try {
      await onAppendEvent(event);
    } catch {
      window.clearTimeout(slowTimer);
      onStorageError('Could not save your rating. Please try again.');
      setSaving(false);
      pendingWrite.current = false;
      return;
    }
    window.clearTimeout(slowTimer);
    pendingWrite.current = false;
    dragRef.current = null;
    cardAnimRef.current?.cancel();
    cardAnimRef.current = null;
    if (tintRef.current) tintRef.current.style.opacity = '0';
    if (effectiveMotion === 'full' && cardShellRef.current?.animate) {
      setDeparture({ id: presentation, card, rating, transform });
    }
    startingPaws.current ??= earnedBeforeRating;
    setSaving(false);
    setSession((events) => [...events, event]);
    setRevealedCardId(null);
    setSwipeHint(null);
    setPresentation((n) => n + 1);
    if (window.scrollY > 0) {
      window.scrollTo(0, 0);
    }
  };

  const restart = () => {
    dragRef.current = null;
    cardAnimRef.current?.cancel();
    cardAnimRef.current = null;
    if (tintRef.current) tintRef.current.style.opacity = '0';
    setRevealedCardId(null);
    setDeparture(null);
    setSession([]);
    setStarted(Date.now());
    startingPaws.current = gameReward?.earnedTotal;
    setPresentation((n) => n + 1);
    setSwipeHint(null);
  };

  const undo = async () => {
    if (
      pendingWrite.current ||
      !session.length ||
      !hasStorage ||
      !log.some((e) => e.id === session.at(-1)?.id)
    ) {
      return;
    }
    pendingWrite.current = true;
    setSaving(true);
    try {
      await onRemoveEvents([session.at(-1)!.id]);
      dragRef.current = null;
      cardAnimRef.current?.cancel();
      cardAnimRef.current = null;
      if (tintRef.current) tintRef.current.style.opacity = '0';
      setDeparture(null);
      setSession((prev) => prev.slice(0, -1));
      setRevealedCardId(null);
      setSwipeHint(null);
      setPresentation((n) => n + 1);
    } catch {
      onStorageError('Could not undo. Please try again.');
    } finally {
      setSaving(false);
      pendingWrite.current = false;
    }
  };

  const canEdit = Boolean(card && onEditCard && canEditCard?.(card.cardId));

  const saveStatus = card && onCardStatus?.(card.cardId);
  const changeStatus = async (patch: CardStatus) => {
    if (!card || !saveStatus || pendingWrite.current) return;
    pendingWrite.current = true;
    setSaving(true);
    try {
      await saveStatus([card.cardId], patch);
      if (patch.suspended || patch.buriedUntil) {
        dragRef.current = null;
        cardAnimRef.current?.cancel();
        cardAnimRef.current = null;
        if (tintRef.current) tintRef.current.style.opacity = '0';
        setDeparture(null);
        setRevealedCardId(null);
        setSwipeHint(null);
        setPresentation(n => n + 1);
      }
    } catch {
      onStorageError('Could not update the card. Please try again.');
    } finally {
      pendingWrite.current = false;
      setSaving(false);
    }
  };
  const bury = () => changeStatus({ buriedUntil: studyDay(nextRollover(new Date())) });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        noteOverlayOpen ||
        editing ||
        e.isComposing ||
        e.repeat ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input,textarea,select,[contenteditable]'))
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void undo();
        return;
      }
      if (studying && card && saveStatus && !e.altKey) {
        const flag = /^[1-7]$/.test(e.key) ? Number(e.key) as CardFlag : 0;
        if ((e.ctrlKey || e.metaKey) && flag) {
          e.preventDefault();
          void changeStatus({ flag: card.flag === flag ? 0 : flag });
          return;
        }
        if (!e.ctrlKey && !e.metaKey && (e.key === '-' || e.key === '@')) {
          e.preventDefault();
          void (e.key === '-' ? bury() : changeStatus({ suspended: true }));
          return;
        }
      }
      if (!studying || !card || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      if (e.key.toLowerCase() === 'e' && canEdit && !pendingWrite.current) {
        e.preventDefault();
        setEditing(card);
        return;
      }
      // Anki: Space/Enter reveals, then rates Good. A focused control keeps its own Space/Enter.
      if (e.code === 'Space' || e.key === ' ' || e.key === 'Enter') {
        if (e.target instanceof HTMLElement && e.target.closest('button,a,[role="button"]')) return;
        e.preventDefault();
        if (!revealed) revealCard();
        else void rate('good');
        return;
      }
      const rating = (['again', 'hard', 'good', 'easy'] as Rating[])[Number(e.key) - 1];
      if (rating && revealed) {
        e.preventDefault();
        void rate(rating);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!revealed || e.button > 0 || !e.isPrimary || pendingWrite.current) return;
    const target = e.target as HTMLElement;
    if (target.closest('.table-scroll, a, button, code')) return;
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: 0,
      baseY: 0,
      dx: 0,
      dy: 0,
      startTime: now,
      trail: [{ x: e.clientX, y: e.clientY, t: now }],
      locked: 'none',
    };
  };

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || drag.locked === 'scroll') return;

    const rawDx = e.clientX - drag.startX;
    const rawDy = e.clientY - drag.startY;
    const absRawX = Math.abs(rawDx);
    const absRawY = Math.abs(rawDy);

    if (drag.locked === 'none') {
      if (absRawX < 12 && absRawY < 12) return;
      if (rawDy > 0 && absRawY >= absRawX) {
        drag.locked = 'scroll';
        return;
      }
      if (rawDy < 0 && absRawY > absRawX && window.scrollY > 4) {
        drag.locked = 'scroll';
        return;
      }
      drag.locked = 'gesture';
      // Catching a card mid-spring preserves its live visual position so there is never a jump.
      const offset = readElementOffset(cardShellRef.current);
      drag.baseX = offset.x;
      drag.baseY = offset.y;
      drag.startX = e.clientX;
      drag.startY = e.clientY;
      const now = performance.now();
      drag.startTime = now;
      drag.trail = [{ x: e.clientX, y: e.clientY, t: now }];
      cardAnimRef.current?.cancel();
      cardAnimRef.current = null;
      e.currentTarget.getAnimations?.().forEach(animation => animation.cancel());
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure.
      }
    }

    const dx = drag.baseX + (e.clientX - drag.startX);
    const dy = drag.baseY + (e.clientY - drag.startY);
    const absX = Math.abs(dx);
    drag.dx = dx;
    drag.dy = dy;

    const now = performance.now();
    drag.trail.push({ x: e.clientX, y: e.clientY, t: now });
    while (drag.trail.length > 2 && now - drag.trail[0].t > 80) {
      drag.trail.shift();
    }

    const shell = cardShellRef.current;
    const tint = tintRef.current;
    if (shell) {
      const rot = effectiveMotion === 'full' ? dx * 0.045 : 0;
      shell.style.transform = `translate3d(${dx}px, ${Math.min(24, dy)}px, 0) rotate(${rot}deg)`;
    }

    const isUp = dy < -28 && Math.abs(dy) > absX * 1.15;
    const rating: Rating | null = isUp ? 'easy' : dx < -22 ? 'again' : dx > 22 ? 'good' : null;
    const progress = isUp
      ? Math.min(1, Math.abs(dy) / 110)
      : Math.min(1, absX / 110);

    if (tint) {
      if (rating) {
        const bgVar =
          rating === 'again'
            ? 'var(--sem-red-bg)'
            : rating === 'good'
              ? 'var(--good-bg)'
              : 'var(--sem-green-bg)';
        tint.style.background = bgVar;
        tint.style.opacity = String(progress * 0.9);
      } else {
        tint.style.opacity = '0';
      }
    }

    const hint = progress > 0.28 ? rating : null;
    if (hint !== drag.hint) {
      drag.hint = hint;
      setSwipeHint(hint ? { label: hint === 'again' ? 'Again' : hint === 'good' ? 'Good' : 'Easy', rating: hint } : null);
    }
  };

  const endCardDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (drag.locked !== 'gesture') return;

    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release failure.
    }

    const first = drag.trail[0];
    const last = drag.trail[drag.trail.length - 1];
    const trailDt = first && last ? last.t - first.t : 0;
    const elapsedMs = Math.max(16, performance.now() - drag.startTime);
    const vx = trailDt > 8 ? (last.x - first.x) / trailDt : drag.dx / elapsedMs;
    const vy = trailDt > 8 ? (last.y - first.y) / trailDt : drag.dy / elapsedMs;
    const shell = cardShellRef.current;
    const tint = tintRef.current;

    const commitEasy =
      drag.dy < -96 || (drag.dy < -42 && vy < -0.45 && Math.abs(drag.dy) > Math.abs(drag.dx));
    const commitAgain = !commitEasy && (drag.dx < -96 || (drag.dx < -40 && vx < -0.45));
    const commitGood = !commitEasy && (drag.dx > 96 || (drag.dx > 40 && vx > 0.45));

    const currentTransform = shell?.style.transform || 'translate3d(0, 0, 0) rotate(0deg)';
    if (tint) tint.style.opacity = '0';

    if (e.type !== 'pointercancel' && (commitEasy || commitAgain || commitGood)) {
      const nextRating: Rating = commitEasy ? 'easy' : commitAgain ? 'again' : 'good';
      // Hold the release position through persistence. On success the exit layer
      // takes it over. On failure restore the still-active card for another try.
      setSwipeHint(null);
      void rate(nextRating, currentTransform).finally(() => {
        if (shell) shell.style.transform = '';
      });
      return;
    }

    setSwipeHint(null);
    if (shell) {
      cardAnimRef.current?.cancel();
      cardAnimRef.current = null;
      if (effectiveMotion === 'full' && typeof shell.animate === 'function') {
        const clampedY = Math.min(24, drag.dy);
        const sx = springSamples(drag.dx, e.type === 'pointercancel' ? 0 : vx, { stiffness: 420, damping: 32 });
        const sy = springSamples(clampedY, e.type === 'pointercancel' ? 0 : vy, { stiffness: 420, damping: 32 });
        const steps = Math.max(sx.samples.length, sy.samples.length);
        const keyframes: Keyframe[] = Array.from({ length: steps }, (_, i) => {
          const x = sx.samples[Math.min(i, sx.samples.length - 1)];
          const y = sy.samples[Math.min(i, sy.samples.length - 1)];
          return { transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${(x * 0.045).toFixed(2)}deg)` };
        });
        const anim = shell.animate(keyframes, {
          duration: Math.max(160, Math.min(480, Math.max(sx.duration, sy.duration))),
          easing: 'linear',
        });
        cardAnimRef.current = anim;
        anim.finished.then(
          () => { if (cardAnimRef.current === anim) cardAnimRef.current = null; },
          () => { if (cardAnimRef.current === anim) cardAnimRef.current = null; },
        );
      }
      shell.style.transform = '';
    }
  };

  const counts = useMemo(
    () => sessionCounts(cards, scopeCards, states, queueAt),
    [cards, scopeCards, states, queueAt],
  );
  const remaining = counts.new + counts.learning + counts.review;
  const stats = useMemo(() => {
    if (session.length === 0) return sessionStats([], remaining);
    const sessionIds = new Set(session.map((review) => review.id));
    return sessionStats(
      log.filter((e) => sessionIds.has(e.id)),
      session.length + remaining,
    );
  }, [log, session, remaining]);
  const canUndo =
    session.length > 0 &&
    hasStorage &&
    log.some((e) => e.id === session.at(-1)?.id);

  // Queue not ready yet: hold a stable study-shaped placeholder with matching header geometry
  // so we never flash "Page not found", "All caught up", or shift the header when ready.
  if (!storageReady) {
    return (
      <StudyLoadingPlaceholder
        globalStudy={globalStudy}
        routeSubject={routeSubject}
        routeLecture={routeLecture}
      />
    );
  }

  if (editing && !activeStudy && onEditCard) {
    return <CardEditor card={editing} onSave={onEditCard} onClose={() => setEditing(null)} />;
  }

  if (activeStudy && subject && card) {
    return (
      <>
        <PageHeader
          backHref={exitHref}
          backLabel={exitLabel}
          title={lecture?.title || 'All lessons'}
          subtitle={globalStudy ? subject.name : subject.collectionLabel}
          backActions={
            <div className="study-head-actions">
              {canEdit && (
                <Button variant="plain" disabled={saving} onClick={() => {
                  if (!pendingWrite.current) setEditing(card);
                }}>
                  Edit card
                </Button>
              )}
              <Button
                variant="plain"
                onClick={() => onOpenStudySheet({ subjectId: subject.id, lectureId: lecture?.id })}
              >
                <SlidersIcon size={16} /> Study options
              </Button>
            </div>
          }
          className="study-page-head"
        />

        {editing && onEditCard && (
          <CardEditor card={editing} onSave={onEditCard} onClose={() => setEditing(null)} />
        )}

        <div className="study-layout study-layout-has-mobile-bar">
          <div className="study-main">
            <div className="study-progress-mobile" aria-label="Session progress">
              <div className="progress-meta">
                <span className="progress-meta-left">
                  {canUndo && (
                    <Button
                      variant="plain"
                      className="progress-undo-btn"
                      disabled={saving}
                      onClick={() => void undo()}
                    >
                      <ReplayIcon size={15} /> Undo
                    </Button>
                  )}
                  <RemainingCounts counts={counts} />
                </span>
                <span className="tabular">
                  {stats.done > 0 && <>{stats.accuracy}% · </>}
                  <SessionElapsed started={started} />
                </span>
              </div>
              <div className="progress-track" aria-hidden="true">
                <div
                  className="progress-fill"
                  style={{
                    // Honest progress: answered / (answered + still to show now). Again keeps the card in
                    // `remaining`, so a re-queued card never makes the bar jump.
                    transform: `scaleX(${stats.done + remaining ? Math.min(1, stats.done / (stats.done + remaining)) : 0})`,
                  }}
                />
              </div>
            </div>

            {showCatchupOffer && (
              <div className="catchup-offer" role="note">
                <span className="catchup-offer-text">
                  You’re {behindRef.current} behind.{' '}
                  <a className="catchup-offer-link" href={catchupHref}>Fast pass</a>
                </span>
                <button
                  type="button"
                  className="catchup-offer-dismiss"
                  aria-label="Dismiss catch-up offer"
                  onClick={() => {
                    setOfferDismissed(true);
                    try { sessionStorage.setItem(OFFER_DISMISSED_KEY, '1'); } catch { /* dismissal stays in memory */ }
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            )}

            <div className="card-deck">
              <div
                key={presentation}
                ref={cardShellRef}
                className="card-shell card-shell-enter"
                onPointerDown={onCardPointerDown}
                onPointerMove={onCardPointerMove}
                onPointerUp={endCardDrag}
                onPointerCancel={endCardDrag}
              >
                <div
                  className={`card-stage${revealed ? ' is-flipped' : ''}`}
                  onClick={(e) => {
                    if (!revealed && !(e.target as HTMLElement).closest('a, button')) {
                      revealCard();
                    }
                  }}
                >
                  <section
                    className={`study-card card-face ${revealed ? 'card-face-back' : 'card-face-front'}`}
                    aria-label={revealed ? 'Flashcard answer' : 'Flashcard question'}
                  >
                    <ReviewContent card={card} media={media} revealed={revealed} />
                    {revealed && <div ref={tintRef} className="swipe-tint" aria-hidden="true" />}
                    {revealed && swipeHint && (
                      <span className={`swipe-badge swipe-badge-${swipeHint.rating}`} aria-hidden="true">
                        {swipeHint.label}
                      </span>
                    )}
                  </section>
                </div>
              </div>
              {departure && effectiveMotion === 'full' && (
                <div key={departure.id} ref={departureRef} className="study-card card-departure" inert aria-hidden="true">
                  <ReviewContent revealed card={departure.card} media={media} />
                </div>
              )}
            </div>

            <div className="ratings-slot">
              {revealed ? (
                <RatingButtons shortcuts rate={rate} saving={saving} ratingIntervals={ratingIntervals} />
              ) : (
                <div className="card-reveal-wrap">
                  <Button variant="primary" size="full" onClick={revealCard}>Show answer</Button>
                </div>
              )}
            </div>

            {saveStatus && (
              <div className="card-status-actions">
                <Button variant="plain" disabled={saving} onClick={() => void bury()}>Bury</Button>
                <Button variant="plain" disabled={saving} onClick={() => void changeStatus({ suspended: true })}>Suspend</Button>
                <label>Flag <select value={card.flag ?? 0} disabled={saving} onChange={e => void changeStatus({ flag: Number(e.target.value) as CardFlag })}>
                  {flagNames.map((name, value) => <option key={name} value={value}>{name}</option>)}
                </select></label>
              </div>
            )}
            <p className="study-hint">
              {states.get(card.cardId) && isLeech(states.get(card.cardId)!) ? 'leech · ' : ''}
              Press <kbd>Space</kbd> {revealed ? 'for Good' : 'to show answer'}
            </p>
          </div>

          <aside className="study-sidebar" aria-label="Session stats">
            <SessionStatsGroup
              stats={stats}
              counts={counts}
              started={started}
            />
            {canUndo && (
              <div className="sidebar-undo-wrap">
                <Button
                  variant="plain"
                  className="sidebar-undo-btn"
                  disabled={saving}
                  onClick={() => void undo()}
                >
                  <ReplayIcon size={16} /> Undo last rating
                </Button>
              </div>
            )}
          </aside>
        </div>
      </>
    );
  }

  if (caughtUp || waiting) {
    const waitMinutes = nextAvailable ? Math.max(1, Math.ceil((+nextAvailable - now) / 60_000)) : 0;
    return (
      <Group divider={false} ariaLabel={waiting ? 'Waiting for the next card' : 'Study queue empty'} className="caught-up">
        <Ambient variant="band" />
        <h1 className="page-title">
          {waiting ? `Next card in ${waitMinutes} min` : singleLectureGated ? 'Mark lecture as read' : 'All caught up'}
        </h1>
        <p className="caught-up-sub">
          {waiting && nextAvailable
            ? `A card you’re learning comes back at ${nextAvailable.toLocaleTimeString([], { timeStyle: 'short' })}. It will appear here.`
            : singleLectureGated
              ? 'New cards in this lecture stay paused until you mark it as read.'
              : nextAvailable
                ? `Next available ${nextAvailable.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`
                : gatedNewCount > 0
                  ? 'Unread lectures stay paused until you mark them as read.'
                  : 'There are no cards waiting in this lesson.'}
        </p>
        <div className="caught-up-actions">
          {singleLectureGated && subject && lecture && onToggleLectureRead ? (
            <Button
              variant="primary"
              onClick={() => onToggleLectureRead(subject.id, lecture.id, true)}
            >
              Mark as read
            </Button>
          ) : (
            subject && (
              <Button
                variant="primary"
                onClick={() => onOpenStudySheet({ subjectId: subject.id, lectureId: lecture?.id })}
              >
                <SlidersIcon size={16} /> Study options
              </Button>
            )
          )}
          <Button variant="secondary" href={exitHref}>
            Back to {exitLabel}
          </Button>
        </div>
      </Group>
    );
  }

  if (sessionComplete) {
    return (
      <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="complete-title">
        <Ambient variant="full" className="finish-backdrop" scrim={0.65} />
        <section className="complete-sheet">
          <ConfettiBurst active motion={effectiveMotion} />

          <div className="complete-head">
            <div className="completion-mark" aria-hidden="true">
              <CheckIcon size={42} />
            </div>
            <h1 id="complete-title" className="complete-title">
              Session complete
            </h1>
            {globalStudy ? (
              <p className="page-sub">All subjects</p>
            ) : subject && (
              <p className="page-sub">
                {subject.name}
                {subject.collectionLabel ? ` · ${subject.collectionLabel}` : ''} ·{' '}
                {lecture?.title || 'All lessons'}
              </p>
            )}
          </div>

          <dl className="group completion-stats tabular" aria-label="Session summary">
            <div><dt>Cards done</dt><dd>{stats.done}</dd></div>
            <div><dt>Accuracy</dt><dd>{stats.accuracy}%</dd></div>
            <div><dt>Time</dt><dd><SessionElapsed started={started} paused /></dd></div>
          </dl>
          <p className="completion-streak">
            <FlameIcon size={18} className="streak-flame" />
            {streakDays >= MIN_STREAK ? `${streakDays}-day streak` : 'Study tomorrow to start a streak'}
          </p>

          {gameReward && startingPaws.current !== undefined && (
            <SessionPaws reward={gameReward} startingPaws={startingPaws.current} motion={effectiveMotion} />
          )}

          <div className="complete-actions">
            <Button variant="primary" size="full" href={exitHref}>
              Done
            </Button>
            <Button variant="secondary" size="full" onClick={restart}>
              Study again
            </Button>
            <div className="complete-links">
              {canUndo && (
                <>
                  <Button variant="plain" disabled={saving} onClick={() => void undo()}>
                    Undo last rating
                  </Button>
                  <span className="complete-links-sep" aria-hidden="true">
                    ·
                  </span>
                </>
              )}
              <Button variant="plain" href="#/progress">
                View progress
              </Button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="section-stack">
      <PageHeader
        backHref="#/"
        backLabel="Today"
        title="Page not found"
        subtitle="This study deck or lesson isn’t available anymore."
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
  );
}

function CardEditor({ card, onSave, onClose }: {
  card: StudyCard;
  onSave: NonNullable<StudySessionProps['onEditCard']>;
  onClose: () => void;
}) {
  const [front, setFront] = useState(card.front);
  const [back, setBack] = useState(card.back);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  return (
    <Sheet open title="Edit card" closeLabel="Cancel" closeDisabled={saving} onClose={() => { if (!saving) onClose(); }}>
      <form className="study-card-editor" onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        const edit: CardContentEdit = {};
        if (front !== card.front) edit.front = front;
        if (back !== card.back) edit.back = back;
        setSaving(true);
        setError('');
        try {
          if (Object.keys(edit).length) await onSave(card.cardId, edit);
          onClose();
        } catch (error) {
          setError(error instanceof Error ? error.message : 'Could not save this card.');
          setSaving(false);
        }
      }}>
        <label>Front
          <textarea rows={5} value={front} readOnly={saving} onChange={(event) => setFront(event.target.value)} />
        </label>
        <label>Back
          <textarea rows={5} value={back} readOnly={saving} onChange={(event) => setBack(event.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save card'}</button>
      </form>
    </Sheet>
  );
}
