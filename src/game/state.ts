import {
  BOSS_REWARDS, bossClearItemId, bossRewardById, itemById, parseBossClearScope, PUPPY_BREEDS,
  wearableCosmeticById, type BossRewardItem, type CosmeticSlot, type GameKind, type ItemKind,
  type PuppyBreed, type PuppyMood,
} from './catalog';

export const DAY_MS = 86_400_000;
export const FULLNESS_LOSS_PER_DAY = 35;
export const HUNGRY_FULLNESS = 40;
export const THIN_FULLNESS = 15;
export const STARVING_AFTER_MS = 2 * DAY_MS;
export const STINK_AFTER_MS = 3 * DAY_MS;
export const THINNESS_RECOVERY_MS = DAY_MS;
const FULLNESS_PER_MS = FULLNESS_LOSS_PER_DAY / DAY_MS;
const THINNESS_GAIN_MS = STARVING_AFTER_MS + THIN_FULLNESS / FULLNESS_PER_MS;
const SLOTS: readonly CosmeticSlot[] = ['neck', 'head', 'face'];

export type GameMode = 'classic' | 'game';

export interface Puppy {
  breed: PuppyBreed;
  name: string;
  adoptedAt: number;
  fullness: number;
  lastFedAt: number;
  lastBathAt: number;
  lastUpdate: number;
  stinkSince?: number;
  hungrySince?: number;
  emptySince?: number;
  thinness: number;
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
  stinky: boolean;
  hungrySince: number | null;
  thinness: number;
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
  const timeAtHealthyWeight = Math.min(elapsed, Math.max(0, (puppy.fullness - THIN_FULLNESS) / FULLNESS_PER_MS));
  const recovered = Math.max(0, puppy.thinness - timeAtHealthyWeight / THINNESS_RECOVERY_MS);
  const thinness = clamp(recovered + (elapsed - timeAtHealthyWeight) / THINNESS_GAIN_MS, 1);
  const hungrySince = fullness < HUNGRY_FULLNESS
    ? puppy.hungrySince ?? puppy.lastUpdate + Math.max(0, (puppy.fullness - HUNGRY_FULLNESS) / FULLNESS_PER_MS)
    : undefined;
  const emptySince = fullness === 0
    ? puppy.emptySince ?? puppy.lastUpdate + puppy.fullness / FULLNESS_PER_MS
    : undefined;
  const neglectAt = Math.max(puppy.lastFedAt, puppy.lastBathAt) + STINK_AFTER_MS;
  const stinkSince = puppy.stinkSince ?? (at >= neglectAt ? neglectAt : undefined);
  return { ...puppy, fullness, thinness, hungrySince, emptySince, stinkSince, lastUpdate: at };
}

export function puppyCondition(state: GameState, now: number): PuppyCondition | null {
  if (!state.puppy) return null;
  const puppy = advance(state.puppy, now);
  const { fullness } = puppy;
  const emptyFor = puppy.lastUpdate - (puppy.emptySince ?? puppy.lastUpdate);
  const mood: PuppyMood = fullness >= 70 ? 'happy' : fullness >= HUNGRY_FULLNESS ? 'content'
    : fullness >= THIN_FULLNESS ? 'hungry' : emptyFor >= STARVING_AFTER_MS ? 'starving' : 'thin';
  return { fullness, mood, stinky: puppy.stinkSince !== undefined, hungrySince: puppy.hungrySince ?? null, thinness: puppy.thinness };
}

function replayEvent(state: GameState, event: GameEvent): void {
  if (event.kind === 'adopt') {
    // Concurrent adoptions update the puppy's identity. Care and equipment stay with the puppy.
    state.puppy = state.puppy ? { ...state.puppy, breed: event.breed, name: event.name } : {
      breed: event.breed, name: event.name, adoptedAt: event.at, fullness: 100,
      lastFedAt: event.at, lastBathAt: event.at, lastUpdate: event.at, thinness: 0, equipped: {},
    };
    state.game = 'puppy';
    state.mode = 'game';
  } else if (event.kind === 'mode') {
    state.mode = event.mode;
  } else if (event.kind === 'purchase') {
    state.spent += event.price;
    if (event.itemKind === 'food') {
      state.inventory[event.itemId] = (state.inventory[event.itemId] ?? 0) + 1;
    } else if (!state.owned.includes(event.itemId)) {
      state.owned.push(event.itemId);
    }
  } else if (event.kind === 'feed' && state.puppy) {
    if (!state.inventory[event.itemId]) return;
    state.inventory[event.itemId] -= 1;
    const puppy = advance(state.puppy, event.at);
    puppy.fullness = clamp(puppy.fullness + event.fullness, 100);
    if (puppy.fullness >= HUNGRY_FULLNESS) puppy.hungrySince = undefined;
    if (puppy.fullness > 0) puppy.emptySince = undefined;
    if (event.fullness > 0) puppy.lastFedAt = puppy.lastUpdate;
    if (event.cleans) {
      puppy.lastBathAt = puppy.lastUpdate;
      puppy.stinkSince = undefined;
    }
    state.puppy = puppy;
  } else if (event.kind === 'equip' && state.puppy) {
    if (event.itemId === null) delete state.puppy.equipped[event.slot];
    else if (state.owned.includes(event.itemId)) state.puppy.equipped[event.slot] = event.itemId;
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

export function adopt(state: GameState, breed: PuppyBreed, name: string, now: number, id: string): GameResult {
  if (state.puppy) return reject(state, 'already-adopted');
  const selected = PUPPY_BREEDS.find(candidate => candidate.id === breed);
  if (!selected) return reject(state, 'invalid-action');
  return record(state, { kind: 'adopt', breed, name: name.trim().slice(0, 40) || selected.name }, now, id);
}

export function setMode(state: GameState, mode: GameMode, now: number, id: string): GameResult {
  if (mode === 'game' && !state.puppy) return reject(state, 'no-puppy');
  if (state.mode === mode) return unchanged(state);
  return record(state, { kind: 'mode', mode }, now, id);
}

export function buy(state: GameState, itemId: string, earnedTotal: number, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const item = itemById(itemId);
  if (!item) return reject(state, 'unknown-item');
  if (item.kind === 'cosmetic' && state.owned.includes(itemId)) return reject(state, 'already-owned');
  if (!Number.isFinite(earnedTotal) || pawBalance(state, earnedTotal) < item.price) return reject(state, 'insufficient-balance');
  return record(state, { kind: 'purchase', itemId, itemKind: item.kind, price: item.price }, now, id);
}

/** Use a food item or a bubble bath from inventory. */
export function feed(state: GameState, itemId: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const item = itemById(itemId);
  if (item?.kind !== 'food') return reject(state, 'unknown-item');
  if (!state.inventory[itemId]) return reject(state, 'out-of-stock');
  return record(state, { kind: 'feed', itemId, fullness: item.fullness, cleans: item.cleans ?? false }, now, id);
}

export function equip(state: GameState, itemId: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const item = wearableCosmeticById(itemId);
  if (!item) return reject(state, 'unknown-item');
  if (!state.owned.includes(itemId)) return reject(state, 'not-owned');
  if (state.puppy.equipped[item.slot] === itemId) return unchanged(state);
  return record(state, { kind: 'equip', slot: item.slot, itemId }, now, id);
}

export function unequip(state: GameState, slot: CosmeticSlot, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  if (!isSlot(slot)) return reject(state, 'invalid-action');
  if (!state.puppy.equipped[slot]) return unchanged(state);
  return record(state, { kind: 'equip', slot, itemId: null }, now, id);
}

/** All deck/subject scopes whose Boss round has been cleared in this Puppy ledger. */
export function clearedBossScopes(state: GameState): Set<string> {
  const scopes = new Set<string>();
  for (const itemId of state.owned) {
    const scope = parseBossClearScope(itemId);
    if (scope) scopes.add(scope);
  }
  return scopes;
}

export function hasClearedBoss(state: GameState, scopeId: string): boolean {
  const trimmed = scopeId.trim();
  return trimmed.length > 0 && state.owned.includes(bossClearItemId(trimmed));
}

export function bossClearCount(state: GameState): number {
  return clearedBossScopes(state).size;
}

/** Boss trophies and wearable cosmetics already unlocked in this ledger. */
export function ownedBossRewards(state: GameState): BossRewardItem[] {
  return BOSS_REWARDS.filter((reward) => state.owned.includes(reward.id));
}

/** Boss trophies and wearable cosmetics whose clear milestone is met but not yet recorded. */
export function eligibleBossRewards(state: GameState): BossRewardItem[] {
  const clears = bossClearCount(state);
  return BOSS_REWARDS.filter((reward) => clears >= reward.requiredClears && !state.owned.includes(reward.id));
}

/**
 * Record a cleared Boss round as a zero-price cosmetic event on the existing Puppy ledger.
 * Older clients accept and retain `purchase` events with `itemKind: 'cosmetic'` and `price: 0`
 * without altering paw balance. Idempotent for an already-cleared scope.
 */
export function recordBossClear(state: GameState, scopeId: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const trimmed = scopeId.trim();
  if (!trimmed) return reject(state, 'invalid-action');
  const itemId = bossClearItemId(trimmed);
  if (state.owned.includes(itemId)) return unchanged(state);
  return record(state, { kind: 'purchase', itemId, itemKind: 'cosmetic', price: 0 }, now, id);
}

/**
 * Unlock a Boss trophy or wearable cosmetic on the existing Puppy ledger at zero paw cost.
 * Requires the puppy and enough cleared Boss rounds to satisfy the reward's milestone.
 */
export function unlockBossReward(state: GameState, rewardId: string, now: number, id: string): GameResult {
  if (!state.puppy) return reject(state, 'no-puppy');
  const reward = bossRewardById(rewardId);
  if (!reward) return reject(state, 'unknown-item');
  if (state.owned.includes(reward.id)) return unchanged(state);
  if (bossClearCount(state) < reward.requiredClears) return reject(state, 'invalid-action');
  return record(state, { kind: 'purchase', itemId: reward.id, itemKind: 'cosmetic', price: 0 }, now, id);
}
