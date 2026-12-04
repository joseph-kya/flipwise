import { shiftDateKey, toStudyDateKey } from '../calendar/dailyStats';
import type { Rating, ReviewEvent } from '../reviewLogCore';
import { isSyncableReview } from '../sync/syncable';

export const PAWS_PER_RATING: Readonly<Record<Rating, number>> = {
  again: 1,
  hard: 2,
  good: 3,
  easy: 3,
};
export const FIRST_REVIEW_BONUS = 1;
export const DAILY_GOAL_CARDS = 20;
export const DAILY_GOAL_BONUS = 12;
export const STREAK_BONUS_MAX = 0.5;
export const STREAK_MAX_DAYS = 7;
export const DAILY_SOFT_CAP = 75;
export const DAILY_EXTRA_LIMIT = 45;
export const DAILY_EXTRA_SCALE = 60;

export interface PawsEarned {
  total: number;
  today: number;
  byDay: Map<string, number>;
}

type StudyTime = Date | number;

export function streakMultiplier(days: number): number {
  const extraDays = Math.min(STREAK_MAX_DAYS - 1, Math.max(0, days - 1));
  return 1 + STREAK_BONUS_MAX * extraDays / (STREAK_MAX_DAYS - 1);
}

/** The live log has already had undone reviews removed by review storage. */
export function earnedPaws(log: readonly ReviewEvent[], now: StudyTime, timeZone?: string): PawsEarned {
  const cutoff = +now;
  const byDay = new Map<string, number>();
  if (!Number.isFinite(cutoff) || !Number.isFinite(new Date(cutoff).getTime())) {
    return { total: 0, today: 0, byDay };
  }
  const todayKey = toStudyDateKey(new Date(cutoff), timeZone);
  const days = new Map<string, { bestByCard: Map<string, number>; firstReviews: number }>();
  const seenIds = new Set<string>();
  const seenCards = new Set<string>();
  const chronological = log.map(event => ({ event, at: Date.parse(event.at) }))
    .filter(({ event, at }) => at <= cutoff && isSyncableReview(event))
    .sort((a, b) => a.at - b.at || (a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0));

  for (const { event, at } of chronological) {
    if (seenIds.has(event.id)) continue;
    seenIds.add(event.id);
    const first = !seenCards.has(event.cardId);
    seenCards.add(event.cardId);
    // Imported reviews establish study history, so a previously learned card isn't new again.
    if (event.source === 'anki') continue;

    const key = toStudyDateKey(new Date(at), timeZone);
    let day = days.get(key);
    if (!day) {
      day = { bestByCard: new Map(), firstReviews: 0 };
      days.set(key, day);
    }
    if (first) day.firstReviews += 1;
    const best = day.bestByCard.get(event.cardId) ?? 0;
    day.bestByCard.set(event.cardId, Math.max(best, PAWS_PER_RATING[event.rating]));
  }

  let total = 0;
  let previous: string | undefined;
  let run = 0;
  for (const key of [...days.keys()].sort()) {
    const { bestByCard, firstReviews } = days.get(key)!;
    run = previous && shiftDateKey(previous, 1) === key ? run + 1 : 1;
    previous = key;
    let raw = firstReviews * FIRST_REVIEW_BONUS;
    for (const base of bestByCard.values()) raw += base;
    const overflow = Math.max(0, raw - DAILY_SOFT_CAP);
    const adjusted = Math.min(raw, DAILY_SOFT_CAP) + DAILY_EXTRA_LIMIT * overflow / (overflow + DAILY_EXTRA_SCALE);
    const goalBonus = bestByCard.size >= DAILY_GOAL_CARDS ? DAILY_GOAL_BONUS : 0;
    const paws = Math.floor((adjusted + goalBonus) * streakMultiplier(run));
    byDay.set(key, paws);
    total += paws;
  }
  return { total, today: byDay.get(todayKey) ?? 0, byDay };
}

/** Marginal credit for a prospective review against the log before it was appended. */
export function pawsForReview(
  log: readonly ReviewEvent[],
  review: ReviewEvent | null,
  now: StudyTime = review ? Date.parse(review.at) : 0,
  timeZone?: string,
): number {
  if (!review || review.source === 'anki' || !isSyncableReview(review) || log.some(e => e.id === review.id)) return 0;
  const before = earnedPaws(log, now, timeZone).total;
  return Math.max(0, earnedPaws([...log, review], now, timeZone).total - before);
}
