import { describe, expect, it } from 'vitest';
import type { Rating, ReviewEvent } from '../reviewLogCore';
import { encodeReview, emptyMeta, mergePulled } from '../sync/merge';
import { isSyncableReview } from '../sync/syncable';
import { DAILY_GOAL_BONUS, DAILY_GOAL_CARDS, earnedPaws, pawsForReview, streakMultiplier } from './points';

const NOW = new Date('2026-02-20T21:00:00Z');
const zone = 'UTC';
const review = (id: string, rating: Rating = 'good', rest: Partial<ReviewEvent> = {}): ReviewEvent => ({
  id, cardId: id, subjectId: 'math', lessonId: 'algebra', rating,
  at: '2026-02-20T10:00:00Z', durationMs: 1200, isNew: false, ...rest,
});
const count = (n: number) => Array.from({ length: n }, (_, i) => review(`card-${i}`));
const earned = (log: readonly ReviewEvent[]) => earnedPaws(log, NOW, zone);

describe('review rewards', () => {
  it('gives Good and Easy equal credit, rewards Hard and Again, and adds a first-review bonus', () => {
    const prior = review('old', 'good', { cardId: 'x', at: '2026-02-18T10:00:00Z' });
    const points = (rating: Rating) => pawsForReview([prior], review('new', rating, { cardId: 'x' }), NOW, zone);
    expect([points('again'), points('hard'), points('good'), points('easy')]).toEqual([1, 2, 3, 3]);
    expect(pawsForReview([prior], review('new'), NOW, zone)).toBe(4);
  });

  it('credits retries only up to the best rating for that card and day', () => {
    const first = review('a', 'again', { cardId: 'same' });
    const repeat = review('b', 'again', { cardId: 'same' });
    const good = review('c', 'good', { cardId: 'same' });
    expect(pawsForReview([first], repeat, NOW, zone)).toBe(0);
    expect(pawsForReview([first, repeat], good, NOW, zone)).toBe(2);
    expect(earned([first, repeat, good, good])).toEqual(earned([good]));
    expect(pawsForReview([good], good, NOW, zone)).toBe(0);
  });

  it('gives the daily goal bonus once for distinct cards', () => {
    const events = count(DAILY_GOAL_CARDS);
    const final = events.at(-1)!;
    const prior = events.slice(0, -1).map(event => ({ ...event, rating: 'again' as const }));
    expect(pawsForReview(prior, final, NOW, zone)).toBe(4 + DAILY_GOAL_BONUS);
    expect(earned([...events, ...events]).today).toBe(earned(events).today);
  });

  it('uses the post-tombstone ledger so undo removes its credit, even after sync', () => {
    const event = review('undo-me');
    const next = review('still-here');
    const state = { data: null, settings: null, events: [next, event], meta: emptyMeta('dev', true) };
    const { state: merged } = mergePulled(state, {
      records: [], reviews: [{ id: '2026-02-20', srv: 10, data: { e: { [event.id]: encodeReview(event) }, d: { [event.id]: true } } }],
    }, { full: false, isSyncable: isSyncableReview });
    expect(earned(merged.events).total).toBe(earned(state.events).total - 4);
    expect(merged.events.map(e => e.id)).toEqual([next.id]);
  });

  it('ignores practice without a log event, fake demo activity, imports, and invalid or future dates', () => {
    const imported = review('imported', 'good', { source: 'anki', cardId: 'x', at: '2026-02-19T10:00:00Z' });
    expect(earned([
      imported,
      review('demo', 'easy', { demo: true }),
      review('demo-card', 'easy', { cardId: 'analysis-1/lesson/card' }),
      review('invalid', 'easy', { at: 'invalid' }),
      review('future', 'easy', { at: '2026-02-21T07:00:00Z' }),
    ]).total).toBe(0);
    expect(pawsForReview([imported], null, NOW, zone)).toBe(0);
    expect(pawsForReview([imported], review('real', 'good', { cardId: 'x' }), NOW, zone)).toBe(3);
  });

  it('spans the 4 a.m. boundary in the study time zone, including a DST change', () => {
    const timeZone = 'Europe/Vienna';
    const events = [
      review('a', 'good', { at: '2026-03-29T01:59:59Z' }),
      review('b', 'good', { at: '2026-03-29T02:00:00Z' }),
    ];
    const at = new Date('2026-03-29T02:05:00Z');
    expect(earnedPaws(events, at, timeZone)).toEqual({
      total: 8, today: 4, byDay: new Map([['2026-03-28', 4], ['2026-03-29', 4]]),
    });
    expect(earnedPaws(events, at, timeZone)).toEqual(earnedPaws([...events].reverse(), at, timeZone));
  });

  it('multiplies each study day by its own streak and caps the boost at seven days', () => {
    const events = Array.from({ length: 10 }, (_, i) => Array.from({ length: 10 }, (_, j) =>
      review(`${i}/${j}`, 'good', { at: `2026-02-${10 + i}T10:00:00Z` }),
    )).flat();
    const byDay = earned([...events, review('after-gap', 'good', { at: '2026-02-21T10:00:00Z' })]).byDay;
    expect(byDay.get('2026-02-10')).toBe(40);
    expect(byDay.get('2026-02-15')).toBe(56);
    expect(byDay.get('2026-02-16')).toBe(60);
    expect(byDay.get('2026-02-19')).toBe(60);
    expect(streakMultiplier(100)).toBe(1.5);
    expect(earnedPaws([...events, review('after-gap', 'good', { at: '2026-02-21T10:00:00Z' })], new Date('2026-02-21T12:00:00Z'), zone).today).toBe(4);
  });

  it('keeps study at 40–120 cards in range and tapers larger daily totals', () => {
    const small = earned(count(40)).today;
    const medium = earned(count(80)).today;
    const large = earned(count(120)).today;
    const huge = earned(count(5000)).today;
    expect(small).toBeGreaterThanOrEqual(80);
    expect(large).toBeLessThanOrEqual(200);
    expect(medium - small).toBeGreaterThan(large - medium);
    expect(large).toBeGreaterThan(medium);
    expect(huge).toBeGreaterThan(large);
    expect(huge).toBeLessThan(132);
  });
});
