/**
 * Game mode › Puppy: the shared contract between art (src/game/art/*), logic (src/game/*.ts)
 * and the screens. IDs here are stable: they are stored in game state and synced.
 *
 * Points ("paws") are earned by studying and spent in the shop. See docs/game-mode.md.
 */

export type GameKind = 'puppy';

/** Puppies to choose from: one animal, three looks. */
export type PuppyBreed = 'golden' | 'cocoa' | 'spotty';
export const PUPPY_BREEDS: ReadonlyArray<{ id: PuppyBreed; name: string; blurb: string }> = [
  { id: 'golden', name: 'Honey', blurb: 'Golden, fluffy, endlessly cheerful' },
  { id: 'cocoa', name: 'Mocha', blurb: 'Chocolate coat, big floppy ears' },
  { id: 'spotty', name: 'Pepper', blurb: 'White with black spots, very curious' },
];

/**
 * Visible condition, derived from fullness and time spent hungry (logic decides the numbers):
 * happy → content → hungry → thin → starving. `stinky` is a separate flag (long neglect).
 */
export type PuppyMood = 'happy' | 'content' | 'hungry' | 'thin' | 'starving';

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
  /** Also clears the stink (a bath-like effect). */
  cleans?: boolean;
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
  // Food: cheapest first. A full day of studying (~100–150 paws) feeds the puppy for several days.
  { id: 'treat', kind: 'food', name: 'Biscuit treat', blurb: 'A crunchy little snack', price: 8, fullness: 10 },
  { id: 'kibble', kind: 'food', name: 'Bowl of kibble', blurb: 'A proper meal', price: 20, fullness: 35 },
  { id: 'bone', kind: 'food', name: 'Meaty bone', blurb: 'Keeps them busy for ages', price: 35, fullness: 55 },
  { id: 'steak', kind: 'food', name: 'Steak dinner', blurb: 'Fills them right up', price: 60, fullness: 100 },
  { id: 'bath', kind: 'food', name: 'Bubble bath', blurb: 'Washes away any stink', price: 25, fullness: 0, cleans: true },
  // Cosmetics: one-time purchases, kept forever.
  { id: 'bandana-red', kind: 'cosmetic', name: 'Red bandana', blurb: 'Classic and sporty', price: 80, slot: 'neck' },
  { id: 'collar-gold', kind: 'cosmetic', name: 'Gold collar', blurb: 'With a shiny tag', price: 120, slot: 'neck' },
  { id: 'bowtie', kind: 'cosmetic', name: 'Bow tie', blurb: 'Dapper for exam day', price: 100, slot: 'neck' },
  { id: 'party-hat', kind: 'cosmetic', name: 'Party hat', blurb: 'For every finished deck', price: 90, slot: 'head' },
  { id: 'grad-cap', kind: 'cosmetic', name: 'Graduation cap', blurb: 'Studied its way here', price: 250, slot: 'head' },
  { id: 'glasses', kind: 'cosmetic', name: 'Round glasses', blurb: 'Looks extra clever', price: 150, slot: 'face' },
];

export const itemById = (id: string): ShopItem | undefined => SHOP_ITEMS.find((i) => i.id === id);
