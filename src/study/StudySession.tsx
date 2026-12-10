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
import { AccuracyRing, ConfettiBurst } from '../motion';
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
import { Button, FlameIcon, Group, PageHeader, Row, Sheet } from '../ui';
import { StudyLoadingPlaceholder } from './StudyLoadingPlaceholder';
import { useAnswerTimer } from './answerTimer';
import { COMBO_VISIBLE_MIN, comboInputForRating, INITIAL_COMBO, replayCombo, stepCombo, type ComboState } from '../game/combo';
import { playComboSound } from '../game/sound';
import { ComboPill } from '../game/ui/ComboPill';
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
      {buckets.map((b, i) => (
        <span key={b} className="remaining-count-wrap">
          {i > 0 && <span className="remaining-sep" aria-hidden="true">+</span>}
          <span
            className={`remaining-count remaining-${b}${counts.current === b ? ' is-current' : ''}`}
            title={`${COUNT_LABELS[b]} cards left`}
          >
            {counts[b]}
            <span className="sr-only">
              {` ${COUNT_LABELS[b]} cards left`}
              {counts.current === b ? ', including this card' : ''}
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}

function SessionStatsGroup({
  stats,
  counts,
  started,
  motion,
  combo,
  showHeader = false,
}: {
  stats: ReturnType<typeof sessionStats>;
  counts: SessionCounts;
  started: number;
  motion: EffectiveMotion;
  combo?: ComboState;
  showHeader?: boolean;
}) {
  return (
    <Group as="div" ariaLabel="Session statistics">
      {showHeader && (
        <div className="group-row session-head-row">
          <div className="row-main">
            <h2 className="session-sidebar-title">Session</h2>
            <RemainingCounts counts={counts} className="row-sub" />
          </div>
          <AccuracyRing
            percent={stats.accuracy}
            hasData={stats.done > 0}
            size={44}
            strokeWidth={4}
            motion={motion}
          />
        </div>
      )}
      {combo && <Row title="Combo" value={<ComboPill combo={combo} motion={motion} showIdle />} />}
      <Row title="Answered" value={<span className="tabular">{stats.done}</span>} valueStrong />
      <Row title="Correct" value={<span className="tabular">{stats.right}</span>} valueStrong />
      <Row title="Hard" value={<span className="tabular">{stats.hard}</span>} valueStrong />
      <Row title="Again" value={<span className="tabular">{stats.again}</span>} valueStrong />
      <Row
        title="Accuracy"
        value={<span className="tabular">{stats.done > 0 ? `${stats.accuracy}%` : '—'}</span>}
        valueStrong
      />
      <Row title="Time" value={<SessionElapsed started={started} />} valueStrong />
    </Group>
  );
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
  const gameOn = Boolean(gameReward);
  const combo = useMemo(
    () => (gameOn ? replayCombo(session.map((e) => comboInputForRating(e.rating))) : INITIAL_COMBO),
    [gameOn, session],
  );

  const pendingWrite = useRef(false);

  useEffect(() => {
    if (storageReady) startingPaws.current ??= gameReward?.earnedTotal;
  }, [storageReady, gameReward?.earnedTotal]);

  const cardShellRef = useRef<HTMLDivElement>(null);
  const cardAnimRef = useRef<Animation | null>(null);
  const prevCardIdRef = useRef<string | undefined>(undefined);
  const tintRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    dx: number;
    dy: number;
    startTime: number;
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

  // Reuse .card-shell chrome across card transitions and replay a compositor-only WAAPI entrance.
  useLayoutEffect(() => {
    const id = card?.cardId;
    const prev = prevCardIdRef.current;
    prevCardIdRef.current = id;
    if (!id || !prev || id === prev) return;
    const shell = cardShellRef.current;
    cardAnimRef.current?.cancel();
    cardAnimRef.current = null;
    if (!shell || effectiveMotion !== 'full' || typeof shell.animate !== 'function') return;
    const anim = shell.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 150, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
    cardAnimRef.current = anim;
    anim.finished.then(
      () => { if (cardAnimRef.current === anim) cardAnimRef.current = null; },
      () => { if (cardAnimRef.current === anim) cardAnimRef.current = null; },
    );
  }, [card?.cardId, effectiveMotion]);

  const revealCard = () => {
    if (!studying || !card || revealed) return;
    // The front face goes aria-hidden; don't leave focus (and Space/Enter) on its Show answer button.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('.card-face-front')) active.blur();
    setRevealedCardId(card.cardId);
  };

  const rate = async (rating: Rating) => {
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
    startingPaws.current ??= earnedBeforeRating;
    setSaving(false);
    if (gameOn) {
      const nextCombo = stepCombo(combo, comboInputForRating(rating));
      if (nextCombo.lastAction === 'pass' && nextCombo.current >= COMBO_VISIBLE_MIN) {
        playComboSound(nextCombo.current, nextCombo.milestone);
      }
    }
    setSession((events) => [...events, event]);
    setRevealedCardId(null);
    setSwipeHint(null);
    setPresentation((n) => n + 1);
    if (window.scrollY > 0) {
      window.scrollTo(0, 0);
    }
  };

  const restart = () => {
    setRevealedCardId(null);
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
      setSession((prev) => prev.slice(0, -1));
      setRevealedCardId(null);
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
        setRevealedCardId(null);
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
    if (!revealed || e.button > 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('.table-scroll, a, button, code')) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      dy: 0,
      startTime: performance.now(),
      locked: 'none',
    };
  };

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || drag.locked === 'scroll') return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (drag.locked === 'none') {
      if (absX < 12 && absY < 12) return;
      if (dy > 0 && absY >= absX) {
        drag.locked = 'scroll';
        return;
      }
      if (dy < 0 && absY > absX && window.scrollY > 4) {
        drag.locked = 'scroll';
        return;
      }
      drag.locked = 'gesture';
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure.
      }
    }

    drag.dx = dx;
    drag.dy = dy;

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
              ? 'var(--sem-yellow-bg)'
              : 'var(--sem-green-bg)';
        tint.style.background = bgVar;
        tint.style.opacity = String(progress * 0.9);
      } else {
        tint.style.opacity = '0';
      }
    }

    if (rating && progress > 0.28) {
      const label = rating === 'again' ? 'Again' : rating === 'good' ? 'Good' : 'Easy';
      setSwipeHint((prev) => (prev?.rating === rating ? prev : { label, rating }));
    } else {
      setSwipeHint((prev) => (prev ? null : prev));
    }
  };

  const endCardDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (drag.locked !== 'gesture') return;

    const elapsedMs = Math.max(16, performance.now() - drag.startTime);
    const vx = drag.dx / elapsedMs;
    const vy = drag.dy / elapsedMs;
    const shell = cardShellRef.current;
    const tint = tintRef.current;

    const commitEasy =
      drag.dy < -96 || (drag.dy < -42 && vy < -0.45 && Math.abs(drag.dy) > Math.abs(drag.dx));
    const commitAgain = !commitEasy && (drag.dx < -96 || (drag.dx < -40 && vx < -0.45));
    const commitGood = !commitEasy && (drag.dx > 96 || (drag.dx > 40 && vx > 0.45));

    const currentTransform = shell?.style.transform || 'translate3d(0, 0, 0) rotate(0deg)';
    if (tint) tint.style.opacity = '0';

    if (commitEasy || commitAgain || commitGood) {
      const nextRating: Rating = commitEasy ? 'easy' : commitAgain ? 'again' : 'good';
      if (shell) shell.style.transform = '';
      void rate(nextRating);
      return;
    }

    setSwipeHint(null);
    if (shell) {
      cardAnimRef.current?.cancel();
      cardAnimRef.current = null;
      if (effectiveMotion === 'full' && typeof shell.animate === 'function') {
        const anim = shell.animate(
          [
            { transform: currentTransform },
            { transform: 'translate3d(0, 0, 0) rotate(0deg)' },
          ],
          {
            duration: 200,
            easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
          },
        );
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
          trailing={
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
                Study options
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
                      Undo
                    </Button>
                  )}
                  <RemainingCounts counts={counts} />
                </span>
                <span className="progress-meta-right">
                  {gameOn && <ComboPill combo={combo} motion={effectiveMotion} />}
                  <span className="tabular">
                    {stats.done > 0 && <>{stats.accuracy}% · </>}
                    <SessionElapsed started={started} />
                  </span>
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
                  <div className="card-flipper">
                    <section
                      className="study-card card-face card-face-front"
                      aria-label="Flashcard question"
                      aria-hidden={revealed}
                    >
                      <div className="card-meta">
                        <span>Question</span>
                      </div>
                      <div className="card-question">
                        <CardContent card={card} side="front" media={media} />
                      </div>
                      <div className="card-reveal-wrap">
                        <Button variant="primary" size="full" onClick={revealCard}>
                          Show answer
                        </Button>
                      </div>
                    </section>

                    {revealed && (
                      <section
                        className="study-card card-face card-face-back"
                        aria-label="Flashcard answer"
                      >
                        <div ref={tintRef} className="swipe-tint" aria-hidden="true" />
                        {swipeHint && (
                          <span
                            className={`swipe-badge swipe-badge-${swipeHint.rating}`}
                            aria-hidden="true"
                          >
                            {swipeHint.label}
                          </span>
                        )}
                        <div className="card-meta">
                          <span>Question</span>
                        </div>
                        <div className="card-question">
                          <CardContent card={card} side="front" media={media} />
                        </div>
                        <div className="card-answer">
                          <p className="card-answer-label">Answer</p>
                          <CardContent card={card} side="back" media={media} />
                        </div>
                      </section>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="ratings-slot">
              {revealed && (
                <RatingButtons rate={rate} saving={saving} ratingIntervals={ratingIntervals} />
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
              {revealed ? 'Press Space for Good, or 1–4 to rate' : 'Press Space to show answer'}
            </p>
          </div>

          <aside className="study-sidebar" aria-label="Session stats">
            <SessionStatsGroup
              stats={stats}
              counts={counts}
              started={started}
              motion={effectiveMotion}
              combo={gameOn ? combo : undefined}
              showHeader
            />
            {canUndo && (
              <div className="sidebar-undo-wrap">
                <Button
                  variant="plain"
                  className="sidebar-undo-btn"
                  disabled={saving}
                  onClick={() => void undo()}
                >
                  Undo last rating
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
                Study options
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
        <section className="complete-sheet">
          <Ambient variant="band" />
          <ConfettiBurst active motion={effectiveMotion} />
          <div className="sheet-handle" aria-hidden="true" />

          <div className="complete-head">
            <AccuracyRing
              percent={stats.accuracy}
              hasData={stats.done > 0}
              size={88}
              strokeWidth={7}
              motion={effectiveMotion}
            />
            <h1 id="complete-title" className="complete-title">
              Session complete
            </h1>
            {subject && (
              <p className="page-sub">
                {subject.name}
                {subject.collectionLabel ? ` · ${subject.collectionLabel}` : ''} ·{' '}
                {lecture?.title || 'All lessons'}
              </p>
            )}
          </div>

          <Group as="div" ariaLabel="Session summary">
            <Row
              title="Cards done"
              value={<span className="tabular">{stats.done}</span>}
              valueStrong
            />
            <Row title="Time" value={<SessionElapsed started={started} paused />} valueStrong />
            <Row
              title="Streak"
              value={
                streakDays >= MIN_STREAK ? (
                  <span className="streak-value tabular">
                    <FlameIcon size={16} className="streak-flame" />
                    {streakDays} days
                  </span>
                ) : (
                  <span className="streak-value streak-pending">Starts tomorrow</span>
                )
              }
              valueStrong
            />
          </Group>

          {gameReward && startingPaws.current !== undefined && (
            <SessionPaws reward={gameReward} startingPaws={startingPaws.current} motion={effectiveMotion} bestCombo={combo.best} />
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
