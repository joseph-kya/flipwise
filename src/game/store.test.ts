// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ReviewEvent } from '../reviewLogCore';
import { MemoryCloud } from '../sync/memoryCloud';
import { GameRepository, gameRepository } from './persistence';
import { bossClearCount, clearedBossScopes, ownedBossRewards } from './state';
import { GameActionError, useGame, type GameApi } from './store';
import { createGameSync } from './sync';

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

it('records boss clears and unlocks cosmetic rewards with zero paw balance change and syncs via the Puppy ledger', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
  const uid = 'boss-store-account';
  const root = createRoot(document.createElement('div'));
  const log: ReviewEvent[] = Array.from({ length: 5 }, (_, i) => ({
    id: `boss-rating-${i}`, cardId: `card-${i}`, subjectId: 'history', lessonId: 'modern', rating: 'good',
    at: '2026-03-10T10:00:00Z', durationMs: 2000, isNew: true,
  }));
  let currentApi!: GameApi;
  function View({ reviews }: { reviews: ReviewEvent[] }) {
    currentApi = useGame(reviews, 'UTC');
    return null;
  }

  try {
    act(() => { gameRepository.bind(uid, false); });
    act(() => root.render(createElement(View, { reviews: log })));
    expect(currentApi.balance).toBe(20);
    expect(currentApi.earnedTotal).toBe(20);

    // Rejects boss clear before adopting a puppy
    expect(() => currentApi.actions.recordBossClear('history/modern')).toThrow(GameActionError);

    act(() => { currentApi.actions.adopt('spotty', 'Pepper'); });
    const balanceBefore = currentApi.balance;
    const earnedBefore = currentApi.earnedTotal;

    // First clear records scope and unlocks Challenger Crest at 0 paw cost
    let firstResult!: ReturnType<GameApi['actions']['recordBossClear']>;
    act(() => { firstResult = currentApi.actions.recordBossClear('history/modern'); });
    expect(firstResult.firstClear).toBe(true);
    expect(firstResult.unlockedRewards.map((r) => r.id)).toEqual(['boss-trophy-spark']);
    expect(currentApi.balance).toBe(balanceBefore);
    expect(currentApi.earnedTotal).toBe(earnedBefore);
    expect(currentApi.state.spent).toBe(0);
    expect(bossClearCount(currentApi.state)).toBe(1);

    // Re-clearing the same scope is idempotent
    const ledgerBeforeRepeat = currentApi.state.ledger.length;
    let repeatResult!: ReturnType<GameApi['actions']['recordBossClear']>;
    act(() => { repeatResult = currentApi.actions.recordBossClear('history/modern'); });
    expect(repeatResult.firstClear).toBe(false);
    expect(repeatResult.unlockedRewards).toEqual([]);
    expect(currentApi.state.ledger).toHaveLength(ledgerBeforeRepeat);

    // Clearing 2 more distinct scopes unlocks Champion Ribbon (wearable) with zero paws spent
    act(() => {
      currentApi.actions.recordBossClear('law/contracts');
      const third = currentApi.actions.recordBossClear('music/harmony');
      expect(third.unlockedRewards.map((r) => r.id)).toEqual(['boss-ribbon']);
    });
    expect(currentApi.balance).toBe(balanceBefore);
    expect(currentApi.state.spent).toBe(0);
    expect(ownedBossRewards(currentApi.state).map((r) => r.id)).toEqual(['boss-trophy-spark', 'boss-ribbon']);

    // Equip earned wearable cosmetic and sync across devices using existing Puppy collection
    act(() => { currentApi.actions.equip('boss-ribbon'); });
    expect(currentApi.state.puppy?.equipped.neck).toBe('boss-ribbon');

    const cloud = new MemoryCloud();
    await createGameSync(gameRepository, uid, cloud.as(uid))();

    const otherValues = new Map<string, string>();
    const otherDevice = new GameRepository(() => ({
      get length() { return otherValues.size; },
      getItem: (k) => otherValues.get(k) ?? null,
      setItem: (k, v) => { otherValues.set(k, v); },
      key: (i) => [...otherValues.keys()][i] ?? null,
    }));
    otherDevice.bind(uid, false);
    await createGameSync(otherDevice, uid, cloud.as(uid))();

    const syncedState = otherDevice.getSnapshot().state;
    expect(syncedState.spent).toBe(0);
    expect([...clearedBossScopes(syncedState)].sort()).toEqual(['history/modern', 'law/contracts', 'music/harmony']);
    expect(ownedBossRewards(syncedState).map((r) => r.id)).toEqual(['boss-trophy-spark', 'boss-ribbon']);
    expect(syncedState.puppy?.equipped.neck).toBe('boss-ribbon');
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
