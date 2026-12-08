import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import { State } from 'ts-fsrs';
import { expect, test, vi } from 'vitest';
import { exportPackage, parsePackage } from '../src/anki/package';
import { allCards } from '../src/anki/types';
import { shiftDateKey } from '../src/calendar/dailyStats';
import { grades, ratingEvent, replay, reviewDueDay, studyDay } from '../src/scheduler';
import type { Rating } from '../src/reviewLog';

interface ExpectedCard {
  type: number;
  queue: number;
  due: string | number;
  ivl: number;
  flags: number;
  reps: number;
  lapses: number;
  s: number | null;
  d: number | null;
}

test('adds deterministic Flipwise reviews to an Anki package', async () => {
  const directory = process.env.ANKI_ROUNDTRIP_DIR!;
  const sql = await initSqlJs({
    locateFile: () => join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    // Fixed clock strictly in the past (just after 2025 Spring DST rollover in Europe/Vienna).
    const clock = new Date('2025-03-30T04:05:00+02:00');
    vi.setSystemTime(clock);
    const data = parsePackage(readFileSync(join(directory, 'source.apkg')), sql, 'Synthetic');
    const cards = allCards(data);
    expect(cards.length).toBeGreaterThanOrEqual(12);
    // Verify Anki 26.09.5 normalized tables (decks, notetypes, fields, templates) decoded properly.
    const sample = cards.find((c) => c.guid === 'new')!;
    expect(sample.deckPath).toBe('Synthetic::Scheduling');
    expect(sample.fields.Front).toBe('new');
    expect(sample.fields.Back).toBe('Synthetic answer');

    const scenarios: readonly {
      guid: string;
      answers: readonly (readonly [string, Rating])[];
      expectedDueDay?: string;
    }[] = [
      {
        // Crosses the 04:00 Europe/Vienna day rollover on Autumn DST day (2024-10-27):
        // 03:59 CET belongs to study day 2024-10-26; 04:00 & 04:10 CET belong to 2024-10-27.
        guid: 'rollover',
        answers: [
          ['2024-10-27T03:59:00+01:00', 'again'],
          ['2024-10-27T04:00:00+01:00', 'good'],
          ['2024-10-27T04:10:00+01:00', 'good'],
        ],
        expectedDueDay: '2024-10-28',
      },
      {
        // Reviewed at 04:30 CEST on 2024-10-26 (study day 2024-10-26), before Autumn DST fallback.
        // Adding 8*24h UTC lands at 2024-11-03 03:30 CET (before 04:00); true study due day is 2024-11-03.
        guid: 'autumn-dst',
        answers: [['2024-10-26T04:30:00+02:00', 'easy']],
        expectedDueDay: '2024-11-03',
      },
      {
        // Reviewed at 03:30 CET on 2025-03-29 (study day 2025-03-28), before Spring DST spring-forward.
        // Adding 8*24h UTC lands at 2025-04-06 04:30 CEST (after 04:00); true study due day is 2025-04-05.
        guid: 'spring-dst',
        answers: [['2025-03-29T03:30:00+01:00', 'easy']],
        expectedDueDay: '2025-04-05',
      },
      {
        // Multi-day progression: learn -> graduate -> review -> lapse -> relearn -> graduate.
        guid: 'multiday',
        answers: [
          ['2024-10-21T10:00:00+02:00', 'good'],
          ['2024-10-21T10:15:00+02:00', 'good'],
          ['2024-10-25T09:00:00+02:00', 'good'],
          ['2024-11-05T18:00:00+01:00', 'again'],
          ['2024-11-05T18:12:00+01:00', 'good'],
        ],
      },
      {
        // Card with existing Anki review history continued in Flipwise across Autumn DST.
        guid: 'existing-continued',
        answers: [['2024-10-29T09:30:00+01:00', 'good']],
      },
    ];

    const expectedCards: Record<string, ExpectedCard> = {};
    const expectedReviews: Record<string, number[][]> = {};
    for (const { guid, answers, expectedDueDay } of scenarios) {
      const card = cards.find((c) => c.guid === guid)!;
      expect(card).toBeDefined();
      const priorEvents = data.revlog
        .filter((e) => e.cardId === card.stableId)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      const reviews: number[][] = priorEvents.map((e) => [
        Date.parse(e.at),
        grades[e.rating],
        e.anki!.ivl,
        e.anki!.lastIvl,
        e.anki!.factor,
        e.durationMs,
        e.anki!.type,
      ]);
      let lastInterval = reviews.length ? reviews[reviews.length - 1][2] : -60;
      for (const [iso, rating] of answers) {
        const at = new Date(iso);
        const previous = replay(data.revlog).get(card.stableId);
        const revType =
          previous?.state === State.Relearning ? 2 : previous?.state === State.Review ? 1 : 0;
        const event = ratingEvent(
          {
            cardId: card.stableId,
            subjectId: 'fixture',
            lessonId: 'fixture',
            queuePosition: 0,
          },
          rating,
          data.revlog,
          at,
          713,
          0.9,
          `${guid}:${iso}`,
        );
        data.revlog.push({ ...event, fuzz: false });
        const state = replay(data.revlog).get(card.stableId)!;
        const interval =
          state.state === State.Review
            ? state.scheduled_days
            : -Math.max(1, Math.round((+state.due - +at) / 1000));
        reviews.push([
          +at,
          grades[rating],
          interval,
          lastInterval,
          Math.round(100 + ((state.difficulty - 1) * 1000) / 9),
          713,
          revType,
        ]);
        lastInterval = interval;
      }
      const state = replay(data.revlog).get(card.stableId)!;
      const dueDay = reviewDueDay(state);
      const lastIso = answers[answers.length - 1][0];
      expect(dueDay).toBe(shiftDateKey(studyDay(new Date(lastIso)), state.scheduled_days));
      if (expectedDueDay) expect(dueDay).toBe(expectedDueDay);
      expectedCards[guid] = {
        type: State.Review,
        queue: State.Review,
        due: dueDay,
        ivl: state.scheduled_days,
        flags: 0,
        reps: state.reps,
        lapses: state.lapses,
        s: state.stability,
        d: state.difficulty,
      };
      expectedReviews[guid] = reviews;
    }

    writeFileSync(join(directory, 'local.json'), JSON.stringify([expectedCards, expectedReviews]));
    writeFileSync(join(directory, 'returned.apkg'), exportPackage(data, sql));
  } finally {
    vi.useRealTimers();
  }
});
