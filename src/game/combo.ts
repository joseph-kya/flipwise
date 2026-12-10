import type { Rating } from '../reviewLog';

/** Ephemeral in-session combo beats that earn visual/audio delight (never extra paws). */
export const COMBO_MILESTONES = [3, 5, 10, 20] as const;
export type ComboMilestone = (typeof COMBO_MILESTONES)[number];

/** Minimum consecutive passes before the combo HUD pill appears. */
export const COMBO_VISIBLE_MIN = 2;

export type ComboInput = 'pass' | 'hold' | 'miss';
export type ComboAction = ComboInput | 'idle';

export interface ComboState {
  /** Current consecutive passes (held steady by Hard, reset to 0 by Again/miss). */
  current: number;
  /** Highest combo reached in this session (ephemeral, never persisted). */
  best: number;
  /** Outcome of the most recent step. */
  lastAction: ComboAction;
  /** Milestone crossed on this exact step, or null (never re-fires on hold/miss). */
  milestone: ComboMilestone | null;
  /** Combo count immediately prior to the latest step. */
  previous: number;
}

export const INITIAL_COMBO: ComboState = {
  current: 0,
  best: 0,
  lastAction: 'idle',
  milestone: null,
  previous: 0,
};

export function isComboMilestone(count: number): count is ComboMilestone {
  return count === 3 || count === 5 || count === 10 || count === 20;
}

/** Visual warmth tier for the combo HUD pill: 0 (2x), 1 (3-4x), 2 (5-9x), 3 (10-19x), 4 (20x+). */
export function comboTier(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count >= 20) return 4;
  if (count >= 10) return 3;
  if (count >= 5) return 2;
  if (count >= 3) return 1;
  return 0;
}

/** Map a StudySession FSRS rating to a combo step: Good/Easy +1, Hard holds, Again resets. */
export function comboInputForRating(rating: Rating): ComboInput {
  if (rating === 'again') return 'miss';
  if (rating === 'hard') return 'hold';
  return 'pass';
}

/** Map a Quick Catch-up answer to a combo step: Knew it +1, Didn't know resets. */
export function comboInputForCatchup(knew: boolean): ComboInput {
  return knew ? 'pass' : 'miss';
}

/** Pure transition for one in-session answer. Produces zero paws and zero FSRS changes. */
export function stepCombo(state: ComboState, input: ComboInput): ComboState {
  if (input === 'pass') {
    const current = state.current + 1;
    return {
      current,
      best: Math.max(state.best, current),
      lastAction: 'pass',
      milestone: isComboMilestone(current) ? current : null,
      previous: state.current,
    };
  }
  if (input === 'hold') {
    return {
      current: state.current,
      best: state.best,
      lastAction: 'hold',
      milestone: null,
      previous: state.current,
    };
  }
  return {
    current: 0,
    best: state.best,
    lastAction: 'miss',
    milestone: null,
    previous: state.current,
  };
}

/** Derive ephemeral combo state from an ordered list of session inputs (undo-safe). */
export function replayCombo(inputs: readonly ComboInput[]): ComboState {
  let state = INITIAL_COMBO;
  for (const input of inputs) state = stepCombo(state, input);
  return state;
}
