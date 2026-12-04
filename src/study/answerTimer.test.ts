import { describe, expect, it } from 'vitest';
import { AnswerTimer, MAX_ANSWER_MS } from './answerTimer';

describe('AnswerTimer', () => {
  const clockAt = (start = 1_000) => { let t = start; return { now: () => t, advance: (ms: number) => { t += ms; } }; };

  it('freezes the presentation timestamp', () => {
    const c = clockAt(5_000);
    const timer = new AnswerTimer(c.now, true);
    c.advance(9_000);
    expect(+timer.presentedAt).toBe(5_000);
    expect(timer.durationMs()).toBe(9_000);
  });
  it('caps logged answer time at 60 s (Anki maximum answer seconds)', () => {
    const c = clockAt();
    const timer = new AnswerTimer(c.now, true);
    c.advance(10 * 60_000);
    expect(timer.durationMs()).toBe(MAX_ANSWER_MS);
  });
  it('counts only visible time: pauses while hidden and resumes when visible', () => {
    const c = clockAt();
    const timer = new AnswerTimer(c.now, true);
    c.advance(4_000);
    timer.pause();
    c.advance(30 * 60_000);
    timer.pause(); // idempotent
    timer.resume();
    c.advance(3_000);
    expect(timer.durationMs()).toBe(7_000);
  });
  it('starts paused when the card is presented in a hidden tab', () => {
    const c = clockAt();
    const timer = new AnswerTimer(c.now, false);
    c.advance(20_000);
    timer.resume();
    c.advance(2_000);
    expect(timer.durationMs()).toBe(2_000);
  });
});
