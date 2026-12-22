// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PuppyStage, type PuppyStageProps } from './PuppyStage';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function render(props: Partial<PuppyStageProps> = {}) {
  act(() => root.render(<PuppyStage breed="golden" mood="happy" title="Biscuit" {...props} />));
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
  it('labels the pet button and escalates a quick streak from wiggle to joyful bounce', () => {
    const onPet = vi.fn();
    render({ onPet });
    expect(button().getAttribute('aria-label')).toBe('Pet Biscuit');
    tap();
    expect(action()).toBe('wiggle');
    expect(host.querySelectorAll('.pup-stage-particle')).toHaveLength(5);
    advance(180);
    tap();
    expect(action()).toBe('joy');
    advance(180);
    tap();
    expect(action()).toBe('hop');
    expect(onPet).toHaveBeenCalledTimes(3);
    advance(1300);
    expect(action()).toBe('idle');
    expect(host.querySelector('.pup-stage-particle')).toBeNull();
  });

  it('uses warm encouraging reactions when hungry', () => {
    render({ mood: 'hungry' });
    tap();
    expect(action()).toBe('hopeful');
    advance(120);
    tap();
    expect(action()).toBe('happy');
    advance(120);
    tap();
    expect(action()).toBe('hopeful');
  });

  it('switches to cozy petting pose during a stroke and suppresses the follow-up click', () => {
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
    expect(host.querySelector('.pup-art')?.getAttribute('data-expression')).toBe('cozy');
    expect(host.querySelectorAll('.pup-stage-particle[data-effect="heart"]')).toHaveLength(3);
    send('pointerup', 103);
    act(() => button().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(action()).toBe('idle');
    expect(onPet).not.toHaveBeenCalled();
    tap();
    expect(onPet).toHaveBeenCalledOnce();
  });

  it('holds a new cosmetic until it lands and ignores the same gift key on re-render', () => {
    render({ cosmetics: { head: 'beret' } });
    render({ cosmetics: { head: 'crown-gold' }, gift: { itemId: 'crown-gold', key: 1 } });
    expect(incoming()?.querySelector('img')?.getAttribute('alt')).toBe('Golden Crown');
    expect(host.querySelector('[data-cosmetic="beret"]')).not.toBeNull();
    advance(360);
    expect(incoming()).toBeNull();
    expect(action()).toBe('proud');
    expect(host.querySelector('[data-cosmetic="crown-gold"]')).not.toBeNull();
    render({ cosmetics: { head: 'crown-gold' }, gift: { itemId: 'crown-gold', key: 1 } });
    expect(incoming()).toBeNull();
  });

  it('plays treat choreography and collapses delivery cleanly under reduced and off motion', () => {
    render({ gift: { itemId: 'steak', key: 1 } });
    advance(340);
    expect(action()).toBe('eating');
    advance(520);
    expect(action()).toBe('joy');
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Feast!');
    advance(1500);

    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render({ gift: { itemId: 'kibble', key: 2 } });
    expect(action()).toBe('happy');
    expect(incoming()).toBeNull();
    expect(host.querySelector('.pup-stage-particle')).toBeNull();
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Yum!');

    document.documentElement.dataset.motion = 'off';
    render({ gift: { itemId: 'treat', key: 3 } });
    expect(action()).toBe('idle');
    advance(1100);
    tap();
    expect(action()).toBe('idle');
    expect(host.querySelector('.pup-stage-bubble')?.textContent).toBe('Aww!');
  });
});
