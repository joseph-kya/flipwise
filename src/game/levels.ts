import { State, type Card } from 'ts-fsrs';
import { stableCardId } from '../anki/types';
import type { Lecture, Subject } from '../demoSubjects';
import { mastery } from '../mastery';
import type { ReviewEvent } from '../reviewLogCore';
import { replay } from '../scheduler';
import { earnedPaws } from './points';

/** Lifetime paws scale for Study Level: level = floor(sqrt(earnedTotal / 40)) + 1. */
export const STUDY_LEVEL_STEP_PAWS = 40;

/** Minimum FSRS stability (days) for a Review card with zero lapses and moderate difficulty to count as solid. */
export const SOLID_BASE_STABILITY_DAYS = 2;

/** FSRS difficulty threshold above which cards need additional stability to count as solid. */
export const HIGH_DIFFICULTY_THRESHOLD = 7;

/** Generic Deck Level 1–5 thresholds (subject-agnostic ratios). */
export const DECK_LEVEL_THRESHOLDS = {
  lv2Studied: 0.25,
  lv3Solid: 0.5,
  lv4Solid: 0.75,
  lv5Solid: 0.9,
} as const;

const GOOD_MASTERY_WEIGHT = 0.75;
const EPS = 1e-9;

export interface StudyLevel {
  level: number;
  earnedTotal: number;
  currentLevelPaws: number;
  nextLevelPaws: number;
  intoLevel: number;
  neededForNext: number;
  remaining: number;
  /** Fraction of progress toward the next level in [0, 1]. */
  progress: number;
}

export type DeckLevelTier = 0 | 1 | 2 | 3 | 4 | 5;

export interface DeckLevel {
  /** 0 = not started yet (no badge); 1–5 = Lv 1 to Lv 5. */
  level: DeckLevelTier;
  /** Neutral display label (`Lv 1`–`Lv 5`), or `null` when unstarted. */
  label: string | null;
  total: number;
  studied: number;
  solid: number;
  studiedRatio: number;
  solidRatio: number;
  masteryScore: number;
  /** Combined FSRS stability/difficulty/lapses + mastery() solid ratio in [0, 1]. */
  solidProgress: number;
  bossCleared: boolean;
  /** True when the deck meets the >=90% solid bar and only needs a Boss clear for Lv 5. */
  needsBossClear: boolean;
}

export interface DeckLevelOptions {
  /** Precomputed `replay(log)` map to avoid redundant FSRS replays when rendering lists. */
  states?: ReadonlyMap<string, Card>;
  /** Direct override for whether this deck/subject has a cleared Boss round. */
  bossCleared?: boolean;
  /** Set of cleared boss scope IDs (`subjectId/lessonId`, `subjectId`, or `subjectId/all`). */
  clearedBossScopes?: ReadonlySet<string>;
}

/** Lifetime paws required to reach `level` (Lv 1 starts at 0). */
export function pawsForStudyLevel(level: number): number {
  const n = Math.floor(level);
  if (!Number.isFinite(n) || n <= 1) return 0;
  return STUDY_LEVEL_STEP_PAWS * (n - 1) * (n - 1);
}

/** Derive player Study Level deterministically from lifetime earned paws. */
export function studyLevel(earnedTotal: number): StudyLevel {
  const paws = Number.isFinite(earnedTotal) && earnedTotal > 0 ? Math.floor(earnedTotal) : 0;
  let level = Math.floor(Math.sqrt(paws / STUDY_LEVEL_STEP_PAWS)) + 1;
  while (pawsForStudyLevel(level + 1) <= paws) level += 1;
  while (level > 1 && pawsForStudyLevel(level) > paws) level -= 1;

  const currentLevelPaws = pawsForStudyLevel(level);
  const nextLevelPaws = pawsForStudyLevel(level + 1);
  const intoLevel = paws - currentLevelPaws;
  const neededForNext = Math.max(1, nextLevelPaws - currentLevelPaws);
  const remaining = Math.max(0, nextLevelPaws - paws);
  const progress = Math.min(1, Math.max(0, intoLevel / neededForNext));

  return {
    level,
    earnedTotal: paws,
    currentLevelPaws,
    nextLevelPaws,
    intoLevel,
    neededForNext,
    remaining,
    progress,
  };
}

/** Derive Study Level directly from a review log (excludes demo, sample-deck, and Anki-imported reviews). */
export function studyLevelFromLog(
  log: readonly ReviewEvent[],
  now: Date | number,
  timeZone?: string,
): StudyLevel {
  return studyLevel(earnedPaws(log, now, timeZone).total);
}

/** Canonical scope identifier for a subject (`subjectId`) or lesson deck (`subjectId/lessonId`). */
export function deckScopeId(subjectId: string, lessonId?: string): string {
  return lessonId ? `${subjectId}/${lessonId}` : subjectId;
}

/**
 * Whether a card's FSRS state counts as solid:
 * must be graduated (`State.Review`) with stability high enough to clear its lapse and difficulty penalties.
 */
export function isSolidCard(card: Card | undefined): boolean {
  if (!card || card.state !== State.Review) return false;
  if (!Number.isFinite(card.stability) || card.stability <= 0) return false;
  const lapses = Number.isFinite(card.lapses) && card.lapses > 0 ? card.lapses : 0;
  const difficulty = Number.isFinite(card.difficulty) ? card.difficulty : 0;
  const lapsePenalty = lapses * 2;
  const difficultyPenalty = difficulty >= HIGH_DIFFICULTY_THRESHOLD
    ? (difficulty - HIGH_DIFFICULTY_THRESHOLD) * 1.5
    : 0;
  return card.stability >= SOLID_BASE_STABILITY_DAYS + lapsePenalty + difficultyPenalty;
}

function resolveDeckLevel(
  total: number,
  studied: number,
  solid: number,
  masteryScore: number,
  bossCleared: boolean,
): DeckLevel {
  if (total <= 0) {
    return {
      level: 0,
      label: null,
      total: 0,
      studied: 0,
      solid: 0,
      studiedRatio: 0,
      solidRatio: 0,
      masteryScore: 0,
      solidProgress: 0,
      bossCleared,
      needsBossClear: false,
    };
  }
  const studiedRatio = studied / total;
  const solidRatio = solid / total;
  // Normalise mastery() against Good (0.75) so honest Good ratings reach full solid credit without Easy spam.
  const masteryNorm = Math.min(1, Math.max(0, masteryScore / GOOD_MASTERY_WEIGHT));
  const solidProgress = Math.min(solidRatio, masteryNorm);
  const meetsLv5Solid = solidProgress + EPS >= DECK_LEVEL_THRESHOLDS.lv5Solid;

  let level: DeckLevelTier = 0;
  if (meetsLv5Solid && bossCleared) level = 5;
  else if (solidProgress + EPS >= DECK_LEVEL_THRESHOLDS.lv4Solid) level = 4;
  else if (solidProgress + EPS >= DECK_LEVEL_THRESHOLDS.lv3Solid) level = 3;
  else if (studiedRatio + EPS >= DECK_LEVEL_THRESHOLDS.lv2Studied) level = 2;
  else if (studied > 0) level = 1;

  return {
    level,
    label: level > 0 ? `Lv ${level}` : null,
    total,
    studied,
    solid,
    studiedRatio,
    solidRatio,
    masteryScore,
    solidProgress,
    bossCleared,
    needsBossClear: meetsLv5Solid && !bossCleared,
  };
}

/** Derive generic Deck Level 1–5 for a single lesson/deck from FSRS replay state, mastery(), and deck size. */
export function deckLevel(
  events: readonly ReviewEvent[],
  subjectId: string,
  lessonId: string,
  cardIds: readonly string[],
  options?: DeckLevelOptions,
): DeckLevel {
  const uniqueIds = [...new Set(cardIds)];
  const bossCleared = options?.bossCleared ?? Boolean(options?.clearedBossScopes?.has(deckScopeId(subjectId, lessonId)));
  if (uniqueIds.length === 0) return resolveDeckLevel(0, 0, 0, 0, bossCleared);

  const states = options?.states ?? replay(events);
  let studied = 0;
  let solid = 0;
  for (let i = 0; i < uniqueIds.length; i++) {
    const card = states.get(uniqueIds[i]);
    if (card && card.state !== State.New) studied += 1;
    if (isSolidCard(card)) solid += 1;
  }

  const { score: masteryScore } = mastery(events, subjectId, lessonId, uniqueIds);
  return resolveDeckLevel(uniqueIds.length, studied, solid, masteryScore, bossCleared);
}

/** Convenience wrapper to derive Deck Level 1–5 for a `Lecture`. */
export function lectureLevel(
  events: readonly ReviewEvent[],
  subjectId: string,
  lecture: Lecture,
  options?: DeckLevelOptions,
): DeckLevel {
  const cardIds = lecture.cards.map((c) => stableCardId(subjectId, lecture.id, c));
  return deckLevel(events, subjectId, lecture.id, cardIds, options);
}

/** Derive generic Deck Level 1–5 across every lecture in a `Subject`. */
export function subjectLevel(
  events: readonly ReviewEvent[],
  subject: Subject,
  options?: DeckLevelOptions,
): DeckLevel {
  const bossCleared =
    options?.bossCleared ??
    Boolean(
      options?.clearedBossScopes?.has(subject.id) ||
        options?.clearedBossScopes?.has(`${subject.id}/all`),
    );

  const states = options?.states ?? replay(events);
  const byLesson = new Map<string, ReviewEvent[]>();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.subjectId !== subject.id) continue;
    let list = byLesson.get(e.lessonId);
    if (!list) {
      list = [];
      byLesson.set(e.lessonId, list);
    }
    list.push(e);
  }

  const seenCards = new Set<string>();
  let studied = 0;
  let solid = 0;
  let weightedMastery = 0;
  let masteryWeight = 0;

  for (let i = 0; i < subject.lectures.length; i++) {
    const lecture = subject.lectures[i];
    const lessonCardIds: string[] = [];
    for (let j = 0; j < lecture.cards.length; j++) {
      const id = stableCardId(subject.id, lecture.id, lecture.cards[j]);
      if (seenCards.has(id)) continue;
      seenCards.add(id);
      lessonCardIds.push(id);
      const card = states.get(id);
      if (card && card.state !== State.New) studied += 1;
      if (isSolidCard(card)) solid += 1;
    }
    if (lessonCardIds.length > 0) {
      const lessonEvents = byLesson.get(lecture.id) ?? [];
      const { score } = mastery(lessonEvents, subject.id, lecture.id, lessonCardIds);
      weightedMastery += score * lessonCardIds.length;
      masteryWeight += lessonCardIds.length;
    }
  }

  const total = seenCards.size;
  const masteryScore = masteryWeight > 0 ? weightedMastery / masteryWeight : 0;
  return resolveDeckLevel(total, studied, solid, masteryScore, bossCleared);
}
