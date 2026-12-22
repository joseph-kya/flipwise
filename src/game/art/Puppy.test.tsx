// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { PUPPY_BREEDS, SHOP_ITEMS } from '../catalog';
import { BREED_EXPRESSIONS, Puppy } from './Puppy';
import { Room } from './Room';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(() => act(() => root.unmount()));

it('renders a single complete pose, including when switching coats and expressions', () => {
  for (const { id, name } of PUPPY_BREEDS) {
    for (const expression of ['idle', 'happy', 'cozy'] as const) {
      act(() => root.render(<Puppy breed={id} title={name} expression={expression} />));
      expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(name);
      expect(host.querySelectorAll('img')).toHaveLength(1);
      expect(host.querySelector('img')?.getAttribute('src')).toBe(BREED_EXPRESSIONS[id][expression]);
    }
  }
});

it('attaches every accessory to the body, including a full legacy outfit', () => {
  for (const item of SHOP_ITEMS) {
    if (item.kind !== 'cosmetic') continue;
    act(() => root.render(<Puppy breed="spotty" cosmetics={{ [item.slot]: item.id }} />));
    expect(host.querySelector(`.pup-body [data-cosmetic="${item.id}"]`)?.getAttribute('src')).toBeTruthy();
  }
  act(() => root.render(<Puppy breed="cocoa" cosmetics={{ head: 'grad-cap', neck: 'bandana-red', face: 'glasses' }} />));
  expect(Array.from(host.querySelectorAll('img[data-cosmetic]'), el => el.getAttribute('data-cosmetic')))
    .toEqual(['bandana-star', 'goggles', 'crown-gold']);
});

it('supplies phone and desktop sources for both room themes', () => {
  act(() => root.render(<Room><Puppy breed="golden" /></Room>));
  expect(host.querySelectorAll('picture source[media="(min-width: 768px)"]')).toHaveLength(2);
  expect(host.querySelectorAll('picture img[alt=""]')).toHaveLength(2);
});
