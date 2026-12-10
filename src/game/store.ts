import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReviewEvent } from '../reviewLogCore';
import type { BossRewardItem, CosmeticSlot, PuppyBreed } from './catalog';
import { gameRepository, type GameSnapshot } from './persistence';
import { earnedPaws } from './points';
import {
  adopt, buy, createGameState, eligibleBossRewards, equip, feed, hasClearedBoss, pawBalance,
  puppyCondition, recordBossClear, setMode, unequip, unlockBossReward,
  type GameMode, type GameRejection, type GameResult, type GameState, type PuppyCondition,
} from './state';

const emptySnapshot: GameSnapshot = { uid: null, state: createGameState() };
const emptyLog: readonly ReviewEvent[] = [];
const serverSnapshot = () => emptySnapshot;
const randomId = () => globalThis.crypto?.randomUUID?.() ?? `puppy-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const messages: Record<GameRejection, string> = {
  'already-adopted': 'You already have a puppy.',
  'no-puppy': 'Adopt a puppy first.',
  'unknown-item': 'This item is unavailable.',
  'already-owned': 'You already own this item.',
  'insufficient-balance': 'You need more paws for this item.',
  'out-of-stock': 'You’re out of this item.',
  'not-owned': 'Buy this item before equipping it.',
  'invalid-action': 'The game changed. Try again.',
};

export class GameActionError extends Error {
  constructor(readonly reason: GameRejection) {
    super(messages[reason]);
    this.name = 'GameActionError';
  }
}

export interface BossClearResult {
  state: GameState;
  scopeId: string;
  firstClear: boolean;
  unlockedRewards: BossRewardItem[];
}

export interface GameActions {
  adopt(breed: PuppyBreed, name?: string): GameState;
  setMode(mode: GameMode): GameState;
  buy(itemId: string): GameState;
  feed(itemId: string): GameState;
  equip(itemId: string): GameState;
  unequip(slot: CosmeticSlot): GameState;
  recordBossClear(scopeId: string): BossClearResult;
  unlockBossReward(rewardId: string): GameState;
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
    const act = (reduce: (current: GameState, at: number, id: string) => GameResult) => {
      const at = Date.now();
      const result = gameRepository.update(snapshot, current => reduce(current, at, randomId()));
      if (!result.ok) throw new GameActionError(result.reason);
      setNow(at);
      return result.state;
    };
    return {
      adopt: (breed, name = '') => act((current, at, id) => adopt(current, breed, name, at, id)),
      setMode: mode => act((current, at, id) => setMode(current, mode, at, id)),
      buy: itemId => act((current, at, id) => buy(current, itemId, earnedPaws(studyLog, at, timeZone).total, at, id)),
      feed: itemId => act((current, at, id) => feed(current, itemId, at, id)),
      equip: itemId => act((current, at, id) => equip(current, itemId, at, id)),
      unequip: slot => act((current, at, id) => unequip(current, slot, at, id)),
      recordBossClear: (scopeId) => {
        const trimmed = scopeId.trim();
        let firstClear = false;
        let currentState = act((current, at, id) => {
          firstClear = !hasClearedBoss(current, trimmed);
          return recordBossClear(current, trimmed, at, id);
        });
        const unlockedRewards: BossRewardItem[] = [];
        for (const reward of eligibleBossRewards(currentState)) {
          currentState = act((current, at, id) => unlockBossReward(current, reward.id, at, id));
          unlockedRewards.push(reward);
        }
        return { state: currentState, scopeId: trimmed, firstClear, unlockedRewards };
      },
      unlockBossReward: rewardId => act((current, at, id) => unlockBossReward(current, rewardId, at, id)),
    };
  }, [studyLog, snapshot, timeZone]);

  return { state, balance: pawBalance(state, earned.total), earnedTotal: earned.total, today: earned.today, condition: puppyCondition(state, now), actions };
}
