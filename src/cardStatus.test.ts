import { expect, it } from 'vitest';
import { dueCount, catchupItems } from './catchup';
import { nextAvailableAt, queue, replay, sessionCounts, type QueueCard } from './scheduler';
import { review } from './sync/testkit';

it('excludes suspended and manually buried cards even during learn-ahead, then unburies at 04:00', () => {
  const before = new Date(2026, 11, 8, 3, 59);
  const after = new Date(2026, 11, 8, 4);
  const event = review('answer', 1, new Date(+before - 30_000).toISOString(), 'again');
  const buried: QueueCard = { ...event, queuePosition: 0, buriedUntil: '2026-12-08' };
  const suspended = { ...buried, cardId: 'suspended', suspended: true };
  const cards = [buried, suspended];
  const events = [event];
  expect(queue(cards, events, before)).toEqual([]);
  expect(sessionCounts([], cards, replay(events), before)).toMatchObject({ new: 0, learning: 0, review: 0 });
  expect(nextAvailableAt(cards, events, before)).toEqual(after);
  expect(dueCount(cards, events, before)).toBe(0);
  expect(catchupItems(cards, events, before, true)).toEqual([]);
  expect(queue(cards, events, after)).toEqual([buried]);
});
