/**
 * Anki 23.10+/24.11+ load balancing and Easy Days scheduling.
 *
 * Strictly operates within ts-fsrs's fuzz range (`getFuzzRange`) for day-scale Review intervals
 * (>= 2.5 days), reusing ts-fsrs's fuzz bounds, deterministic PRNG, and monotonic rating guards.
 * Intraday learning/relearning steps and short (< 2.5d) intervals are untouched.
 */
import {
  calculateScheduleDays,
  fnv1aMulberry32Rng,
  getFuzzRange,
  Rating as Grade,
  State,
  type Card,
  type FSRS,
  type Grade as TsFsrsGrade,
} from 'ts-fsrs';
import { STUDY_DAY_START_HOUR } from './calendar/dailyStats';
import { EASY_DAY_WEIGHT, hasEasyDays, type EasyDays, type Weekday } from './settings';

const DAY_MS = 86_400_000;
const JS_DAY_TO_WEEKDAY: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export interface BalanceOptions {
  loadBalance: boolean;
  easyDays: EasyDays;
}

/** True when either load balancing is enabled or Easy Days sets relative weekday preferences. */
export function isBalanceActive(options?: BalanceOptions): boolean {
  if (!options) return false;
  return options.loadBalance || hasEasyDays(options.easyDays);
}

/** Local rollover-adjusted study date string (`YYYY-MM-DD`) and weekday for `at`. */
export function studyDateInfo(at: Date, rolloverHour = STUDY_DAY_START_HOUR): { day: string; weekday: Weekday } {
  const d = new Date(at);
  if (d.getHours() < rolloverHour) d.setDate(d.getDate() - 1);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { day, weekday: JS_DAY_TO_WEEKDAY[d.getDay()] };
}

/** Count currently scheduled Review-state cards per study day, excluding `excludeCardId`. */
export function reviewDueCounts(
  states: ReadonlyMap<string, Card>,
  excludeCardId?: string,
  rolloverHour = STUDY_DAY_START_HOUR,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [id, card] of states) {
    if (id === excludeCardId) continue;
    if (card.state !== State.Review) continue;
    const { day } = studyDateInfo(card.due, rolloverHour);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return counts;
}

function utcDayDiff(last: Date, cur: Date): number {
  const utc1 = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate());
  const utc2 = Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate());
  return Math.floor((utc2 - utc1) / DAY_MS);
}

function fuzzSeed(prevCard: Card, at: Date): string {
  // Matches ts-fsrs AbstractScheduler._seed so preview and save stay strictly deterministic.
  return `${at.getTime()}_${prevCard.reps + 1}_${prevCard.difficulty * prevCard.stability}`;
}

/**
 * Pick the final integer interval (in days) within ts-fsrs's fuzz range `[minInterval, maxInterval]`.
 *
 * - With `loadBalance`: prefers days with positive Easy Day weight whenever any exist in the range,
 *   then minimizes projected load `(dueCount + 1) / weight` (or `dueCount + 1` if every day in range
 *   is Minimum), breaking ties deterministically via `fnv1aMulberry32Rng(seed)`.
 * - Without `loadBalance` (Easy Days only): performs weighted deterministic fuzz proportional to
 *   each day's Easy Day weight (`normal: 1`, `reduced: 0.5`, `minimum: 0`), falling back to uniform
 *   fuzz if every day in the range has weight 0.
 */
export function chooseBalancedInterval(
  baseInterval: number,
  elapsedDays: number,
  maximumInterval: number,
  at: Date,
  seed: string,
  options: BalanceOptions,
  dueCounts?: ReadonlyMap<string, number>,
  minFloor?: number,
): number {
  if (baseInterval < 2.5) return Math.min(Math.max(1, Math.round(baseInterval)), maximumInterval);
  let { minInterval, maxInterval } = getFuzzRange(baseInterval, elapsedDays, maximumInterval);
  if (minFloor !== undefined && minFloor <= maxInterval) {
    minInterval = Math.max(minInterval, minFloor);
  }
  if (minInterval >= maxInterval) return minInterval;

  const rng = fnv1aMulberry32Rng(seed);
  const candidates: Array<{ ivl: number; weight: number; count: number }> = [];
  let hasPositiveWeight = false;
  let totalWeight = 0;

  for (let ivl = minInterval; ivl <= maxInterval; ivl++) {
    const due = new Date(+at + ivl * DAY_MS);
    const { day, weekday } = studyDateInfo(due);
    const weight = EASY_DAY_WEIGHT[options.easyDays[weekday]];
    if (weight > 0) hasPositiveWeight = true;
    totalWeight += weight;
    candidates.push({
      ivl,
      weight,
      count: options.loadBalance ? (dueCounts?.get(day) ?? 0) : 0,
    });
  }

  if (options.loadBalance) {
    const pool = hasPositiveWeight ? candidates.filter((c) => c.weight > 0) : candidates;
    let bestScore = Infinity;
    for (const c of pool) {
      const score = hasPositiveWeight ? (c.count + 1) / c.weight : c.count + 1;
      if (score < bestScore) bestScore = score;
    }
    const EPS = 1e-9;
    const tied = pool.filter((c) => {
      const score = hasPositiveWeight ? (c.count + 1) / c.weight : c.count + 1;
      return score <= bestScore + EPS;
    });
    return tied[Math.floor(rng() * tied.length)].ivl;
  }

  if (!hasPositiveWeight) {
    return candidates[Math.floor(rng() * candidates.length)].ivl;
  }
  let roll = rng() * totalWeight;
  for (const c of candidates) {
    if (c.weight <= 0) continue;
    roll -= c.weight;
    if (roll < 0) return c.ivl;
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (candidates[i].weight > 0) return candidates[i].ivl;
  }
  return minInterval;
}

function applyIntervalDays(card: Card, at: Date, days: number): Card {
  return {
    ...card,
    scheduled_days: days,
    due: new Date(+at + days * DAY_MS),
  };
}

/**
 * Schedule `baseCard` for `grade` at `safeAt` using `eng` (unfuzzed FSRS-6 engine) with load
 * balancing and/or Easy Days applied within ts-fsrs's fuzz range.
 *
 * Preserves ts-fsrs's strict Hard < Good < Easy monotonicity for Review cards.
 */
export function balanceCard(
  eng: FSRS,
  baseCard: Card,
  grade: TsFsrsGrade,
  safeAt: Date,
  retention: number,
  options: BalanceOptions,
  dueCounts?: ReadonlyMap<string, number>,
): Card {
  const elapsedDays =
    baseCard.state !== State.New && baseCard.last_review
      ? utcDayDiff(baseCard.last_review, safeAt)
      : 0;
  const maxInterval = eng.parameters.maximum_interval;
  const seed = fuzzSeed(baseCard, safeAt);

  if (baseCard.state === State.Review) {
    const preview = eng.repeat(baseCard, safeAt);
    if (grade === Grade.Again) return preview[Grade.Again].card;

    const hardCard = preview[Grade.Hard].card;
    const goodCard = preview[Grade.Good].card;
    const easyCard = preview[Grade.Easy].card;

    const baseHard = eng.model.nextInterval(hardCard, retention);
    const baseGood = eng.model.nextInterval(goodCard, retention);
    const baseEasy = eng.model.nextInterval(easyCard, retention);

    const rawHard = chooseBalancedInterval(baseHard, elapsedDays, maxInterval, safeAt, seed, options, dueCounts);
    const rawGood = chooseBalancedInterval(baseGood, elapsedDays, maxInterval, safeAt, seed, options, dueCounts, rawHard + 1);
    const rawEasy = chooseBalancedInterval(baseEasy, elapsedDays, maxInterval, safeAt, seed, options, dueCounts, rawGood + 1);

    const [hardIvl, goodIvl, easyIvl] = calculateScheduleDays([rawHard, rawGood, rawEasy], maxInterval);
    if (grade === Grade.Hard) return applyIntervalDays(hardCard, safeAt, hardIvl);
    if (grade === Grade.Good) return applyIntervalDays(goodCard, safeAt, goodIvl);
    return applyIntervalDays(easyCard, safeAt, easyIvl);
  }

  const next = eng.next(baseCard, safeAt, grade).card;
  if (next.state !== State.Review) return next;

  const baseInterval = eng.model.nextInterval(next, retention);
  const ivl = chooseBalancedInterval(baseInterval, elapsedDays, maxInterval, safeAt, seed, options, dueCounts);
  return applyIntervalDays(next, safeAt, ivl);
}
