/** Stable coat and accessory IDs are stored in the v1 puppy ledger. */
export type GameKind = 'puppy';

export type PuppyBreed = 'golden' | 'cocoa' | 'spotty';
export const PUPPY_BREEDS: ReadonlyArray<{ id: PuppyBreed; name: string }> = [
  { id: 'golden', name: 'Honey' },
  { id: 'cocoa', name: 'Mocha' },
  { id: 'spotty', name: 'Pepper' },
];

/** Cosmetics occupy one slot each; equipping replaces what is in that slot. */
export type CosmeticSlot = 'neck' | 'head' | 'face';

export interface CosmeticItem {
  id: string;
  name: string;
  price: number;
  slot: CosmeticSlot;
}

export const ACCESSORIES: readonly CosmeticItem[] = [
  { id: 'scarf-knit', name: 'Knit Scarf', price: 80, slot: 'neck' },
  { id: 'bandana-star', name: 'Star Bandana', price: 90, slot: 'neck' },
  { id: 'bowtie', name: 'Velvet Bow Tie', price: 100, slot: 'neck' },
  { id: 'beret', name: 'Cozy Beret', price: 120, slot: 'head' },
  { id: 'goggles', name: 'Aviator Goggles', price: 150, slot: 'face' },
  { id: 'crown-gold', name: 'Golden Crown', price: 200, slot: 'head' },
];

/**
 * Retired pre-overhaul cosmetic IDs mapped to their modern equivalent so existing cloud
 * ledgers preserve every previously unlocked and equipped cosmetic without losing balance.
 */
export const LEGACY_COSMETIC_MAP: Readonly<Record<string, string>> = {
  'bandana-red': 'bandana-star',
  'collar-gold': 'scarf-knit',
  'party-hat': 'beret',
  'grad-cap': 'crown-gold',
  'glasses': 'goggles',
};

export const resolveCosmeticId = (id: string): string =>
  Object.hasOwn(LEGACY_COSMETIC_MAP, id) ? LEGACY_COSMETIC_MAP[id] : id;

export function accessoryById(id: string): CosmeticItem | undefined {
  const canonical = resolveCosmeticId(id);
  return ACCESSORIES.find(item => item.id === canonical);
}
