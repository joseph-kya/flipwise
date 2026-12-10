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

type LayerRect = { left: number; top: number; width: number; height: number; src: string };

const PARTS = {
  'body-full': { left: 12.204, top: 46.001, width: 61.597, height: 47.367, src: bodyFullUrl },
  'body-thin': { left: 12.124, top: 46.351, width: 61.676, height: 47.017, src: bodyThinUrl },
  'body-starving': { left: 12.124, top: 46.001, width: 61.756, height: 47.367, src: bodyStarvingUrl },
  tail: { left: 63.627, top: 29.201, width: 15.419, height: 33.134, src: tailUrl },
  'ear-far': { left: 13.634, top: 18.001, width: 12.717, height: 30.45, src: earFarUrl },
  head: { left: 18.96, top: 13.101, width: 31.553, height: 49.35, src: headUrl },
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
  front: { left: 27.103, top: 11.468, width: 45.795, height: 83.301, src: frontUrl },
} as const satisfies Record<string, LayerRect>;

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
      'party-hat': 'translate(71 -22) rotate(-6 50 78) scale(.76 .76)',
      'grad-cap': 'translate(61 -18) rotate(-5 50 68) scale(.96 .84)',
    },
    face: {
      glasses: 'translate(57.5 25.4) rotate(4.4 50 50) scale(.97 .97)',
    },
  },
  front: {
    neck: {
      'bandana-red': 'translate(112 101) scale(.96 .68)',
      'collar-gold': 'translate(112 101) scale(.96 .68)',
      bowtie: 'translate(127 95) scale(.66 .65)',
    },
    head: {
      'party-hat': 'translate(122 -21) scale(.76 .76)',
      'grad-cap': 'translate(112 -17) scale(.96 .84)',
    },
    face: {
      glasses: 'translate(112.5 24.3) scale(.955 .955)',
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
  const bodySrc = body === 'starving' ? PARTS['body-starving'].src
    : body === 'thin' ? PARTS['body-thin'].src
      : PARTS['body-full'].src;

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
    eyeFarSrc: eyes === 'happy' ? PARTS['eye-far-happy'].src
      : eyes === 'sad' ? PARTS['eye-far-sad'].src
        : eyes === 'hopeful' ? PARTS['eye-far-hopeful'].src
          : undefined,
    eyeNearSrc: eyes === 'happy' ? PARTS['eye-near-happy'].src
      : eyes === 'sad' ? PARTS['eye-near-sad'].src
        : eyes === 'hopeful' ? PARTS['eye-near-hopeful'].src
          : undefined,
    browsSrc: eyes === 'sad' ? PARTS['brows-sad'].src
      : eyes === 'hopeful' ? PARTS['brows-hopeful'].src
        : undefined,
    closedEyesSrc: eyes === 'closed' ? PARTS['eyes-closed'].src
      : eyes === 'sleeping' ? PARTS['eyes-sleeping'].src
        : undefined,
    mouth,
    mouthSrc: mouth === 'happy' || mouth === 'lick' ? PARTS['mouth-happy'].src
      : mouth === 'sad' ? PARTS['mouth-sad'].src
        : undefined,
    tongueSrc: mouth === 'lick' ? PARTS['tongue-lick'].src : undefined,
    frontSrc: turning ? PARTS.front.src : undefined,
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

function ClayPart({
  part,
  className,
  partName,
  eager = false,
}: {
  part: LayerRect;
  className?: string;
  partName: string;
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
    <svg className="pup-clay-overlay" viewBox="0 0 320 218" aria-hidden="true">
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

  const bodyPart = rig.body === 'starving' ? PARTS['body-starving']
    : rig.body === 'thin' ? PARTS['body-thin']
      : PARTS['body-full'];
  const eyeFarPart = rig.eyes === 'happy' ? PARTS['eye-far-happy']
    : rig.eyes === 'sad' ? PARTS['eye-far-sad']
      : rig.eyes === 'hopeful' ? PARTS['eye-far-hopeful']
        : null;
  const eyeNearPart = rig.eyes === 'happy' ? PARTS['eye-near-happy']
    : rig.eyes === 'sad' ? PARTS['eye-near-sad']
      : rig.eyes === 'hopeful' ? PARTS['eye-near-hopeful']
        : null;
  const browsPart = rig.eyes === 'sad' ? PARTS['brows-sad']
    : rig.eyes === 'hopeful' ? PARTS['brows-hopeful']
      : null;
  const closedPart = rig.eyes === 'closed' ? PARTS['eyes-closed']
    : rig.eyes === 'sleeping' ? PARTS['eyes-sleeping']
      : null;
  const mouthPart = rig.mouth === 'happy' || rig.mouth === 'lick' ? PARTS['mouth-happy']
    : rig.mouth === 'sad' ? PARTS['mouth-sad']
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
      <svg className="pup-clay-overlay pup-ground" viewBox="0 0 320 218" aria-hidden="true">
        <defs>
          <radialGradient id={`${id}-shadow`}>
            <stop stopColor="#5c3332" stopOpacity=".34" />
            <stop offset="1" stopColor="#5c3332" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="145" cy="200" rx="112" ry="14" fill={`url(#${id}-shadow)`} />
        <ellipse cx="141" cy="199" rx="76" ry="6.5" fill={`url(#${id}-shadow)`} />
      </svg>

      <div className="pup-figure">
        <div className="pup-profile">
          {/* Tail sits behind rump */}
          <div className="pup-clay-layer pup-tail">
            <ClayPart part={PARTS.tail} partName="tail" eager />
          </div>

          {/* Torso + paws (swaps full / thin / starving cleanly) */}
          <div className="pup-clay-layer pup-body">
            <ClayPart part={bodyPart} partName={`body-${rig.body}`} eager={rig.body === 'full'} />
          </div>

          {/* Belly rub soft paw-pad highlight overlay */}
          {action === 'belly' && (
            <svg className="pup-clay-overlay pup-belly-details" viewBox="0 0 320 218" aria-hidden="true">
              <g fill="#c97d7e" opacity=".76">
                <path d="M120 185Q126 179 132 185Q136 190 131 192Q123 195 119 191Q117 188 120 185Z" />
                <ellipse cx="115" cy="186" rx="2.3" ry="2.7" />
                <ellipse cx="119" cy="181" rx="2.3" ry="2.5" />
                <ellipse cx="125" cy="179" rx="2.1" ry="2.4" />
                <path d="M196 183Q202 178 208 183Q213 188 207 191Q200 193 195 190Q192 187 196 183Z" />
                <ellipse cx="191" cy="184" rx="2.1" ry="2.5" />
                <ellipse cx="195" cy="178" rx="2" ry="2.4" />
                <ellipse cx="201" cy="176" rx="2.1" ry="2.5" />
              </g>
            </svg>
          )}

          {/* Head group: pivots on neck center, inherits --pet-lean + head tilts + sad droop */}
          <div className="pup-clay-layer pup-head">
            <div className={headPoseClass}>
              {/* Far ear sits behind cranium */}
              <div className={`pup-clay-layer pup-clay-ear-far-pose ${earSadClass}`}>
                <div className="pup-clay-layer pup-ear-far">
                  <ClayPart part={PARTS['ear-far']} partName="ear-far" eager />
                </div>
              </div>

              {/* Sculpted clay head + nose + closed content smile + clean fur eyelids */}
              <ClayPart part={PARTS.head} partName="head" eager />

              {/* Neck cosmetic sits cleanly on the fluffy neck ruff below the chin */}
              <CosmeticOverlay pose="profile" cosmetics={cosmetics} paintId={`${id}-neck`} slotFilter="neck" />

              {/* Mouth & lick tongue */}
              <div className="pup-clay-layer pup-mouth">
                {mouthPart && (
                  <ClayPart
                    part={mouthPart}
                    partName={`mouth-${rig.mouth === 'lick' ? 'happy' : rig.mouth}`}
                    eager={rig.mouth === 'happy'}
                  />
                )}
                {rig.mouth === 'lick' && (
                  <div className="pup-clay-layer pup-tongue">
                    <ClayPart part={PARTS['tongue-lick']} partName="tongue-lick" />
                  </div>
                )}
              </div>

              {/* Eyes (open blinkable eyes + optional brows, or closed/sleeping clay eyelids) */}
              <div className="pup-clay-layer pup-eyes">
                {browsPart && (
                  <ClayPart part={browsPart} partName={`brows-${rig.eyes}`} />
                )}
                {closedPart ? (
                  <ClayPart part={closedPart} partName={`eyes-${rig.eyes}`} />
                ) : (
                  <>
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
                  </>
                )}
              </div>

              {/* Near ear sits above cheek */}
              <div className={`pup-clay-layer pup-clay-ear-near-pose ${earSadClass}`}>
                <div className="pup-clay-layer pup-ear-near">
                  <ClayPart part={PARTS['ear-near']} partName="ear-near" eager />
                </div>
              </div>

              {/* Head (party-hat / grad-cap) & face (glasses) cosmetics */}
              <CosmeticOverlay pose="profile" cosmetics={cosmetics} paintId={`${id}-head`} slotFilter="head" />
              <CosmeticOverlay pose="profile" cosmetics={cosmetics} paintId={`${id}-face`} slotFilter="face" />
            </div>
          </div>

          {/* Hungry tummy rumble & bath soap foam overlays */}
          {(showRumble || showSoap) && (
            <svg className="pup-clay-overlay" viewBox="0 0 320 218" aria-hidden="true">
              {showRumble && (
                <g className="pup-rumble" transform="translate(8 -2)" fill="none" stroke="#8e5745" strokeWidth="2.1" strokeLinecap="round">
                  <path d="M185 104q8-8 16-2m-13-6q6-6 12-4m-9 2 2-6" />
                </g>
              )}
              {showSoap && (
                <g className="pup-soap" fill="#edfff8" stroke="#b6dcd0" strokeWidth="1.25">
                  <path transform="translate(12 -32)" d="M73 80Q67 76 72 71Q76 67 81 70Q81 62 88 61Q94 59 98 65Q104 60 110 64Q116 66 116 71Q125 70 127 77Q118 82 110 78Q103 84 96 79Q88 83 82 79Q76 83 73 80Z" />
                  <path transform="translate(8 -14)" d="M174 120Q168 116 175 112Q180 109 184 112Q185 106 192 106Q198 104 202 111Q213 109 214 115Q214 120 205 119Q199 124 192 119Q184 123 180 119Z" opacity=".92" />
                  <path transform="translate(12 -32)" d="M84 70q2-6 7-5m14 4q4-3 7 0" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
                </g>
              )}
            </svg>
          )}
        </div>

        {/* Front turnaround view (lazy-loaded only during spin & celebrate) */}
        {rig.turning && (
          <div className="pup-clay-layer pup-front">
            <ClayPart part={PARTS.front} partName="front" />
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
