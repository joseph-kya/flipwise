import { describe, expect, it } from 'vitest';
import { createEmptyCard, State, type Card } from 'ts-fsrs';
import type { Subject } from '../demoSubjects';
import type { Rating, ReviewEvent } from '../reviewLogCore';
import { replay } from '../scheduler';
import {
  deckLevel,
  deckScopeId,
  isSolidCard,
  lectureLevel,
  pawsForStudyLevel,
  STUDY_LEVEL_STEP_PAWS,
  studyLevel,
  studyLevelFromLog,
  subjectLevel,
} from './levels';

const NOW = new Date('2026-03-10T18:00:00Z');
const DAY_MS = 86_400_000;

function makeReview(
  id: string,
  cardId: string,
  rating: Rating,
  at: string,
  rest: Partial<ReviewEvent> = {},
): ReviewEvent {
  return {
    id,
    cardId,
    subjectId: 'bio-101',
    lessonId: 'cells',
    rating,
    at,
    durationMs: 2000,
    isNew: false,
    fuzz: false,
    ...rest,
  };
}

/** Two Good reviews 15 minutes apart graduate a fresh card cleanly into State.Review with S > 2d. */
function solidReviews(
  subjectId: string,
  lessonId: string,
  cardKey: string,
  dayOffset = 0,
): ReviewEvent[] {
  const cardId = `${subjectId}/${lessonId}/${cardKey}`;
  const base = Date.parse('2026-03-01T10:00:00Z') + dayOffset * DAY_MS;
  return [
    makeReview(`${cardId}:1`, cardId, 'good', new Date(base).toISOString(), {
      subjectId,
      lessonId,
      isNew: true,
    }),
    makeReview(`${cardId}:2`, cardId, 'good', new Date(base + 15 * 60_000).toISOString(), {
      subjectId,
      lessonId,
    }),
  ];
}

describe('Study Level (derived from earned paws)', () => {
  it('starts at Lv 1 on zero, negative, or non-finite paws and hits exact quadratic boundaries', () => {
    expect(studyLevel(0)).toEqual({
      level: 1,
      earnedTotal: 0,
      currentLevelPaws: 0,
      nextLevelPaws: STUDY_LEVEL_STEP_PAWS,
      intoLevel: 0,
      neededForNext: STUDY_LEVEL_STEP_PAWS,
      remaining: STUDY_LEVEL_STEP_PAWS,
      progress: 0,
    });
    expect(studyLevel(-50).level).toBe(1);
    expect(studyLevel(Number.NaN).level).toBe(1);
    expect(studyLevel(Number.POSITIVE_INFINITY).level).toBe(1);

    const boundaries: Array<[number, number]> = [
      [0, 1],
      [39, 1],
      [40, 2],
      [159, 2],
      [160, 3],
      [359, 3],
      [360, 4],
      [639, 4],
      [640, 5],
      [3239, 9],
      [3240, 10],
    ];
    for (const [paws, expected] of boundaries) {
      expect(studyLevel(paws).level).toBe(expected);
    }

    const midLv2 = studyLevel(100);
    expect(midLv2.level).toBe(2);
    expect(midLv2.currentLevelPaws).toBe(40);
    expect(midLv2.nextLevelPaws).toBe(160);
    expect(midLv2.intoLevel).toBe(60);
    expect(midLv2.neededForNext).toBe(120);
    expect(midLv2.remaining).toBe(60);
    expect(midLv2.progress).toBeCloseTo(0.5);

    expect(pawsForStudyLevel(1)).toBe(0);
    expect(pawsForStudyLevel(0)).toBe(0);
    expect(pawsForStudyLevel(5)).toBe(640);
  });

  it('filters demo, sample-deck, and Anki-imported reviews when deriving Study Level from a log', () => {
    const filteredOnly: ReviewEvent[] = [
      ...Array.from({ length: 20 }, (_, i) =>
        makeReview(`demo-${i}`, `bio-101/cells/d${i}`, 'good', '2026-03-09T10:00:00Z', { demo: true }),
      ),
      ...Array.from({ length: 20 }, (_, i) =>
        makeReview(`sample-${i}`, `analysis-1/lecture-1/c${i}`, 'easy', '2026-03-09T10:00:00Z', {
          subjectId: 'analysis-1',
          lessonId: 'lecture-1',
        }),
      ),
      ...Array.from({ length: 20 }, (_, i) =>
        makeReview(`anki-${i}`, `bio-101/cells/a${i}`, 'good', '2026-03-09T10:00:00Z', { source: 'anki' }),
      ),
    ];

    expect(studyLevelFromLog([], NOW, 'UTC').level).toBe(1);
    expect(studyLevelFromLog(filteredOnly, NOW, 'UTC')).toMatchObject({ level: 1, earnedTotal: 0 });
  });

  it('recalculates on undo and produces identical levels regardless of event order', () => {
    // 10 distinct first-time Good reviews on one day = 10 * (3 + 1) = 40 paws -> exact Lv 2 boundary.
    const tenReviews = Array.from({ length: 10 }, (_, i) =>
      makeReview(`r-${i}`, `bio-101/cells/c${i}`, 'good', `2026-03-10T10:0${i}:00Z`, { isNew: true }),
    );
    const full = studyLevelFromLog(tenReviews, NOW, 'UTC');
    const reversed = studyLevelFromLog([...tenReviews].reverse(), NOW, 'UTC');
    expect(full).toEqual(reversed);
    expect(full.level).toBe(2);
    expect(full.earnedTotal).toBe(40);

    // Undo the last review -> 36 paws -> drops back to Lv 1.
    const afterUndo = studyLevelFromLog(tenReviews.slice(0, -1), NOW, 'UTC');
    expect(afterUndo.level).toBe(1);
    expect(afterUndo.earnedTotal).toBe(36);
  });
});

describe('isSolidCard (FSRS stability, difficulty, lapses)', () => {
  const baseCard = (overrides: Partial<Card> = {}): Card => ({
    ...createEmptyCard(NOW),
    stability: 5,
    difficulty: 4,
    scheduled_days: 5,
    reps: 2,
    lapses: 0,
    state: State.Review,
    last_review: NOW,
    ...overrides,
  });

  it('requires Review state and enough stability to clear lapse and high-difficulty penalties', () => {
    expect(isSolidCard(undefined)).toBe(false);
    expect(isSolidCard(baseCard({ state: State.New }))).toBe(false);
    expect(isSolidCard(baseCard({ state: State.Learning, stability: 10 }))).toBe(false);
    expect(isSolidCard(baseCard({ state: State.Relearning, stability: 10 }))).toBe(false);
    expect(isSolidCard(baseCard({ stability: 1.99 }))).toBe(false);
    expect(isSolidCard(baseCard({ stability: 2.0 }))).toBe(true);

    // 1 lapse adds +2d required stability (4d total).
    expect(isSolidCard(baseCard({ lapses: 1, stability: 3.9 }))).toBe(false);
    expect(isSolidCard(baseCard({ lapses: 1, stability: 4.0 }))).toBe(true);

    // High difficulty (9 = +2 above 7 -> +3d) + 2 lapses (+4d) => 9d required.
    expect(isSolidCard(baseCard({ lapses: 2, difficulty: 9, stability: 8.9 }))).toBe(false);
    expect(isSolidCard(baseCard({ lapses: 2, difficulty: 9, stability: 9.0 }))).toBe(true);
  });
});

describe('Deck Levels 1–5 (generic FSRS + mastery + deck size)', () => {
  it('returns level 0 (no badge) for empty decks and empty logs', () => {
    expect(deckLevel([], 'history', 'ww1', [])).toMatchObject({ level: 0, label: null, total: 0 });
    expect(deckLevel([], 'history', 'ww1', ['history/ww1/1', 'history/ww1/2'])).toMatchObject({
      level: 0,
      label: null,
      total: 2,
      studied: 0,
      solid: 0,
    });
  });

  it('hits exact 25%, 50%, 75%, and 90% thresholds across varied deck sizes (1, 4, 10, 100)', () => {
    // 100-card deck for exact percentage checks.
    const cards100 = Array.from({ length: 100 }, (_, i) => `econ/ch1/c${i}`);

    // 1 card studied (Learning) -> Lv 1.
    const lv1Events = [
      makeReview('e0', cards100[0], 'again', '2026-03-01T10:00:00Z', { subjectId: 'econ', lessonId: 'ch1', isNew: true }),
    ];
    expect(deckLevel(lv1Events, 'econ', 'ch1', cards100)).toMatchObject({ level: 1, label: 'Lv 1', studied: 1 });

    // 24 cards studied -> still Lv 1; 25 cards studied -> Lv 2.
    const studied24 = Array.from({ length: 24 }, (_, i) =>
      makeReview(`s-${i}`, cards100[i], 'again', '2026-03-01T10:00:00Z', { subjectId: 'econ', lessonId: 'ch1', isNew: true }),
    );
    expect(deckLevel(studied24, 'econ', 'ch1', cards100).level).toBe(1);

    const studied25 = [
      ...studied24,
      makeReview('s-24', cards100[24], 'again', '2026-03-01T10:00:00Z', { subjectId: 'econ', lessonId: 'ch1', isNew: true }),
    ];
    expect(deckLevel(studied25, 'econ', 'ch1', cards100)).toMatchObject({ level: 2, label: 'Lv 2', studied: 25 });

    // 49 solid cards -> Lv 2; 50 solid cards -> Lv 3.
    const solid49 = Array.from({ length: 49 }, (_, i) => solidReviews('econ', 'ch1', `c${i}`)).flat();
    expect(deckLevel(solid49, 'econ', 'ch1', cards100).level).toBe(2);

    const solid50 = [...solid49, ...solidReviews('econ', 'ch1', 'c49')];
    expect(deckLevel(solid50, 'econ', 'ch1', cards100)).toMatchObject({ level: 3, label: 'Lv 3', solid: 50 });

    // 74 solid -> Lv 3; 75 solid -> Lv 4.
    const solid74 = [...solid50, ...Array.from({ length: 24 }, (_, i) => solidReviews('econ', 'ch1', `c${50 + i}`)).flat()];
    expect(deckLevel(solid74, 'econ', 'ch1', cards100).level).toBe(3);

    const solid75 = [...solid74, ...solidReviews('econ', 'ch1', 'c74')];
    expect(deckLevel(solid75, 'econ', 'ch1', cards100)).toMatchObject({ level: 4, label: 'Lv 4', solid: 75 });

    // 90 solid WITHOUT boss clear -> caps at Lv 4 with needsBossClear = true.
    const solid90 = [...solid75, ...Array.from({ length: 15 }, (_, i) => solidReviews('econ', 'ch1', `c${75 + i}`)).flat()];
    expect(deckLevel(solid90, 'econ', 'ch1', cards100)).toMatchObject({
      level: 4,
      label: 'Lv 4',
      needsBossClear: true,
      bossCleared: false,
    });

    // 90 solid WITH boss clear -> Lv 5; 89 solid WITH boss clear stays Lv 4.
    const bossScopes = new Set([deckScopeId('econ', 'ch1')]);
    expect(deckLevel(solid90, 'econ', 'ch1', cards100, { clearedBossScopes: bossScopes })).toMatchObject({
      level: 5,
      label: 'Lv 5',
      needsBossClear: false,
      bossCleared: true,
    });
    const solid89 = solid90.slice(0, -2);
    expect(deckLevel(solid89, 'econ', 'ch1', cards100, { clearedBossScopes: bossScopes }).level).toBe(4);

    // 1-card deck scales cleanly.
    const oneCard = ['lit/poem/c0'];
    const oneSolid = solidReviews('lit', 'poem', 'c0');
    expect(deckLevel(oneSolid, 'lit', 'poem', oneCard)).toMatchObject({ level: 4, needsBossClear: true });
    expect(deckLevel(oneSolid, 'lit', 'poem', oneCard, { bossCleared: true })).toMatchObject({ level: 5, label: 'Lv 5' });

    // 4-card deck: 1 studied = 25% -> Lv 2; 2 solid = 50% -> Lv 3; 3 solid = 75% -> Lv 4.
    const fourCards = ['law/torts/c0', 'law/torts/c1', 'law/torts/c2', 'law/torts/c3'];
    const oneStudied = [
      makeReview('l0', fourCards[0], 'good', '2026-03-01T10:00:00Z', { subjectId: 'law', lessonId: 'torts', isNew: true }),
    ];
    expect(deckLevel(oneStudied, 'law', 'torts', fourCards).level).toBe(2);
    const twoSolid = [...solidReviews('law', 'torts', 'c0'), ...solidReviews('law', 'torts', 'c1')];
    expect(deckLevel(twoSolid, 'law', 'torts', fourCards).level).toBe(3);
    const threeSolid = [...twoSolid, ...solidReviews('law', 'torts', 'c2')];
    expect(deckLevel(threeSolid, 'law', 'torts', fourCards).level).toBe(4);
  });

  it('requires both FSRS solid stability and mastery() credit (Hard-only or lapsed cards stay lower)', () => {
    const cards = ['chem/bonds/c0', 'chem/bonds/c1'];
    // Rated Hard repeatedly: even if stability grows, mastery() gives Hard 0 credit -> stays Lv 2.
    const hardEvents: ReviewEvent[] = cards.flatMap((cardId, idx) => [
      makeReview(`h1-${idx}`, cardId, 'hard', '2026-03-01T10:00:00Z', { subjectId: 'chem', lessonId: 'bonds', isNew: true }),
      makeReview(`h2-${idx}`, cardId, 'hard', '2026-03-01T10:15:00Z', { subjectId: 'chem', lessonId: 'bonds' }),
      makeReview(`h3-${idx}`, cardId, 'hard', '2026-03-05T10:00:00Z', { subjectId: 'chem', lessonId: 'bonds' }),
    ]);
    expect(deckLevel(hardEvents, 'chem', 'bonds', cards).level).toBe(2);

    // Graduated then lapsed + relearned (low post-lapse stability) -> drops below Lv 4 until re-stabilized.
    const graduated = [...solidReviews('chem', 'bonds', 'c0'), ...solidReviews('chem', 'bonds', 'c1')];
    expect(deckLevel(graduated, 'chem', 'bonds', cards).level).toBe(4);
    const lapsed = [
      ...graduated,
      makeReview('lapse-0', cards[0], 'again', '2026-03-05T10:00:00Z', { subjectId: 'chem', lessonId: 'bonds' }),
      makeReview('relearn-0', cards[0], 'good', '2026-03-05T10:15:00Z', { subjectId: 'chem', lessonId: 'bonds' }),
      makeReview('lapse-1', cards[1], 'again', '2026-03-05T10:00:00Z', { subjectId: 'chem', lessonId: 'bonds' }),
      makeReview('relearn-1', cards[1], 'good', '2026-03-05T10:15:00Z', { subjectId: 'chem', lessonId: 'bonds' }),
    ];
    expect(deckLevel(lapsed, 'chem', 'bonds', cards).level).toBe(2);
  });

  it('recalculates cleanly on undo and aggregates multi-lecture subjects identically with or without cached states', () => {
    const subj: Subject = {
      id: 'music',
      name: 'Music Theory',
      total: 4,
      lectures: [
        {
          id: 'l1',
          title: 'Intervals',
          cards: [
            { id: 'c0', front: 'Q', back: 'A' },
            { id: 'c1', front: 'Q', back: 'A' },
          ],
        },
        {
          id: 'l2',
          title: 'Chords',
          cards: [
            { id: 'c2', front: 'Q', back: 'A' },
            { id: 'c3', front: 'Q', back: 'A' },
          ],
        },
      ],
    };

    const events = [
      ...solidReviews('music', 'l1', 'c0'),
      ...solidReviews('music', 'l1', 'c1'),
      ...solidReviews('music', 'l2', 'c2'),
      ...solidReviews('music', 'l2', 'c3'),
    ];
    const cachedStates = replay(events);

    expect(lectureLevel(events, 'music', subj.lectures[0], { states: cachedStates })).toMatchObject({
      level: 4,
      label: 'Lv 4',
    });
    expect(subjectLevel(events, subj)).toEqual(subjectLevel(events, subj, { states: cachedStates }));
    expect(subjectLevel(events, subj, { clearedBossScopes: new Set(['music/all']) })).toMatchObject({
      level: 5,
      label: 'Lv 5',
    });
    expect(subjectLevel(events, subj, { clearedBossScopes: new Set(['music']) })).toMatchObject({
      level: 5,
      label: 'Lv 5',
    });

    // Undo the last two cards -> drops from Lv 4 (100% solid) to Lv 3 (50% solid).
    const afterUndo = events.slice(0, 4);
    expect(subjectLevel(afterUndo, subj)).toMatchObject({ level: 3, label: 'Lv 3', solid: 2, total: 4 });
  });
});
