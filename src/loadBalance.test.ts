import { describe, expect, it } from 'vitest';
import { getFuzzRange, State } from 'ts-fsrs';
import {
  DEFAULT_EASY_DAYS,
  hasEasyDays,
  type EasyDays,
} from './settings';
import {
  chooseBalancedInterval,
  isBalanceActive,
  reviewDueCounts,
  studyDateInfo,
  type BalanceOptions,
} from './loadBalance';
import {
  engine,
  intervalLabel,
  ratingEvent,
  replay,
  schedule,
  studyDay,
  type QueueCard,
} from './scheduler';
import type { ReviewEvent } from './reviewLog';

const card = (i: number): QueueCard => ({
  cardId: `physics-1/lec-1/c-${i}`,
  subjectId: 'physics-1',
  lessonId: 'lec-1',
  queuePosition: i,
});

const OFF: BalanceOptions = { loadBalance: false, easyDays: DEFAULT_EASY_DAYS };
const BALANCED_ONLY: BalanceOptions = { loadBalance: true, easyDays: DEFAULT_EASY_DAYS };

/** Build a synthetic deck of `count` mature Review cards all due on `reviewAt`. */
function makeMatureDeck(count: number, startAt: Date): { cards: QueueCard[]; log: ReviewEvent[] } {
  const cards = Array.from({ length: count }, (_, i) => card(i));
  const log: ReviewEvent[] = [];
  for (let i = 0; i < count; i++) {
    const t0 = new Date(+startAt + i * 1_000);
    const e1: ReviewEvent = {
      id: `init-1-${i}`,
      cardId: cards[i].cardId,
      subjectId: cards[i].subjectId,
      lessonId: cards[i].lessonId,
      rating: 'easy',
      at: t0.toISOString(),
      durationMs: 2000,
      retention: 0.9,
      fuzz: false,
      isNew: true,
    };
    const s1 = schedule(undefined, 'easy', t0, 0.9, false);
    const t1 = new Date(+s1.due + i * 1_000);
    const e2: ReviewEvent = {
      id: `init-2-${i}`,
      cardId: cards[i].cardId,
      subjectId: cards[i].subjectId,
      lessonId: cards[i].lessonId,
      rating: 'good',
      at: t1.toISOString(),
      durationMs: 2000,
      retention: 0.9,
      fuzz: false,
      isNew: false,
    };
    log.push(e1, e2);
  }
  return { cards, log };
}

describe('load balancing and Easy Days', () => {
  it('off = identical results to today (no scheduledDays recorded, identical Card output)', () => {
    const past = new Date(2026, 5, 1, 12);
    const history: ReviewEvent[] = [
      {
        id: 'h1',
        cardId: 'physics-1/lec-1/c-0',
        subjectId: 'physics-1',
        lessonId: 'lec-1',
        rating: 'easy',
        at: past.toISOString(),
        durationMs: 1500,
        retention: 0.9,
        fuzz: true,
        isNew: true,
      },
    ];
    const states = replay(history);
    const st = states.get('physics-1/lec-1/c-0')!;
    const at = new Date(+st.due + 60_000);

    expect(isBalanceActive(OFF)).toBe(false);
    for (const r of ['again', 'hard', 'good', 'easy'] as const) {
      const baseline = schedule(st, r, at, 0.9, true);
      const withOff = schedule(st, r, at, 0.9, true, { balance: OFF, dueCounts: reviewDueCounts(states, 'physics-1/lec-1/c-0') });
      expect(withOff).toEqual(baseline);

      const evBase = ratingEvent(card(0), r, history, at, 3000, 0.9, `id-${r}`, states);
      const evOff = ratingEvent(card(0), r, history, at, 3000, 0.9, `id-${r}`, states, OFF);
      expect(evOff).toEqual(evBase);
      expect(evOff.scheduledDays).toBeUndefined();
    }
  });

  it('evens out daily due distribution over a synthetic deck when load balancing is enabled', () => {
    // 100 mature cards all reviewed on the same day (Mon Nov 2, 2026, noon).
    const start = new Date(2026, 8, 1, 12, 0, 0); // Sep 1, 2026
    const { cards, log: baseLog } = makeMatureDeck(100, start);
    const baseStates = replay(baseLog);
    const sampleDue = baseStates.get(cards[0].cardId)!.due;
    const reviewDay = new Date(sampleDue.getFullYear(), sampleDue.getMonth(), sampleDue.getDate(), 12, 0, 0);

    // Run 1: Load balancing OFF (standard ts-fsrs random fuzz)
    let logOff = [...baseLog];
    for (let i = 0; i < cards.length; i++) {
      const at = new Date(+reviewDay + i * 5_000);
      const ev = ratingEvent(cards[i], 'good', logOff, at, 2000, 0.9, `off-${i}`);
      logOff.push(ev);
    }
    const countsOff = [...reviewDueCounts(replay(logOff)).values()];
    const spreadOff = Math.max(...countsOff) - Math.min(...countsOff);

    // Run 2: Load balancing ON
    let logOn = [...baseLog];
    let statesOn = replay(logOn);
    for (let i = 0; i < cards.length; i++) {
      const at = new Date(+reviewDay + i * 5_000);
      const dueCounts = reviewDueCounts(statesOn, cards[i].cardId);
      const ev = ratingEvent(cards[i], 'good', logOn, at, 2000, 0.9, `on-${i}`, statesOn, BALANCED_ONLY, dueCounts);
      expect(ev.scheduledDays).toBeTypeOf('number');
      logOn = [...logOn, ev];
      statesOn = replay(logOn);
    }
    const countsOnMap = reviewDueCounts(statesOn);
    const countsOn = [...countsOnMap.values()];
    const spreadOn = Math.max(...countsOn) - Math.min(...countsOn);

    // All 100 cards are evenly distributed across the fuzz window: max - min <= 1!
    expect(countsOn.reduce((a, b) => a + b, 0)).toBe(100);
    expect(countsOn.length).toBeGreaterThanOrEqual(5);
    expect(spreadOn).toBeLessThanOrEqual(1);
    expect(spreadOn).toBeLessThan(spreadOff);
  });

  it('schedules 0 reviews on Minimum easy days and ~50% fewer on Reduced easy days (load balancing ON)', () => {
    const start = new Date(2026, 8, 1, 12, 0, 0);
    const { cards, log: baseLog } = makeMatureDeck(120, start);
    const baseStates = replay(baseLog);
    const sampleDue = baseStates.get(cards[0].cardId)!.due;
    // Choose a review day where the fuzz range spans > 7 days so every weekday appears.
    // Push review out by +20 days so base interval is ~90+ days (fuzz window ~10 days, covers all 7 weekdays).
    const reviewDay = new Date(+sampleDue + 20 * 86_400_000);

    const easyDays: EasyDays = {
      ...DEFAULT_EASY_DAYS,
      sat: 'reduced',
      sun: 'minimum',
    };
    const balance: BalanceOptions = { loadBalance: true, easyDays };

    let log = [...baseLog];
    let states = replay(log);
    for (let i = 0; i < cards.length; i++) {
      const at = new Date(+reviewDay + i * 3_000);
      const ev = ratingEvent(cards[i], 'good', log, at, 2000, 0.9, `ed-${i}`, states, balance);
      log = [...log, ev];
      states = replay(log);
    }

    const byWeekday: Record<string, { days: Set<string>; total: number }> = {};
    for (const st of states.values()) {
      const { day, weekday } = studyDateInfo(st.due);
      const entry = (byWeekday[weekday] ??= { days: new Set(), total: 0 });
      entry.days.add(day);
      entry.total++;
    }

    // Minimum day (Sunday): zero reviews scheduled!
    expect(byWeekday.sun?.total ?? 0).toBe(0);

    // Reduced day (Saturday): roughly half the per-day average of normal weekdays.
    const satPerDay = (byWeekday.sat?.total ?? 0) / Math.max(1, byWeekday.sat?.days.size ?? 1);
    const normalDays = (['mon', 'tue', 'wed', 'thu', 'fri'] as const)
      .filter((d) => byWeekday[d])
      .map((d) => byWeekday[d].total / byWeekday[d].days.size);
    const avgNormal = normalDays.reduce((a, b) => a + b, 0) / normalDays.length;

    expect(satPerDay).toBeGreaterThan(0);
    expect(satPerDay).toBeLessThan(avgNormal * 0.65);
    expect(satPerDay).toBeGreaterThan(avgNormal * 0.35);
  });

  it('Easy Days also reduces reviews on easy days when load balancing is OFF (Anki weighted fuzz)', () => {
    const start = new Date(2026, 8, 1, 12, 0, 0);
    const { cards, log: baseLog } = makeMatureDeck(160, start);
    const baseStates = replay(baseLog);
    const sampleDue = baseStates.get(cards[0].cardId)!.due;
    const reviewDay = new Date(+sampleDue + 20 * 86_400_000);

    const easyDays: EasyDays = {
      ...DEFAULT_EASY_DAYS,
      sat: 'reduced',
      sun: 'minimum',
    };
    const balance: BalanceOptions = { loadBalance: false, easyDays };

    let log = [...baseLog];
    const states = replay(log);
    for (let i = 0; i < cards.length; i++) {
      const at = new Date(+reviewDay + i * 7_123);
      const ev = ratingEvent(cards[i], 'good', log, at, 2000, 0.9, `w-${i}`, states, balance);
      log.push(ev);
    }

    const finalStates = replay(log);
    let sunCount = 0;
    let satCount = 0;
    let normalTotal = 0;
    const satDays = new Set<string>();
    const normalDays = new Set<string>();
    for (const st of finalStates.values()) {
      const { day, weekday } = studyDateInfo(st.due);
      if (weekday === 'sun') sunCount++;
      else if (weekday === 'sat') { satCount++; satDays.add(day); }
      else { normalTotal++; normalDays.add(day); }
    }

    expect(sunCount).toBe(0);
    const satAvg = satCount / Math.max(1, satDays.size);
    const normalAvg = normalTotal / Math.max(1, normalDays.size);
    expect(satAvg).toBeLessThan(normalAvg * 0.8);
  });

  it('treats all-7-weekdays-same-level as net neutral and never fails when all days in window are Minimum', () => {
    const allMin: EasyDays = {
      mon: 'minimum', tue: 'minimum', wed: 'minimum', thu: 'minimum',
      fri: 'minimum', sat: 'minimum', sun: 'minimum',
    };
    const allReduced: EasyDays = {
      mon: 'reduced', tue: 'reduced', wed: 'reduced', thu: 'reduced',
      fri: 'reduced', sat: 'reduced', sun: 'reduced',
    };
    expect(hasEasyDays(allMin)).toBe(false);
    expect(hasEasyDays(allReduced)).toBe(false);
    expect(isBalanceActive({ loadBalance: false, easyDays: allMin })).toBe(false);
    expect(isBalanceActive({ loadBalance: true, easyDays: allMin })).toBe(true);

    // Even when every day in a short fuzz window is Minimum with loadBalance ON, it picks safely in range.
    const at = new Date(2026, 10, 23, 12);
    const ivl = chooseBalancedInterval(10, 5, 36500, at, 'seed-1', { loadBalance: true, easyDays: allMin });
    const { minInterval, maxInterval } = getFuzzRange(10, 5, 36500);
    expect(ivl).toBeGreaterThanOrEqual(minInterval);
    expect(ivl).toBeLessThanOrEqual(maxInterval);
  });

  it('keeps intervals strictly within ts-fsrs fuzz range and preserves Hard < Good < Easy monotonicity', () => {
    const past = new Date(2026, 6, 1, 12);
    const e1: ReviewEvent = {
      id: 'm1', cardId: 'physics-1/lec-1/c-0', subjectId: 'physics-1', lessonId: 'lec-1',
      rating: 'easy', at: past.toISOString(), durationMs: 1000, retention: 0.9, fuzz: false, isNew: true,
    };
    const st = replay([e1]).get('physics-1/lec-1/c-0')!;
    const at = new Date(+st.due + 2 * 86_400_000);

    const balance: BalanceOptions = {
      loadBalance: true,
      easyDays: { ...DEFAULT_EASY_DAYS, sun: 'minimum', sat: 'reduced' },
    };
    const dueCounts = new Map<string, number>();
    // Make several days heavy to exercise balancing + monotonicity together.
    for (let d = 1; d <= 60; d++) {
      const { day } = studyDateInfo(new Date(+at + d * 86_400_000));
      dueCounts.set(day, d % 3 === 0 ? 40 : 2);
    }

    const again = schedule(st, 'again', at, 0.9, true, { balance, dueCounts });
    const hard = schedule(st, 'hard', at, 0.9, true, { balance, dueCounts });
    const good = schedule(st, 'good', at, 0.9, true, { balance, dueCounts });
    const easy = schedule(st, 'easy', at, 0.9, true, { balance, dueCounts });

    // Again enters Relearning (10m step), never touched by load balancing.
    expect(again.state).toBe(State.Relearning);
    expect(+again.due - +at).toBe(10 * 60_000);

    // Hard < Good < Easy strictly monotonic.
    expect(hard.state).toBe(State.Review);
    expect(good.state).toBe(State.Review);
    expect(easy.state).toBe(State.Review);
    expect(hard.scheduled_days).toBeLessThan(good.scheduled_days);
    expect(good.scheduled_days).toBeLessThan(easy.scheduled_days);

    // Hard is inside its exact ts-fsrs fuzz range.
    const eng = engine(0.9, false);
    const baseHard = eng.model.nextInterval(hard, 0.9);
    const elapsed = Math.floor(
      (Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) -
        Date.UTC(st.last_review!.getUTCFullYear(), st.last_review!.getUTCMonth(), st.last_review!.getUTCDate())) /
        86_400_000,
    );
    const hardRange = getFuzzRange(baseHard, elapsed, 36500);
    expect(hard.scheduled_days).toBeGreaterThanOrEqual(hardRange.minInterval);
    expect(hard.scheduled_days).toBeLessThanOrEqual(hardRange.maxInterval);
  });

  it('preview == saved interval for every rating with load balancing and Easy Days on, and changing settings never rewrites history', () => {
    const start = new Date(2026, 7, 1, 12);
    const { cards, log: history } = makeMatureDeck(25, start);
    const states = replay(history);
    const target = cards[0];
    const targetState = states.get(target.cardId)!;
    const shownAt = new Date(+targetState.due + 123_456);

    const balance: BalanceOptions = {
      loadBalance: true,
      easyDays: { ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' },
    };
    const dueCounts = reviewDueCounts(states, target.cardId);

    for (const r of ['again', 'hard', 'good', 'easy'] as const) {
      const previewCard = schedule(targetState, r, shownAt, 0.9, true, { balance, dueCounts });
      const previewText = intervalLabel(previewCard, shownAt);
      const saved = ratingEvent(target, r, history, shownAt, 4000, 0.9, `save-${r}`, states, balance, dueCounts);

      if (r === 'again') {
        expect(saved.scheduledDays).toBeUndefined();
      } else {
        expect(saved.scheduledDays).toBe(previewCard.scheduled_days);
      }

      const replayed = replay([...history, saved]).get(target.cardId)!;
      expect(intervalLabel(replayed, shownAt)).toBe(previewText);
      expect(+replayed.due).toBe(+previewCard.due);
      expect(replayed.scheduled_days).toBe(previewCard.scheduled_days);
      expect(replayed.stability).toBe(previewCard.stability);
      expect(replayed.difficulty).toBe(previewCard.difficulty);
    }

    // Also works for a brand-new card (Again/Hard/Good stay intraday learning; Easy graduates with balanced day).
    const freshCard = card(999);
    const freshDueCounts = reviewDueCounts(states, freshCard.cardId);
    for (const r of ['again', 'hard', 'good', 'easy'] as const) {
      const previewCard = schedule(undefined, r, shownAt, 0.9, true, { balance, dueCounts: freshDueCounts });
      const saved = ratingEvent(freshCard, r, history, shownAt, 2000, 0.9, `fresh-${r}`, states, balance, freshDueCounts);
      const replayed = replay([...history, saved]).get(freshCard.cardId)!;
      expect(intervalLabel(replayed, shownAt)).toBe(intervalLabel(previewCard, shownAt));
      expect(+replayed.due).toBe(+previewCard.due);
    }

    // Undo (removing the event) restores exact prior state.
    const savedGood = ratingEvent(target, 'good', history, shownAt, 4000, 0.9, 'undo-me', states, balance, dueCounts);
    expect(replay(history).get(target.cardId)).toEqual(targetState);
    expect(+replay([...history, savedGood]).get(target.cardId)!.due).toBeGreaterThan(+targetState.due);
    expect(replay(history).get(target.cardId)).toEqual(targetState);
  });

  it('aligns weekday lookup with local 4 AM study-day rollover', () => {
    // Monday Dec 7, 2026 at 02:30 local -> study day is Sunday Dec 6, 2026.
    const lateSundayNight = new Date(2026, 11, 7, 2, 30);
    const mondayMorning = new Date(2026, 11, 7, 4, 0);
    expect(studyDateInfo(lateSundayNight)).toEqual({ day: studyDay(lateSundayNight), weekday: 'sun' });
    expect(studyDateInfo(mondayMorning)).toEqual({ day: studyDay(mondayMorning), weekday: 'mon' });
  });
});
