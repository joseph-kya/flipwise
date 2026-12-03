import { createEmptyCard, State, type Card } from 'ts-fsrs';
import { describe, expect, it } from 'vitest';
import { stableCardId } from '../anki/types';
import type { Subject } from '../demoSubjects';
import { weakSpots } from '../insights/aggregate';
import type { ReviewEvent } from '../reviewLog';
import { DEFAULT_SETTINGS } from '../settings';
import { examTracks } from './ProgressPage';

const today = new Date(2026, 11, 3, 3, 40);
const subj = (id: string, study?: Subject['study'], n = 4): Subject => ({
  id, name: id.toUpperCase(), total: n, study,
  lectures: [{ id: 'l1', title: `${id} L1`, cards: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, front: `Q${i}`, back: 'A' })) }],
});

describe('Progress › On track?', () => {
  it('lists only courses with an exam date, soonest first, by pace arithmetic', () => {
    const rows = examTracks(
      [
        subj('a', { preset: 'custom', newPerDay: 10, targetDate: '2026-12-13' }),
        subj('b'),
        subj('c', { preset: 'custom', newPerDay: 1, targetDate: '2026-12-08' }),
      ],
      DEFAULT_SETTINGS,
      new Map([['a', 50], ['c', 20]]),
      today,
    );
    expect(rows.map((r) => r.subjectId)).toEqual(['c', 'a']);
    const [c, a] = rows;
    expect(c.behind).toBe(20 - 1 * c.daysLeft);
    expect(a.behind).toBe(0);
  });
});

describe('weakSpots', () => {
  it('finds low-accuracy lessons (≥5 recent reviews) and leeches without replaying', () => {
    const s = subj('a');
    const ev = (i: number, rating: ReviewEvent['rating'], daysAgo = 1): ReviewEvent => ({
      id: `e${i}`, cardId: stableCardId('a', 'l1', s.lectures[0].cards[0]), subjectId: 'a', lessonId: 'l1', rating,
      at: new Date(today.getTime() - daysAgo * 86_400_000).toISOString(), durationMs: 3000, isNew: false,
    } as ReviewEvent);
    const events = [ev(1, 'again'), ev(2, 'again'), ev(3, 'good'), ev(4, 'again'), ev(5, 'hard'), ev(6, 'good', 90)];
    const leech: Card = { ...createEmptyCard(today), state: State.Review, lapses: 9, reps: 20 };
    const states = new Map([[stableCardId('a', 'l1', s.lectures[0].cards[2]), leech]]);
    const w = weakSpots(events, [s], states, today);
    expect(w.lessons).toEqual([{ subjectId: 'a', subjectName: 'A', lessonId: 'l1', title: 'a L1', reviews: 5, accuracy: 20 }]);
    expect(w.leeches.map((l) => [l.front, l.lapses])).toEqual([['Q2', 9]]);
    expect(weakSpots(events.slice(0, 4), [s], new Map(), today).lessons).toEqual([]);
  });
});
