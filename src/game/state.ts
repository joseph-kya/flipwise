import {
  accessoryById, PUPPY_BREEDS, resolveCosmeticId,
  type CosmeticSlot, type GameKind, type PuppyBreed,
} from './catalog';

const SLOTS: readonly CosmeticSlot[] = ['neck', 'head', 'face'];

export type GameMode = 'classic' | 'game';

export interface Puppy {
  breed: PuppyBreed;
  name: string;
  adoptedAt: number;
  equipped: Partial<Record<CosmeticSlot, string>>;
}

interface EventStamp { id: string; at: number }
export type GameEvent = EventStamp & (
  | { kind: 'adopt'; breed: PuppyBreed; name: string }
  | { kind: 'mode'; mode: GameMode }
  | { kind: 'purchase'; itemId: string; itemKind: 'food' | 'cosmetic'; price: number }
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

export type GameRejection = 'already-adopted' | 'no-puppy' | 'unknown-item' | 'already-owned' |
  'insufficient-balance' | 'not-owned' | 'invalid-action';
export type GameResult = { ok: true; state: GameState } | { ok: false; state: GameState; reason: GameRejection };

export function createGameState(): GameState {
  const inventory: Record<string, number> = Object.create(null);
  return { v: 1, mode: 'classic', inventory, owned: [], spent: 0, ledger: [] };
}

export function pawBalance(state: GameState, earnedTotal: number): number {
  return earnedTotal - state.spent;
}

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

function replayEvent(state: GameState, event: GameEvent): void {
  if (event.kind === 'adopt') {
    state.puppy = {
      breed: event.breed, name: event.name,
      adoptedAt: state.puppy?.adoptedAt ?? event.at,
      equipped: state.puppy?.equipped ?? {},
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
    // Retain legacy inventory without reviving the old hunger timer.
    if (state.inventory[event.itemId]) state.inventory[event.itemId] -= 1;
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
  return recordMany(state, [{ event, id }], now);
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

/** Update an existing companion's breed or name while keeping paws and accessories. */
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

/** A single unlock writes two ordinary v1 events in order. */
export function buyAndEquip(
  state: GameState,
  itemId: string,
  earnedTotal: number,
  now: number,
  purchaseId: string,
  equipId: string,
): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const item = accessoryById(itemId);
  if (!item) return reject(state, 'unknown-item');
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
  const item = accessoryById(itemId);
  if (!item) return reject(state, 'unknown-item');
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
