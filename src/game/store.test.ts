// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewEvent } from '../reviewLogCore';
import { gameRepository } from './persistence';
import { GameActionError, useGame, type GameApi } from './store';
import { applyModeChoice } from './ui/applyChoice';

it('updates live balance, persists outfits and coat changes, and shares actions across hooks', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-02-20T12:00:00Z'));
  const root = createRoot(document.createElement('div'));
  const log: ReviewEvent[] = Array.from({ length: 20 }, (_, i) => ({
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
    expect(api[0]).toMatchObject({ balance: 90, today: 90 });
    act(() => { api[0].actions.adopt('golden'); });
    expect(api[1].state.puppy?.name).toBe('Honey');

    // Settings re-adoption via applyModeChoice updates breed & name instead of silently ignoring
    act(() => {
      applyModeChoice(api[0], { mode: 'game', game: 'puppy', breed: 'cocoa', name: 'Mocha' });
    });
    expect(api[1].state.puppy).toMatchObject({ breed: 'cocoa', name: 'Mocha' });

    act(() => { api[1].actions.buyAndEquip('bandana-star'); });
    expect(api[0]).toMatchObject({ balance: 0, state: { spent: 90, puppy: { equipped: { neck: 'bandana-star' } } } });

    render(log.slice(0, -1));
    expect(api[0]).toMatchObject({ balance: -15, today: 75 });
    expect(() => api[0].actions.buyAndEquip('beret')).toThrow(GameActionError);
    act(() => { vi.advanceTimersByTime(2 * 86_400_000); });
    expect(api[1].today).toBe(0);
    expect(api[1].state.puppy?.equipped.neck).toBe('bandana-star');

    act(() => { gameRepository.bind('first', true); });
    expect(api[1].balance).toBe(-15);
    act(() => { gameRepository.bind('other', false); });
    expect(api[1]).toMatchObject({ balance: 0, state: { owned: [] } });
    render(log.slice(0, 3));
    expect(api[1].balance).toBe(12);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
