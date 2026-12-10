// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adopt, createGameState } from '../state';
import type { GameApi } from '../store';
import { GameHome } from './GameHome';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

function makeGameApi(earnedTotal: number, balance = earnedTotal, today = 12): GameApi {
  const adopted = adopt(createGameState(), 'golden', 'Milo', 1_700_000_000_000, 'adopt-1');
  if (!adopted.ok) throw new Error('adopt failed');
  return {
    state: adopted.state,
    balance,
    earnedTotal,
    today,
    condition: { fullness: 90, mood: 'happy', stinky: false, hungrySince: null, thinness: 0 },
    actions: {
      adopt: vi.fn(),
      setMode: vi.fn(),
      buy: vi.fn(),
      feed: vi.fn(),
      equip: vi.fn(),
      unequip: vi.fn(),
    },
  };
}

describe('GameHome study level badge', () => {
  it('displays the derived Study Level badge in the HUD and level progress in the paws sheet', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    // 180 lifetime paws -> Lv 3 (160..359, 180 paws to Lv 4), even when balance is lower from spending.
    act(() => {
      root!.render(
        <GameHome game={makeGameApi(180, 60, 12)}>
          <div>Study stage</div>
        </GameHome>,
      );
    });

    const hudPaws = host.querySelector<HTMLButtonElement>('.gm-paws');
    expect(hudPaws).not.toBeNull();
    expect(hudPaws?.querySelector('.gm-level-badge')?.textContent).toBe('Lv 3');
    expect(hudPaws?.getAttribute('aria-label')).toContain('study level 3');

    // Opening the paws explainer shows the Study Level progress card.
    act(() => hudPaws!.click());
    const card = document.body.querySelector('.gm-level-card');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Lv 3');
    expect(card?.textContent).toContain('180 paws to Lv 4');
    expect(card?.textContent).toContain('180 lifetime paws earned');
  });
});
