import { isSuspended, type CardStatus } from './cardStatus';
import { createEmptyCard, fsrs, Rating as Grade, State, type Card } from 'ts-fsrs';
import type { ReviewEvent, Rating } from './reviewLog';
import { parseDateKey, shiftDateKey, STUDY_DAY_START_HOUR } from './calendar/dailyStats';
import { balanceCard, isBalanceActive, reviewDueCounts, type BalanceOptions } from './loadBalance';
export { isBalanceActive, reviewDueCounts, type BalanceOptions } from './loadBalance';
export const STUDY_CONFIG = { globalNew: 40, defaultNew: 20, rolloverHour: STUDY_DAY_START_HOUR, courseNew: { 'analysis-1': 6, 'robotics': 11, 'physics-1': 18, 'programming-1': 5 } };
export const grades = { again: Grade.Again, hard: Grade.Hard, good: Grade.Good, easy: Grade.Easy };
const engineCache = new Map<string, ReturnType<typeof fsrs>>();
export function engine(retention = .9, fuzz = true) {
  const key = `${retention}:${fuzz ? 1 : 0}`;
  let cached = engineCache.get(key);
  if (!cached) {
    cached = fsrs({ request_retention: retention, maximum_interval: 36500, enable_fuzz: fuzz, learning_steps: ['1m', '10m'], relearning_steps: ['10m'] });
    engineCache.set(key, cached);
  }
  return cached;
}
export interface ScheduleOptions {
  /** Load balancing and Easy Days configuration for live scheduling/preview. */
  balance?: BalanceOptions;
  /** Current Review-state due counts per study day (excluding the card being scheduled). */
  dueCounts?: ReadonlyMap<string, number>;
  /** Exact interval (in days) recorded on a balanced review event, replayed verbatim. */
  scheduledDays?: number;
}
/**
 * Effective review timestamp: falls back to `last_review` (or epoch) if `at` is invalid, and
 * clamps forward to `last_review` so a review is never scheduled or logged before its predecessor.
 */
export function effectiveReviewAt(card: Card | undefined, at: Date): Date {
  const lastMs = card?.last_review instanceof Date ? +card.last_review : NaN;
  const atMs = at instanceof Date ? +at : NaN;
  const validAt = Number.isFinite(atMs) ? at : Number.isFinite(lastMs) ? new Date(lastMs) : new Date(0);
  return Number.isFinite(lastMs) && +validAt < lastMs ? new Date(lastMs) : validAt;
}

export function schedule(
  card: Card | undefined,
  rating: Rating,
  at: Date,
  retention = .9,
  fuzz = true,
  opts?: ScheduleOptions,
): Card {
  const safeAt = effectiveReviewAt(card, at);
  const safeRetention = Number.isFinite(retention) && retention > 0 && retention < 1 ? retention : .9;
  const grade = grades[rating] ?? Grade.Good;
  const baseCard = card ?? createEmptyCard(safeAt);
  try {
    if (opts?.scheduledDays !== undefined && Number.isInteger(opts.scheduledDays) && opts.scheduledDays >= 1) {
      const eng = engine(safeRetention, false);
      const next = eng.next(baseCard, safeAt, grade).card;
      if (next.state !== State.Review) return next;
      const days = Math.min(opts.scheduledDays, eng.parameters.maximum_interval);
      return { ...next, scheduled_days: days, due: new Date(+safeAt + days * 86_400_000) };
    }
    if (fuzz && isBalanceActive(opts?.balance)) {
      return balanceCard(engine(safeRetention, false), baseCard, grade, safeAt, safeRetention, opts!.balance!, opts?.dueCounts);
    }
    return engine(safeRetention, fuzz).next(baseCard, safeAt, grade).card;
  } catch {
    return baseCard;
  }
}

/** Replay a single stored ReviewEvent at parsed timestamp `at`, honouring its recorded retention, fuzz and scheduledDays. */
export function scheduleEvent(prev: Card | undefined, e: ReviewEvent, at: Date): Card {
  return schedule(
    prev,
    e.rating,
    at,
    e.retention ?? .9,
    e.fuzz ?? true,
    e.scheduledDays !== undefined ? { scheduledDays: e.scheduledDays } : undefined,
  );
}

interface ReplayKey {
  id: string;
  cardId: string;
  rating: Rating;
  at: string;
  retention: number | undefined;
  fuzz: boolean | undefined;
  scheduledDays: number | undefined;
}

interface ReplaySlot {
  keys: ReplayKey[];
  lastMs: number;
  states: Map<string, Card>;
}

const MAX_CACHE_SLOTS = 2;
const replaySlots: ReplaySlot[] = [];

function toReplayKey(e: ReviewEvent): ReplayKey {
  return { id: e.id, cardId: e.cardId, rating: e.rating, at: e.at, retention: e.retention, fuzz: e.fuzz, scheduledDays: e.scheduledDays };
}

function replayPrefixMatches(events: readonly ReviewEvent[], keys: readonly ReplayKey[]): boolean {
  const m = keys.length;
  if (events.length < m) return false;
  for (let i = 0; i < m; i++) {
    const e = events[i];
    const k = keys[i];
    if (
      e.id !== k.id ||
      e.cardId !== k.cardId ||
      e.rating !== k.rating ||
      e.at !== k.at ||
      e.retention !== k.retention ||
      e.fuzz !== k.fuzz ||
      e.scheduledDays !== k.scheduledDays
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether events are already in non-decreasing valid timestamp order and fills `timestamps`
 * in one O(n) pass so callers avoid re-parsing `event.at`.
 */
function parseMonotonicTimestamps(events: readonly ReviewEvent[]): Float64Array | null {
  const n = events.length;
  const timestamps = new Float64Array(n);
  let prevMs = -Infinity;
  for (let i = 0; i < n; i++) {
    const ms = Date.parse(events[i].at);
    if (!Number.isFinite(ms) || ms < prevMs) return null;
    timestamps[i] = ms;
    prevMs = ms;
  }
  return timestamps;
}

/**
 * Returns events in non-decreasing timestamp order for replay without mutating or rewriting
 * stored history. Fast-paths in O(n) with zero allocations when already monotonic and valid.
 */
function chronologicalEvents(events: readonly ReviewEvent[]): readonly ReviewEvent[] {
  const valid: Array<{ event: ReviewEvent; ms: number; idx: number }> = [];
  for (let i = 0; i < events.length; i++) {
    const ms = Date.parse(events[i].at);
    if (Number.isFinite(ms)) valid.push({ event: events[i], ms, idx: i });
  }
  valid.sort((a, b) => a.ms - b.ms || a.idx - b.idx);
  return valid.map((item) => item.event);
}

export function replay(events: readonly ReviewEvent[]): Map<string, Card> {
  const n = events.length;
  if (n === 0) return new Map();

  // Check cached prefix first so appending 1 rating parses only the new tail event's timestamp.
  let bestIdx = -1;
  let bestLen = -1;
  for (let s = 0; s < replaySlots.length; s++) {
    const slot = replaySlots[s];
    if (slot.keys.length > bestLen && replayPrefixMatches(events, slot.keys)) {
      bestIdx = s;
      bestLen = slot.keys.length;
    }
  }
  if (bestIdx >= 0) {
    const slot = replaySlots[bestIdx];
    if (bestLen === n) return new Map(slot.states);
    let prevMs = slot.lastMs;
    let tailSorted = true;
    const tailCount = n - bestLen;
    const tailMs = new Float64Array(tailCount);
    for (let i = 0; i < tailCount; i++) {
      const ms = Date.parse(events[bestLen + i].at);
      if (!Number.isFinite(ms) || ms < prevMs) {
        tailSorted = false;
        break;
      }
      tailMs[i] = ms;
      prevMs = ms;
    }
    if (tailSorted) {
      const states = new Map(slot.states);
      const keys = slot.keys.slice();
      for (let i = 0; i < tailCount; i++) {
        const e = events[bestLen + i];
        states.set(e.cardId, scheduleEvent(states.get(e.cardId), e, new Date(tailMs[i])));
        keys.push(toReplayKey(e));
      }
      replaySlots[bestIdx] = { keys, lastMs: prevMs, states };
      return new Map(states);
    }
  }

  const timestamps = parseMonotonicTimestamps(events);
  if (timestamps) {
    const states = new Map<string, Card>();
    const keys: ReplayKey[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const e = events[i];
      states.set(e.cardId, scheduleEvent(states.get(e.cardId), e, new Date(timestamps[i])));
      keys[i] = toReplayKey(e);
    }
    if (replaySlots.length >= MAX_CACHE_SLOTS) replaySlots.shift();
    replaySlots.push({ keys, lastMs: timestamps[n - 1], states });
    return new Map(states);
  }
  const states = new Map<string, Card>();
  for (const e of chronologicalEvents(events)) {
    states.set(e.cardId, scheduleEvent(states.get(e.cardId), e, new Date(e.at)));
  }
  return states;
}
export function studyDay(at: Date): string {
  const d = new Date(at); if (d.getHours() < STUDY_CONFIG.rolloverHour) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
/** Calendar study day a Review card is due, immune to DST shifts around the 04:00 rollover. */
export function reviewDueDay(card: Card): string {
  return card.last_review && card.scheduled_days > 0
    ? shiftDateKey(studyDay(card.last_review), card.scheduled_days)
    : studyDay(card.due);
}
/** A studied card is due when its review day has come (reviews) or its step time has passed (learning). */
export function isDueState(s: Card | undefined, at: Date, today = studyDay(at)): boolean {
  return !!s && (s.state === State.Review ? reviewDueDay(s) <= today : s.due <= at);
}
/** `guid` is the note id: cards sharing it are siblings (e.g. an Anki note's forward and reverse cards). */
export function isStudyEligible(card: CardStatus, day: string): boolean {
  return !isSuspended(card) && (!card.buriedUntil || card.buriedUntil <= day);
}
export interface QueueCard extends CardStatus { cardId: string; subjectId: string; lessonId: string; queuePosition: number; dailyNew?: number; guid?: string }
/** Anki's learn-ahead limit: when nothing else is left, learning cards due this soon are shown now. */
export const LEARN_AHEAD_MS = 20 * 60_000;
const isLearning = (s: Card) => s.state === State.Learning || s.state === State.Relearning;
/** The start of the next study day (the next 4 AM rollover) after `at`. */
export function nextRollover(at: Date): Date {
  const next = new Date(at);
  if (next.getHours() >= STUDY_CONFIG.rolloverHour) next.setDate(next.getDate() + 1);
  next.setHours(STUDY_CONFIG.rolloverHour, 0, 0, 0);
  return next;
}
/** Effective daily limits by level; absent/null = no limit at that level (see docs/study-pace.md). */
export interface QueueLimits {
  globalNew: number;
  globalReviews: number | null;
  course(subjectId: string): { newPerDay: number; reviewsPerDay: number | null } | undefined;
  lecture(subjectId: string, lessonId: string): { newPerDay: number | null; reviewsPerDay: number | null } | undefined;
}

/** The pre-settings behaviour: per-card dailyNew, else the built-in course table, global 40, no review caps. */
export const DEFAULT_LIMITS: QueueLimits = {
  globalNew: STUDY_CONFIG.globalNew,
  globalReviews: null,
  course: () => undefined,
  lecture: () => undefined,
};

/** FSRS-6 retrievability (probability of recall) of a studied card at `at`. */
export function retrievability(card: Card, at: Date, w: readonly number[] = engine().parameters.w): number {
  if (!card.last_review || card.state === State.New) return 0;
  const t = Math.max(0, (+at - +card.last_review) / 86_400_000);
  const decay = -w[20];
  const factor = Math.pow(0.9, 1 / decay) - 1;
  return Math.pow(1 + (factor * t) / Math.max(card.stability, 0.01), decay);
}

interface UsageKey extends ReplayKey {
  subjectId: string;
  lessonId: string;
}

interface UsageData {
  newTotal: number;
  reviewTotal: number;
  newBy: Map<string, number>;
  reviewBy: Map<string, number>;
  answered: Set<string>;
}

interface UsageSlot {
  today: string;
  keys: UsageKey[];
  lastMs: number;
  states: Map<string, Card>;
  seen: Set<string>;
  usage: UsageData;
}

const usageSlots: UsageSlot[] = [];

function toUsageKey(e: ReviewEvent): UsageKey {
  return {
    id: e.id,
    cardId: e.cardId,
    subjectId: e.subjectId,
    lessonId: e.lessonId,
    rating: e.rating,
    at: e.at,
    retention: e.retention,
    fuzz: e.fuzz,
    scheduledDays: e.scheduledDays,
  };
}

function usagePrefixMatches(events: readonly ReviewEvent[], keys: readonly UsageKey[]): boolean {
  const m = keys.length;
  if (events.length < m) return false;
  for (let i = 0; i < m; i++) {
    const e = events[i];
    const k = keys[i];
    if (
      e.id !== k.id ||
      e.cardId !== k.cardId ||
      e.subjectId !== k.subjectId ||
      e.lessonId !== k.lessonId ||
      e.rating !== k.rating ||
      e.at !== k.at ||
      e.retention !== k.retention ||
      e.fuzz !== k.fuzz ||
      e.scheduledDays !== k.scheduledDays
    ) {
      return false;
    }
  }
  return true;
}

/** Today's usage: first introductions and answers to review-state cards, by course/lecture/total. */
function usageToday(events: readonly ReviewEvent[], at: Date, today = studyDay(at)) {
  const n = events.length;
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  if (n === 0) {
    return {
      states: new Map<string, Card>(),
      usage: { newTotal: 0, reviewTotal: 0, newBy: new Map<string, number>(), reviewBy: new Map<string, number>(), answered: new Set<string>() },
    };
  }

  let bestIdx = -1;
  let bestLen = -1;
  for (let s = 0; s < usageSlots.length; s++) {
    const slot = usageSlots[s];
    if (slot.today === today && slot.keys.length > bestLen && usagePrefixMatches(events, slot.keys)) {
      bestIdx = s;
      bestLen = slot.keys.length;
    }
  }
  if (bestIdx >= 0) {
    const slot = usageSlots[bestIdx];
    if (bestLen === n) return { states: slot.states, usage: slot.usage };
    let prevMs = slot.lastMs;
    let tailSorted = true;
    const tailCount = n - bestLen;
    const tailMs = new Float64Array(tailCount);
    for (let i = 0; i < tailCount; i++) {
      const ms = Date.parse(events[bestLen + i].at);
      if (!Number.isFinite(ms) || ms < prevMs) {
        tailSorted = false;
        break;
      }
      tailMs[i] = ms;
      prevMs = ms;
    }
    if (tailSorted) {
      const states = new Map(slot.states);
      const seen = new Set(slot.seen);
      const usage: UsageData = {
        newTotal: slot.usage.newTotal,
        reviewTotal: slot.usage.reviewTotal,
        newBy: new Map(slot.usage.newBy),
        reviewBy: new Map(slot.usage.reviewBy),
        answered: new Set(slot.usage.answered),
      };
      const keys = slot.keys.slice();
      for (let i = 0; i < tailCount; i++) {
        const e = events[bestLen + i];
        const prev = states.get(e.cardId);
        const atDate = new Date(tailMs[i]);
        if (studyDay(atDate) === today) {
          usage.answered.add(e.cardId);
          if (!seen.has(e.cardId)) { usage.newTotal++; bump(usage.newBy, e.subjectId); bump(usage.newBy, `${e.subjectId}/${e.lessonId}`); }
          else if (prev?.state === State.Review) { usage.reviewTotal++; bump(usage.reviewBy, e.subjectId); bump(usage.reviewBy, `${e.subjectId}/${e.lessonId}`); }
        }
        seen.add(e.cardId);
        states.set(e.cardId, scheduleEvent(prev, e, atDate));
        keys.push(toUsageKey(e));
      }
      usageSlots[bestIdx] = { today, keys, lastMs: prevMs, states, seen, usage };
      return { states, usage };
    }
  }

  const timestamps = parseMonotonicTimestamps(events);
  if (timestamps) {
    const states = new Map<string, Card>(), seen = new Set<string>();
    const usage: UsageData = { newTotal: 0, reviewTotal: 0, newBy: new Map<string, number>(), reviewBy: new Map<string, number>(), answered: new Set<string>() };
    const keys: UsageKey[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const e = events[i];
      const prev = states.get(e.cardId);
      const atDate = new Date(timestamps[i]);
      if (studyDay(atDate) === today) {
        usage.answered.add(e.cardId);
        if (!seen.has(e.cardId)) { usage.newTotal++; bump(usage.newBy, e.subjectId); bump(usage.newBy, `${e.subjectId}/${e.lessonId}`); }
        else if (prev?.state === State.Review) { usage.reviewTotal++; bump(usage.reviewBy, e.subjectId); bump(usage.reviewBy, `${e.subjectId}/${e.lessonId}`); }
      }
      seen.add(e.cardId);
      states.set(e.cardId, scheduleEvent(prev, e, atDate));
      keys[i] = toUsageKey(e);
    }
    if (usageSlots.length >= MAX_CACHE_SLOTS) usageSlots.shift();
    usageSlots.push({ today, keys, lastMs: timestamps[n - 1], states, seen, usage });
    return { states, usage };
  }

  const states = new Map<string, Card>(), seen = new Set<string>();
  const usage: UsageData = { newTotal: 0, reviewTotal: 0, newBy: new Map<string, number>(), reviewBy: new Map<string, number>(), answered: new Set<string>() };
  for (const e of chronologicalEvents(events)) {
    const prev = states.get(e.cardId);
    const atDate = new Date(e.at);
    if (studyDay(atDate) === today) {
      usage.answered.add(e.cardId);
      if (!seen.has(e.cardId)) { usage.newTotal++; bump(usage.newBy, e.subjectId); bump(usage.newBy, `${e.subjectId}/${e.lessonId}`); }
      else if (prev?.state === State.Review) { usage.reviewTotal++; bump(usage.reviewBy, e.subjectId); bump(usage.reviewBy, `${e.subjectId}/${e.lessonId}`); }
    }
    seen.add(e.cardId);
    states.set(e.cardId, scheduleEvent(prev, e, atDate));
  }
  return { states, usage };
}

export function queue<T extends QueueCard>(cards: readonly T[], events: readonly ReviewEvent[], at = new Date(), limits: QueueLimits = DEFAULT_LIMITS): T[] {
  const today = studyDay(at);
  const { states, usage } = usageToday(events, at, today);
  const room = (cap: number | null | undefined, used: number) => cap === null || cap === undefined || used < cap;

  // Sibling burying: once one card of a note is answered today, its new and review siblings wait
  // for the next study day. Derived from today's log, so undo unburies and replay stays pure.
  const answeredNotes = new Map<string, Set<string>>();
  for (const c of cards) if (c.guid && usage.answered.has(c.cardId)) answeredNotes.set(c.guid, (answeredNotes.get(c.guid) ?? new Set()).add(c.cardId));
  const buried = (c: T) => !!c.guid && [...(answeredNotes.get(c.guid) ?? [])].some(id => id !== c.cardId);

  // Due cards: learning/relearning are never capped; review-state cards respect review caps,
  // admitting the lowest-retrievability (most at risk) first.
  cards = cards.filter(c => isStudyEligible(c, today));
  const dueCards = cards.filter(c => isDueState(states.get(c.cardId), at, today));
  const learning = dueCards.filter(c => states.get(c.cardId)!.state !== State.Review);
  const reviewsUsed = { total: usage.reviewTotal, by: new Map(usage.reviewBy) };
  const w = engine().parameters.w;
  const candidates = dueCards.filter(c => states.get(c.cardId)!.state === State.Review && !buried(c))
    .map(c => ({ c, r: retrievability(states.get(c.cardId)!, at, w) }))
    .sort((a, b) => a.r - b.r || a.c.cardId.localeCompare(b.c.cardId));
  const reviews: T[] = [];
  for (const { c } of candidates) {
    const lessonKey = `${c.subjectId}/${c.lessonId}`;
    const courseCap = limits.course(c.subjectId)?.reviewsPerDay;
    const lectureCap = limits.lecture(c.subjectId, c.lessonId)?.reviewsPerDay;
    if (!room(limits.globalReviews, reviewsUsed.total) || !room(courseCap, reviewsUsed.by.get(c.subjectId) ?? 0) || !room(lectureCap, reviewsUsed.by.get(lessonKey) ?? 0)) continue;
    reviewsUsed.total++;
    reviewsUsed.by.set(c.subjectId, (reviewsUsed.by.get(c.subjectId) ?? 0) + 1);
    reviewsUsed.by.set(lessonKey, (reviewsUsed.by.get(lessonKey) ?? 0) + 1);
    reviews.push(c);
  }
  const due = [...learning, ...reviews].sort((a,b) => {
    const x=states.get(a.cardId)!, y=states.get(b.cardId)!;
    return Number(x.state===State.Review)-Number(y.state===State.Review) || +x.due- +y.due || a.cardId.localeCompare(b.cardId);
  });

  // New cards: queue position order; admitted while lecture, course and global all have room.
  let total = usage.newTotal;
  const used = new Map(usage.newBy);
  const fresh = [...cards].filter(c=>!states.has(c.cardId) && !buried(c)).sort((a,b)=>a.queuePosition-b.queuePosition || a.cardId.localeCompare(b.cardId)).filter(c=>{
    const lessonKey = `${c.subjectId}/${c.lessonId}`;
    const cap = limits.course(c.subjectId)?.newPerDay ?? c.dailyNew ?? STUDY_CONFIG.courseNew[c.subjectId as keyof typeof STUDY_CONFIG.courseNew] ?? STUDY_CONFIG.defaultNew;
    const lectureCap = limits.lecture(c.subjectId, c.lessonId)?.newPerDay;
    if (total >= limits.globalNew || (used.get(c.subjectId) ?? 0) >= cap || !room(lectureCap, used.get(lessonKey) ?? 0)) return false;
    total++; used.set(c.subjectId, (used.get(c.subjectId) ?? 0) + 1); used.set(lessonKey, (used.get(lessonKey) ?? 0) + 1);
    return true;
  });
  if (due.length || fresh.length) return [...due,...fresh];
  // Nothing else left: learning cards due within the learn-ahead limit come up now (Anki behaviour).
  const limit = +at + LEARN_AHEAD_MS;
  return cards.filter(c => { const s = states.get(c.cardId); return !!s && isLearning(s) && +s.due <= limit; })
    .sort((a,b) => +states.get(a.cardId)!.due - +states.get(b.cardId)!.due || a.cardId.localeCompare(b.cardId));
}
const oneDecimal = (n: number) => n.toFixed(1).replace(/\.0$/, '');
/** Anki-style: m, h, d under a month, then mo (30 d) and y (365 d) with one decimal. */
export function intervalLabel(card: Card, at: Date): string {
  const minutes=Math.max(0,(+card.due- +at)/60000), days=minutes/1440;
  return minutes<1 ? '<1m' : minutes<60 ? `${Math.round(minutes)}m` : minutes<1440 ? `${Math.round(minutes/60)}h`
    : days<30 ? `${Math.round(days)}d` : days<365 ? `${oneDecimal(days/30)}mo` : `${oneDecimal(days/365)}y`;
}
export const isLeech = (card: Card) => card.lapses >= 8;

/** Note tags derived from history, never a second mutable source of truth. */
export function leechTags(events: readonly ReviewEvent[]): Map<string, string[]> {
  return new Map([...replay(events)].filter(([,card]) => isLeech(card)).map(([id]) => [id, ['leech']]));
}
export type SchedulingState =
  | { kind: 'new'; queuePosition: number }
  | { kind: 'learning' | 'relearning'; stepIndex: number; dueAtMs: number; memory: Card }
  | { kind: 'review'; dueDay: string; stability: number; difficulty: number; reps: number; lapses: number; lastReviewAtMs: number; memory: Card };
export function schedulingState(card: Card | undefined, queuePosition: number): SchedulingState {
  if (!card || card.state === State.New) return {kind:'new',queuePosition};
  if (card.state !== State.Review) return {kind:card.state===State.Learning?'learning':'relearning',stepIndex:card.learning_steps,dueAtMs:+card.due,memory:card};
  return {kind:'review',dueDay:reviewDueDay(card),stability:card.stability,difficulty:card.difficulty,reps:card.reps,lapses:card.lapses,lastReviewAtMs:+card.last_review!,memory:card};
}
export interface RatingPreview {
  /** Clamped review timestamp shared by all four button previews and the saved review event. */
  at: Date;
  cards: Record<Rating, Card>;
  labels: Record<Rating, string>;
}

/**
 * Compute all four rating outcomes and their button labels from one frozen timestamp and one
 * scheduling configuration so shown intervals always match the saved review.
 */
export function previewRatings(
  card: Card | undefined,
  at: Date,
  retention = .9,
  fuzz = true,
  opts?: ScheduleOptions,
): RatingPreview {
  const safeAt = effectiveReviewAt(card, at);
  const again = schedule(card, 'again', safeAt, retention, fuzz, opts);
  const hard = schedule(card, 'hard', safeAt, retention, fuzz, opts);
  const good = schedule(card, 'good', safeAt, retention, fuzz, opts);
  const easy = schedule(card, 'easy', safeAt, retention, fuzz, opts);
  return {
    at: safeAt,
    cards: { again, hard, good, easy },
    labels: {
      again: intervalLabel(again, safeAt),
      hard: intervalLabel(hard, safeAt),
      good: intervalLabel(good, safeAt),
      easy: intervalLabel(easy, safeAt),
    },
  };
}

/** Queue cards carry stable ownership; never recover it through object identity. */
export function ratingEvent(
  card: QueueCard,
  rating: Rating,
  events: readonly ReviewEvent[],
  at: Date,
  durationMs: number,
  retention: number,
  id: string,
  precomputedStates?: ReadonlyMap<string, Card>,
  balance?: BalanceOptions,
  precomputedDueCounts?: ReadonlyMap<string, number>,
): ReviewEvent {
  const active = isBalanceActive(balance);
  const states = precomputedStates ?? (active ? replay(events) : undefined);
  const prevCard = states?.get(card.cardId);
  const isNew = states ? !states.has(card.cardId) : !events.some(e => e.cardId === card.cardId);
  let safeAt = effectiveReviewAt(prevCard, at);
  if (!prevCard && !isNew) {
    let latestMs = -Infinity;
    for (let i = 0; i < events.length; i++) {
      if (events[i].cardId !== card.cardId) continue;
      const ms = Date.parse(events[i].at);
      if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
    }
    if (Number.isFinite(latestMs) && +safeAt < latestMs) safeAt = new Date(latestMs);
  }
  let scheduledDays: number | undefined;
  if (active && states) {
    const dueCounts = precomputedDueCounts ?? (balance!.loadBalance ? reviewDueCounts(states, card.cardId) : undefined);
    const next = schedule(prevCard, rating, safeAt, retention, true, { balance, dueCounts });
    if (next.state === State.Review) scheduledDays = next.scheduled_days;
  }
  return {
    id,
    cardId: card.cardId,
    subjectId: card.subjectId,
    lessonId: card.lessonId,
    rating,
    at: safeAt.toISOString(),
    durationMs,
    retention,
    fuzz: true,
    isNew,
    ...(scheduledDays !== undefined ? { scheduledDays } : {}),
  };
}
export function queueCounts(cards: readonly QueueCard[], events: readonly ReviewEvent[], precomputedStates?: ReadonlyMap<string, Card>) {
  const states = precomputedStates ?? replay(events);
  const counts = { total: cards.length, new: 0, review: 0, learning: 0 };
  for (const card of cards) { const state=states.get(card.cardId); if (!state) counts.new++; else if(state.state===State.Review) counts.review++; else counts.learning++; }
  return counts;
}
/**
 * An empty queue is only a completed session after at least one saved rating, and only when
 * nothing remains today: learning cards still pending later today mean waiting, not done.
 */
export function sessionOutcome(studying: boolean, available: number, ratings: number, learningPendingToday = false) {
  return !studying ? 'idle' : available > 0 ? 'studying' : learningPendingToday ? 'waiting' : ratings > 0 ? 'complete' : 'caught-up';
}
export function nextAvailableAt(cards: readonly QueueCard[], events: readonly ReviewEvent[], at: Date): Date | null {
  const states = replay(events);
  const today = studyDay(at);
  const candidates = cards.filter(c => !isSuspended(c)).map(c => {
    if (!isStudyEligible(c, today)) return nextRollover(at);
    const state = states.get(c.cardId);
    // New cards (and reviews already due but held back by caps or burying) come at the next rollover.
    if (!state) return nextRollover(at);
    if (state.state === State.Review) {
      const { year, monthIndex, day } = parseDateKey(reviewDueDay(state));
      const reviewStart = new Date(year, monthIndex, day, STUDY_CONFIG.rolloverHour, 0, 0, 0);
      return reviewStart <= at ? nextRollover(at) : reviewStart;
    }
    return new Date(state.due);
  }).filter(date => date > at).sort((a,b)=>+a- +b);
  return candidates[0] ?? null;
}
export type CountBucket = 'new' | 'learning' | 'review';
export interface SessionCounts { new: number; learning: number; review: number; current: CountBucket | null }
const bucketOf = (s: Card | undefined): CountBucket => !s || s.state === State.New ? 'new' : s.state === State.Review ? 'review' : 'learning';
/**
 * Anki-style live remaining counts. `available` is `queue()`'s output (so caps and buried siblings are
 * already excluded); `scope` is every card in the session's scope. New and review come from what is
 * left to show now; learning is every learning/relearning card already due or due within the 20m
 * learn-ahead window (Again/Hard re-queues included). Reviews not due today and learning cards due
 * later than that wait, uncounted. `current` is the bucket of the card on screen (`available[0]`).
 */
export function sessionCounts(available: readonly QueueCard[], scope: readonly QueueCard[], states: ReadonlyMap<string, Card>, at: Date): SessionCounts {
  const counts: SessionCounts = { new: 0, learning: 0, review: 0, current: available.length ? bucketOf(states.get(available[0].cardId)) : null };
  const learning = new Set<string>();
  for (const c of available) { const b = bucketOf(states.get(c.cardId)); if (b === 'learning') learning.add(c.cardId); else counts[b]++; }
  const limit = +at + LEARN_AHEAD_MS;
  const today = studyDay(at);
  for (const c of scope) { if (!isStudyEligible(c, today)) continue; const s = states.get(c.cardId); if (s && isLearning(s) && +s.due <= limit) learning.add(c.cardId); }
  counts.learning = learning.size;
  return counts;
}
