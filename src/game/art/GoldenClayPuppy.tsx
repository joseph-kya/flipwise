import { useId, useRef, type CSSProperties } from 'react';
import type { CosmeticSlot, PuppyMood } from '../catalog';
import { Cosmetic, CosmeticPaint } from './Cosmetic';
import type { PuppyAction, PuppyProps } from './Puppy';
import { useOffscreenPause } from './useOffscreenPause';

import bodyFullUrl from './clay/golden-body-full.webp';
import bodyThinUrl from './clay/golden-body-thin.webp';
import bodyStarvingUrl from './clay/golden-body-starving.webp';
import tailUrl from './clay/golden-tail.webp';
import earFarUrl from './clay/golden-ear-far.webp';
import headUrl from './clay/golden-head.webp';
import earNearUrl from './clay/golden-ear-near.webp';
import eyeFarHappyUrl from './clay/golden-eye-far-happy.webp';
import eyeNearHappyUrl from './clay/golden-eye-near-happy.webp';
import eyeFarSadUrl from './clay/golden-eye-far-sad.webp';
import eyeNearSadUrl from './clay/golden-eye-near-sad.webp';
import browsSadUrl from './clay/golden-brows-sad.webp';
import eyeFarHopefulUrl from './clay/golden-eye-far-hopeful.webp';
import eyeNearHopefulUrl from './clay/golden-eye-near-hopeful.webp';
import browsHopefulUrl from './clay/golden-brows-hopeful.webp';
import eyesClosedUrl from './clay/golden-eyes-closed.webp';
import eyesSleepingUrl from './clay/golden-eyes-sleeping.webp';
import mouthHappyUrl from './clay/golden-mouth-happy.webp';
import mouthSadUrl from './clay/golden-mouth-sad.webp';
import tongueLickUrl from './clay/golden-tongue-lick.webp';
import frontUrl from './clay/golden-front.webp';

export type GoldenBodyKey = 'full' | 'thin' | 'starving';
export type GoldenEyeKey = 'happy' | 'sad' | 'hopeful' | 'closed' | 'sleeping';
export type GoldenMouthKey = 'happy' | 'content' | 'sad' | 'lick';

export interface GoldenRigSelection {
  body: GoldenBodyKey;
  bodySrc: string;
  eyes: GoldenEyeKey;
  eyeFarSrc?: string;
  eyeNearSrc?: string;
  browsSrc?: string;
  closedEyesSrc?: string;
  mouth: GoldenMouthKey;
  mouthSrc?: string;
  tongueSrc?: string;
  frontSrc?: string;
  sad: boolean;
  turning: boolean;
  sleeping: boolean;
  closedEyes: boolean;
  hopeful: boolean;
  cheerful: boolean;
}

export type LayerRect = { left: number; top: number; width: number; height: number; src: string };
export type PivotPoint = readonly [xPct: number, yPct: number];

/**
 * Percentage bounding rects (in stage coordinates) for every Honey clay layer.
 * Bodies include upward neck-ruff overlap padding behind the head, head includes
 * rounded temple backing behind both ears, and tail includes an extended rump root.
 */
export const GOLDEN_RIG_PARTS = {
  'body-full': { left: 12.204, top: 39.542, width: 61.597, height: 53.826, src: bodyFullUrl },
  'body-thin': { left: 12.124, top: 39.891, width: 61.676, height: 53.477, src: bodyThinUrl },
  'body-starving': { left: 12.124, top: 39.542, width: 61.756, height: 53.826, src: bodyStarvingUrl },
  tail: { left: 60.445, top: 29.201, width: 18.601, height: 37.074, src: tailUrl },
  'ear-far': { left: 13.634, top: 18.001, width: 12.717, height: 30.45, src: earFarUrl },
  head: { left: 18.226, top: 13.101, width: 33.999, height: 49.35, src: headUrl },
  'ear-near': { left: 43.439, top: 18.235, width: 13.671, height: 35.7, src: earNearUrl },
  'eye-far-happy': { left: 22.457, top: 26.635, width: 7.948, height: 12.483, src: eyeFarHappyUrl },
  'eye-near-happy': { left: 35.332, top: 28.151, width: 8.743, height: 13.067, src: eyeNearHappyUrl },
  'eye-far-sad': { left: 22.775, top: 27.335, width: 7.312, height: 11.317, src: eyeFarSadUrl },
  'eye-near-sad': { left: 35.73, top: 28.735, width: 8.027, height: 11.783, src: eyeNearSadUrl },
  'brows-sad': { left: 21.026, top: 19.518, width: 26.228, height: 15.517, src: browsSadUrl },
  'eye-far-hopeful': { left: 22.218, top: 26.168, width: 8.345, height: 13.183, src: eyeFarHopefulUrl },
  'eye-near-hopeful': { left: 35.173, top: 27.685, width: 9.061, height: 13.767, src: eyeNearHopefulUrl },
  'brows-hopeful': { left: 20.867, top: 19.051, width: 26.308, height: 15.283, src: browsHopefulUrl },
  'eyes-closed': { left: 21.264, top: 25.818, width: 24.241, height: 16.1, src: eyesClosedUrl },
  'eyes-sleeping': { left: 23.013, top: 28.501, width: 20.665, height: 10.733, src: eyesSleepingUrl },
  'mouth-happy': { left: 23.251, top: 43.901, width: 18.439, height: 15.867, src: mouthHappyUrl },
  'mouth-sad': { left: 21.105, top: 40.518, width: 24.082, height: 22.634, src: mouthSadUrl },
  'tongue-lick': { left: 25.318, top: 46.585, width: 11.604, height: 15.167, src: tongueLickUrl },
  // Centered on the exact same horizontal center (44.5%) and ground baseline (93.4%) as the profile pose
  front: { left: 21.602, top: 11.4, width: 45.795, height: 82.0, src: frontUrl },
} as const satisfies Record<string, LayerRect>;

export type GoldenPartName = keyof typeof GOLDEN_RIG_PARTS;

/**
 * Explicit back-to-front paint order for Honey's profile rig layers.
 * Used as the specification verified by tests so limbs, ears, and cosmetics never interleave wrongly.
 */
export const GOLDEN_LAYER_ORDER = [
  'tail',
  'body',
  'ear-far',
  'head',
  'cosmetic-neck',
  'mouth',
  'tongue',
  'brows',
  'eyes',
  'ear-near',
  'cosmetic-head',
  'cosmetic-face',
] as const;

/**
 * Percentage transform-origin anchors (single source of truth for Honey's clay rig).
 * Every pivot stays resolution-independent across phone (390px) and desktop (1440px) viewports.
 */
export const GOLDEN_RIG_PIVOTS = {
  figure: [44.5, 90.0],
  figureBelly: [44.5, 58.0],
  ground: [44.5, 91.7],
  profile: [44.5, 89.0],
  front: [44.5, 89.0],
  body: [46.0, 88.5],
  tail: [65.5, 57.5],
  head: [34.5, 56.0],
  earNear: [47.5, 24.8],
  earFar: [22.0, 24.5],
  mouth: [31.7, 47.6],
  tongue: [30.6, 49.8],
} as const satisfies Record<string, PivotPoint>;

export interface JointOverlapSpec {
  child: GoldenPartName;
  parent: GoldenPartName;
  pivot: keyof typeof GOLDEN_RIG_PIVOTS;
  minWidthPct: number;
  minHeightPct: number;
}

/**
 * Articulated joint overlap definitions: every rotating limb/feature must overlap
 * its parent layer by at least the minimum padding and keep its pivot inside the overlap zone.
 */
export const GOLDEN_JOINT_OVERLAPS: readonly JointOverlapSpec[] = [
  { child: 'tail', parent: 'body-full', pivot: 'tail', minWidthPct: 10, minHeightPct: 20 },
  { child: 'tail', parent: 'body-thin', pivot: 'tail', minWidthPct: 10, minHeightPct: 20 },
  { child: 'tail', parent: 'body-starving', pivot: 'tail', minWidthPct: 10, minHeightPct: 20 },
  { child: 'head', parent: 'body-full', pivot: 'head', minWidthPct: 30, minHeightPct: 20 },
  { child: 'head', parent: 'body-thin', pivot: 'head', minWidthPct: 30, minHeightPct: 20 },
  { child: 'head', parent: 'body-starving', pivot: 'head', minWidthPct: 30, minHeightPct: 20 },
  { child: 'ear-far', parent: 'head', pivot: 'earFar', minWidthPct: 7, minHeightPct: 25 },
  { child: 'ear-near', parent: 'head', pivot: 'earNear', minWidthPct: 8, minHeightPct: 30 },
  { child: 'mouth-happy', parent: 'head', pivot: 'mouth', minWidthPct: 16, minHeightPct: 14 },
  { child: 'tongue-lick', parent: 'mouth-happy', pivot: 'tongue', minWidthPct: 10, minHeightPct: 12 },
];

export function computeRectOverlap(
  a: Pick<LayerRect, 'left' | 'top' | 'width' | 'height'>,
  b: Pick<LayerRect, 'left' | 'top' | 'width' | 'height'>,
): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/**
 * Cosmetic anchor transforms in the 320x218 stage viewBox for Honey's clay rig,
 * exported so tests can verify every cosmetic slot has an anchor on both profile and front poses.
 */
export const GOLDEN_COSMETIC_ANCHORS = {
  profile: {
    neck: {
      'bandana-red': 'translate(59 102) scale(.96 .68)',
      'collar-gold': 'translate(59 102) scale(.96 .68)',
      bowtie: 'translate(74 96) scale(.66 .65)',
    },
    head: {
      'party-hat': 'translate(71 -21) rotate(-6 50 78) scale(.76 .76)',
      'grad-cap': 'translate(61 -17) rotate(-5 50 68) scale(.96 .84)',
    },
    face: {
      glasses: 'translate(60 26.4) rotate(6.2 50 50) scale(.92 .92)',
    },
  },
  front: {
    neck: {
      'bandana-red': 'translate(97 96) scale(.92 .66)',
      'collar-gold': 'translate(97 96) scale(.92 .66)',
      bowtie: 'translate(111 90) scale(.64 .63)',
    },
    head: {
      'party-hat': 'translate(105 -24) scale(.74 .74)',
      'grad-cap': 'translate(96 -20) scale(.92 .82)',
    },
    face: {
      glasses: 'translate(100 34.2) scale(.84 .84)',
    },
  },
} as const;

export function resolveGoldenRig(mood: PuppyMood, action: PuppyAction = 'idle'): GoldenRigSelection {
  const lean = mood === 'thin' || mood === 'starving';
  const sad = mood === 'hungry' || lean;
  const sleeping = action === 'sleeping';
  const eating = action === 'eating';
  const hopeful = action === 'hopeful';
  const turning = action === 'spin' || action === 'celebrate';
  const closedEyes = action === 'petting' || action === 'belly' || action === 'bathe' || action === 'nuzzle';
  const cheerful = action === 'happy' || action === 'wiggle' || action === 'jump' || action === 'leap'
    || action === 'spin' || action === 'celebrate' || action === 'proud' || (mood === 'happy' && !sleeping);

  const body: GoldenBodyKey = mood === 'starving' ? 'starving' : mood === 'thin' ? 'thin' : 'full';
  const bodySrc = body === 'starving' ? GOLDEN_RIG_PARTS['body-starving'].src
    : body === 'thin' ? GOLDEN_RIG_PARTS['body-thin'].src
      : GOLDEN_RIG_PARTS['body-full'].src;

  let eyes: GoldenEyeKey;
  if (sleeping) eyes = 'sleeping';
  else if (closedEyes) eyes = 'closed';
  else if (hopeful) eyes = 'hopeful';
  else if (sad && !cheerful && !eating) eyes = 'sad';
  else eyes = 'happy';

  let mouth: GoldenMouthKey;
  if (action === 'lick') mouth = 'lick';
  else if (eating || cheerful) mouth = 'happy';
  else if (sad && !sleeping && !closedEyes && !hopeful) mouth = 'sad';
  else mouth = 'content';

  return {
    body,
    bodySrc,
    eyes,
    eyeFarSrc: eyes === 'happy' ? GOLDEN_RIG_PARTS['eye-far-happy'].src
      : eyes === 'sad' ? GOLDEN_RIG_PARTS['eye-far-sad'].src
        : eyes === 'hopeful' ? GOLDEN_RIG_PARTS['eye-far-hopeful'].src
          : undefined,
    eyeNearSrc: eyes === 'happy' ? GOLDEN_RIG_PARTS['eye-near-happy'].src
      : eyes === 'sad' ? GOLDEN_RIG_PARTS['eye-near-sad'].src
        : eyes === 'hopeful' ? GOLDEN_RIG_PARTS['eye-near-hopeful'].src
          : undefined,
    browsSrc: eyes === 'sad' ? GOLDEN_RIG_PARTS['brows-sad'].src
      : eyes === 'hopeful' ? GOLDEN_RIG_PARTS['brows-hopeful'].src
        : undefined,
    closedEyesSrc: eyes === 'closed' ? GOLDEN_RIG_PARTS['eyes-closed'].src
      : eyes === 'sleeping' ? GOLDEN_RIG_PARTS['eyes-sleeping'].src
        : undefined,
    mouth,
    mouthSrc: mouth === 'happy' || mouth === 'lick' ? GOLDEN_RIG_PARTS['mouth-happy'].src
      : mouth === 'sad' ? GOLDEN_RIG_PARTS['mouth-sad'].src
        : undefined,
    tongueSrc: mouth === 'lick' ? GOLDEN_RIG_PARTS['tongue-lick'].src : undefined,
    frontSrc: turning ? GOLDEN_RIG_PARTS.front.src : undefined,
    sad,
    turning,
    sleeping,
    closedEyes,
    hopeful,
    cheerful,
  };
}

function rectStyle(part: LayerRect): CSSProperties {
  return {
    left: `${part.left}%`,
    top: `${part.top}%`,
    width: `${part.width}%`,
    height: `${part.height}%`,
  };
}

function pivotStyle(pivot: PivotPoint): CSSProperties {
  return { transformOrigin: `${pivot[0]}% ${pivot[1]}%` };
}

function ClayPart({
  part,
  className,
  partName,
  layerKey,
  eager = false,
}: {
  part: LayerRect;
  className?: string;
  partName: string;
  layerKey?: string;
  eager?: boolean;
}) {
  return (
    <img
      src={part.src}
      alt=""
      aria-hidden="true"
      draggable={false}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      data-clay-part={partName}
      data-layer={layerKey}
      className={['pup-clay-img', className].filter(Boolean).join(' ')}
      style={rectStyle(part)}
    />
  );
}

function CosmeticOverlay({
  pose,
  cosmetics,
  paintId,
  slotFilter,
}: {
  pose: 'profile' | 'front';
  cosmetics?: Partial<Record<CosmeticSlot, string>>;
  paintId: string;
  slotFilter?: CosmeticSlot;
}) {
  if (!cosmetics) return null;
  const anchors = GOLDEN_COSMETIC_ANCHORS[pose];
  const entries: Array<{ slot: CosmeticSlot; id: string; transform: string }> = [];
  const neck = cosmetics.neck;
  const head = cosmetics.head;
  const face = cosmetics.face;

  if ((!slotFilter || slotFilter === 'neck') && neck && neck in anchors.neck) {
    entries.push({ slot: 'neck', id: neck, transform: anchors.neck[neck as keyof typeof anchors.neck] });
  }
  if ((!slotFilter || slotFilter === 'head') && head && head in anchors.head) {
    entries.push({ slot: 'head', id: head, transform: anchors.head[head as keyof typeof anchors.head] });
  }
  if ((!slotFilter || slotFilter === 'face') && face && face in anchors.face) {
    entries.push({ slot: 'face', id: face, transform: anchors.face[face as keyof typeof anchors.face] });
  }
  if (!entries.length) return null;

  return (
    <svg
      className="pup-clay-overlay"
      viewBox="0 0 320 218"
      aria-hidden="true"
      data-layer={slotFilter ? `cosmetic-${slotFilter}` : undefined}
    >
      <defs>
        <CosmeticPaint id={paintId} />
      </defs>
      {entries.map(({ slot, id, transform }) => (
        <g key={`${slot}-${id}`} data-cosmetic-slot={slot} data-cosmetic={id} transform={transform}>
          <Cosmetic id={id} paint={paintId} />
        </g>
      ))}
    </svg>
  );
}

function Fly({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(-19)`}>
      <ellipse cx="-3.6" cy="-2.5" rx="4.3" ry="2.3" transform="rotate(35 -3.6 -2.5)" fill="#f3f5d6" stroke="#7f875b" strokeWidth=".7" />
      <ellipse cx="4" cy="-3" rx="4.5" ry="2.4" transform="rotate(-32 4 -3)" fill="#f3f5d6" stroke="#7f875b" strokeWidth=".7" />
      <ellipse cy="1" rx="2.8" ry="3.6" fill="#564346" />
      <circle cx=".5" cy="-1.5" r=".9" fill="#dfce95" />
    </g>
  );
}

export function GoldenClayPuppy({
  mood,
  stinky = false,
  cosmetics,
  action = 'idle',
  size = 320,
  className,
  title,
}: Omit<PuppyProps, 'breed'>) {
  const id = `pup${useId()}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const paused = useOffscreenPause(rootRef);
  const rig = resolveGoldenRig(mood, action);

  const bodyPart = rig.body === 'starving' ? GOLDEN_RIG_PARTS['body-starving']
    : rig.body === 'thin' ? GOLDEN_RIG_PARTS['body-thin']
      : GOLDEN_RIG_PARTS['body-full'];
  const eyeFarPart = rig.eyes === 'happy' ? GOLDEN_RIG_PARTS['eye-far-happy']
    : rig.eyes === 'sad' ? GOLDEN_RIG_PARTS['eye-far-sad']
      : rig.eyes === 'hopeful' ? GOLDEN_RIG_PARTS['eye-far-hopeful']
        : null;
  const eyeNearPart = rig.eyes === 'happy' ? GOLDEN_RIG_PARTS['eye-near-happy']
    : rig.eyes === 'sad' ? GOLDEN_RIG_PARTS['eye-near-sad']
      : rig.eyes === 'hopeful' ? GOLDEN_RIG_PARTS['eye-near-hopeful']
        : null;
  const browsPart = rig.eyes === 'sad' ? GOLDEN_RIG_PARTS['brows-sad']
    : rig.eyes === 'hopeful' ? GOLDEN_RIG_PARTS['brows-hopeful']
      : null;
  const closedPart = rig.eyes === 'closed' ? GOLDEN_RIG_PARTS['eyes-closed']
    : rig.eyes === 'sleeping' ? GOLDEN_RIG_PARTS['eyes-sleeping']
      : null;
  const mouthPart = rig.mouth === 'happy' || rig.mouth === 'lick' ? GOLDEN_RIG_PARTS['mouth-happy']
    : rig.mouth === 'sad' ? GOLDEN_RIG_PARTS['mouth-sad']
      : null;

  const headPoseClass = rig.sad
    ? (mood === 'starving' ? 'pup-clay-head-pose is-starving' : 'pup-clay-head-pose is-sad')
    : rig.sleeping
      ? 'pup-clay-head-pose is-sleeping'
      : 'pup-clay-head-pose';

  const earSadClass = rig.sad ? 'is-sad' : '';
  const showRumble = rig.sad && !rig.sleeping && (mood === 'hungry' || rig.hopeful || action === 'nuzzle');
  const showSoap = action === 'bathe' || action === 'shake';

  return (
    <div
      ref={rootRef}
      className={['pup-art', 'pup-clay', className].filter(Boolean).join(' ')}
      data-breed="golden"
      data-mood={mood}
      data-action={action}
      data-sad={rig.sad}
      data-paused={paused ? 'true' : undefined}
      style={{ '--pup-size': `${size}px` } as CSSProperties}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title || undefined}
    >
      {/* Contact shadow scales & fades during jump / leap / celebrate / spin */}
      <svg
        className="pup-clay-overlay pup-ground"
        viewBox="0 0 320 218"
        aria-hidden="true"
        style={pivotStyle(GOLDEN_RIG_PIVOTS.ground)}
      >
        <defs>
          <radialGradient id={`${id}-shadow`}>
            <stop stopColor="#5c3332" stopOpacity=".34" />
            <stop offset="1" stopColor="#5c3332" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="143" cy="200" rx="112" ry="14" fill={`url(#${id}-shadow)`} />
        <ellipse cx="141" cy="199" rx="76" ry="6.5" fill={`url(#${id}-shadow)`} />
      </svg>

      <div
        className="pup-figure"
        style={pivotStyle(action === 'belly' ? GOLDEN_RIG_PIVOTS.figureBelly : GOLDEN_RIG_PIVOTS.figure)}
      >
        <div className="pup-profile" style={pivotStyle(GOLDEN_RIG_PIVOTS.profile)}>
          {/* 1. Tail sits behind rump with extended root overlap */}
          <div className="pup-clay-layer pup-tail" data-layer="tail" style={pivotStyle(GOLDEN_RIG_PIVOTS.tail)}>
            <ClayPart part={GOLDEN_RIG_PARTS.tail} partName="tail" eager />
          </div>

          {/* 2. Torso + paws (swaps full / thin / starving cleanly, with upward neck-ruff overlap) */}
          <div className="pup-clay-layer pup-body" data-layer="body" style={pivotStyle(GOLDEN_RIG_PIVOTS.body)}>
            <ClayPart part={bodyPart} partName={`body-${rig.body}`} eager={rig.body === 'full'} />
          </div>

          {/* 3. Head group: pivots deep in neck ruff, inherits --pet-lean + head tilts + sad droop */}
          <div className="pup-clay-layer pup-head" style={pivotStyle(GOLDEN_RIG_PIVOTS.head)}>
            <div className={headPoseClass} style={pivotStyle(GOLDEN_RIG_PIVOTS.head)}>
              {/* 3a. Far ear sits behind cranium */}
              <div
                className={`pup-clay-layer pup-clay-ear-far-pose ${earSadClass}`}
                style={pivotStyle(GOLDEN_RIG_PIVOTS.earFar)}
              >
                <div
                  className="pup-clay-layer pup-ear-far"
                  data-layer="ear-far"
                  style={pivotStyle(GOLDEN_RIG_PIVOTS.earFar)}
                >
                  <ClayPart part={GOLDEN_RIG_PARTS['ear-far']} partName="ear-far" eager />
                </div>
              </div>

              {/* 3b. Sculpted clay head + rounded temple backing behind ears */}
              <ClayPart part={GOLDEN_RIG_PARTS.head} partName="head" layerKey="head" eager />

              {/* 3c. Neck cosmetic sits cleanly on the fluffy neck ruff below the chin */}
              <CosmeticOverlay pose="profile" cosmetics={cosmetics} paintId={`${id}-neck`} slotFilter="neck" />

              {/* 3d. Mouth & lick tongue */}
              <div className="pup-clay-layer pup-mouth" data-layer="mouth" style={pivotStyle(GOLDEN_RIG_PIVOTS.mouth)}>
                {mouthPart && (
                  <ClayPart
                    part={mouthPart}
                    partName={`mouth-${rig.mouth === 'lick' ? 'happy' : rig.mouth}`}
                    eager={rig.mouth === 'happy'}
                  />
                )}
                {rig.mouth === 'lick' && (
                  <div
                    className="pup-clay-layer pup-tongue"
                    data-layer="tongue"
                    style={pivotStyle(GOLDEN_RIG_PIVOTS.tongue)}
                  >
                    <ClayPart part={GOLDEN_RIG_PARTS['tongue-lick']} partName="tongue-lick" />
                  </div>
                )}
              </div>

              {/* 3e. Brows & eyes (open blinkable eyes + optional brows, or closed/sleeping clay eyelids) */}
              <div className="pup-clay-layer pup-eyes">
                {browsPart && (
                  <ClayPart part={browsPart} partName={`brows-${rig.eyes}`} layerKey="brows" />
                )}
                {closedPart ? (
                  <ClayPart part={closedPart} partName={`eyes-${rig.eyes}`} layerKey="eyes" />
                ) : (
                  <div className="pup-clay-layer" data-layer="eyes">
                    {eyeFarPart && (
                      <div
                        className="pup-clay-eye-box pup-eye pup-eye-far"
                        style={rectStyle(eyeFarPart)}
                      >
                        <img
                          src={eyeFarPart.src}
                          alt=""
                          aria-hidden="true"
                          draggable={false}
                          loading={rig.eyes === 'happy' ? 'eager' : 'lazy'}
                          decoding="async"
                          data-clay-part={`eye-far-${rig.eyes}`}
                          className="pup-clay-eye-img"
                        />
                      </div>
                    )}
                    {eyeNearPart && (
                      <div
                        className="pup-clay-eye-box pup-eye pup-eye-near"
                        style={rectStyle(eyeNearPart)}
                      >
                        <img
                          src={eyeNearPart.src}
                          alt=""
                          aria-hidden="true"
                          draggable={false}
                          loading={rig.eyes === 'happy' ? 'eager' : 'lazy'}
                          decoding="async"
                          data-clay-part={`eye-near-${rig.eyes}`}
                          className="pup-clay-eye-img"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 3f. Near ear sits above cheek */}
              <div
                className={`pup-clay-layer pup-clay-ear-near-pose ${earSadClass}`}
                style={pivotStyle(GOLDEN_RIG_PIVOTS.earNear)}
              >
                <div
                  className="pup-clay-layer pup-ear-near"
                  data-layer="ear-near"
                  style={pivotStyle(GOLDEN_RIG_PIVOTS.earNear)}
                >
                  <ClayPart part={GOLDEN_RIG_PARTS['ear-near']} partName="ear-near" eager />
                </div>
              </div>

              {/* 3g. Head (party-hat / grad-cap) & face (glasses) cosmetics */}
              <CosmeticOverlay pose="profile" cosmetics={cosmetics} paintId={`${id}-head`} slotFilter="head" />
              <CosmeticOverlay pose="profile" cosmetics={cosmetics} paintId={`${id}-face`} slotFilter="face" />

              {/* Head soap lather rides with the head during bathe & shake */}
              {showSoap && (
                <svg className="pup-clay-overlay" viewBox="0 0 320 218" aria-hidden="true">
                  <g className="pup-soap" fill="#edfff8" stroke="#b6dcd0" strokeWidth="1.25">
                    <path transform="translate(12 -32)" d="M73 80Q67 76 72 71Q76 67 81 70Q81 62 88 61Q94 59 98 65Q104 60 110 64Q116 66 116 71Q125 70 127 77Q118 82 110 78Q103 84 96 79Q88 83 82 79Q76 83 73 80Z" />
                    <path transform="translate(12 -32)" d="M84 70q2-6 7-5m14 4q4-3 7 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
                  </g>
                </svg>
              )}
            </div>
          </div>

          {/* Hungry tummy rumble & back soap lather overlays */}
          {(showRumble || showSoap) && (
            <svg className="pup-clay-overlay" viewBox="0 0 320 218" aria-hidden="true">
              {showRumble && (
                <g className="pup-rumble" transform="translate(-4 24)" fill="none" stroke="#8e5745" strokeWidth="2.1" strokeLinecap="round">
                  <path d="M185 104q8-8 16-2m-13-6q6-6 12-4m-9 2 2-6" />
                </g>
              )}
              {showSoap && (
                <g className="pup-soap" fill="#edfff8" stroke="#b6dcd0" strokeWidth="1.25">
                  <path transform="translate(2 -6)" d="M174 120Q168 116 175 112Q180 109 184 112Q185 106 192 106Q198 104 202 111Q213 109 214 115Q214 120 205 119Q199 124 192 119Q184 123 180 119Z" opacity=".92" />
                </g>
              )}
            </svg>
          )}
        </div>

        {/* Front turnaround view (lazy-loaded only during spin & celebrate) */}
        {rig.turning && (
          <div className="pup-clay-layer pup-front" style={pivotStyle(GOLDEN_RIG_PIVOTS.front)}>
            <ClayPart part={GOLDEN_RIG_PARTS.front} partName="front" />
            <CosmeticOverlay pose="front" cosmetics={cosmetics} paintId={`${id}-front`} />
          </div>
        )}
      </div>

      {/* Stinky overlay (crisp animated SVG waves & orbiting flies) */}
      {stinky && (
        <svg className="pup-clay-overlay" viewBox="0 0 320 218" aria-hidden="true">
          <g fill="none" stroke="#768842" strokeWidth="3" strokeLinecap="round">
            <path className="pup-stink" d="M180 78c-14-12 12-16 0-28s4-16 6-20" />
            <path className="pup-stink pup-stink-later" d="M202 88c-14-12 12-16 0-28s4-16 6-20" />
            <path className="pup-stink" d="M223 80c-9-9 8-11 0-20s1-12 4-15" opacity=".57" />
          </g>
          <g className="pup-fly"><Fly x={165} y={44} /></g>
          <g className="pup-fly pup-fly-other"><Fly x={242} y={50} /></g>
        </svg>
      )}
    </div>
  );
}
