import { describe, expect, it } from 'vitest';
import { materializeLibrary, recordKey } from '../src/core/decoder.js';
import { computeDueStats, replay, studyDay } from '../src/core/scheduler.js';
import type { CloudDoc, ReviewEvent } from '../src/core/types.js';

function makeLibraryWithCards(countS1: number, countS2: number) {
  const docs: CloudDoc[] = [
    { id: recordKey('subject', 's1'), srv: 1, data: { c: 'subject', id: 's1', u: 1, dev: 'd', h: 'h', d: { id: 's1', name: 'Course 1', dailyNew: 5, pos: 0 } } },
    { id: recordKey('subject', 's2'), srv: 1, data: { c: 'subject', id: 's2', u: 1, dev: 'd', h: 'h', d: { id: 's2', name: 'Course 2', dailyNew: 10, pos: 1 } } },
    { id: recordKey('deck', 's1/l1'), srv: 1, data: { c: 'deck', id: 's1/l1', u: 1, dev: 'd', h: 'h', d: { id: 'l1', subjectId: 's1', title: 'L1', pos: 0 } } },
    { id: recordKey('deck', 's2/l1'), srv: 1, data: { c: 'deck', id: 's2/l1', u: 1, dev: 'd', h: 'h', d: { id: 'l1', subjectId: 's2', title: 'L1', pos: 0 } } },
  ];
  for (let i = 1; i <= countS1; i++) {
    docs.push({
      id: recordKey('card', `s1-c${i}`),
      srv: 1,
      data: {
        c: 'card',
        id: `s1-c${i}`,
        u: 1,
        dev: 'd',
        h: `h1-${i}`,
        d: { id: `s1-c${i}`, stableId: `s1-c${i}`, subjectId: 's1', lessonId: 'l1', front: `Q${i}`, back: `A${i}`, pos: i },
      },
    });
  }
  for (let i = 1; i <= countS2; i++) {
    docs.push({
      id: recordKey('card', `s2-c${i}`),
      srv: 1,
      data: {
        c: 'card',
        id: `s2-c${i}`,
        u: 1,
        dev: 'd',
        h: `h2-${i}`,
        d: { id: `s2-c${i}`, stableId: `s2-c${i}`, subjectId: 's2', lessonId: 'l1', front: `Q${i}`, back: `A${i}`, pos: i },
      },
    });
  }
  return materializeLibrary(docs);
}

describe('FSRS replay & due_stats', () => {
  it('computes overdue, dueToday, learningDue, newAvailable, and reviewedToday via exact FSRS replay', () => {
    const lib = makeLibraryWithCards(8, 3);
    const asOf = new Date('2026-11-20T14:00:00.000Z');

    const events: ReviewEvent[] = [
      // Card 1: rated easy 30 days ago -> promoted to Review state and overdue by Nov 20
      {
        id: 'ev-1',
        cardId: 's1-c1',
        subjectId: 's1',
        lessonId: 'l1',
        rating: 'easy',
        at: '2026-10-01T10:00:00.000Z',
        durationMs: 5000,
        isNew: true,
        fuzz: false,
      },
      // Card 2: rated again 1 hour ago today -> still in Learning, due 1m after review (due now)
      {
        id: 'ev-2',
        cardId: 's1-c2',
        subjectId: 's1',
        lessonId: 'l1',
        rating: 'again',
        at: '2026-11-20T13:00:00.000Z',
        durationMs: 9000,
        isNew: true,
        fuzz: false,
      },
      // Card 3: rated easy today -> scheduled days in the future, not due today
      {
        id: 'ev-3',
        cardId: 's1-c3',
        subjectId: 's1',
        lessonId: 'l1',
        rating: 'easy',
        at: '2026-11-20T12:00:00.000Z',
        durationMs: 4000,
        isNew: true,
        fuzz: false,
      },
    ];

    const states = replay(events);
    expect(states.size).toBe(3);

    const stats = computeDueStats(lib, events, { asOf });
    expect(stats.replayMode).toBe('exact_fsrs_replay');
    expect(stats.studyDay).toBe(studyDay(asOf));
    expect(stats.totals.totalCards).toBe(11);
    expect(stats.totals.studiedCards).toBe(3);
    expect(stats.totals.unseenTotal).toBe(8);
    expect(stats.totals.reviewedToday).toBe(2);
    expect(stats.totals.uniqueCardsReviewedToday).toBe(2);

    // s1-c1 is overdue (Review state due well before Nov 20), s1-c2 is learningDue
    expect(stats.totals.overdue).toBe(1);
    expect(stats.totals.learningDue).toBe(1);
    expect(stats.totals.dueToday).toBe(2);

    // s1 dailyNew is 5, 2 new cards introduced today (s1-c2, s1-c3) -> 3 remaining for s1; s2 has 3 unseen
    const s1 = stats.subjects.find((s) => s.subjectId === 's1')!;
    const s2 = stats.subjects.find((s) => s.subjectId === 's2')!;
    expect(s1.newAvailable).toBe(3);
    expect(s2.newAvailable).toBe(3);
    expect(stats.totals.newAvailable).toBe(6);

    // Filtering by subjectId includes per-deck breakdown
    const filtered = computeDueStats(lib, events, { subjectId: 's1', asOf });
    expect(filtered.subjects).toHaveLength(1);
    expect(filtered.decks).toHaveLength(1);
    expect(filtered.totals.totalCards).toBe(8);
    expect(filtered.totals.reviewedToday).toBe(2);
  });

  it('handles an empty review log cleanly', () => {
    const lib = makeLibraryWithCards(4, 0);
    const stats = computeDueStats(lib, [], { asOf: new Date('2026-11-20T12:00:00.000Z') });
    expect(stats.totals.dueToday).toBe(0);
    expect(stats.totals.overdue).toBe(0);
    expect(stats.totals.reviewedToday).toBe(0);
    expect(stats.totals.newAvailable).toBe(4);
    expect(stats.totals.unseenTotal).toBe(4);
  });

  it('respects requireLectureRead and deck.read in newAvailable while preserving unseenTotal', () => {
    const docs: CloudDoc[] = [
      { id: recordKey('subject', 's1'), srv: 1, data: { c: 'subject', id: 's1', u: 1, dev: 'd', h: 'h', d: { id: 's1', name: 'Analysis', dailyNew: 10, requireLectureRead: true, pos: 0 } } },
      { id: recordKey('deck', 's1/l1'), srv: 1, data: { c: 'deck', id: 's1/l1', u: 1, dev: 'd', h: 'h', d: { id: 'l1', subjectId: 's1', title: 'L1', pos: 0 } } },
      { id: recordKey('deck', 's1/l2'), srv: 1, data: { c: 'deck', id: 's1/l2', u: 1, dev: 'd', h: 'h', d: { id: 'l2', subjectId: 's1', title: 'L2', read: true, pos: 1 } } },
      { id: recordKey('card', 'c1'), srv: 1, data: { c: 'card', id: 'c1', u: 1, dev: 'd', h: 'h1', d: { id: 'c1', stableId: 'c1', subjectId: 's1', lessonId: 'l1', front: 'Q1', back: 'A1', pos: 0 } } },
      { id: recordKey('card', 'c2'), srv: 1, data: { c: 'card', id: 'c2', u: 1, dev: 'd', h: 'h2', d: { id: 'c2', stableId: 'c2', subjectId: 's1', lessonId: 'l1', front: 'Q2', back: 'A2', pos: 1 } } },
      { id: recordKey('card', 'c3'), srv: 1, data: { c: 'card', id: 'c3', u: 1, dev: 'd', h: 'h3', d: { id: 'c3', stableId: 'c3', subjectId: 's1', lessonId: 'l2', front: 'Q3', back: 'A3', pos: 0 } } },
    ];
    const stats = computeDueStats(materializeLibrary(docs), [], { subjectId: 's1', asOf: new Date('2026-11-20T12:00:00.000Z') });
    expect(stats.totals.unseenTotal).toBe(3);
    expect(stats.totals.newAvailable).toBe(1); // only l2 is marked read
    expect(stats.decks?.map((d) => ({ id: d.lessonId, read: d.read }))).toEqual([
      { id: 'l1', read: false },
      { id: 'l2', read: true },
    ]);
  });
});
