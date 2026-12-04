import type { ReviewEvent } from './reviewLog';
/** `right` counts Good/Easy; accuracy is the pass rate (Hard is a pass, as in True Retention). */
export function sessionStats(events: ReviewEvent[], total: number) {
  const right = events.filter(e => e.rating === 'good' || e.rating === 'easy').length;
  const again = events.filter(e => e.rating === 'again').length;
  return { done: events.length, remaining: Math.max(0,total-events.length), right, again, hard: events.filter(e=>e.rating==='hard').length, accuracy: events.length ? Math.round((events.length-again)/events.length*100) : 0, durationMs: events.reduce((sum,e)=>sum+e.durationMs,0) };
}
