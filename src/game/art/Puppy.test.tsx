// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CosmeticSlot, PuppyBreed, PuppyMood } from '../catalog';
import {
  BREED_EXPRESSIONS,
  CLAY_COSMETIC_ANCHORS,
  Puppy,
  resolveExpression,
  type PuppyAction,
  type PuppyProps,
} from './Puppy';
import { Room } from './Room';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const BREEDS: readonly PuppyBreed[] = ['golden', 'cocoa', 'spotty'];
const MOODS: readonly PuppyMood[] = ['happy', 'cozy', 'hungry'];
const ACTIONS: readonly PuppyAction[] = ['idle', 'happy', 'eating', 'cozy', 'petting', 'hop', 'wiggle', 'joy', 'proud', 'hopeful'];
const COSMETICS: ReadonlyArray<{ slot: CosmeticSlot; id: string }> = [
  { slot: 'neck', id: 'scarf-knit' },
  { slot: 'neck', id: 'bandana-star' },
  { slot: 'neck', id: 'bowtie' },
  { slot: 'head', id: 'beret' },
  { slot: 'head', id: 'crown-gold' },
  { slot: 'face', id: 'goggles' },
];

let host: HTMLDivElement;
let root: Root;

function renderPuppy(props: Partial<PuppyProps> = {}) {
  act(() => root.render(<Puppy breed="golden" mood="happy" {...props} />));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Unified 3D clay puppy renderer', () => {
  it('renders cohesive whole-pose 3D clay art for all three breeds (golden, cocoa, spotty)', () => {
    for (const breed of BREEDS) {
      renderPuppy({ breed, mood: 'happy', action: 'idle', title: breed });
      const clayRoot = host.querySelector('.pup-art');
      expect(clayRoot?.tagName.toLowerCase()).toBe('div');
      expect(clayRoot?.classList.contains('pup-clay')).toBe(true);
      expect(clayRoot?.getAttribute('data-breed')).toBe(breed);
      expect(clayRoot?.getAttribute('aria-label')).toBe(breed);
      const activePose = host.querySelector<HTMLImageElement>('.pup-pose-img.is-active');
      expect(activePose?.getAttribute('src')).toBe(BREED_EXPRESSIONS[breed].idle);
    }
  });

  it('activates the matching whole-pose expression for every mood × action combination', () => {
    for (const mood of MOODS) {
      for (const action of ACTIONS) {
        const expected = resolveExpression(mood, action);
        renderPuppy({ breed: 'golden', mood, action });
        const active = host.querySelector<HTMLImageElement>('.pup-pose-img.is-active');
        expect(active?.getAttribute('data-clay-expr')).toBe(expected);
        expect(active?.getAttribute('src')).toBe(BREED_EXPRESSIONS.golden[expected]);
      }
    }
  });

  it('anchors all 6 modern 3D clay accessories and resolves legacy cosmetic IDs gracefully', () => {
    for (const { slot, id } of COSMETICS) {
      expect(CLAY_COSMETIC_ANCHORS[id]?.slot).toBe(slot);
      renderPuppy({ breed: 'golden', mood: 'happy', cosmetics: { [slot]: id } });
      const img = host.querySelector<HTMLImageElement>(`[data-cosmetic-slot="${slot}"][data-cosmetic="${id}"]`);
      expect(img?.getAttribute('src')).toBe(CLAY_COSMETIC_ANCHORS[id].src);
    }

    // Legacy IDs (e.g., grad-cap, bandana-red, glasses) still resolve cleanly without crashing
    renderPuppy({
      breed: 'cocoa',
      mood: 'cozy',
      cosmetics: { head: 'grad-cap', neck: 'bandana-red', face: 'glasses' },
    });
    expect(host.querySelector('[data-cosmetic="crown-gold"]')).not.toBeNull();
    expect(host.querySelector('[data-cosmetic="bandana-star"]')).not.toBeNull();
    expect(host.querySelector('[data-cosmetic="goggles"]')).not.toBeNull();
  });

  it('renders matched Day and Night clay rooms and pauses animations when offscreen', () => {
    const callbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    const origIO = globalThis.IntersectionObserver;
    class MockIO {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        callbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    globalThis.IntersectionObserver = MockIO as unknown as typeof IntersectionObserver;
    try {
      act(() => root.render(<Room><Puppy breed="golden" mood="happy" /></Room>));
      expect(host.querySelector('.room-layer-day source')?.getAttribute('media')).toBe('(min-width: 768px)');
      expect(host.querySelector('.room-layer-night source')?.getAttribute('media')).toBe('(min-width: 768px)');
      expect(host.querySelector('.room-layer-day img')?.getAttribute('src')).toBeTruthy();
      expect(host.querySelector('.room-layer-night img')?.getAttribute('src')).toBeTruthy();
      expect(host.querySelector('.room-art')?.getAttribute('data-paused')).toBeNull();

      act(() => { callbacks.forEach((cb) => cb([{ isIntersecting: false }])); });
      expect(host.querySelector('.room-art')?.getAttribute('data-paused')).toBe('true');
      expect(host.querySelector('.pup-art')?.getAttribute('data-paused')).toBe('true');
    } finally {
      globalThis.IntersectionObserver = origIO;
    }
  });
});
