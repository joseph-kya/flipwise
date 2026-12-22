/**
 * Game mode › Puppy: the shared contract between art (src/game/art/*), logic (src/game/*.ts)
 * and the screens. IDs here are stable: they are stored in game state and synced.
 *
 * Points ("paws") are earned by reviewing cards and spent on treats & accessories.
 * See docs/game-mode.md.
 */

export type GameKind = 'puppy';

/** Puppies to choose from: one companion, three handcrafted 3D clay coats. */
export type PuppyBreed = 'golden' | 'cocoa' | 'spotty';
export const PUPPY_BREEDS: ReadonlyArray<{ id: PuppyBreed; name: string; blurb: string }> = [
  { id: 'golden', name: 'Honey', blurb: 'Warm golden coat, endlessly cheerful' },
  { id: 'cocoa', name: 'Mocha', blurb: 'Velvety cocoa coat, big floppy ears' },
  { id: 'spotty', name: 'Pepper', blurb: 'Creamy coat with playful charcoal spots' },
];

/**
 * Visible mood, derived gently from fullness:
 * happy (70–100) → cozy (40–69) → hungry (0–39). Warm and encouraging; never punishing.
 */
export type PuppyMood = 'happy' | 'cozy' | 'hungry';

export type ItemKind = 'food' | 'cosmetic';
/** Cosmetics occupy one slot each; equipping replaces what is in that slot. */
export type CosmeticSlot = 'neck' | 'head' | 'face';

export interface FoodItem {
  id: string;
  kind: 'food';
  name: string;
  blurb: string;
  price: number;
  /** Fullness restored, in points of 0–100. */
  fullness: number;
}
export interface CosmeticItem {
  id: string;
  kind: 'cosmetic';
  name: string;
  blurb: string;
  price: number;
  slot: CosmeticSlot;
}
export type ShopItem = FoodItem | CosmeticItem;

export const SHOP_ITEMS: readonly ShopItem[] = [
  // Treats: 1-tap buy & feed immediately.
  { id: 'treat', kind: 'food', name: 'Crunchy Biscuit', blurb: 'A warm golden snack', price: 8, fullness: 15 },
  { id: 'kibble', kind: 'food', name: 'Hearty Bowl', blurb: 'A wholesome meal', price: 20, fullness: 45 },
  { id: 'steak', kind: 'food', name: 'Feast Platter', blurb: 'A joyful full feast', price: 50, fullness: 100 },
  // Accessories: one-time unlocks, subject-agnostic, kept forever.
  { id: 'scarf-knit', kind: 'cosmetic', name: 'Knit Scarf', blurb: 'Soft hand-knit warmth', price: 80, slot: 'neck' },
  { id: 'bandana-star', kind: 'cosmetic', name: 'Star Bandana', blurb: 'Midnight blue with gold stars', price: 90, slot: 'neck' },
  { id: 'bowtie', kind: 'cosmetic', name: 'Velvet Bow Tie', blurb: 'Plush and charming', price: 100, slot: 'neck' },
  { id: 'beret', kind: 'cosmetic', name: 'Cozy Beret', blurb: 'Relaxed studio flair', price: 120, slot: 'head' },
  { id: 'goggles', kind: 'cosmetic', name: 'Aviator Goggles', blurb: 'Ready for adventure', price: 150, slot: 'face' },
  { id: 'crown-gold', kind: 'cosmetic', name: 'Golden Crown', blurb: 'Playful royal gleam', price: 200, slot: 'head' },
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

export const resolveCosmeticId = (id: string): string => LEGACY_COSMETIC_MAP[id] ?? id;

export const itemById = (id: string): ShopItem | undefined => SHOP_ITEMS.find((i) => i.id === id);

export const resolveItemById = (id: string): ShopItem | undefined => itemById(resolveCosmeticId(id));
