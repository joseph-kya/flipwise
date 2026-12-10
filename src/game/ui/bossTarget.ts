/**
 * Lightweight helpers for Boss Round entry points on GameHome and deck screens.
 * Kept separate from `BossRoundPage.tsx` so the Boss screen stays lazy-loaded.
 */
import type { Card } from 'ts-fsrs';
import { stableCardId } from '../../anki/types';
import type { Lecture, Subject } from '../../demoSubjects';
import { isDueState, isLeech, isStudyEligible, studyDay } from '../../scheduler';
import { bossScopeId } from '../catalog';

const MIN_ELIGIBLE_CARDS = 5;

export interface BossRecommendation {
  subjectId: string;
  lessonId: string;
  scopeId: string;
  title: string;
  href: string;
  cleared: boolean;
  eligibleCount: number;
}

/** Build the canonical Boss Round route hash for a subject or specific lecture. */
export function bossHref(subjectId: string, lessonId = 'all'): string {
  return `#/game/boss/${encodeURIComponent(subjectId)}/${encodeURIComponent(lessonId)}`;
}

/** Count unique, study-eligible (non-suspended, non-buried) cards in a single lecture. */
export function countEligibleLectureCards(
  subjectId: string,
  lecture: Lecture,
  at: Date = new Date(),
): number {
  const today = studyDay(at);
  const seen = new Set<string>();
  for (let i = 0; i < lecture.cards.length; i++) {
    const card = lecture.cards[i];
    if (!isStudyEligible(card, today)) continue;
    seen.add(stableCardId(subjectId, lecture.id, card));
  }
  return seen.size;
}

/** Count unique, study-eligible cards across every lecture in a subject. */
export function countEligibleSubjectCards(subject: Subject, at: Date = new Date()): number {
  const today = studyDay(at);
  const seen = new Set<string>();
  for (let li = 0; li < subject.lectures.length; li++) {
    const lecture = subject.lectures[li];
    for (let ci = 0; ci < lecture.cards.length; ci++) {
      const card = lecture.cards[ci];
      if (!isStudyEligible(card, today)) continue;
      seen.add(stableCardId(subject.id, lecture.id, card));
    }
  }
  return seen.size;
}

export function canLaunchSubjectBoss(subject: Subject, at: Date = new Date()): boolean {
  return countEligibleSubjectCards(subject, at) >= MIN_ELIGIBLE_CARDS;
}

export function canLaunchLectureBoss(
  subjectId: string,
  lecture: Lecture,
  at: Date = new Date(),
): boolean {
  return countEligibleLectureCards(subjectId, lecture, at) >= MIN_ELIGIBLE_CARDS;
}

/**
 * Pick one subject to recommend for a one-tap Boss Round chip on GameHome.
 * Prioritises uncleared decks with the most struggling/due pressure, falling back
 * to a cleared deck for a rematch. Returns null if no deck has ≥ 5 eligible cards.
 */
export function recommendBossTarget(
  subjects: readonly Subject[],
  states: ReadonlyMap<string, Card>,
  clearedScopes: ReadonlySet<string>,
  at: Date = new Date(),
): BossRecommendation | null {
  const today = studyDay(at);
  let best: (BossRecommendation & { pressure: number }) | null = null;

  for (let si = 0; si < subjects.length; si++) {
    const subject = subjects[si];
    const seen = new Set<string>();
    let pressure = 0;

    for (let li = 0; li < subject.lectures.length; li++) {
      const lecture = subject.lectures[li];
      for (let ci = 0; ci < lecture.cards.length; ci++) {
        const card = lecture.cards[ci];
        if (!isStudyEligible(card, today)) continue;
        const id = stableCardId(subject.id, lecture.id, card);
        if (seen.has(id)) continue;
        seen.add(id);
        const st = states.get(id);
        if (st) {
          if (isLeech(st)) pressure += 4;
          else if (st.lapses >= 1) pressure += 2;
          else if (isDueState(st, at, today)) pressure += 1;
        }
      }
    }

    if (seen.size < MIN_ELIGIBLE_CARDS) continue;
    const scopeId = bossScopeId(subject.id);
    const cleared = clearedScopes.has(scopeId);
    const candidate = {
      subjectId: subject.id,
      lessonId: 'all',
      scopeId,
      title: subject.name,
      href: bossHref(subject.id, 'all'),
      cleared,
      eligibleCount: seen.size,
      pressure,
    };

    if (
      !best ||
      (best.cleared && !candidate.cleared) ||
      (best.cleared === candidate.cleared &&
        (candidate.pressure > best.pressure ||
          (candidate.pressure === best.pressure && candidate.eligibleCount > best.eligibleCount)))
    ) {
      best = candidate;
    }
  }

  if (!best) return null;
  const { pressure: _pressure, ...recommendation } = best;
  return recommendation;
}
