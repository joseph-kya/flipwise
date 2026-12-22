import {
  itemById, PUPPY_BREEDS, resolveCosmeticId,
  type CosmeticSlot, type GameKind, type ItemKind, type PuppyBreed, type PuppyMood,
} from './catalog';

export const DAY_MS = 86_400_000;
export const FULLNESS_LOSS_PER_DAY = 35;
export const HUNGRY_FULLNESS = 40;
const FULLNESS_PER_MS = FULLNESS_LOSS_PER_DAY / DAY_MS;
const SLOTS: readonly CosmeticSlot[] = ['neck', 'head', 'face'];

export type GameMode = 'classic' | 'game';

export interface Puppy {
  breed: PuppyBreed;
  name: string;
  adoptedAt: number;
  fullness: number;
  lastFedAt: number;
  lastUpdate: number;
  hungrySince?: number;
  equipped: Partial<Record<CosmeticSlot, string>>;
}

interface EventStamp { id: string; at: number }
export type GameEvent = EventStamp & (
  | { kind: 'adopt'; breed: PuppyBreed; name: string }
  | { kind: 'mode'; mode: GameMode }
  | { kind: 'purchase'; itemId: string; itemKind: ItemKind; price: number }
  | { kind: 'feed'; itemId: string; fullness: number; cleans: boolean }
  | { kind: 'equip'; slot: CosmeticSlot; itemId: string | null }
);

export interface GameState {
  v: 1;
  mode: GameMode;
  game?: GameKind;
  puppy?: Puppy;
  inventory: Record<string, number>;
  owned: string[];
  spent: number;
  ledger: GameEvent[];
}

export interface PuppyCondition {
  fullness: number;
  mood: PuppyMood;
  hungrySince: number | null;
}

export type GameRejection = 'already-adopted' | 'no-puppy' | 'unknown-item' | 'already-owned' |
  'insufficient-balance' | 'out-of-stock' | 'not-owned' | 'invalid-action';
export type GameResult = { ok: true; state: GameState } | { ok: false; state: GameState; reason: GameRejection };

export function createGameState(): GameState {
  const inventory: Record<string, number> = Object.create(null);
  return { v: 1, mode: 'classic', inventory, owned: [], spent: 0, ledger: [] };
}

export function pawBalance(state: GameState, earnedTotal: number): number {
  return earnedTotal - state.spent;
}

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
const isBreed = (value: unknown): value is PuppyBreed => PUPPY_BREEDS.some(breed => breed.id === value);
const isSlot = (value: unknown): value is CosmeticSlot => SLOTS.some(slot => slot === value);
const validTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Validate immutable event records read from browser or cloud storage. */
export function readGameEvent(value: unknown): GameEvent | null {
  if (!value || typeof value !== 'object') return null;
  const event = value as Record<string, unknown>;
  if (typeof event.id !== 'string' || !event.id || event.id.includes('/') || !validTime(event.at)) return null;
  const stamp = { id: event.id, at: event.at };
  if (event.kind === 'adopt' && isBreed(event.breed) && typeof event.name === 'string') {
    return { ...stamp, kind: 'adopt', breed: event.breed, name: event.name };
  }
  if (event.kind === 'mode' && (event.mode === 'classic' || event.mode === 'game')) {
    return { ...stamp, kind: 'mode', mode: event.mode };
  }
  // Retain purchases of retired catalog items and use the price paid at checkout.
  if (event.kind === 'purchase' && typeof event.itemId === 'string' && validTime(event.price) &&
    (event.itemKind === 'food' || event.itemKind === 'cosmetic')) {
    return { ...stamp, kind: 'purchase', itemId: event.itemId, itemKind: event.itemKind, price: event.price };
  }
  if (event.kind === 'feed' && typeof event.itemId === 'string' && typeof event.cleans === 'boolean' &&
    validTime(event.fullness) && event.fullness <= 100) {
    return { ...stamp, kind: 'feed', itemId: event.itemId, fullness: event.fullness, cleans: event.cleans };
  }
  if (event.kind === 'equip' && isSlot(event.slot) && (typeof event.itemId === 'string' || event.itemId === null)) {
    return { ...stamp, kind: 'equip', slot: event.slot, itemId: event.itemId };
  }
  return null;
}

function advance(puppy: Puppy, now: number): Puppy {
  const at = Number.isFinite(now) ? Math.max(now, puppy.lastUpdate) : puppy.lastUpdate;
  const elapsed = at - puppy.lastUpdate;
  const fullness = clamp(puppy.fullness - elapsed * FULLNESS_PER_MS, 100);
  const hungrySince = fullness < HUNGRY_FULLNESS
    ? puppy.hungrySince ?? puppy.lastUpdate + Math.max(0, (puppy.fullness - HUNGRY_FULLNESS) / FULLNESS_PER_MS)
    : undefined;
  return { ...puppy, fullness, hungrySince, lastUpdate: at };
}

export function puppyCondition(state: GameState, now: number): PuppyCondition | null {
  if (!state.puppy) return null;
  const puppy = advance(state.puppy, now);
  const { fullness } = puppy;
  const mood: PuppyMood = fullness >= 70 ? 'happy' : fullness >= HUNGRY_FULLNESS ? 'cozy' : 'hungry';
  return { fullness, mood, hungrySince: puppy.hungrySince ?? null };
}

function replayEvent(state: GameState, event: GameEvent): void {
  if (event.kind === 'adopt') {
    // Subsequent adopt events update the puppy's breed/name while keeping care history and accessories.
    state.puppy = state.puppy ? { ...state.puppy, breed: event.breed, name: event.name } : {
      breed: event.breed, name: event.name, adoptedAt: event.at, fullness: 100,
      lastFedAt: event.at, lastUpdate: event.at, equipped: {},
    };
    state.game = 'puppy';
    state.mode = 'game';
  } else if (event.kind === 'mode') {
    state.mode = event.mode;
  } else if (event.kind === 'purchase') {
    state.spent += event.price;
    if (event.itemKind === 'food') {
      state.inventory[event.itemId] = (state.inventory[event.itemId] ?? 0) + 1;
    } else {
      const canonical = resolveCosmeticId(event.itemId);
      if (!state.owned.includes(canonical)) state.owned.push(canonical);
    }
  } else if (event.kind === 'feed' && state.puppy) {
    if (!state.inventory[event.itemId]) return;
    state.inventory[event.itemId] -= 1;
    const puppy = advance(state.puppy, event.at);
    // Legacy bath events had fullness: 0 and replay harmlessly without resetting fullness.
    if (event.fullness > 0) {
      puppy.fullness = clamp(puppy.fullness + event.fullness, 100);
      if (puppy.fullness >= HUNGRY_FULLNESS) puppy.hungrySince = undefined;
      puppy.lastFedAt = puppy.lastUpdate;
    }
    state.puppy = puppy;
  } else if (event.kind === 'equip' && state.puppy) {
    if (event.itemId === null) {
      delete state.puppy.equipped[event.slot];
    } else {
      const canonical = resolveCosmeticId(event.itemId);
      if (state.owned.includes(canonical)) state.puppy.equipped[event.slot] = canonical;
    }
  }
}

/** Materialize an ordered union. Clock ties are resolved by event ID on every replica. */
export function gameStateFromLedger(events: readonly GameEvent[]): GameState {
  const unique = new Map<string, GameEvent>();
  for (const event of events) {
    const existing = unique.get(event.id);
    // IDs identify immutable events. Pick a deterministic winner even for inconsistent input.
    if (!existing || JSON.stringify(event) < JSON.stringify(existing)) unique.set(event.id, event);
  }
  const state = createGameState();
  state.ledger = [...unique.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const event of state.ledger) replayEvent(state, event);
  return state;
}

export function mergeGameStates(a: GameState, b: GameState): GameState {
  return gameStateFromLedger([...a.ledger, ...b.ledger]);
}

type UnstampedEvent<T = GameEvent> = T extends GameEvent ? Omit<T, keyof EventStamp> : never;
const reject = (state: GameState, reason: GameRejection): GameResult => ({ ok: false, state, reason });
const unchanged = (state: GameState): GameResult => ({ ok: true, state });

function record(state: GameState, event: UnstampedEvent, now: number, id: string): GameResult {
  const latest = state.ledger.at(-1)?.at ?? -1;
  // Ensure an operation made after observing another operation sorts after it, even on a slow clock.
  const at = Math.max(validTime(now) ? now : 0, latest + 1);
  const entry = readGameEvent({ ...event, id, at });
  if (!entry || state.ledger.some(existing => existing.id === id)) return reject(state, 'invalid-action');
  return { ok: true, state: gameStateFromLedger([...state.ledger, entry]) };
}

function recordMany(state: GameState, items: ReadonlyArray<{ event: UnstampedEvent; id: string }>, now: number): GameResult {
  let latest = state.ledger.at(-1)?.at ?? -1;
  const existingIds = new Set(state.ledger.map(e => e.id));
  const entries: GameEvent[] = [];
  for (const { event, id } of items) {
    const at = Math.max(validTime(now) ? now : 0, latest + 1);
    const entry = readGameEvent({ ...event, id, at });
    if (!entry || existingIds.has(id)) return reject(state, 'invalid-action');
    existingIds.add(id);
    entries.push(entry);
    latest = at;
  }
  return { ok: true, state: gameStateFromLedger([...state.ledger, ...entries]) };
}

export function adopt(state: GameState, breed: PuppyBreed, name: string, now: number, id: string): GameResult {
  if (state.puppy) return reject(state, 'already-adopted');
  const selected = PUPPY_BREEDS.find(candidate => candidate.id === breed);
  if (!selected) return reject(state, 'invalid-action');
  return record(state, { kind: 'adopt', breed, name: name.trim().slice(0, 40) || selected.name }, now, id);
}

/** Update an existing companion's breed or name while keeping all paws, fullness, and accessories. */
export function updatePuppy(state: GameState, breed: PuppyBreed, name: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const selected = PUPPY_BREEDS.find(candidate => candidate.id === breed);
  if (!selected) return reject(state, 'invalid-action');
  const cleanName = name.trim().slice(0, 40) || selected.name;
  if (state.puppy.breed === breed && state.puppy.name === cleanName) return unchanged(state);
  return record(state, { kind: 'adopt', breed, name: cleanName }, now, id);
}

export function setMode(state: GameState, mode: GameMode, now: number, id: string): GameResult {
  if (mode === 'game' && !state.puppy) return reject(state, 'no-puppy');
  if (state.mode === mode) return unchanged(state);
  return record(state, { kind: 'mode', mode }, now, id);
}

export function buy(state: GameState, itemId: string, earnedTotal: number, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const canonical = resolveCosmeticId(itemId);
  const item = itemById(canonical);
  if (!item) return reject(state, 'unknown-item');
  if (item.kind === 'cosmetic' && state.owned.includes(item.id)) return reject(state, 'already-owned');
  if (!Number.isFinite(earnedTotal) || pawBalance(state, earnedTotal) < item.price) return reject(state, 'insufficient-balance');
  return record(state, { kind: 'purchase', itemId: item.id, itemKind: item.kind, price: item.price }, now, id);
}

/** Use a food portion already in legacy inventory. */
export function feed(state: GameState, itemId: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const item = itemById(itemId);
  if (item?.kind !== 'food') return reject(state, 'unknown-item');
  if (!state.inventory[itemId]) return reject(state, 'out-of-stock');
  return record(state, { kind: 'feed', itemId, fullness: item.fullness, cleans: false }, now, id);
}

/**
 * 1-tap treat: buys & feeds immediately in a single action (using standard `purchase` + `feed`
 * ledger events for full v1 cloud-sync compatibility). If the user has an unused legacy portion
 * in `state.inventory`, uses that portion first at zero additional cost.
 */
export function treat(
  state: GameState,
  itemId: string,
  earnedTotal: number,
  now: number,
  purchaseId: string,
  feedId: string,
): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const item = itemById(itemId);
  if (item?.kind !== 'food') return reject(state, 'unknown-item');
  if ((state.inventory[itemId] ?? 0) > 0) {
    return record(state, { kind: 'feed', itemId, fullness: item.fullness, cleans: false }, now, feedId);
  }
  if (!Number.isFinite(earnedTotal) || pawBalance(state, earnedTotal) < item.price) {
    return reject(state, 'insufficient-balance');
  }
  return recordMany(
    state,
    [
      { event: { kind: 'purchase', itemId: item.id, itemKind: 'food', price: item.price }, id: purchaseId },
      { event: { kind: 'feed', itemId: item.id, fullness: item.fullness, cleans: false }, id: feedId },
    ],
    now,
  );
}

/** 1-tap buy & equip a cosmetic immediately using standard `purchase` + `equip` ledger events. */
export function buyAndEquip(
  state: GameState,
  itemId: string,
  earnedTotal: number,
  now: number,
  purchaseId: string,
  equipId: string,
): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const canonical = resolveCosmeticId(itemId);
  const item = itemById(canonical);
  if (item?.kind !== 'cosmetic') return reject(state, 'unknown-item');
  if (state.owned.includes(item.id)) return reject(state, 'already-owned');
  if (!Number.isFinite(earnedTotal) || pawBalance(state, earnedTotal) < item.price) {
    return reject(state, 'insufficient-balance');
  }
  return recordMany(
    state,
    [
      { event: { kind: 'purchase', itemId: item.id, itemKind: 'cosmetic', price: item.price }, id: purchaseId },
      { event: { kind: 'equip', slot: item.slot, itemId: item.id }, id: equipId },
    ],
    now,
  );
}

export function equip(state: GameState, itemId: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const canonical = resolveCosmeticId(itemId);
  const item = itemById(canonical);
  if (item?.kind !== 'cosmetic') return reject(state, 'unknown-item');
  if (!state.owned.includes(item.id)) return reject(state, 'not-owned');
  if (state.puppy.equipped[item.slot] === item.id) return unchanged(state);
  return record(state, { kind: 'equip', slot: item.slot, itemId: item.id }, now, id);
}

export function unequip(state: GameState, slot: CosmeticSlot, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  if (!isSlot(slot)) return reject(state, 'invalid-action');
  if (!state.puppy.equipped[slot]) return unchanged(state);
  return record(state, { kind: 'equip', slot, itemId: null }, now, id);
}
