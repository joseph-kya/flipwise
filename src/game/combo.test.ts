import { describe, expect, it } from 'vitest';
import {
  COMBO_MILESTONES,
  COMBO_VISIBLE_MIN,
  INITIAL_COMBO,
  comboInputForCatchup,
  comboInputForRating,
  comboTier,
  isComboMilestone,
  replayCombo,
  stepCombo,
  type ComboInput,
} from './combo';
import { earnedPaws } from './points';
import type { ReviewEvent } from '../reviewLog';

describe('game session combo engine', () => {
  it('increments on Good/Easy, holds steady on Hard without re-triggering milestones, and resets on Again', () => {
    let s = INITIAL_COMBO;
    expect(s).toEqual({ current: 0, best: 0, lastAction: 'idle', milestone: null, previous: 0 });

    s = stepCombo(s, comboInputForRating('good'));
    expect(s).toEqual({ current: 1, best: 1, lastAction: 'pass', milestone: null, previous: 0 });

    s = stepCombo(s, comboInputForRating('easy'));
    expect(s).toEqual({ current: 2, best: 2, lastAction: 'pass', milestone: null, previous: 1 });
    expect(s.current).toBe(COMBO_VISIBLE_MIN);

    // 3rd consecutive pass crosses the first milestone beat.
    s = stepCombo(s, comboInputForRating('good'));
    expect(s).toEqual({ current: 3, best: 3, lastAction: 'pass', milestone: 3, previous: 2 });

    // Hard holds the combo at 3 without resetting AND without re-firing the 3x milestone.
    s = stepCombo(s, comboInputForRating('hard'));
    expect(s).toEqual({ current: 3, best: 3, lastAction: 'hold', milestone: null, previous: 3 });

    // Good after Hard continues from 3 -> 4.
    s = stepCombo(s, comboInputForRating('good'));
    expect(s).toEqual({ current: 4, best: 4, lastAction: 'pass', milestone: null, previous: 3 });

    // Again resets current to 0, keeps session best, and records previous for calm fade.
    s = stepCombo(s, comboInputForRating('again'));
    expect(s).toEqual({ current: 0, best: 4, lastAction: 'miss', milestone: null, previous: 4 });

    // Hard at 0 stays at 0.
    s = stepCombo(s, comboInputForRating('hard'));
    expect(s).toEqual({ current: 0, best: 4, lastAction: 'hold', milestone: null, previous: 0 });
  });

  it('maps Catch-up Knew it to pass and Missed to miss', () => {
    const inputs = [true, true, true, false, true].map(comboInputForCatchup);
    expect(inputs).toEqual(['pass', 'pass', 'pass', 'miss', 'pass']);
    expect(replayCombo(inputs)).toEqual({
      current: 1,
      best: 3,
      lastAction: 'pass',
      milestone: null,
      previous: 0,
    });
  });

  it('fires milestones strictly at 3, 5, 10, and 20 and computes tiers cleanly', () => {
    let state = INITIAL_COMBO;
    const hitMilestones: number[] = [];
    for (let i = 1; i <= 25; i++) {
      state = stepCombo(state, 'pass');
      if (state.milestone !== null) hitMilestones.push(state.milestone);
    }
    expect(hitMilestones).toEqual([...COMBO_MILESTONES]);
    expect(isComboMilestone(3)).toBe(true);
    expect(isComboMilestone(5)).toBe(true);
    expect(isComboMilestone(10)).toBe(true);
    expect(isComboMilestone(20)).toBe(true);
    expect(isComboMilestone(2)).toBe(false);
    expect(isComboMilestone(4)).toBe(false);
    expect(isComboMilestone(15)).toBe(false);
    expect(isComboMilestone(25)).toBe(false);

    expect(comboTier(0)).toBe(0);
    expect(comboTier(2)).toBe(0);
    expect(comboTier(3)).toBe(1);
    expect(comboTier(4)).toBe(1);
    expect(comboTier(5)).toBe(2);
    expect(comboTier(9)).toBe(2);
    expect(comboTier(10)).toBe(3);
    expect(comboTier(19)).toBe(3);
    expect(comboTier(20)).toBe(4);
    expect(comboTier(50)).toBe(4);
  });

  it('replays deterministically for undo recovery without persisting anything', () => {
    const seq: ComboInput[] = ['pass', 'pass', 'pass', 'hold', 'miss'];
    const atMiss = replayCombo(seq);
    expect(atMiss.current).toBe(0);
    expect(atMiss.best).toBe(3);

    // Undoing the miss restores the exact prior 3x combo.
    const afterUndoMiss = replayCombo(seq.slice(0, -1));
    expect(afterUndoMiss.current).toBe(3);
    expect(afterUndoMiss.lastAction).toBe('hold');
    expect(afterUndoMiss.milestone).toBeNull();

    // Undoing back before the milestone drops current and best cleanly.
    const afterUndoMore = replayCombo(seq.slice(0, 2));
    expect(afterUndoMore.current).toBe(2);
    expect(afterUndoMore.best).toBe(2);
  });

  it('awards zero extra paws regardless of combo streak length', () => {
    const now = Date.parse('2026-11-24T12:00:00Z');
    const makeEvents = (ratings: ReviewEvent['rating'][]): ReviewEvent[] =>
      ratings.map((rating, i) => ({
        id: `e-${i}`,
        cardId: `subj/lec/c${i}`,
        subjectId: 'subj',
        lessonId: 'lec',
        rating,
        at: new Date(now + i * 5000).toISOString(),
        durationMs: 2000,
        isNew: false,
      }));

    // 10 consecutive Goods (10x combo) vs same ratings with combo broken — paw total depends strictly on points.ts.
    const streak = makeEvents(Array.from({ length: 10 }, () => 'good'));
    const afterAll = now + 60_000;
    expect(replayCombo(streak.map((e) => comboInputForRating(e.rating))).current).toBe(10);
    // 10 first-reviewed cards rated Good = 10 × (3 base + 1 first review) = 40 paws; 0 combo bonus.
    expect(earnedPaws(streak, afterAll, 'UTC').total).toBe(40);
  });
});
