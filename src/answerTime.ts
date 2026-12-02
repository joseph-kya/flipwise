import type { ReviewEvent } from './reviewLog';

/** The user's typical seconds per answer: median of recent real answers, else 8 s. */
export function secondsPerAnswer(events: readonly ReviewEvent[]): number {
  const recent = events
    .filter((e) => !e.demo && e.durationMs > 0)
    .slice(-500)
    .map((e) => e.durationMs / 1000)
    .sort((a, b) => a - b);
  if (recent.length < 20) return 8;
  return Math.min(60, Math.max(2, recent[Math.floor(recent.length / 2)]));
}
