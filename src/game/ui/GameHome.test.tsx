// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { adopt, createGameState } from '../state';
import type { GameApi } from '../store';
import { currentChoice } from './applyChoice';
import { GameHome } from './GameHome';
import { ModePicker } from './ModePicker';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let game: GameApi;
const home = () => act(() => root.render(<GameHome game={game}>Study</GameHome>));
function click(label: string) {
  const button = Array.from(document.querySelectorAll('button'))
    .find(el => (el.getAttribute('aria-label') || el.textContent)?.includes(label));
  if (!button) throw new Error(`Missing button: ${label}`);
  act(() => button.click());
}

beforeEach(() => {
  document.documentElement.dataset.motion = 'off';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  game = {
    state: adopt(createGameState(), 'cocoa', 'Pip', 1, 'a').state,
    balance: 0, today: 0, earnedTotal: 0, condition: null,
    actions: {
      adopt: vi.fn(), updatePuppy: vi.fn(), setMode: vi.fn(), buy: vi.fn(), feed: vi.fn(), treat: vi.fn(),
      equip: vi.fn(), buyAndEquip: vi.fn(), unequip: vi.fn(),
    },
  };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.motion;
});

it('gives a free treat and previews unaffordable accessories without writing any events', () => {
  home();
  click('Give Pip a treat');
  expect(host.querySelector('[role="status"]')?.textContent).toContain('biscuit');
  click('Style');
  click('Star Bandana');
  expect(document.querySelector('.gm-preview [data-cosmetic="bandana-star"]')).toBeTruthy();
  expect(document.querySelector('.gm-short')?.textContent).toContain('90 more paws');
  click('Done');
  expect(host.querySelector('[data-cosmetic]')).toBeNull();
  for (const action of Object.values(game.actions)) expect(action).not.toHaveBeenCalled();
});

it('only buys the selected accessory on confirmation and takes it off without a second purchase', () => {
  game.balance = 200;
  home();
  click('Style');
  click('Golden Crown');
  expect(game.actions.buyAndEquip).not.toHaveBeenCalled();
  click('Unlock and wear for 200 paws');
  expect(game.actions.buyAndEquip).toHaveBeenCalledWith('crown-gold');
  game.state.owned = ['crown-gold'];
  game.state.puppy!.equipped.head = 'crown-gold';
  game.balance = 0;
  home();
  click('Style');
  click('Take off Golden Crown');
  expect(game.actions.unequip).toHaveBeenCalledWith('head');
  expect(game.actions.buyAndEquip).toHaveBeenCalledTimes(1);
});

it('keeps a custom name when switching coats and resumes the same puppy after Focus', () => {
  home();
  click('Edit Pip');
  click('Pepper');
  click('Save changes');
  expect(game.actions.updatePuppy).toHaveBeenCalledWith('spotty', 'Pip');
  game.state.mode = 'classic';
  const done = vi.fn();
  act(() => root.render(<ModePicker initial={currentChoice(game)} onDone={done} />));
  click('Game mode');
  expect(done).toHaveBeenCalledWith({ mode: 'game', game: 'puppy', breed: 'cocoa', name: 'Pip' });
});
