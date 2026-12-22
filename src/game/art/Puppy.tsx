import type { Ref } from 'react';
import { resolveCosmeticId, type CosmeticSlot, type PuppyBreed } from '../catalog';
import { ITEM_SPRITES } from './ItemArt';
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

export const BREED_EXPRESSIONS: Record<PuppyBreed, Record<ClayExpression, string>> = {
  golden: { idle: honeyIdleUrl, happy: honeyHappyUrl, cozy: honeyCozyUrl },
  cocoa: { idle: mochaIdleUrl, happy: mochaHappyUrl, cozy: mochaCozyUrl },
  spotty: { idle: pepperIdleUrl, happy: pepperHappyUrl, cozy: pepperCozyUrl },
};

export type ClayExpression = 'idle' | 'happy' | 'cozy';

export interface PuppyProps {
  breed: PuppyBreed;
  cosmetics?: Partial<Record<CosmeticSlot, string>>;
  expression?: ClayExpression;
  size?: number;
  title?: string;
  leanRef?: Ref<HTMLSpanElement>;
}

// The coats share a 560px square canvas. Positions refer to the padded
// accessory images, including their transparent margins.
const fit: Record<string, [left: number, top: number, width: number, angle: number]> = {
  'scarf-knit': [24, 41, 40, 4],
  'bandana-star': [28, 43, 32, 4],
  bowtie: [32, 43, 21, 6],
  goggles: [23.5, 8.5, 40, -5],
  beret: [26, -5, 37, 4],
  'crown-gold': [30, -3, 30, 12],
};

export function Puppy({ breed, cosmetics, expression = 'idle', size, title, leanRef }: PuppyProps) {
  return (
    <span
      className="pup-art"
      style={{ width: size ?? '100%' }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={!title || undefined}
    >
      <span className="pup-ground" />
      <span className="pup-lean" ref={leanRef}>
        <span className="pup-body">
          <img className="pup-pose" src={BREED_EXPRESSIONS[breed][expression]} alt="" draggable={false} />
          {(['neck', 'face', 'head'] as const).map(slot => {
            const id = resolveCosmeticId(cosmetics?.[slot] ?? '');
            if (!Object.hasOwn(fit, id)) return null;
            const [left, top, width, angle] = fit[id];
            return (
              <img
                key={slot}
                className="pup-accessory"
                src={ITEM_SPRITES[id]}
                data-cosmetic={id}
                alt=""
                draggable={false}
                style={{
                  left: `${left}%`, top: `${top}%`, width: `${width}%`,
                  rotate: `${angle}deg`, scale: slot === 'face' ? '-1 1' : undefined,
                }}
              />
            );
          })}
        </span>
      </span>
    </span>
  );
}
