import { State, type Card } from 'ts-fsrs';
import { reviewDueDay, scheduleEvent, studyDay } from '../scheduler';
import type { ReviewEvent } from '../reviewLog';
import type { ImportedCard } from './types';

const DAY_MS = 86_400_000;
export const dayNumber = (date: Date) => Date.parse(studyDay(date)) / DAY_MS;
export const collectionDay = (seconds: number, offset?: number) =>
  Number.isFinite(offset)
    ? Math.floor((seconds - offset! * 60) / 86400)
    : dayNumber(new Date(seconds * 1000));

export interface AnkiSchedule {
  type: number;
  queue: number;
  due: number;
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  left: number;
  data: string;
  administrativeReviews?: (AnkiReview & { id: number; ease: number; time: number })[];
}

export interface AnkiReview {
  ivl: number;
  lastIvl: number;
  factor: number;
  type: number;
}

export function dayBased(type: number, queue: number, due = 0) {
  return queue === 2 || queue === 3 || (queue < 0 && (type === 2 || (type !== 0 && due < 1_000_000_000)));
}

function interval(state: Card) {
  return state.state === State.Review
    ? state.scheduled_days
    : -Math.max(1, Math.round((+state.due - +state.last_review!) / 1000));
}

export function exportProgress(events: readonly ReviewEvent[]) {
  const states = new Map<string, Card>();
  const reviewedLocally = new Set<string>();
  const reviews = new Map<string, { event: ReviewEvent; row: AnkiReview }[]>();
  for (const event of [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const previous = states.get(event.cardId);
    const at = new Date(event.at);
    if (!Number.isFinite(+at)) continue;
    const next = scheduleEvent(previous, event, at);
    states.set(event.cardId, next);
    if (event.source !== 'anki') reviewedLocally.add(event.cardId);
    const entries = reviews.get(event.cardId) ?? [];
    const lastIvl = entries.length
      ? entries[entries.length - 1].row.ivl
      : previous ? interval(previous) : -60;
    entries.push({ event, row: event.anki ?? {
      ivl: interval(next),
      lastIvl,
      factor: Math.round(100 + (next.difficulty - 1) * 1000 / 9),
      type: previous?.state === State.Relearning ? 2 : previous?.state === State.Review ? 1 : 0,
    } });
    reviews.set(event.cardId, entries);
  }
  return {
    reviews,
    schedule(card: ImportedCard, id: string, position: number): AnkiSchedule {
      const raw = card.ankiSchedule;
      if (raw && !reviewedLocally.has(id)) {
        const queue = raw.queue >= 0 ? raw.queue : raw.type === 0 ? 0 : raw.type === 2 ? 2 : raw.due >= 1_000_000_000 ? 1 : 3;
        return { ...raw, queue };
      }
      const state = states.get(id);
      const type = state?.state ?? State.New;
      return {
        type,
        queue: type === State.Relearning ? 1 : type,
        due: !state ? card.queuePosition ?? position : type === State.Review
          ? Date.parse(reviewDueDay(state)) / DAY_MS : Math.floor(+state.due / 1000),
        ivl: state?.scheduled_days || raw?.ivl || 0,
        factor: raw?.factor ?? (type === State.New || type === State.Review ? 2500 : 0),
        reps: state?.reps ?? 0,
        lapses: state?.lapses ?? 0,
        left: type === State.Learning ? Math.max(1, 2 - state!.learning_steps)
          : type === State.Relearning ? 1 : 0,
        data: state ? JSON.stringify({ s: state.stability, d: state.difficulty }) : '',
      };
    },
  };
}
