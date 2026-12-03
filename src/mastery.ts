import type { ReviewEvent } from './reviewLog';
export function mastery(events: readonly ReviewEvent[], subjectId: string, lessonId: string, cardIds: readonly string[]) {
  if (cardIds.length === 0 || events.length === 0) return { score: 0, label: 'Not started' };
  const idSet = new Set(cardIds);
  const latest = new Map<string, ReviewEvent>();
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event.subjectId === subjectId && event.lessonId === lessonId && idSet.has(event.cardId)) {
      const previous = latest.get(event.cardId);
      if (!previous || event.at >= previous.at) latest.set(event.cardId, event);
    }
  }
  let total = 0;
  for (const e of latest.values()) total += e.rating === 'easy' ? 1 : e.rating === 'good' ? .75 : 0;
  const score = total / cardIds.length;
  return { score, label: !latest.size ? 'Not started' : score >= .9 ? 'Aced' : score >= .6 ? 'Solid' : 'Shaky' };
}
