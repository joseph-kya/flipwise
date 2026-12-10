// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CosmeticSlot, PuppyMood } from '../catalog';
import { GOLDEN_COSMETIC_ANCHORS, resolveGoldenRig } from './GoldenClayPuppy';
import { Puppy, type PuppyAction, type PuppyProps } from './Puppy';
import { Room } from './Room';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const MOODS: readonly PuppyMood[] = ['happy', 'content', 'hungry', 'thin', 'starving'];
// All 18 actions actually used by the UI (PuppyStage + ModePicker).
const UI_ACTIONS: readonly PuppyAction[] = [
  'idle', 'eating', 'happy', 'wiggle', 'jump', 'tilt', 'belly', 'spin', 'lick',
  'sneeze', 'hopeful', 'nuzzle', 'petting', 'leap', 'celebrate', 'bathe', 'shake', 'proud',
];
const COSMETICS: ReadonlyArray<{ slot: CosmeticSlot; id: string }> = [
  { slot: 'neck', id: 'bandana-red' },
  { slot: 'neck', id: 'collar-gold' },
  { slot: 'neck', id: 'bowtie' },
  { slot: 'head', id: 'party-hat' },
  { slot: 'head', id: 'grad-cap' },
  { slot: 'face', id: 'glasses' },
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

describe('Golden clay puppy rig', () => {
  it('renders layered clay parts (not SVG) for golden and keeps SVG for cocoa and spotty', () => {
    renderPuppy({ breed: 'golden', mood: 'happy', action: 'idle', title: 'Honey' });
    const clayRoot = host.querySelector('.pup-art');
    expect(clayRoot?.tagName.toLowerCase()).toBe('div');
    expect(clayRoot?.classList.contains('pup-clay')).toBe(true);
    expect(clayRoot?.getAttribute('aria-label')).toBe('Honey');
    // Required animated rig sub-parts all exist as separate layers
    for (const cls of ['.pup-figure', '.pup-profile', '.pup-body', '.pup-tail', '.pup-head', '.pup-ear-far', '.pup-ear-near', '.pup-eyes', '.pup-mouth']) {
      expect(host.querySelector(cls), `missing ${cls}`).not.toBeNull();
    }
    // Lazy parts for other moods/actions are NOT mounted on happy idle first load
    expect(host.querySelector('[data-clay-part="body-thin"]')).toBeNull();
    expect(host.querySelector('[data-clay-part="body-starving"]')).toBeNull();
    expect(host.querySelector('[data-clay-part="front"]')).toBeNull();
    expect(host.querySelector('[data-clay-part="eyes-closed"]')).toBeNull();

    for (const breed of ['cocoa', 'spotty'] as const) {
      renderPuppy({ breed, mood: 'happy', action: 'idle', title: breed });
      const svgRoot = host.querySelector('.pup-art');
      expect(svgRoot?.tagName.toLowerCase()).toBe('svg');
      expect(svgRoot?.getAttribute('data-breed')).toBe(breed);
    }
  });

  it('selects the right body, eyes, mouth, tongue, and turnaround assets for every UI mood × action', () => {
    for (const mood of MOODS) {
      for (const action of UI_ACTIONS) {
        const expected = resolveGoldenRig(mood, action);
        renderPuppy({ breed: 'golden', mood, action });

        // Body silhouette matches mood (full / thin / starving)
        const expectedBody = mood === 'starving' ? 'starving' : mood === 'thin' ? 'thin' : 'full';
        expect(expected.body).toBe(expectedBody);
        const bodyImg = host.querySelector<HTMLImageElement>(`[data-clay-part="body-${expectedBody}"]`);
        expect(bodyImg?.getAttribute('src')).toBe(expected.bodySrc);

        // Eyes: closed actions omit blinkable .pup-eye; open actions render both blinkable eyes
        if (expected.closedEyes) {
          expect(host.querySelector('.pup-eyes .pup-eye')).toBeNull();
          expect(host.querySelector('[data-clay-part="eyes-closed"]')?.getAttribute('src')).toBe(expected.closedEyesSrc);
        } else {
          expect(host.querySelectorAll('.pup-eyes .pup-eye')).toHaveLength(2);
          expect(host.querySelector(`[data-clay-part="eye-far-${expected.eyes}"]`)?.getAttribute('src')).toBe(expected.eyeFarSrc);
          expect(host.querySelector(`[data-clay-part="eye-near-${expected.eyes}"]`)?.getAttribute('src')).toBe(expected.eyeNearSrc);
          if (expected.browsSrc) {
            expect(host.querySelector(`[data-clay-part="brows-${expected.eyes}"]`)?.getAttribute('src')).toBe(expected.browsSrc);
          }
        }

        // Mouth & lick tongue
        if (expected.mouth === 'content') {
          expect(host.querySelector('.pup-mouth img')).toBeNull();
        } else if (expected.mouth === 'lick') {
          expect(host.querySelector('[data-clay-part="mouth-happy"]')?.getAttribute('src')).toBe(expected.mouthSrc);
          expect(host.querySelector('[data-clay-part="tongue-lick"]')?.getAttribute('src')).toBe(expected.tongueSrc);
        } else {
          expect(host.querySelector(`[data-clay-part="mouth-${expected.mouth}"]`)?.getAttribute('src')).toBe(expected.mouthSrc);
        }

        // Turnaround front view only mounts for spin & celebrate
        const frontImg = host.querySelector<HTMLImageElement>('[data-clay-part="front"]');
        if (action === 'spin' || action === 'celebrate') {
          expect(frontImg?.getAttribute('src')).toBe(expected.frontSrc);
        } else {
          expect(frontImg).toBeNull();
        }
      }
    }
  });

  it('anchors every cosmetic slot on both profile poses and front turnaround poses', () => {
    for (const pose of ['profile', 'front'] as const) {
      for (const { slot, id } of COSMETICS) {
        const slotAnchors = GOLDEN_COSMETIC_ANCHORS[pose][slot] as Record<string, string>;
        expect(slotAnchors[id], `missing ${pose} anchor for ${slot}:${id}`).toBeTruthy();
      }
    }

    for (const action of UI_ACTIONS) {
      const cosmetics = { neck: 'bandana-red', head: 'party-hat', face: 'glasses' } as const;
      renderPuppy({ breed: 'golden', mood: 'happy', action, cosmetics });
      expect(host.querySelector('.pup-head [data-cosmetic-slot="neck"][data-cosmetic="bandana-red"]')).not.toBeNull();
      expect(host.querySelector('.pup-head [data-cosmetic-slot="head"][data-cosmetic="party-hat"]')).not.toBeNull();
      expect(host.querySelector('.pup-head [data-cosmetic-slot="face"][data-cosmetic="glasses"]')).not.toBeNull();
      if (action === 'spin' || action === 'celebrate') {
        expect(host.querySelector('.pup-front [data-cosmetic-slot="neck"][data-cosmetic="bandana-red"]')).not.toBeNull();
        expect(host.querySelector('.pup-front [data-cosmetic-slot="head"][data-cosmetic="party-hat"]')).not.toBeNull();
        expect(host.querySelector('.pup-front [data-cosmetic-slot="face"][data-cosmetic="glasses"]')).not.toBeNull();
      }
    }
  });

  it('renders responsive clay room backgrounds and pauses animations when offscreen', () => {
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
      const source = host.querySelector<HTMLSourceElement>('.room-backdrop source');
      const img = host.querySelector<HTMLImageElement>('.room-backdrop img');
      expect(source?.getAttribute('media')).toBe('(min-width: 768px)');
      expect(source?.getAttribute('type')).toBe('image/webp');
      expect(source?.getAttribute('srcset')).toBeTruthy();
      expect(img?.getAttribute('src')).toBeTruthy();
      expect(host.querySelector('.room-art')?.getAttribute('data-paused')).toBeNull();
      expect(host.querySelector('.pup-art')?.getAttribute('data-paused')).toBeNull();

      act(() => { callbacks.forEach((cb) => cb([{ isIntersecting: false }])); });
      expect(host.querySelector('.room-art')?.getAttribute('data-paused')).toBe('true');
      expect(host.querySelector('.pup-art')?.getAttribute('data-paused')).toBe('true');
    } finally {
      globalThis.IntersectionObserver = origIO;
    }
  });
});
