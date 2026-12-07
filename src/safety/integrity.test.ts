import { describe, expect, it } from 'vitest';
import type { ImportedData } from '../anki/types';
import type { ReviewEvent } from '../reviewLogCore';
import { checkLibraryIntegrity, shouldSkipAutoBackup } from './integrity';

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !(value instanceof Uint8Array)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

function makeHealthyLibrary(): { decks: ImportedData; events: ReviewEvent[] } {
  const decks: ImportedData = {
    subjects: [
      {
        id: 'course-1',
        name: 'Analysis 1',
        total: 2,
        lectures: [
          {
            id: 'lec-1',
            title: 'Sequences',
            cards: [
              { id: 'c1', stableId: 'anki:g1:0', front: 'Q1', back: 'A1' },
              { id: 'c2', stableId: 'anki:g2:0', front: 'Q2', back: 'A2' },
            ],
          },
        ],
      },
    ],
    media: { 'diagram.png': Uint8Array.of(1, 2, 3) },
    packageName: 'Course.apkg',
    notes: 2,
    revlog: [],
    warnings: [],
  };
  const events: ReviewEvent[] = [
    {
      id: 'ev-1',
      cardId: 'anki:g1:0',
      subjectId: 'course-1',
      lessonId: 'lec-1',
      rating: 'good',
      at: '2026-12-01T10:00:00.000Z',
      durationMs: 2500,
      isNew: true,
    },
    // Demo reviews must never trigger missing-card warnings.
    {
      id: 'demo-1',
      cardId: 'analysis-1/lecture-1/0-0',
      subjectId: 'analysis-1',
      lessonId: 'lecture-1',
      rating: 'good',
      at: '2026-11-30T10:00:00.000Z',
      durationMs: 1200,
      isNew: true,
      demo: true,
    },
  ];
  return { decks, events };
}

describe('start-up integrity check', () => {
  it('passes on a healthy library without mutating input data', () => {
    const input = deepFreeze(makeHealthyLibrary());
    const report = checkLibraryIntegrity(input);
    expect(report.ok).toBe(true);
    expect(report.hasCorruptRecords).toBe(false);
    expect(report.issues).toEqual([]);
    expect(report.checkedCards).toBe(2);
    expect(report.checkedReviews).toBe(2);
    expect(shouldSkipAutoBackup(report, input.decks)).toBe(false);
  });

  it('passes on an empty profile with only demo reviews', () => {
    const events: ReviewEvent[] = [
      {
        id: 'demo-1',
        cardId: 'robotics/sec-1/c1',
        subjectId: 'robotics',
        lessonId: 'sec-1',
        rating: 'good',
        at: '2026-12-01T08:00:00.000Z',
        durationMs: 900,
        isNew: true,
      },
    ];
    const report = checkLibraryIntegrity({ decks: null, events });
    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([]);
  });

  it('detects cards without a real deck (syncPlaceholder) without modifying data', () => {
    const { decks, events } = makeHealthyLibrary();
    decks.subjects[0].lectures.push({
      id: 'missing-lec',
      title: 'missing-lec',
      syncPlaceholder: true,
      cards: [{ id: 'orphan-1', stableId: 'anki:orphan:0', front: 'Orphan Q', back: 'Orphan A' }],
    });
    deepFreeze(decks);

    const report = checkLibraryIntegrity({ decks, events });
    expect(report.ok).toBe(false);
    expect(report.hasCorruptRecords).toBe(false);
    expect(report.issues).toEqual([
      expect.objectContaining({
        kind: 'orphan-cards',
        count: 1,
        severity: 'missing',
      }),
    ]);
  });

  it('detects review events referencing unknown cards (including when decks are missing)', () => {
    const { decks, events } = makeHealthyLibrary();
    events.push(
      {
        id: 'ev-missing-1',
        cardId: 'anki:gone:0',
        subjectId: 'course-1',
        lessonId: 'lec-1',
        rating: 'hard',
        at: '2026-12-02T10:00:00.000Z',
        durationMs: 1500,
        isNew: true,
      },
      {
        id: 'ev-missing-2',
        cardId: 'anki:gone:0',
        subjectId: 'course-1',
        lessonId: 'lec-1',
        rating: 'good',
        at: '2026-12-03T10:00:00.000Z',
        durationMs: 1100,
        isNew: false,
      },
    );

    const report = checkLibraryIntegrity({ decks, events });
    expect(report.ok).toBe(false);
    expect(report.issues).toEqual([
      expect.objectContaining({
        kind: 'orphan-reviews',
        count: 2,
        severity: 'missing',
        summary: '2 reviews reference 1 missing card.',
      }),
    ]);

    // When decks disappeared entirely while real reviews remain, auto-backup must be skipped.
    const lostDecksReport = checkLibraryIntegrity({ decks: null, events });
    expect(lostDecksReport.ok).toBe(false);
    expect(shouldSkipAutoBackup(lostDecksReport, null)).toBe(true);
  });

  it('detects unreadable, malformed, and duplicate records without throwing or mutating', () => {
    const corruptDecks = deepFreeze({
      subjects: [
        {
          id: 'course-1',
          name: 'Analysis 1',
          total: 2,
          lectures: [
            {
              id: 'lec-1',
              title: 'Limits',
              cards: [
                { id: 'c1', stableId: 'dup-id', front: 'Q', back: 'A' },
                { id: 'c2', stableId: 'dup-id', front: 'Q2', back: 'A2' },
                { id: 'broken', front: 123, back: null },
              ],
            },
          ],
        },
        'not-a-subject',
      ],
      media: { 'bad.png': 'not-bytes' },
      revlog: [],
    });
    const corruptEvents = deepFreeze([
      {
        id: 'ev-dup',
        cardId: 'dup-id',
        subjectId: 'course-1',
        lessonId: 'lec-1',
        rating: 'good',
        at: '2026-12-01T10:00:00.000Z',
        durationMs: 1000,
        isNew: true,
      },
      {
        id: 'ev-dup',
        cardId: 'dup-id',
        subjectId: 'course-1',
        lessonId: 'lec-1',
        rating: 'good',
        at: '2026-12-02T10:00:00.000Z',
        durationMs: 1000,
        isNew: false,
      },
      {
        id: 'ev-bad-date',
        cardId: 'dup-id',
        subjectId: 'course-1',
        lessonId: 'lec-1',
        rating: 'good',
        at: 'not-a-date',
        durationMs: 1000,
        isNew: false,
      },
      null,
    ]);

    const report = checkLibraryIntegrity({ decks: corruptDecks, events: corruptEvents });
    expect(report.ok).toBe(false);
    expect(report.hasCorruptRecords).toBe(true);
    expect(shouldSkipAutoBackup(report, corruptDecks as unknown as ImportedData)).toBe(true);
    const kinds = report.issues.map((i) => i.kind);
    expect(kinds).toContain('invalid-record');
    expect(kinds).toContain('duplicate-cards');
    expect(kinds).toContain('duplicate-reviews');

    const topLevelCorrupt = checkLibraryIntegrity({ decks: 'corrupt', events: { nope: true } });
    expect(topLevelCorrupt.ok).toBe(false);
    expect(topLevelCorrupt.hasCorruptRecords).toBe(true);
    expect(topLevelCorrupt.issues.map((i) => i.kind)).toEqual(['invalid-decks', 'invalid-events']);
  });

  it('stays fast for ~3,000 cards and 15,000 review events', () => {
    const subjects = Array.from({ length: 4 }, (_, s) => ({
      id: `subject-${s}`,
      name: `Course ${s + 1}`,
      total: 750,
      lectures: Array.from({ length: 15 }, (_, l) => ({
        id: `lecture-${l}`,
        title: `Lecture ${l + 1}`,
        cards: Array.from({ length: 50 }, (_, c) => ({
          id: `c-${c}`,
          stableId: `anki:s${s}l${l}c${c}:0`,
          front: `Front ${s}-${l}-${c}`,
          back: `Back ${s}-${l}-${c}`,
        })),
      })),
    }));
    const decks: ImportedData = {
      subjects,
      media: {},
      packageName: 'Large.apkg',
      notes: 3000,
      revlog: [],
      warnings: [],
    };
    const events: ReviewEvent[] = Array.from({ length: 15_000 }, (_, i) => {
      const idx = i % 3000;
      const s = Math.floor(idx / 750);
      const rem = idx % 750;
      const l = Math.floor(rem / 50);
      const c = rem % 50;
      return {
        id: `rev-${i}`,
        cardId: `anki:s${s}l${l}c${c}:0`,
        subjectId: `subject-${s}`,
        lessonId: `lecture-${l}`,
        rating: 'good',
        at: '2026-12-01T10:00:00.000Z',
        durationMs: 3000,
        isNew: i < 3000,
      };
    });

    const start = performance.now();
    const report = checkLibraryIntegrity({ decks, events });
    const elapsedMs = performance.now() - start;

    expect(report.ok).toBe(true);
    expect(report.checkedCards).toBe(3000);
    expect(report.checkedReviews).toBe(15_000);
    expect(elapsedMs).toBeLessThan(250);
  });
});
