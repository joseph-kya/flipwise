// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playPuppySound } from '../sound';
import { PuppyStage, type PuppyStageProps } from './PuppyStage';

vi.mock('../sound', () => ({ playPuppySound: vi.fn() }));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function render(props: Partial<PuppyStageProps> = {}) {
  act(() => root.render(<PuppyStage breed="golden" mood="happy" title="Biscuit" {...props}/>));
}

const button = () => host.querySelector('button')!;
const action = () => host.querySelector('.pup-art')?.getAttribute('data-action');
const tap = () => act(() => button().click());
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const incoming = () => host.querySelector('.pup-stage-gift');

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.motion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PuppyStage', () => {
  it('labels the pet button and escalates a quick streak from wiggle through belly to zoomies', () => {
    const onPet = vi.fn();
    render({ onPet });
    expect(button().getAttribute('aria-label')).toBe('Pet Biscuit');
    tap();
    expect(action()).toBe('wiggle');
    expect(host.querySelectorAll('.pup-stage-particle')).toHaveLength(5);
    advance(180);
    tap();
    expect(action()).toBe('belly');
    advance(180);
    tap();
    expect(action()).toBe('spin');
    advance(180);
    tap();
    expect(action()).toBe('jump');
    expect(onPet).toHaveBeenCalledTimes(4);
    expect(host.querySelectorAll('.pup-stage-particle').length).toBeLessThanOrEqual(15);
    advance(1300);
    expect(action()).toBe('idle');
    expect(host.querySelector('.pup-stage-particle')).toBeNull();
  });

  it('varies independent taps and occasionally sneezes', () => {
    render();
    const seen = new Set<string | null | undefined>();
    let prior = action();
    for (let i = 0; i < 7; i++) {
      tap();
      expect(action()).not.toBe(prior);
      prior = action();
      seen.add(prior);
      advance(1500);
    }
    expect(seen).toEqual(new Set(['wiggle', 'jump', 'tilt', 'lick', 'sneeze']));
  });

  it.each(['hungry', 'thin', 'starving'] as const)('uses gentle reactions even in a rapid %s streak', (mood) => {
    render({ mood });
    tap();
    expect(action()).toBe('hopeful');
    expect(playPuppySound).toHaveBeenLastCalledWith('whimper');
    expect(host.querySelector('.pup-rumble')).not.toBeNull();
    advance(100);
    tap();
    expect(action()).toBe('nuzzle');
    advance(100);
    tap();
    expect(action()).toBe('hopeful');
  });

  it('leans and closes its eyes during a stroke and suppresses the follow-up click', () => {
    const onPet = vi.fn();
    render({ onPet });
    const send = (type: string, x: number) => act(() => {
      button().dispatchEvent(new PointerEvent(type, {
        pointerId: 1, pointerType: 'mouse', isPrimary: true,
        bubbles: true, clientX: x, clientY: 105,
      }));
    });
    send('pointerdown', 80);
    send('pointermove', 85);
    expect(action()).toBe('idle');
    send('pointermove', 103);
    expect(action()).toBe('petting');
    expect(host.querySelector('.pup-eyes .pup-eye')).toBeNull();
    expect(host.querySelectorAll('.pup-stage-particle[data-effect="heart"]')).toHaveLength(3);
    send('pointerup', 103);
    act(() => button().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(action()).toBe('idle');
    expect(onPet).not.toHaveBeenCalled();
    tap();
    expect(onPet).toHaveBeenCalledOnce();
  });

  it('holds a new cosmetic until it lands and ignores the same gift key on re-render', () => {
    render({ cosmetics: { head: 'party-hat' } });
    render({ cosmetics: { head: 'grad-cap' }, gift: { itemId: 'grad-cap', key: 1 } });
    expect(incoming()?.textContent).toBe('Graduation cap');
    expect(host.querySelector('.pup-head [transform^="translate(60 12)"]')).not.toBeNull();
    advance(400);
    expect(incoming()).toBeNull();
    expect(action()).toBe('proud');
    expect(host.querySelector('.pup-head [transform^="translate(45 27)"]')).not.toBeNull();
    render({ cosmetics: { head: 'grad-cap' }, gift: { itemId: 'grad-cap', key: 1 } });
    expect(incoming()).toBeNull();
    expect(playPuppySound).toHaveBeenCalledExactlyOnceWith('sparkle');
  });

  it('restarts on a fresh gift and cancels cues from the interrupted sequence', () => {
    render({ gift: { itemId: 'steak', key: 1 } });
    advance(400);
    expect(action()).toBe('eating');
    expect(playPuppySound).toHaveBeenLastCalledWith('munch');
    render({ gift: { itemId: 'bath', key: 2 } });
    expect(incoming()?.textContent).toBe('Bubble bath');
    advance(400);
    expect(action()).toBe('bathe');
    advance(455);
    expect(action()).toBe('shake');
    advance(445);
    expect(action()).toBe('proud');
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Squeaky clean!');
    expect(vi.mocked(playPuppySound).mock.calls.flat()).toEqual(['munch', 'splash', 'sparkle']);
  });

  it('collapses delivery under reduced motion and keeps static text and sound with motion off', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render({ gift: { itemId: 'kibble', key: 1 } });
    expect(action()).toBe('happy');
    expect(incoming()).toBeNull();
    expect(host.querySelector('.pup-stage-particle')).toBeNull();
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Yum!');
    document.documentElement.dataset.motion = 'off';
    render({ gift: { itemId: 'steak', key: 2 } });
    expect(action()).toBe('idle');
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Yuuum!');
    advance(1100);
    tap();
    expect(action()).toBe('idle');
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Aww!');
    expect(playPuppySound).toHaveBeenLastCalledWith('yip');
  });
});
