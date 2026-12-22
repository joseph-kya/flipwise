import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReviewEvent } from '../reviewLogCore';
import type { CosmeticSlot, PuppyBreed } from './catalog';
import { gameRepository, type GameSnapshot } from './persistence';
import { earnedPaws } from './points';
import {
  adopt, buy, buyAndEquip, createGameState, equip, feed, pawBalance, puppyCondition, setMode, treat, unequip, updatePuppy,
  type GameMode, type GameRejection, type GameResult, type GameState, type PuppyCondition,
} from './state';

const emptySnapshot: GameSnapshot = { uid: null, state: createGameState() };
const emptyLog: readonly ReviewEvent[] = [];
const serverSnapshot = () => emptySnapshot;
const randomId = () => globalThis.crypto?.randomUUID?.() ?? `puppy-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const messages: Record<GameRejection, string> = {
  'already-adopted': 'You already have a companion.',
  'no-puppy': 'Choose a companion first.',
  'unknown-item': 'This item is unavailable.',
  'already-owned': 'You already own this accessory.',
  'insufficient-balance': 'You need more paws for this.',
  'out-of-stock': 'You’re out of this treat.',
  'not-owned': 'Unlock this accessory before wearing it.',
  'invalid-action': 'The game changed. Try again.',
};

export class GameActionError extends Error {
  constructor(readonly reason: GameRejection) {
    super(messages[reason]);
    this.name = 'GameActionError';
  }
}

export interface GameActions {
  adopt(breed: PuppyBreed, name?: string): GameState;
  updatePuppy(breed: PuppyBreed, name?: string): GameState;
  setMode(mode: GameMode): GameState;
  buy(itemId: string): GameState;
  feed(itemId: string): GameState;
  treat(itemId: string): GameState;
  buyAndEquip(itemId: string): GameState;
  equip(itemId: string): GameState;
  unequip(slot: CosmeticSlot): GameState;
}

export interface GameApi {
  state: GameState;
  balance: number;
  /** Lifetime review earnings before spending. */
  earnedTotal: number;
  today: number;
  condition: PuppyCondition | null;
  actions: GameActions;
}

/** Pass the app's live review log so ratings, undo, and account sync all update the balance. */
export function useGame(log: readonly ReviewEvent[] = emptyLog, timeZone?: string): GameApi {
  const snapshot = useSyncExternalStore(gameRepository.subscribe, gameRepository.getSnapshot, serverSnapshot);
  const { state } = snapshot;
  const [studySource, setStudySource] = useState({ log, uid: snapshot.uid });
  // Account switching changes the game profile before the app reloads the review log.
  const studyReady = studySource.log !== log || gameRepository.sharesStudyProfile(studySource.uid, snapshot.uid);
  if (studyReady && (studySource.log !== log || studySource.uid !== snapshot.uid)) {
    setStudySource({ log, uid: snapshot.uid });
  }
  const studyLog = studyReady ? log : emptyLog;
  const adopted = state.puppy !== undefined;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!adopted) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 60_000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [adopted]);

  const earned = useMemo(() => earnedPaws(studyLog, Math.max(now, Date.now()), timeZone), [studyLog, now, timeZone]);
  const actions = useMemo<GameActions>(() => {
    const act = (reduce: (current: GameState, at: number) => GameResult) => {
      const at = Date.now();
      const result = gameRepository.update(snapshot, current => reduce(current, at));
      if (!result.ok) throw new GameActionError(result.reason);
      setNow(at);
      return result.state;
    };
    return {
      adopt: (breed, name = '') => act((current, at) => adopt(current, breed, name, at, randomId())),
      updatePuppy: (breed, name = '') => act((current, at) => updatePuppy(current, breed, name, at, randomId())),
      setMode: mode => act((current, at) => setMode(current, mode, at, randomId())),
      buy: itemId => act((current, at) => buy(current, itemId, earnedPaws(studyLog, at, timeZone).total, at, randomId())),
      feed: itemId => act((current, at) => feed(current, itemId, at, randomId())),
      treat: itemId => act((current, at) => treat(current, itemId, earnedPaws(studyLog, at, timeZone).total, at, randomId(), randomId())),
      buyAndEquip: itemId => act((current, at) => buyAndEquip(current, itemId, earnedPaws(studyLog, at, timeZone).total, at, randomId(), randomId())),
      equip: itemId => act((current, at) => equip(current, itemId, at, randomId())),
      unequip: slot => act((current, at) => unequip(current, slot, at, randomId())),
    };
  }, [studyLog, snapshot, timeZone]);

  return { state, balance: pawBalance(state, earned.total), earnedTotal: earned.total, today: earned.today, condition: puppyCondition(state, now), actions };
}
