/**
 * Pure, practice-only Boss Round engine for Game mode › Puppy.
 *
 * Hard contracts:
 * - Strictly PRACTICE ONLY: never emits a ReviewEvent, never mutates FSRS state, even on due cards.
 * - Zero paws: awards 0 paws; clears unlock cosmetics/trophies only via the Puppy ledger.
 * - Subject- and major-agnostic: card selection and Boss tier derive solely from generic deck
 *   and FSRS data (lapses/leeches, repeat failures, difficulty/stability, due/overdue, deck size).
 */
import { State, type Card } from 'ts-fsrs';
import { stableCardId } from '../anki/types';
import type { CardStatus } from '../cardStatus';
import type { DemoCard, Lecture, Subject } from '../demoSubjects';
import {
  gradeQuestion, isTableLike, makeQuestion, normalizeAnswer, type LocalQuestion,
} from '../quiz/local';
import type { ReviewEvent } from '../reviewLogCore';
import {
  isDueState, isLeech, isStudyEligible, replay, retrievability, studyDay,
} from '../scheduler';

export const BOSS_MIN_CARDS = 5;
export const BOSS_MAX_CARDS = 10;
export const BOSS_HIT_DAMAGE = 10;
export const BOSS_WIN_ACCURACY = 0.75;
export const BOSS_MCQ_MAX_BACK_CHARS = 140;

const RECENT_FAILURE_WINDOW_MS = 30 * 86_400_000;
const HIGH_DIFFICULTY_THRESHOLD = 7;
/** Matches FSRS-6 initial stability boundaries: Again (~0.2d) & Hard (~1.3d) are fragile; Good (~2.3d+) is healthy. */
const LOW_STABILITY_DAYS = 2;
const EPS = 1e-9;

export interface BossCard extends CardStatus {
  /** Stable FSRS review-log card ID (matches `ReviewEvent.cardId`). */
  cardId: string;
  /** Optional local card ID; `cardId` is always used as canonical identity. */
  id?: string;
  subjectId: string;
  lessonId: string;
  front: string;
  back: string;
  queuePosition?: number;
  tags?: readonly string[];
  ankiSchedule?: { queue: number };
}

export type BossCardReason = 'leech' | 'struggling' | 'due' | 'review' | 'new';
export type BossStepFormat = 'mcq' | 'recall';
export type BossRoundStatus = 'active' | 'won' | 'lost';
export type BossTier = 1 | 2 | 3;

export interface BossSelectionItem {
  card: BossCard;
  reason: BossCardReason;
  lapses: number;
  againCount: number;
  recentAgainCount: number;
  difficulty: number;
  stability: number;
  isDue: boolean;
  isLeech: boolean;
}

export interface BossStep {
  /** Unique step key within this round (differs between first pass and retry). */
  stepId: string;
  card: BossCard;
  reason: BossCardReason;
  format: BossStepFormat;
  /** Non-null when `format === 'mcq'`; null when falling back to reveal/swipe recall. */
  question: LocalQuestion | null;
  /** False on initial pass; true when re-queued once after a miss. */
  retried: boolean;
}

export interface BossLastOutcome {
  stepId: string;
  cardId: string;
  format: BossStepFormat;
  correct: boolean;
  /** Boss HP chipped by this answer (0 on miss). */
  damage: number;
  /** Always 0: Boss rounds never inflict self-damage. */
  selfDamage: 0;
  /** True when a missed first-pass card was re-queued once at the end of the round. */
  requeued: boolean;
  /** Visual-only hit callout multiplier derived from in-round combo (never adds paws). */
  visualMultiplier: number;
  selectedIndex?: number;
}

export interface BossRoundState {
  scopeId: string;
  status: BossRoundStatus;
  /** Neutral difficulty tier (1–3) derived solely from deck size and lapse/struggle pressure. */
  tier: BossTier;
  /** Number of unique cards selected for this round (5–10). */
  initialCount: number;
  /** Remaining Boss HP (0..maxHp). Reaches 0 iff `status === 'won'`. */
  bossHp: number;
  /** Starting Boss HP (`initialCount * BOSS_HIT_DAMAGE`). */
  maxHp: number;
  /** Remaining cards; `queue[0]` is active while `status === 'active'`. */
  queue: readonly BossStep[];
  /** True after the learner reveals a recall card's back (resets on advance). */
  revealed: boolean;
  correct: number;
  misses: number;
  attempts: number;
  /** Overall accuracy in [0, 1]. */
  accuracy: number;
  /** Current consecutive correct hits inside this round (resets on miss). */
  combo: number;
  bestCombo: number;
  /** Unique card IDs answered correctly. */
  clearedCardIds: readonly string[];
  /** Unique card IDs missed at least once. */
  missedCardIds: readonly string[];
  lastOutcome: BossLastOutcome | null;
  /** Practice-only invariant markers. */
  readonly practiceOnly: true;
  readonly pawsAwarded: 0;
}

export type BossAction =
  | { type: 'reveal' }
  | { type: 'answer-mcq'; selectedIndex: number }
  | { type: 'answer-recall'; knew: boolean };

export interface SelectBossCardsOptions {
  /** Precomputed `replay(events)` map to avoid redundant FSRS replays. */
  states?: ReadonlyMap<string, Card>;
}

export interface CreateBossRoundOptions extends SelectBossCardsOptions {
  scopeId: string;
  cards: readonly BossCard[];
  events: readonly ReviewEvent[];
  at?: Date;
  /** Optional deterministic RNG for MCQ option placement. */
  random?: () => number;
}

function cardTags(card: DemoCard): readonly string[] | undefined {
  if ('tags' in card && Array.isArray((card as { tags?: unknown }).tags)) {
    return (card as { tags: readonly string[] }).tags.filter((tag): tag is string => typeof tag === 'string');
  }
  return undefined;
}

function cardAnkiSchedule(card: DemoCard): { queue: number } | undefined {
  if ('ankiSchedule' in card && card.ankiSchedule && typeof (card.ankiSchedule as { queue?: unknown }).queue === 'number') {
    return card.ankiSchedule as { queue: number };
  }
  return undefined;
}

/** Map a `Lecture`'s cards into generic `BossCard` inputs using canonical stable IDs. */
export function bossCardsFromLecture(subjectId: string, lecture: Lecture): BossCard[] {
  return lecture.cards.map((card, index) => ({
    cardId: stableCardId(subjectId, lecture.id, card),
    id: card.id,
    subjectId,
    lessonId: lecture.id,
    front: card.front,
    back: card.back,
    queuePosition: card.queuePosition ?? index,
    suspended: card.suspended,
    flag: card.flag,
    buriedUntil: card.buriedUntil,
    tags: cardTags(card),
    ankiSchedule: cardAnkiSchedule(card),
  }));
}

/** Map every lecture in a `Subject` into generic `BossCard` inputs. */
export function bossCardsFromSubject(subject: Subject): BossCard[] {
  const out: BossCard[] = [];
  for (const lecture of subject.lectures) {
    out.push(...bossCardsFromLecture(subject.id, lecture));
  }
  return out;
}

/** Scale Boss Round length to deck size: 0 when <5 eligible cards, else clamp(eligible, 5, 10). */
export function bossRoundSize(eligibleCount: number): number {
  const count = Math.floor(eligibleCount);
  if (!Number.isFinite(count) || count < BOSS_MIN_CARDS) return 0;
  return Math.min(BOSS_MAX_CARDS, Math.max(BOSS_MIN_CARDS, count));
}

function eligibleUniqueCards(cards: readonly BossCard[], today: string): BossCard[] {
  const seen = new Set<string>();
  const out: BossCard[] = [];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (!card.cardId || seen.has(card.cardId)) continue;
    seen.add(card.cardId);
    if (!isStudyEligible(card, today)) continue;
    out.push(card);
  }
  return out;
}

/** Whether a deck/scope has enough eligible (non-suspended, non-buried) cards for a Boss Round. */
export function canStartBossRound(cards: readonly BossCard[], at: Date = new Date()): boolean {
  return bossRoundSize(eligibleUniqueCards(cards, studyDay(at)).length) >= BOSS_MIN_CARDS;
}

/**
 * Clean, short, non-table, non-multi-step backs are eligible for 4-choice MCQ hits.
 * Long, multi-step, or table-formatted answers fall back to tap-to-reveal / swipe recall.
 */
export function isMcqEligibleBack(back: string): boolean {
  const normalized = normalizeAnswer(back);
  if (!normalized || isTableLike(back)) return false;
  if (normalized.length > BOSS_MCQ_MAX_BACK_CHARS) return false;
  if (/<(?:ul|ol|li)\b/i.test(back)) return false;
  const lines = back
    .split(/\r?\n|<br\s*\/?>/i)
    .map((line) => line.replace(/<[^>]*>/g, ' ').trim())
    .filter(Boolean);
  if (lines.length >= 3) return false;
  if (lines.length >= 2 && lines.some((line) => /^(?:[-*•]|\d+[.)])\s+/.test(line))) return false;
  return true;
}

interface RankedCandidate {
  item: BossSelectionItem;
  rankTier: 0 | 1 | 2 | 3 | 4;
  dueAtMs: number;
  retrievability: number;
  queuePosition: number;
  orderIndex: number;
}

function compareCandidates(a: RankedCandidate, b: RankedCandidate): number {
  if (a.rankTier !== b.rankTier) return a.rankTier - b.rankTier;
  if (a.rankTier === 0) {
    // Leech / repeat-failure tier: true leeches first, then lapses, recent Again, total Again, due, difficulty, stability.
    return (
      Number(b.item.isLeech) - Number(a.item.isLeech) ||
      b.item.lapses - a.item.lapses ||
      b.item.recentAgainCount - a.item.recentAgainCount ||
      b.item.againCount - a.item.againCount ||
      Number(b.item.isDue) - Number(a.item.isDue) ||
      b.item.difficulty - a.item.difficulty ||
      a.item.stability - b.item.stability ||
      a.queuePosition - b.queuePosition ||
      a.item.card.cardId.localeCompare(b.item.card.cardId)
    );
  }
  if (a.rankTier === 1) {
    // High-difficulty / low-stability tier: due first, then higher difficulty, lower stability, more overdue.
    return (
      Number(b.item.isDue) - Number(a.item.isDue) ||
      b.item.difficulty - a.item.difficulty ||
      a.item.stability - b.item.stability ||
      a.dueAtMs - b.dueAtMs ||
      a.queuePosition - b.queuePosition ||
      a.item.card.cardId.localeCompare(b.item.card.cardId)
    );
  }
  if (a.rankTier === 2) {
    // Due / overdue tier: most overdue first, then lowest retrievability, higher difficulty, lower stability.
    return (
      a.dueAtMs - b.dueAtMs ||
      a.retrievability - b.retrievability ||
      b.item.difficulty - a.item.difficulty ||
      a.item.stability - b.item.stability ||
      a.queuePosition - b.queuePosition ||
      a.item.card.cardId.localeCompare(b.item.card.cardId)
    );
  }
  if (a.rankTier === 3) {
    // Remaining studied cards: weaker stability and higher difficulty first.
    return (
      a.item.stability - b.item.stability ||
      b.item.difficulty - a.item.difficulty ||
      a.queuePosition - b.queuePosition ||
      a.item.card.cardId.localeCompare(b.item.card.cardId)
    );
  }
  // Never-studied cards: natural deck queue order.
  return (
    a.queuePosition - b.queuePosition ||
    a.orderIndex - b.orderIndex ||
    a.item.card.cardId.localeCompare(b.item.card.cardId)
  );
}

/**
 * Select 5–10 cards for a Boss Round using only generic FSRS and deck signals:
 * 1) leeches, lapses, and repeat-failure cards,
 * 2) high-difficulty / low-stability studied cards,
 * 3) currently due / most-overdue cards,
 * 4) remaining eligible studied and new cards.
 *
 * Returns `[]` if fewer than 5 eligible cards exist. Never writes reviews.
 */
export function selectBossCards(
  cards: readonly BossCard[],
  events: readonly ReviewEvent[],
  at: Date = new Date(),
  options?: SelectBossCardsOptions,
): BossSelectionItem[] {
  const today = studyDay(at);
  const eligible = eligibleUniqueCards(cards, today);
  const target = bossRoundSize(eligible.length);
  if (target === 0) return [];

  const states = options?.states ?? replay(events);
  const eligibleIds = new Set(eligible.map((c) => c.cardId));
  const atMs = +at;
  const recentCutoff = atMs - RECENT_FAILURE_WINDOW_MS;

  const againTotals = new Map<string, number>();
  const recentAgainTotals = new Map<string, number>();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.rating !== 'again' || !eligibleIds.has(e.cardId)) continue;
    const ms = Date.parse(e.at);
    if (!Number.isFinite(ms)) continue;
    againTotals.set(e.cardId, (againTotals.get(e.cardId) ?? 0) + 1);
    if (ms >= recentCutoff && ms <= atMs) {
      recentAgainTotals.set(e.cardId, (recentAgainTotals.get(e.cardId) ?? 0) + 1);
    }
  }

  const ranked: RankedCandidate[] = eligible.map((card, orderIndex) => {
    const fsrs = states.get(card.cardId);
    const studied = Boolean(fsrs && fsrs.state !== State.New);
    const leech = Boolean(fsrs && isLeech(fsrs));
    const lapses = fsrs && Number.isFinite(fsrs.lapses) ? fsrs.lapses : 0;
    const againCount = againTotals.get(card.cardId) ?? 0;
    const recentAgainCount = recentAgainTotals.get(card.cardId) ?? 0;
    const difficulty = studied && Number.isFinite(fsrs!.difficulty) ? fsrs!.difficulty : 0;
    const stability = studied && Number.isFinite(fsrs!.stability) ? fsrs!.stability : Infinity;
    const isDue = isDueState(fsrs, at, today);
    const dueAtMs = fsrs ? +fsrs.due : Infinity;
    const retr = studied ? retrievability(fsrs!, at) : 1;
    const relearning = fsrs?.state === State.Relearning;

    let rankTier: 0 | 1 | 2 | 3 | 4;
    let reason: BossCardReason;
    if (leech || lapses >= 1 || recentAgainCount >= 2 || againCount >= 3 || relearning) {
      rankTier = 0;
      reason = leech ? 'leech' : 'struggling';
    } else if (studied && (difficulty >= HIGH_DIFFICULTY_THRESHOLD || stability < LOW_STABILITY_DAYS)) {
      rankTier = 1;
      reason = 'struggling';
    } else if (isDue) {
      rankTier = 2;
      reason = 'due';
    } else if (studied) {
      rankTier = 3;
      reason = 'review';
    } else {
      rankTier = 4;
      reason = 'new';
    }

    return {
      item: {
        card,
        reason,
        lapses,
        againCount,
        recentAgainCount,
        difficulty,
        stability,
        isDue,
        isLeech: leech,
      },
      rankTier,
      dueAtMs,
      retrievability: retr,
      queuePosition: card.queuePosition ?? orderIndex,
      orderIndex,
    };
  });

  ranked.sort(compareCandidates);
  return ranked.slice(0, target).map((entry) => entry.item);
}

function computeBossTier(selected: readonly BossSelectionItem[], eligibleCount: number): BossTier {
  const hasLeech = selected.some((entry) => entry.isLeech);
  const struggling = selected.filter((entry) => entry.reason === 'leech' || entry.reason === 'struggling').length;
  const pressure = selected.length > 0 ? struggling / selected.length : 0;
  if (hasLeech || pressure >= 0.6 || (selected.length >= BOSS_MAX_CARDS && pressure >= 0.4)) return 3;
  if (selected.length >= 7 || struggling >= 2 || eligibleCount >= 20) return 2;
  return 1;
}

function toQuizCard(card: BossCard): DemoCard & { tags?: readonly string[] } {
  return {
    ...card,
    // Always use canonical `cardId` so multi-lecture subjects never collide on local IDs.
    id: card.cardId,
    tags: card.tags,
  };
}

function visualMultiplierForCombo(combo: number): number {
  if (combo >= 10) return 2;
  if (combo >= 5) return 1.5;
  if (combo >= 3) return 1.25;
  return 1;
}

/**
 * Create a new practice-only Boss Round for a deck/subject scope.
 * Returns `null` when fewer than 5 eligible cards exist.
 */
export function createBossRound(options: CreateBossRoundOptions): BossRoundState | null {
  const at = options.at ?? new Date();
  const today = studyDay(at);
  const eligible = eligibleUniqueCards(options.cards, today);
  const selected = selectBossCards(eligible, options.events, at, { states: options.states });
  if (selected.length === 0) return null;

  const random = options.random ?? Math.random;
  const mcqSiblings = eligible.filter((card) => isMcqEligibleBack(card.back)).map(toQuizCard);

  const queue: BossStep[] = selected.map((entry) => {
    const question = isMcqEligibleBack(entry.card.back)
      ? makeQuestion(toQuizCard(entry.card), mcqSiblings, random)
      : null;
    return {
      stepId: `${entry.card.cardId}#0`,
      card: entry.card,
      reason: entry.reason,
      format: question ? 'mcq' : 'recall',
      question,
      retried: false,
    };
  });

  const maxHp = queue.length * BOSS_HIT_DAMAGE;
  return {
    scopeId: options.scopeId.trim(),
    status: 'active',
    tier: computeBossTier(selected, eligible.length),
    initialCount: queue.length,
    bossHp: maxHp,
    maxHp,
    queue,
    revealed: false,
    correct: 0,
    misses: 0,
    attempts: 0,
    accuracy: 0,
    combo: 0,
    bestCombo: 0,
    clearedCardIds: [],
    missedCardIds: [],
    lastOutcome: null,
    practiceOnly: true,
    pawsAwarded: 0,
  };
}

/** Normalized Boss HP in [0, 1] for `scaleX` HP bar rendering. */
export function bossHpRatio(state: BossRoundState): number {
  if (state.maxHp <= 0) return 0;
  return Math.min(1, Math.max(0, state.bossHp / state.maxHp));
}

function resolveAnswer(
  state: BossRoundState,
  current: BossStep,
  correct: boolean,
  selectedIndex?: number,
): BossRoundState {
  const rest = state.queue.slice(1);
  const attempts = state.attempts + 1;
  const correctCount = state.correct + (correct ? 1 : 0);
  const misses = state.misses + (correct ? 0 : 1);
  const accuracy = correctCount / attempts;
  const combo = correct ? state.combo + 1 : 0;
  const bestCombo = Math.max(state.bestCombo, combo);
  const visualMultiplier = visualMultiplierForCombo(combo);

  if (correct) {
    const nextQueue = rest;
    const rawHp = Math.max(0, state.bossHp - BOSS_HIT_DAMAGE);
    const finished = nextQueue.length === 0;
    const won = finished && rawHp === 0 && accuracy + EPS >= BOSS_WIN_ACCURACY;
    // Keep invariant `status === 'won' <=> bossHp === 0`: below 75% accuracy the Boss hangs on at 1 HP.
    const bossHp = finished && !won && rawHp === 0 ? 1 : rawHp;
    const damage = state.bossHp - bossHp;
    const status: BossRoundStatus = finished ? (won ? 'won' : 'lost') : 'active';
    const clearedCardIds = state.clearedCardIds.includes(current.card.cardId)
      ? state.clearedCardIds
      : [...state.clearedCardIds, current.card.cardId];

    return {
      ...state,
      status,
      bossHp,
      queue: nextQueue,
      revealed: false,
      correct: correctCount,
      misses,
      attempts,
      accuracy,
      combo,
      bestCombo,
      clearedCardIds,
      lastOutcome: {
        stepId: current.stepId,
        cardId: current.card.cardId,
        format: current.format,
        correct: true,
        damage,
        selfDamage: 0,
        requeued: false,
        visualMultiplier,
        ...(selectedIndex !== undefined ? { selectedIndex } : {}),
      },
      practiceOnly: true,
      pawsAwarded: 0,
    };
  }

  // Miss: zero self-damage, zero boss damage, re-queue once at the end of the round.
  const requeued = !current.retried;
  const nextQueue = requeued
    ? [...rest, { ...current, stepId: `${current.card.cardId}#retry`, retried: true }]
    : rest;
  const status: BossRoundStatus = nextQueue.length === 0 ? 'lost' : 'active';
  const missedCardIds = state.missedCardIds.includes(current.card.cardId)
    ? state.missedCardIds
    : [...state.missedCardIds, current.card.cardId];

  return {
    ...state,
    status,
    queue: nextQueue,
    revealed: false,
    correct: correctCount,
    misses,
    attempts,
    accuracy,
    combo: 0,
    bestCombo,
    missedCardIds,
    lastOutcome: {
      stepId: current.stepId,
      cardId: current.card.cardId,
      format: current.format,
      correct: false,
      damage: 0,
      selfDamage: 0,
      requeued,
      visualMultiplier: 1,
      ...(selectedIndex !== undefined ? { selectedIndex } : {}),
    },
    practiceOnly: true,
    pawsAwarded: 0,
  };
}

/** Pure step reducer for hybrid MCQ + reveal/swipe recall Boss Rounds. */
export function stepBossRound(state: BossRoundState, action: BossAction): BossRoundState {
  if (state.status !== 'active' || state.queue.length === 0) return state;
  const current = state.queue[0];

  if (action.type === 'reveal') {
    if (current.format !== 'recall' || state.revealed) return state;
    return { ...state, revealed: true };
  }

  if (action.type === 'answer-mcq') {
    if (current.format !== 'mcq' || !current.question) return state;
    const { selectedIndex } = action;
    if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= current.question.options.length) {
      return state;
    }
    const correct = gradeQuestion(current.question, selectedIndex);
    return resolveAnswer(state, current, correct, selectedIndex);
  }

  if (action.type === 'answer-recall') {
    if (current.format !== 'recall') return state;
    return resolveAnswer(state, current, Boolean(action.knew));
  }

  return state;
}

export const revealBossCard = (state: BossRoundState): BossRoundState =>
  stepBossRound(state, { type: 'reveal' });

export const answerBossMcq = (state: BossRoundState, selectedIndex: number): BossRoundState =>
  stepBossRound(state, { type: 'answer-mcq', selectedIndex });

export const answerBossRecall = (state: BossRoundState, knew: boolean): BossRoundState =>
  stepBossRound(state, { type: 'answer-recall', knew });
