import type { ReviewEvent } from '../reviewLog';

/** Prefixes of built-in demo card IDs (`${subjectId}/${lessonId}/${cardId}`). Reviews of these are never uploaded. */
const DEMO_CARD_PREFIXES = ['analysis-1/', 'robotics/', 'physics-1/', 'programming-1/'] as const;

export function isSyncableReview(e: ReviewEvent): boolean {
  if (e.demo) return false;
  for (const prefix of DEMO_CARD_PREFIXES) {
    if (e.cardId.startsWith(prefix)) return false;
  }
  return true;
}
