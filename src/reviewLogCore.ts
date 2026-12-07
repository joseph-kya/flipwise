import type { AnkiReview } from "./anki/progress";

export type Rating = 'again' | 'hard' | 'good' | 'easy';

export interface ReviewEvent {
  anki?: AnkiReview;
  source?: 'anki';
  retention?: number;
  fuzz?: boolean;
  /** Interval (in days) chosen by load balancing or Easy Days when this review graduated/rescheduled into Review. */
  scheduledDays?: number;
  demo?: boolean;
  id: string;          // unique
  cardId: string;
  subjectId: string;   // e.g. 'analysis-1'
  lessonId: string;
  rating: Rating;
  at: string;          // ISO timestamp
  durationMs: number;  // time spent on the card
  isNew: boolean;      // first time this card was ever reviewed ("card learned")
}

export const REVIEW_LOG_STORAGE_KEY = 'flipwise.reviewLog.v1';

const VALID_RATINGS: ReadonlySet<string> = new Set<Rating>([
  'again',
  'hard',
  'good',
  'easy',
]);

export function isReviewEvent(value: unknown): value is ReviewEvent {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    typeof e.cardId === 'string' &&
    typeof e.subjectId === 'string' &&
    typeof e.lessonId === 'string' &&
    typeof e.rating === 'string' &&
    VALID_RATINGS.has(e.rating) &&
    typeof e.at === 'string' &&
    typeof e.durationMs === 'number' &&
    Number.isFinite(e.durationMs) &&
    typeof e.isNew === 'boolean'
  );
}

/** Entries from before ids existed get a deterministic id instead of being dropped. */
export function withStableId(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const e = value as Record<string, unknown>;
  if (typeof e.id === 'string' && e.id) return value;
  return { ...e, id: `legacy:${String(e.cardId)}:${String(e.at)}:${String(e.rating)}` };
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadReviewLog(): ReviewEvent[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(REVIEW_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(withStableId).filter(isReviewEvent);
  } catch {
    return [];
  }
}

export function saveReviewLog(events: readonly ReviewEvent[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(REVIEW_LOG_STORAGE_KEY, JSON.stringify(events));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function appendReview(event: ReviewEvent): ReviewEvent[] {
  const next = [...loadReviewLog(), event];
  saveReviewLog(next);
  return next;
}
