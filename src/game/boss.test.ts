import { describe, expect, it } from 'vitest';
import type { Lecture, Subject } from '../demoSubjects';
import type { ReviewEvent } from '../reviewLogCore';
import { isDueState, ratingEvent, replay, studyDay, type QueueCard } from '../scheduler';
import {
  answerBossMcq, answerBossRecall, BOSS_HIT_DAMAGE, BOSS_MAX_CARDS, BOSS_MCQ_MAX_BACK_CHARS,
  BOSS_MIN_CARDS, bossCardsFromLecture, bossCardsFromSubject, bossHpRatio, bossRoundSize,
  canStartBossRound, createBossRound, isMcqEligibleBack, revealBossCard, selectBossCards,
  stepBossRound, type BossCard, type BossRoundState,
} from './boss';
import { earnedPaws } from './points';

const DAY_MS = 86_400_000;
const NOW = new Date('2026-04-15T12:00:00Z');

function makeCard(index: number, overrides: Partial<BossCard> = {}): BossCard {
  const subjectId = overrides.subjectId ?? 'art-history';
  const lessonId = overrides.lessonId ?? 'impressionism';
  const id = overrides.id ?? `c-${index}`;
  return {
    cardId: overrides.cardId ?? `${subjectId}/${lessonId}/${id}`,
    id,
    subjectId,
    lessonId,
    front: `Prompt ${index}`,
    back: `Distinct concise answer ${index}`,
    queuePosition: index,
    ...overrides,
  };
}

function makeDeck(count: number, subjectId = 'art-history', lessonId = 'impressionism'): BossCard[] {
  return Array.from({ length: count }, (_, i) => makeCard(i, { subjectId, lessonId }));
}

function asQueueCard(card: BossCard): QueueCard {
  return {
    cardId: card.cardId,
    subjectId: card.subjectId,
    lessonId: card.lessonId,
    queuePosition: card.queuePosition ?? 0,
  };
}

function addReview(
  events: ReviewEvent[],
  card: BossCard,
  rating: ReviewEvent['rating'],
  at: Date,
  id: string,
): void {
  events.push(ratingEvent(asQueueCard(card), rating, events, at, 2500, 0.9, id));
}

function buildGraduatedThenLapsed(events: ReviewEvent[], card: BossCard, lapses: number, prefix: string): void {
  // Graduate the card into Review first so subsequent 'again' ratings increment FSRS lapses.
  const startMs = +NOW - (lapses + 30) * DAY_MS;
  addReview(events, card, 'easy', new Date(startMs), `${prefix}-init`);
  for (let i = 0; i < lapses; i++) {
    const lapseAt = new Date(startMs + (i + 5) * DAY_MS);
    addReview(events, card, 'again', lapseAt, `${prefix}-again-${i}`);
    addReview(events, card, 'good', new Date(+lapseAt + 15 * 60_000), `${prefix}-relearn-${i}`);
  }
}

function playToFinish(round: BossRoundState, answerCorrectly: (stepIndex: number, step: BossRoundState['queue'][number]) => boolean): BossRoundState {
  let state = round;
  let stepIndex = 0;
  while (state.status === 'active') {
    const current = state.queue[0];
    const shouldPass = answerCorrectly(stepIndex, current);
    if (current.format === 'mcq') {
      const q = current.question!;
      const chosen = shouldPass
        ? q.correctIndex
        : (q.correctIndex + 1) % q.options.length;
      state = answerBossMcq(state, chosen);
    } else {
      state = revealBossCard(state);
      state = answerBossRecall(state, shouldPass);
    }
    stepIndex++;
    if (stepIndex > 50) throw new Error('Boss round failed to terminate');
  }
  return state;
}

describe('Boss Round deck-size scaling & eligibility', () => {
  it('requires at least 5 eligible cards and scales length to min(10, max(5, eligibleCount))', () => {
    expect(bossRoundSize(0)).toBe(0);
    expect(bossRoundSize(4)).toBe(0);
    expect(bossRoundSize(5)).toBe(5);
    expect(bossRoundSize(7)).toBe(7);
    expect(bossRoundSize(10)).toBe(10);
    expect(bossRoundSize(42)).toBe(10);

    for (const count of [0, 1, 4]) {
      const deck = makeDeck(count);
      expect(canStartBossRound(deck, NOW)).toBe(false);
      expect(selectBossCards(deck, [], NOW)).toEqual([]);
      expect(createBossRound({ scopeId: 'art-history/impressionism', cards: deck, events: [], at: NOW })).toBeNull();
    }

    for (const [deckSize, expected] of [[5, 5], [6, 6], [8, 8], [10, 10], [25, 10]] as const) {
      const deck = makeDeck(deckSize);
      expect(canStartBossRound(deck, NOW)).toBe(true);
      expect(selectBossCards(deck, [], NOW)).toHaveLength(expected);
      const round = createBossRound({ scopeId: 'art-history/impressionism', cards: deck, events: [], at: NOW });
      expect(round?.initialCount).toBe(expected);
      expect(round?.maxHp).toBe(expected * BOSS_HIT_DAMAGE);
    }
  });

  it('excludes suspended, legacy Anki suspended, and future-buried cards, and deduplicates cardIds', () => {
    const today = studyDay(NOW);
    const tomorrow = '2026-04-16';
    const deck: BossCard[] = [
      makeCard(0),
      makeCard(1),
      makeCard(2),
      makeCard(3),
      makeCard(4, { buriedUntil: today }), // buried only until today -> eligible
      makeCard(5, { suspended: true }),
      makeCard(6, { ankiSchedule: { queue: -1 } }),
      makeCard(7, { buriedUntil: tomorrow }),
      makeCard(0), // duplicate cardId
    ];

    expect(canStartBossRound(deck, NOW)).toBe(true);
    const selected = selectBossCards(deck, [], NOW);
    expect(selected.map((s) => s.card.cardId)).toEqual([
      'art-history/impressionism/c-0',
      'art-history/impressionism/c-1',
      'art-history/impressionism/c-2',
      'art-history/impressionism/c-3',
      'art-history/impressionism/c-4',
    ]);

    // Burying one more drops eligible count to 4 -> cannot start
    const tooFew = deck.map((c) => (c.id === 'c-4' ? { ...c, buriedUntil: tomorrow } : c));
    expect(canStartBossRound(tooFew, NOW)).toBe(false);
    expect(createBossRound({ scopeId: 'art-history/impressionism', cards: tooFew, events: [], at: NOW })).toBeNull();
  });
});

describe('Boss Round generic deck-data card selector', () => {
  it('prioritizes leeches, lapses/repeat failures, high-difficulty/low-stability, due/overdue, then remaining cards', () => {
    const deck = makeDeck(14, 'constitutional-law', 'federalism');
    const events: ReviewEvent[] = [];

    // c-13: true leech (8 lapses)
    buildGraduatedThenLapsed(events, deck[13], 8, 'leech');
    // c-12: 2 lapses
    buildGraduatedThenLapsed(events, deck[12], 2, 'lapsed2');
    // c-11: learning-stage repeat failure (4 Again ratings, 0 lapses)
    for (let i = 0; i < 4; i++) {
      addReview(events, deck[11], 'again', new Date(+NOW - (4 - i) * DAY_MS), `repeat-again-${i}`);
    }
    // c-10: studied, low stability / high difficulty (rated Hard once recently -> not due, low stability)
    addReview(events, deck[10], 'hard', new Date(+NOW - 60_000), 'fragile');
    // c-9: overdue by 20 days (graduated Easy 30 days ago)
    addReview(events, deck[9], 'good', new Date(+NOW - 35 * DAY_MS), 'overdue-old-1');
    addReview(events, deck[9], 'good', new Date(+NOW - 35 * DAY_MS + 15 * 60_000), 'overdue-old-2');
    // c-8: overdue by fewer days (graduated Good 8 days ago)
    addReview(events, deck[8], 'good', new Date(+NOW - 8 * DAY_MS), 'overdue-recent-1');
    addReview(events, deck[8], 'good', new Date(+NOW - 8 * DAY_MS + 15 * 60_000), 'overdue-recent-2');
    // c-7: solid, not due (graduated Easy today)
    addReview(events, deck[7], 'easy', new Date(+NOW - 3_600_000), 'solid');

    const selected = selectBossCards(deck, events, NOW);
    expect(selected).toHaveLength(BOSS_MAX_CARDS);

    // Top 3 must be the leech, 2-lapse card, and repeat-Again learning card.
    expect(selected[0].card.id).toBe('c-13');
    expect(selected[0].reason).toBe('leech');
    expect(selected[0].isLeech).toBe(true);

    expect(selected[1].card.id).toBe('c-12');
    expect(selected[1].reason).toBe('struggling');
    expect(selected[1].lapses).toBe(2);

    expect(selected[2].card.id).toBe('c-11');
    expect(selected[2].reason).toBe('struggling');
    expect(selected[2].againCount).toBe(4);

    // Next: fragile/low-stability card c-10
    expect(selected[3].card.id).toBe('c-10');
    expect(selected[3].reason).toBe('struggling');

    // Next: due/overdue cards with more overdue first (c-9 before c-8)
    expect(selected[4].card.id).toBe('c-9');
    expect(selected[4].reason).toBe('due');
    expect(selected[5].card.id).toBe('c-8');
    expect(selected[5].reason).toBe('due');

    // Next: solid studied card c-7 before never-studied new cards
    expect(selected[6].card.id).toBe('c-7');
    expect(selected[6].reason).toBe('review');

    // Remaining 3 slots filled by new cards in deterministic queue order
    expect(selected.slice(7).map((s) => s.card.id)).toEqual(['c-0', 'c-1', 'c-2']);
    expect(selected.slice(7).every((s) => s.reason === 'new')).toBe(true);
  });

  it('works identically across arbitrary subject domains and converts Subject/Lecture cards cleanly', () => {
    const lecture: Lecture = {
      id: 'chord-progressions',
      title: 'Chord Progressions',
      cards: Array.from({ length: 6 }, (_, i) => ({
        id: `m-${i}`,
        front: `Interval ${i}`,
        back: `Quality ${i}`,
      })),
    };
    const subject: Subject = {
      id: 'music-theory',
      name: 'Music Theory',
      total: 6,
      lectures: [lecture],
    };

    const fromLecture = bossCardsFromLecture(subject.id, lecture);
    const fromSubject = bossCardsFromSubject(subject);
    expect(fromSubject).toEqual(fromLecture);

    const round = createBossRound({
      scopeId: 'music-theory/chord-progressions',
      cards: fromSubject,
      events: [],
      at: NOW,
      random: () => 0.25,
    });
    expect(round).not.toBeNull();
    expect(round?.initialCount).toBe(6);
    expect(round?.tier).toBe(1);
    expect(round?.practiceOnly).toBe(true);
    expect(round?.pawsAwarded).toBe(0);
  });
});

describe('Hybrid MCQ + reveal/swipe recall format', () => {
  it('turns clean short cards into MCQ using deck siblings and falls back to recall for tables, long, and multi-step backs', () => {
    expect(isMcqEligibleBack('Mitosis')).toBe(true);
    expect(isMcqEligibleBack('| Col A | Col B |\n| --- | --- |\n| 1 | 2 |')).toBe(false);
    expect(isMcqEligibleBack('<table><tr><td>A</td></tr></table>')).toBe(false);
    expect(isMcqEligibleBack('x'.repeat(BOSS_MCQ_MAX_BACK_CHARS + 1))).toBe(false);
    expect(isMcqEligibleBack('1. Step one\n2. Step two')).toBe(false);
    expect(isMcqEligibleBack('<ul><li>Alpha</li><li>Beta</li></ul>')).toBe(false);
    expect(isMcqEligibleBack('Line 1\nLine 2\nLine 3')).toBe(false);

    const deck: BossCard[] = [
      makeCard(0, { back: 'Short alpha', tags: ['group-a'] }),
      makeCard(1, { back: 'Short beta', tags: ['group-a'] }),
      makeCard(2, { back: 'Short gamma', tags: ['group-b'] }),
      makeCard(3, { back: 'Short delta', tags: ['group-b'] }),
      makeCard(4, { back: '| Term | Definition |\n| --- | --- |\n| X | Y |' }),
      makeCard(5, { back: '<table><tr><td>Row 1</td><td>Val 1</td></tr></table>' }),
      makeCard(6, { back: 'Step 1: Prepare sample.\nStep 2: Measure mass.\nStep 3: Record delta.' }),
      makeCard(7, { back: 'A very detailed paragraph explanation '.repeat(6) }),
    ];

    const round = createBossRound({
      scopeId: 'biology/cells',
      cards: deck,
      events: [],
      at: NOW,
      random: () => 0,
    })!;

    const byId = new Map(round.queue.map((step) => [step.card.id, step]));

    // Clean short cards -> 4-choice MCQ with no table/long options as distractors
    for (const id of ['c-0', 'c-1', 'c-2', 'c-3']) {
      const step = byId.get(id)!;
      expect(step.format).toBe('mcq');
      expect(step.question).not.toBeNull();
      expect(step.question!.options).toHaveLength(4);
      expect(step.question!.options[step.question!.correctIndex]).toBe(step.card.back);
      expect(step.question!.options.every((opt) => isMcqEligibleBack(opt))).toBe(true);
    }

    // Table, HTML table, multi-step, and long cards -> recall fallback
    for (const id of ['c-4', 'c-5', 'c-6', 'c-7']) {
      const step = byId.get(id)!;
      expect(step.format).toBe('recall');
      expect(step.question).toBeNull();
    }
  });

  it('falls back cleanly to recall when all cards have duplicate answers and avoids local-id collisions across lectures', () => {
    const sameAnswerDeck = Array.from({ length: 5 }, (_, i) => makeCard(i, { back: 'Yes' }));
    const recallRound = createBossRound({ scopeId: 's/l', cards: sameAnswerDeck, events: [], at: NOW })!;
    expect(recallRound.queue.every((s) => s.format === 'recall')).toBe(true);

    // Multi-lecture deck where two cards share local id '0-0' but have distinct stable cardIds
    const multiLecture: BossCard[] = [
      makeCard(0, { lessonId: 'l1', id: '0-0', cardId: 'subj/l1/0-0', back: 'Answer A' }),
      makeCard(1, { lessonId: 'l2', id: '0-0', cardId: 'subj/l2/0-0', back: 'Answer B' }),
      makeCard(2, { lessonId: 'l1', id: '0-1', cardId: 'subj/l1/0-1', back: 'Answer C' }),
      makeCard(3, { lessonId: 'l2', id: '0-1', cardId: 'subj/l2/0-1', back: 'Answer D' }),
      makeCard(4, { lessonId: 'l1', id: '0-2', cardId: 'subj/l1/0-2', back: 'Answer E' }),
    ];
    const multiRound = createBossRound({ scopeId: 'subj', cards: multiLecture, events: [], at: NOW, random: () => 0 })!;
    const first = multiRound.queue[0];
    expect(first.format).toBe('mcq');
    expect(first.question!.options).toContain('Answer B');
  });
});

describe('Boss HP, combo, re-queue once, zero self-damage, and win/loss reducer', () => {
  it('defeats the Boss cleanly on a perfect hybrid sweep with visual combo multipliers and zero paws', () => {
    const deck: BossCard[] = [
      makeCard(0, { back: 'Alpha' }),
      makeCard(1, { back: 'Beta' }),
      makeCard(2, { back: 'Gamma' }),
      makeCard(3, { back: 'Delta' }),
      makeCard(4, { back: '| A | B |\n| 1 | 2 |' }), // recall card
    ];
    let state = createBossRound({ scopeId: 'lang/vocab', cards: deck, events: [], at: NOW, random: () => 0.5 })!;
    expect(bossHpRatio(state)).toBe(1);

    // Reveal on MCQ is a no-op; answer-recall on MCQ is a no-op; invalid MCQ index is a no-op
    expect(revealBossCard(state)).toBe(state);
    expect(answerBossRecall(state, true)).toBe(state);
    expect(answerBossMcq(state, 99)).toBe(state);
    expect(answerBossMcq(state, -1)).toBe(state);

    // Answer the 4 MCQ cards correctly
    for (let i = 0; i < 4; i++) {
      const q = state.queue[0].question!;
      state = answerBossMcq(state, q.correctIndex);
      expect(state.lastOutcome).toMatchObject({ correct: true, damage: BOSS_HIT_DAMAGE, selfDamage: 0, requeued: false });
      expect(state.combo).toBe(i + 1);
    }
    expect(state.lastOutcome?.visualMultiplier).toBe(1.25); // combo 4
    expect(state.bossHp).toBe(BOSS_HIT_DAMAGE);
    expect(state.status).toBe('active');

    // Final card is recall: reveal then answer Knew it
    expect(state.queue[0].format).toBe('recall');
    expect(answerBossMcq(state, 0)).toBe(state);
    state = revealBossCard(state);
    expect(state.revealed).toBe(true);
    expect(revealBossCard(state)).toBe(state); // idempotent reveal

    state = answerBossRecall(state, true);
    expect(state.status).toBe('won');
    expect(state.bossHp).toBe(0);
    expect(bossHpRatio(state)).toBe(0);
    expect(state.correct).toBe(5);
    expect(state.misses).toBe(0);
    expect(state.accuracy).toBe(1);
    expect(state.combo).toBe(5);
    expect(state.bestCombo).toBe(5);
    expect(state.lastOutcome?.visualMultiplier).toBe(1.5);
    expect(state.pawsAwarded).toBe(0);
    expect(state.practiceOnly).toBe(true);

    // Further actions after completion are no-ops
    expect(stepBossRound(state, { type: 'reveal' })).toBe(state);
    expect(answerBossRecall(state, false)).toBe(state);
  });

  it('re-queues a missed card once with zero self-damage and wins when retried right at >= 75% accuracy', () => {
    const deck = makeDeck(5, 'history', 'roman-republic');
    const initial = createBossRound({ scopeId: 'history/roman-republic', cards: deck, events: [], at: NOW, random: () => 0 })!;
    const firstCardId = initial.queue[0].card.cardId;

    // Miss card 0 on first pass
    const q0 = initial.queue[0].question!;
    const afterMiss = answerBossMcq(initial, (q0.correctIndex + 1) % q0.options.length);
    expect(afterMiss.bossHp).toBe(initial.maxHp); // no boss damage
    expect(afterMiss.lastOutcome).toMatchObject({
      cardId: firstCardId,
      correct: false,
      damage: 0,
      selfDamage: 0,
      requeued: true,
    });
    expect(afterMiss.combo).toBe(0);
    expect(afterMiss.queue).toHaveLength(5);
    expect(afterMiss.queue.at(-1)).toMatchObject({ card: { cardId: firstCardId }, retried: true });
    expect(afterMiss.missedCardIds).toEqual([firstCardId]);

    // Answer the remaining 4 cards + the 1 re-queued retry correctly -> 5/6 = 83.3% >= 75% -> won!
    const finished = playToFinish(afterMiss, () => true);
    expect(finished.status).toBe('won');
    expect(finished.bossHp).toBe(0);
    expect(finished.correct).toBe(5);
    expect(finished.misses).toBe(1);
    expect(finished.accuracy).toBeCloseTo(5 / 6);
    expect(finished.clearedCardIds).toHaveLength(5);
  });

  it('never re-queues a card more than once and loses when a card fails twice or accuracy is under 75%', () => {
    const deck = makeDeck(5, 'literature', 'poetry');
    const initial = createBossRound({ scopeId: 'literature/poetry', cards: deck, events: [], at: NOW, random: () => 0 })!;
    const targetId = initial.queue[0].card.cardId;

    // Case A: miss card 0 twice (initial + retry), ace the rest -> 4/6 = 66.7%, Boss survives with 10 HP
    const failedTwice = playToFinish(initial, (_i, step) => step.card.cardId !== targetId);
    expect(failedTwice.status).toBe('lost');
    expect(failedTwice.bossHp).toBe(BOSS_HIT_DAMAGE);
    expect(failedTwice.misses).toBe(2);
    expect(failedTwice.attempts).toBe(6); // 5 initial + 1 retry (never a second retry)
    expect(failedTwice.lastOutcome?.requeued).toBe(false);

    // Case B: miss 2 cards on first pass, get both retries right -> 5/7 = 71.4% < 75% -> Boss survives with 1 HP
    const belowBar = playToFinish(initial, (stepIndex) => stepIndex >= 2);
    expect(belowBar.status).toBe('lost');
    expect(belowBar.correct).toBe(5);
    expect(belowBar.misses).toBe(2);
    expect(belowBar.accuracy).toBeCloseTo(5 / 7);
    expect(belowBar.bossHp).toBe(1); // invariant: bossHp === 0 iff status === 'won'
    expect(belowBar.pawsAwarded).toBe(0);
  });

  it('supports direct swipe-style answerBossRecall without requiring reveal first', () => {
    const deck = Array.from({ length: 5 }, (_, i) => makeCard(i, { back: `| col1 | col2 |\n| ${i} | v |` }));
    let state = createBossRound({ scopeId: 'law/torts', cards: deck, events: [], at: NOW })!;
    expect(state.queue.every((s) => s.format === 'recall')).toBe(true);
    while (state.status === 'active') {
      expect(state.revealed).toBe(false);
      state = answerBossRecall(state, true);
    }
    expect(state.status).toBe('won');
    expect(state.bossHp).toBe(0);
  });
});

describe('Strict FSRS non-corruption & zero-paw guarantee', () => {
  it('never writes a ReviewEvent, mutates FSRS replay state, or awards paws even when every card is due/overdue', () => {
    const deck = makeDeck(6, 'medicine', 'pharmacology');
    const rawEvents: ReviewEvent[] = [];
    for (let i = 0; i < deck.length; i++) {
      addReview(rawEvents, deck[i], 'good', new Date(+NOW - 10 * DAY_MS), `r1-${i}`);
      addReview(rawEvents, deck[i], 'good', new Date(+NOW - 10 * DAY_MS + 15 * 60_000), `r2-${i}`);
    }
    const frozenEvents = Object.freeze(rawEvents.map((e) => Object.freeze({ ...e })));
    const statesBefore = replay(frozenEvents);
    const pawsBefore = earnedPaws(frozenEvents, NOW, 'UTC');

    // Confirm every card in the deck is genuinely due/overdue right now.
    for (const card of deck) {
      expect(isDueState(statesBefore.get(card.cardId), NOW)).toBe(true);
    }

    const round = createBossRound({
      scopeId: 'medicine/pharmacology',
      cards: deck,
      events: frozenEvents,
      at: NOW,
      random: () => 0.1,
    })!;
    expect(round.queue.every((step) => step.reason === 'due')).toBe(true);

    // Play the full Boss Round with a mix of misses and hits until victory.
    const finished = playToFinish(round, (i) => i !== 1);
    expect(finished.status).toBe('won');
    expect(finished.practiceOnly).toBe(true);
    expect(finished.pawsAwarded).toBe(0);

    // Review log, FSRS replay state, and earned paws are completely untouched.
    expect(frozenEvents).toHaveLength(12);
    expect(replay(frozenEvents)).toEqual(statesBefore);
    expect(earnedPaws(frozenEvents, NOW, 'UTC')).toEqual(pawsBefore);
  });
});
