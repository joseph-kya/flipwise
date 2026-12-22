// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PuppyStage } from './PuppyStage';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const render = (treat = 0) => act(() => root.render(<PuppyStage breed="golden" title="Biscuit" treat={treat} />));
const button = () => host.querySelector('button')!;
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const send = (type: string, x: number, id = 1) => act(() => {
  button().dispatchEvent(new PointerEvent(type, {
    pointerId: id, pointerType: 'touch', isPrimary: id === 1,
    bubbles: true, clientX: x, clientY: 105,
  }));
});

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  delete document.documentElement.dataset.motion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('restarts the hold on repeated taps or keyboard activation without remounting', () => {
  render();
  expect(button().getAttribute('aria-label')).toBe('Pet Biscuit');
  const pose = host.querySelector('.pup-pose');
  act(() => button().click());
  advance(700);
  act(() => button().click());
  advance(500);
  expect(button().dataset.expression).toBe('happy');
  expect(host.querySelector('.pup-pose')).toBe(pose);
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Biscuit');
  advance(500);
  expect(button().dataset.expression).toBe('idle');
});

it('ignores a second finger and clears a stroke on capture loss or pointer cancellation', () => {
  render();
  for (const event of ['pointercancel', 'lostpointercapture', 'pointerup']) {
    send('pointerdown', 80);
    send('pointermove', 85);
    send('pointermove', 120, 2);
    expect(button().dataset.expression).toBe('idle');
    send('pointermove', 120);
    expect(button().dataset.expression).toBe('cozy');
    send('pointerup', 120, 2);
    expect(button().dataset.expression).toBe('cozy');
    send(event, 120);
    expect(button().dataset.expression).toBe('idle');
  }
});

it('only reacts to a new treat and clears feedback when interrupted', () => {
  render(1);
  expect(button().dataset.expression).toBe('idle');
  render(2);
  expect(host.querySelector('.pup-biscuit')).not.toBeNull();
  advance(500);
  render(2);
  advance(500);
  expect(button().dataset.expression).toBe('idle');
  render(3);
  act(() => button().click());
  expect(host.querySelector('.pup-biscuit')).toBeNull();
});

it.each(['off', 'reduced', 'full'])('skips pointer tilt under reduced system motion or app setting %s', motion => {
  document.documentElement.dataset.motion = motion;
  vi.stubGlobal('matchMedia', () => ({ matches: motion === 'full' }));
  render();
  send('pointerdown', 50);
  send('pointermove', 100);
  expect(host.querySelector<HTMLElement>('.pup-lean')?.style.transform).toBe('');
  expect(button().dataset.expression).toBe('cozy');
});

it('pauses only the interactive puppy when it leaves the viewport', () => {
  let observe: (entries: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: typeof observe) { observe = cb; }
    observe() {}
    disconnect() {}
  });
  render();
  act(() => observe([{ isIntersecting: false }]));
  expect(button().dataset.paused).toBe('true');
  act(() => observe([{ isIntersecting: true }]));
  expect(button().dataset.paused).toBeUndefined();
});
