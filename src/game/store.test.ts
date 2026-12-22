// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewEvent } from '../reviewLogCore';
import { gameRepository } from './persistence';
import { GameActionError, useGame, type GameApi } from './store';
import { applyModeChoice } from './ui/applyChoice';

it('updates live balance, persists 1-tap treat & breed re-adoption, and shares actions across hooks', () => {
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

    // Settings re-adoption via applyModeChoice updates breed & name instead of silently ignoring
    act(() => {
      applyModeChoice(api[0], { mode: 'game', game: 'puppy', breed: 'cocoa', name: 'Mocha' });
    });
    expect(api[1].state.puppy).toMatchObject({ breed: 'cocoa', name: 'Mocha' });

    // 1-tap treat buys and feeds immediately (net inventory 0, spent 20)
    act(() => { api[1].actions.treat('kibble'); });
    expect(api[0]).toMatchObject({ balance: 0, state: { spent: 20, inventory: { kibble: 0 } } });

    render(log.slice(0, -1));
    expect(api[0]).toMatchObject({ balance: -4, today: 16 });
    expect(() => api[0].actions.treat('treat')).toThrow(GameActionError);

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
