import { useId, useRef, type CSSProperties } from 'react';
import { resolveCosmeticId, type CosmeticSlot, type PuppyBreed, type PuppyMood } from '../catalog';
import { useOffscreenPause } from './useOffscreenPause';
import './game-art.css';

import honeyIdleUrl from './clay/honey-idle.webp';
import honeyHappyUrl from './clay/honey-happy.webp';
import honeyCozyUrl from './clay/honey-cozy.webp';
import mochaIdleUrl from './clay/mocha-idle.webp';
import mochaHappyUrl from './clay/mocha-happy.webp';
import mochaCozyUrl from './clay/mocha-cozy.webp';
import pepperIdleUrl from './clay/pepper-idle.webp';
import pepperHappyUrl from './clay/pepper-happy.webp';
import pepperCozyUrl from './clay/pepper-cozy.webp';

import accScarfUrl from './clay/acc-scarf-knit.webp';
import accBandanaUrl from './clay/acc-bandana-star.webp';
import accBowtieUrl from './clay/acc-bowtie.webp';
import accBeretUrl from './clay/acc-beret.webp';
import accCrownUrl from './clay/acc-crown-gold.webp';
import accGogglesUrl from './clay/acc-goggles.webp';

export type PuppyAction =
  | 'idle'
  | 'happy'
  | 'eating'
  | 'cozy'
  | 'petting'
  | 'hop'
  | 'wiggle'
  | 'joy'
  | 'proud'
  | 'hopeful';

export type ClayExpression = 'idle' | 'happy' | 'cozy';

export interface PuppyProps {
  breed: PuppyBreed;
  mood: PuppyMood;
  cosmetics?: Partial<Record<CosmeticSlot, string>>;
  action?: PuppyAction;
  size?: number;
  className?: string;
  title?: string;
}

export const BREED_EXPRESSIONS: Record<PuppyBreed, Record<ClayExpression, string>> = {
  golden: { idle: honeyIdleUrl, happy: honeyHappyUrl, cozy: honeyCozyUrl },
  cocoa: { idle: mochaIdleUrl, happy: mochaHappyUrl, cozy: mochaCozyUrl },
  spotty: { idle: pepperIdleUrl, happy: pepperHappyUrl, cozy: pepperCozyUrl },
};

export interface CosmeticAnchor {
  slot: CosmeticSlot;
  src: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  rotateDeg: number;
  zIndex: number;
}

/**
 * Tailored percentage anchors verified across Honey, Mocha, and Pepper on the shared 1:1 clay canvas.
 * Every accessory sits flush on the puppy's crown, brow, or neck with a grounded soft contact shadow.
 */
export const CLAY_COSMETIC_ANCHORS: Readonly<Record<string, CosmeticAnchor>> = {
  'scarf-knit': { slot: 'neck', src: accScarfUrl, leftPct: 25.5, topPct: 42.5, widthPct: 41.0, rotateDeg: 4, zIndex: 3 },
  'bandana-star': { slot: 'neck', src: accBandanaUrl, leftPct: 27.5, topPct: 43.5, widthPct: 35.0, rotateDeg: 4, zIndex: 3 },
  bowtie: { slot: 'neck', src: accBowtieUrl, leftPct: 32.0, topPct: 44.0, widthPct: 22.0, rotateDeg: 5, zIndex: 3 },
  goggles: { slot: 'face', src: accGogglesUrl, leftPct: 26.5, topPct: 11.5, widthPct: 36.0, rotateDeg: 10, zIndex: 4 },
  beret: { slot: 'head', src: accBeretUrl, leftPct: 30.5, topPct: 4.5, widthPct: 31.0, rotateDeg: 5, zIndex: 5 },
  'crown-gold': { slot: 'head', src: accCrownUrl, leftPct: 33.5, topPct: 5.0, widthPct: 25.0, rotateDeg: 5, zIndex: 5 },
};

export function resolveExpression(mood: PuppyMood, action: PuppyAction): ClayExpression {
  if (action === 'happy' || action === 'eating' || action === 'hop' || action === 'joy' || action === 'proud') {
    return 'happy';
  }
  if (action === 'cozy' || action === 'petting') {
    return 'cozy';
  }
  if (action === 'idle' && mood === 'cozy') {
    return 'cozy';
  }
  return 'idle';
}

const SLOTS_PAINT_ORDER: readonly CosmeticSlot[] = ['neck', 'face', 'head'];

export function Puppy({
  breed,
  mood,
  cosmetics,
  action = 'idle',
  size = 320,
  className,
  title,
}: PuppyProps) {
  const uid = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const paused = useOffscreenPause(rootRef);
  const expression = resolveExpression(mood, action);
  const sprites = BREED_EXPRESSIONS[breed];

  const equippedList: Array<{ id: string; anchor: CosmeticAnchor }> = [];
  if (cosmetics) {
    for (const slot of SLOTS_PAINT_ORDER) {
      const raw = cosmetics[slot];
      if (!raw) continue;
      const canonical = resolveCosmeticId(raw);
      const anchor = CLAY_COSMETIC_ANCHORS[canonical];
      if (anchor) equippedList.push({ id: canonical, anchor });
    }
  }

  return (
    <div
      ref={rootRef}
      id={uid}
      className={['pup-art', 'pup-clay', className].filter(Boolean).join(' ')}
      data-breed={breed}
      data-mood={mood}
      data-action={action}
      data-expression={expression}
      data-paused={paused ? 'true' : undefined}
      style={{ '--pup-size': `${size}px` } as CSSProperties}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      <div className="pup-ground" aria-hidden="true" />
      <div className="pup-figure">
        <div className="pup-body">
          {(['idle', 'happy', 'cozy'] as const).map((exprKey) => (
            <img
              key={exprKey}
              src={sprites[exprKey]}
              alt=""
              className={`pup-pose-img${expression === exprKey ? ' is-active' : ''}`}
              data-clay-expr={exprKey}
              decoding="async"
              loading={exprKey === 'idle' ? 'eager' : 'lazy'}
              draggable={false}
            />
          ))}
          {equippedList.map(({ id, anchor }) => (
            <img
              key={anchor.slot}
              src={anchor.src}
              alt=""
              className="pup-acc-img"
              data-cosmetic-slot={anchor.slot}
              data-cosmetic={id}
              style={{
                left: `${anchor.leftPct}%`,
                top: `${anchor.topPct}%`,
                width: `${anchor.widthPct}%`,
                transform: `rotate(${anchor.rotateDeg}deg)`,
                zIndex: anchor.zIndex,
              }}
              decoding="async"
              draggable={false}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
