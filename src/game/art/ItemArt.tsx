import './game-art.css';

import itemTreatUrl from './clay/item-treat.webp';
import accScarfUrl from './clay/acc-scarf-knit.webp';
import accBandanaUrl from './clay/acc-bandana-star.webp';
import accBowtieUrl from './clay/acc-bowtie.webp';
import accBeretUrl from './clay/acc-beret.webp';
import accCrownUrl from './clay/acc-crown-gold.webp';
import accGogglesUrl from './clay/acc-goggles.webp';

export interface ItemArtProps {
  id: string;
  size?: number;
  className?: string;
}

export const ITEM_SPRITES: Readonly<Record<string, string>> = {
  treat: itemTreatUrl,
  'scarf-knit': accScarfUrl,
  'bandana-star': accBandanaUrl,
  bowtie: accBowtieUrl,
  beret: accBeretUrl,
  'crown-gold': accCrownUrl,
  goggles: accGogglesUrl,
};

export function ItemArt({ id, size = 72, className }: ItemArtProps) {
  if (!Object.hasOwn(ITEM_SPRITES, id)) return null;
  return (
    <img
      src={ITEM_SPRITES[id]}
      alt=""
      width={size}
      height={size}
      className={['item-art', className].filter(Boolean).join(' ')}
      decoding="async"
      draggable={false}
    />
  );
}
