// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewEvent } from '../reviewLogCore';
import { gameRepository } from './persistence';
import { GameActionError, useGame, type GameApi } from './store';

it('updates the live balance after undo and shares game actions across hook instances', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-02-20T12:00:00Z'));
  const root = createRoot(document.createElement('div'));
  const log: ReviewEvent[] = Array.from({ length: 5 }, (_, i) => ({
    id: `rating-${i}`, cardId: `card-${i}`, subjectId: 'math', lessonId: 'algebra', rating: 'good',
    at: '2026-02-20T10:00:00Z', durationMs: 2000, isNew: true,
  }));
  const api: GameApi[] = [];
  function View({ reviews, index }: { reviews: ReviewEvent[]; index: number }) {
    api[index] = useGame(reviews, 'UTC');
    return null;
  }
  const render = (reviews: ReviewEvent[]) => act(() => root.render(createElement('main', null,
    createElement(View, { reviews, index: 0 }), createElement(View, { reviews, index: 1 }),
  )));

  try {
    render(log);
    expect(api[0]).toMatchObject({ balance: 20, today: 20, condition: null });
    act(() => { api[0].actions.adopt('golden'); });
    expect(api[1].state.puppy?.name).toBe('Honey');
    act(() => { api[1].actions.buy('kibble'); });
    expect(api[0]).toMatchObject({ balance: 0, state: { inventory: { kibble: 1 } } });
    render(log.slice(0, -1));
    expect(api[0]).toMatchObject({ balance: -4, today: 16 });
    expect(() => api[0].actions.buy('treat')).toThrow(GameActionError);
    expect(api[0].state.inventory.kibble).toBe(1);
    act(() => { vi.advanceTimersByTime(2 * 86_400_000); });
    expect(api[1].condition?.mood).toBe('hungry');
    act(() => { gameRepository.bind('first', true); });
    expect(api[1].balance).toBe(-4);
    act(() => { gameRepository.bind('other', false); });
    expect(api[1]).toMatchObject({ balance: 0, condition: null });
    render(log.slice(0, 3));
    expect(api[1].balance).toBe(12);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
