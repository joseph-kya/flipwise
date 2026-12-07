/**
 * Pure FSRS replay & due stats calculator.
 * Ported directly from src/scheduler.ts using ts-fsrs (pure JS, Workers-safe).
 */
import { createEmptyCard, fsrs, Rating as FsrsRating, State, type Card, type Grade } from 'ts-fsrs';
import type { MaterializedCard, MaterializedLibrary, Rating, ReviewEvent } from './types.js';

export const STUDY_CONFIG = {
  globalNew: 40,
  defaultNew: 20,
  rolloverHour: 4,
  courseNew: {
    'analysis-1': 6,
    robotics: 11,
    'physics-1': 18,
    'programming-1': 5,
  } as Record<string, number>,
};

const grades: Record<Rating, Grade> = {
  again: FsrsRating.Again,
  hard: FsrsRating.Hard,
  good: FsrsRating.Good,
  easy: FsrsRating.Easy,
};

const engineCache = new Map<string, ReturnType<typeof fsrs>>();

export function engine(retention = 0.9, fuzz = true): ReturnType<typeof fsrs> {
  const key = `${retention}:${fuzz ? 1 : 0}`;
  let cached = engineCache.get(key);
  if (!cached) {
    cached = fsrs({
      request_retention: retention,
      maximum_interval: 36500,
      enable_fuzz: fuzz,
      learning_steps: ['1m', '10m'],
      relearning_steps: ['10m'],
    });
    engineCache.set(key, cached);
  }
  return cached;
}

export function schedule(
  card: Card | undefined,
  rating: Rating,
  at: Date,
  retention = 0.9,
  fuzz = true,
): Card {
  const lastMs = card?.last_review instanceof Date ? +card.last_review : NaN;
  const atMs = at instanceof Date ? +at : NaN;
  const validAt = Number.isFinite(atMs) ? at : Number.isFinite(lastMs) ? new Date(lastMs) : new Date(0);
  const safeAt = Number.isFinite(lastMs) && +validAt < lastMs ? new Date(lastMs) : validAt;
  const safeRetention = Number.isFinite(retention) && retention > 0 && retention < 1 ? retention : 0.9;
  const grade = grades[rating] ?? FsrsRating.Good;
  try {
    return engine(safeRetention, fuzz).next(card ?? createEmptyCard(safeAt), safeAt, grade).card;
  } catch {
    return card ?? createEmptyCard(safeAt);
  }
}

function chronologicalEvents(events: readonly ReviewEvent[]): readonly ReviewEvent[] {
  let prevMs = -Infinity;
  let sorted = true;
  for (let i = 0; i < events.length; i++) {
    const ms = Date.parse(events[i].at);
    if (!Number.isFinite(ms) || ms < prevMs) {
      sorted = false;
      break;
    }
    prevMs = ms;
  }
  if (sorted) return events;
  const valid: Array<{ event: ReviewEvent; ms: number; idx: number }> = [];
  for (let i = 0; i < events.length; i++) {
    const ms = Date.parse(events[i].at);
    if (Number.isFinite(ms)) valid.push({ event: events[i], ms, idx: i });
  }
  valid.sort((a, b) => a.ms - b.ms || a.idx - b.idx);
  return valid.map((item) => item.event);
}

export function replay(events: readonly ReviewEvent[]): Map<string, Card> {
  const states = new Map<string, Card>();
  for (const e of chronologicalEvents(events)) {
    states.set(
      e.cardId,
      schedule(states.get(e.cardId), e.rating, new Date(e.at), e.retention ?? 0.9, e.fuzz ?? true),
    );
  }
  return states;
}

/** Study day key (YYYY-MM-DD) with the 4 AM rollover matching Flipwise's scheduler. */
export function studyDay(at: Date): string {
  const d = new Date(at);
  if (d.getHours() < STUDY_CONFIG.rolloverHour) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isDueState(s: Card | undefined, at: Date): boolean {
  return !!s && (s.state === State.Review ? studyDay(s.due) <= studyDay(at) : s.due <= at);
}

export function isOverdueState(s: Card | undefined, at: Date): boolean {
  if (!s) return false;
  if (s.state === State.Review) return studyDay(s.due) < studyDay(at);
  return false;
}

export interface CardReviewSummary {
  state: 'new' | 'learning' | 'review' | 'relearning';
  due: string | null;
  dueToday: boolean;
  overdue: boolean;
  reps: number;
  lapses: number;
  stability: number | null;
  difficulty: number | null;
  lastReview: string | null;
}

export function summarizeCardState(card: Card | undefined, at: Date): CardReviewSummary {
  if (!card || card.state === State.New) {
    return {
      state: 'new',
      due: null,
      dueToday: false,
      overdue: false,
      reps: 0,
      lapses: 0,
      stability: null,
      difficulty: null,
      lastReview: null,
    };
  }
  const stateName =
    card.state === State.Review
      ? 'review'
      : card.state === State.Relearning
        ? 'relearning'
        : 'learning';
  return {
    state: stateName,
    due: card.due instanceof Date ? card.due.toISOString() : null,
    dueToday: isDueState(card, at),
    overdue: isOverdueState(card, at),
    reps: card.reps,
    lapses: card.lapses,
    stability: Number.isFinite(card.stability) ? Number(card.stability.toFixed(2)) : null,
    difficulty: Number.isFinite(card.difficulty) ? Number(card.difficulty.toFixed(2)) : null,
    lastReview: card.last_review instanceof Date ? card.last_review.toISOString() : null,
  };
}

export interface SubjectDueBreakdown {
  subjectId: string;
  subjectName: string;
  totalCards: number;
  dueToday: number;
  overdue: number;
  learningDue: number;
  newAvailable: number;
  unseenTotal: number;
  reviewedToday: number;
}

export interface DeckDueBreakdown {
  deckId: string;
  lessonId: string;
  deckTitle: string;
  totalCards: number;
  dueToday: number;
  overdue: number;
  learningDue: number;
  unseenTotal: number;
  reviewedToday: number;
  read?: boolean;
}

export interface DueStatsResult {
  asOf: string;
  studyDay: string;
  replayMode: 'exact_fsrs_replay';
  filter: { subjectId?: string; deckId?: string };
  totals: {
    totalCards: number;
    studiedCards: number;
    dueToday: number;
    overdue: number;
    learningDue: number;
    newAvailable: number;
    unseenTotal: number;
    reviewedToday: number;
    uniqueCardsReviewedToday: number;
  };
  subjects: SubjectDueBreakdown[];
  decks?: DeckDueBreakdown[];
}

function cardMatchesEvent(card: MaterializedCard, states: ReadonlyMap<string, Card>): Card | undefined {
  return (
    states.get(card.cardId) ??
    (card.stableId ? states.get(card.stableId) : undefined) ??
    states.get(card.id) ??
    states.get(`${card.subjectId}/${card.lessonId}/${card.id}`)
  );
}

/**
 * Compute due stats using Flipwise's exact FSRS replay logic.
 */
export function computeDueStats(
  library: MaterializedLibrary,
  events: readonly ReviewEvent[],
  options: { subjectId?: string; deckId?: string; asOf?: Date } = {},
): DueStatsResult {
  const asOf = options.asOf ?? new Date();
  const todayKey = studyDay(asOf);
  const orderedEvents = chronologicalEvents(events);

  // Replay all events and simultaneously track today's usage (matching scheduler.ts usageToday).
  const states = new Map<string, Card>();
  const seen = new Set<string>();
  let newUsedGlobal = 0;
  const newUsedBySubject = new Map<string, number>();
  const reviewedTodayBySubject = new Map<string, number>();
  const reviewedTodayByDeck = new Map<string, number>();
  const answeredCardIdsToday = new Set<string>();
  let totalReviewedEventsToday = 0;

  for (const e of orderedEvents) {
    const prev = states.get(e.cardId);
    const atDate = new Date(e.at);
    if (studyDay(atDate) === todayKey) {
      totalReviewedEventsToday++;
      answeredCardIdsToday.add(e.cardId);
      reviewedTodayBySubject.set(e.subjectId, (reviewedTodayBySubject.get(e.subjectId) ?? 0) + 1);
      const deckKey = `${e.subjectId}/${e.lessonId}`;
      reviewedTodayByDeck.set(deckKey, (reviewedTodayByDeck.get(deckKey) ?? 0) + 1);
      if (!seen.has(e.cardId)) {
        newUsedGlobal++;
        newUsedBySubject.set(e.subjectId, (newUsedBySubject.get(e.subjectId) ?? 0) + 1);
      }
    }
    seen.add(e.cardId);
    states.set(e.cardId, schedule(prev, e.rating, atDate, e.retention ?? 0.9, e.fuzz ?? true));
  }

  let subjects = library.subjects;
  if (options.subjectId) {
    subjects = subjects.filter((s) => s.id === options.subjectId);
  }

  let globalNewRemaining = Math.max(0, STUDY_CONFIG.globalNew - newUsedGlobal);

  let totalCards = 0;
  let studiedCards = 0;
  let totalDueToday = 0;
  let totalOverdue = 0;
  let totalLearningDue = 0;
  let totalUnseen = 0;
  let totalNewAvailable = 0;
  let scopedReviewedToday = 0;
  const scopedUniqueCardsReviewedToday = new Set<string>();

  const subjectBreakdowns: SubjectDueBreakdown[] = [];
  const deckBreakdowns: DeckDueBreakdown[] = [];

  for (const subject of subjects) {
    const decks = options.deckId
      ? subject.decks.filter((d) => d.deckId === options.deckId || d.id === options.deckId)
      : subject.decks;

    let sTotal = 0;
    let sDueToday = 0;
    let sOverdue = 0;
    let sLearningDue = 0;
    let sUnseen = 0;
    let sAvailableUnseen = 0;

    for (const deck of decks) {
      let dDueToday = 0;
      let dOverdue = 0;
      let dLearningDue = 0;
      let dUnseen = 0;
      const deckNewGated = Boolean(subject.requireLectureRead && !deck.read);
      let dTotal = 0;

      for (const card of deck.cards) {
        if (card.suspended || (card.buriedUntil && card.buriedUntil > todayKey)) continue;
        dTotal++;
        sTotal++;
        totalCards++;
        const st = cardMatchesEvent(card, states);
        if (!st || st.state === State.New) {
          sUnseen++;
          dUnseen++;
          totalUnseen++;
          if (!deckNewGated) sAvailableUnseen++;
        } else {
          studiedCards++;
          if (isDueState(st, asOf)) {
            sDueToday++;
            dDueToday++;
            totalDueToday++;
            if (isOverdueState(st, asOf)) {
              sOverdue++;
              dOverdue++;
              totalOverdue++;
            }
            if (st.state !== State.Review) {
              sLearningDue++;
              dLearningDue++;
              totalLearningDue++;
            }
          }
        }
        if (
          answeredCardIdsToday.has(card.cardId) ||
          (card.stableId && answeredCardIdsToday.has(card.stableId)) ||
          answeredCardIdsToday.has(card.id)
        ) {
          scopedUniqueCardsReviewedToday.add(card.cardId);
        }
      }

      const dReviewedToday = reviewedTodayByDeck.get(deck.deckId) ?? 0;
      if (options.subjectId || options.deckId) {
        deckBreakdowns.push({
          deckId: deck.deckId,
          lessonId: deck.id,
          deckTitle: deck.title,
          totalCards: dTotal,
          dueToday: dDueToday,
          overdue: dOverdue,
          learningDue: dLearningDue,
          unseenTotal: dUnseen,
          reviewedToday: dReviewedToday,
          ...(subject.requireLectureRead ? { read: Boolean(deck.read) } : deck.read ? { read: true } : {}),
        });
      }
    }

    const courseCap =
      subject.study?.newPerDay ??
      subject.dailyNew ??
      STUDY_CONFIG.courseNew[subject.id] ??
      STUDY_CONFIG.defaultNew;
    const usedToday = newUsedBySubject.get(subject.id) ?? 0;
    const subjectCapRemaining = Math.max(0, courseCap - usedToday);
    const subjectNewAvailable = Math.min(sAvailableUnseen, subjectCapRemaining, globalNewRemaining);
    globalNewRemaining = Math.max(0, globalNewRemaining - subjectNewAvailable);
    totalNewAvailable += subjectNewAvailable;

    const sReviewedToday = options.deckId
      ? decks.reduce((sum, d) => sum + (reviewedTodayByDeck.get(d.deckId) ?? 0), 0)
      : (reviewedTodayBySubject.get(subject.id) ?? 0);
    scopedReviewedToday += sReviewedToday;

    subjectBreakdowns.push({
      subjectId: subject.id,
      subjectName: subject.name,
      totalCards: sTotal,
      dueToday: sDueToday,
      overdue: sOverdue,
      learningDue: sLearningDue,
      newAvailable: subjectNewAvailable,
      unseenTotal: sUnseen,
      reviewedToday: sReviewedToday,
    });
  }

  return {
    asOf: asOf.toISOString(),
    studyDay: todayKey,
    replayMode: 'exact_fsrs_replay',
    filter: {
      ...(options.subjectId ? { subjectId: options.subjectId } : {}),
      ...(options.deckId ? { deckId: options.deckId } : {}),
    },
    totals: {
      totalCards,
      studiedCards,
      dueToday: totalDueToday,
      overdue: totalOverdue,
      learningDue: totalLearningDue,
      newAvailable: totalNewAvailable,
      unseenTotal: totalUnseen,
      reviewedToday:
        options.subjectId || options.deckId ? scopedReviewedToday : totalReviewedEventsToday,
      uniqueCardsReviewedToday:
        options.subjectId || options.deckId
          ? scopedUniqueCardsReviewedToday.size
          : answeredCardIdsToday.size,
    },
    subjects: subjectBreakdowns,
    ...(options.subjectId || options.deckId ? { decks: deckBreakdowns } : {}),
  };
}
