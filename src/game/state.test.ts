import { describe, expect, it } from 'vitest';
import {
  BOSS_REWARDS, bossClearItemId, bossScopeId, parseBossClearScope, SHOP_ITEMS,
} from './catalog';
import {
  adopt, bossClearCount, buy, clearedBossScopes, createGameState, DAY_MS, eligibleBossRewards,
  equip, feed, gameStateFromLedger, hasClearedBoss, mergeGameStates, ownedBossRewards, pawBalance,
  puppyCondition, readGameEvent, recordBossClear, setMode, unequip, unlockBossReward,
  type GameEvent, type GameResult, type GameState,
} from './state';

const START = Date.parse('2026-01-01T10:00:00Z');
const afterDays = (days: number) => START + Math.round(days * DAY_MS);
const unwrap = (result: GameResult): GameState => {
  if (!result.ok) throw new Error(result.reason);
  return result.state;
};
const puppy = () => unwrap(adopt(createGameState(), 'cocoa', '  Pepper  ', START, 'adopt'));

describe('puppy actions', () => {
  it('adopts once, defaults to the breed name, and keeps the puppy when switching mode', () => {
    const adopted = unwrap(adopt(createGameState(), 'golden', '  ', START, 'a'));
    expect(adopted).toMatchObject({ mode: 'game', game: 'puppy', puppy: { breed: 'golden', name: 'Honey', fullness: 100 } });
    expect(adopt(adopted, 'spotty', '', START + 1, 'other')).toMatchObject({ ok: false, reason: 'already-adopted' });
    const classic = unwrap(setMode(adopted, 'classic', START + 2, 'classic'));
    expect(classic).toMatchObject({ mode: 'classic', puppy: adopted.puppy });
    expect(unwrap(setMode(classic, 'game', START + 3, 'game')).mode).toBe('game');
  });

  it('checks balance, tracks food, and consumes each portion once', () => {
    const adopted = puppy();
    expect(buy(adopted, 'kibble', 19, START + 1, 'buy')).toMatchObject({ ok: false, state: adopted, reason: 'insufficient-balance' });
    const stocked = unwrap(buy(adopted, 'kibble', 20, START + 1, 'buy'));
    expect(stocked.inventory.kibble).toBe(1);
    expect(pawBalance(stocked, 20)).toBe(0);
    expect(pawBalance(stocked, 10)).toBe(-10);
    const fed = unwrap(feed(stocked, 'kibble', afterDays(2), 'feed'));
    expect(fed.inventory.kibble).toBe(0);
    expect(fed.puppy?.fullness).toBeCloseTo(65);
    expect(fed.puppy?.hungrySince).toBeUndefined();
    expect(feed(fed, 'kibble', afterDays(2), 'second-feed')).toMatchObject({ ok: false, reason: 'out-of-stock' });
    expect(stocked.inventory.kibble).toBe(1);
  });

  it('requires ownership and replaces or clears only the selected cosmetic slot', () => {
    const adopted = puppy();
    expect(equip(adopted, 'bandana-red', START, 'equip')).toMatchObject({ ok: false, reason: 'not-owned' });
    let state = unwrap(buy(adopted, 'bandana-red', 500, START, 'bandana'));
    expect(buy(state, 'bandana-red', 500, START, 'again')).toMatchObject({ ok: false, reason: 'already-owned' });
    state = unwrap(buy(state, 'bowtie', 500, START, 'bowtie'));
    state = unwrap(buy(state, 'glasses', 500, START, 'glasses'));
    state = unwrap(equip(state, 'bandana-red', START, 'equip-bandana'));
    state = unwrap(equip(state, 'glasses', START, 'equip-glasses'));
    state = unwrap(equip(state, 'bowtie', START, 'equip-bowtie'));
    expect(state.puppy?.equipped).toEqual({ neck: 'bowtie', face: 'glasses' });
    expect(unwrap(unequip(state, 'neck', START, 'unequip')).puppy?.equipped).toEqual({ face: 'glasses' });
  });
});

describe('puppy condition', () => {
  it('decays continuously, crosses the hunger thresholds and never dies', () => {
    const state = puppy();
    expect(puppyCondition(createGameState(), START)).toBeNull();
    expect(puppyCondition(state, START)).toEqual({ fullness: 100, mood: 'happy', stinky: false, hungrySince: null, thinness: 0 });
    expect(puppyCondition(state, afterDays(1))).toMatchObject({ fullness: 65, mood: 'content' });
    const hungry = puppyCondition(state, afterDays(2));
    expect(hungry).toMatchObject({ fullness: 30, mood: 'hungry', stinky: false });
    expect(hungry?.hungrySince).toBeCloseTo(START + 60 / 35 * DAY_MS, 0);
    expect(puppyCondition(state, afterDays(3))).toMatchObject({ fullness: 0, mood: 'thin', stinky: true });
    expect(puppyCondition(state, afterDays(4.85))?.mood).toBe('thin');
    expect(puppyCondition(state, afterDays(4.86))?.mood).toBe('starving');
    expect(puppyCondition(state, afterDays(10000))).toMatchObject({ fullness: 0, mood: 'starving', stinky: true, thinness: 1 });
    expect(puppyCondition(state, START - 3 * DAY_MS)?.fullness).toBe(100);
  });

  it('keeps thinness on feeding and reduces it over the next well-fed day', () => {
    const stocked = unwrap(buy(puppy(), 'steak', 60, START, 'steak'));
    const recovered = unwrap(feed(stocked, 'steak', afterDays(8), 'eat'));
    expect(puppyCondition(recovered, afterDays(8))).toMatchObject({ mood: 'happy', fullness: 100, thinness: 1, hungrySince: null });
    expect(puppyCondition(recovered, afterDays(8.5))?.thinness).toBeCloseTo(0.5);
    expect(puppyCondition(recovered, afterDays(9))?.thinness).toBe(0);
  });

  it('keeps hunger onset through a small snack and pauses decay with a backward clock', () => {
    const stocked = unwrap(buy(puppy(), 'treat', 8, START + 1, 'treat'));
    const before = puppyCondition(stocked, afterDays(2.5))!;
    const fed = unwrap(feed(stocked, 'treat', afterDays(2.5), 'snack'));
    expect(puppyCondition(fed, START)).toEqual(puppyCondition(fed, afterDays(2.5)));
    expect(puppyCondition(fed, afterDays(2.5))?.hungrySince).toBe(before.hungrySince);
  });

  it('uses a bath to clear stink without resetting the empty stomach or the hunger clock', () => {
    const stocked = unwrap(buy(puppy(), 'bath', 25, START + 1, 'bath'));
    const before = puppyCondition(stocked, afterDays(7))!;
    const clean = unwrap(feed(stocked, 'bath', afterDays(7), 'washed'));
    expect(puppyCondition(clean, afterDays(7))).toEqual({ ...before, stinky: false });
    expect(puppyCondition(clean, afterDays(9.99))?.stinky).toBe(false);
    expect(puppyCondition(clean, afterDays(10))?.stinky).toBe(true);
    expect(clean.puppy?.lastFedAt).toBe(START);
  });

  it('lets food postpone stink and keeps an existing stink until a bath', () => {
    const stocked = unwrap(buy(puppy(), 'steak', 60, START + 1, 'buy-meal'));
    const early = unwrap(feed(stocked, 'steak', afterDays(2), 'early-meal'));
    const late = unwrap(feed(stocked, 'steak', afterDays(4), 'late-meal'));
    expect(puppyCondition(early, afterDays(4))?.stinky).toBe(false);
    expect(puppyCondition(late, afterDays(4))?.stinky).toBe(true);
  });
});

describe('ledger merging', () => {
  it('unions both purchases, never double-charges a replay, and resolves equipment per slot', () => {
    const base = puppy();
    const left = unwrap(buy(base, 'bandana-red', 100, START, 'left-buy'));
    const right = unwrap(buy(base, 'bowtie', 100, START, 'right-buy'));
    const a = unwrap(equip(left, 'bandana-red', START, 'left-wear'));
    const b = unwrap(equip(right, 'bowtie', START, 'right-wear'));
    const merged = mergeGameStates(a, b);
    expect(merged.spent).toBe(180);
    expect(merged.owned).toEqual(['bandana-red', 'bowtie']);
    expect(merged.puppy?.equipped.neck).toBe('bowtie');
    expect(mergeGameStates(b, a)).toEqual(merged);
    expect(mergeGameStates(merged, a)).toEqual(merged);
  });

  it('retains offline feeds but only consumes the available portion', () => {
    const stocked = unwrap(buy(puppy(), 'kibble', 20, START, 'one-portion'));
    const a = unwrap(feed(stocked, 'kibble', afterDays(2), 'a'));
    const b = unwrap(feed(stocked, 'kibble', afterDays(2), 'b'));
    const merged = mergeGameStates(a, b);
    expect(merged.ledger.filter(event => event.kind === 'feed')).toHaveLength(2);
    expect(merged.inventory.kibble).toBe(0);
    expect(puppyCondition(merged, afterDays(2))?.fullness).toBeCloseTo(65);
  });

  it('resolves concurrent adoption deterministically and applies subsequent skewed actions in order', () => {
    const a = unwrap(adopt(createGameState(), 'cocoa', 'Cocoa', START, 'a'));
    const b = unwrap(adopt(createGameState(), 'spotty', 'Dot', START, 'b'));
    const merged = mergeGameStates(a, b);
    expect(merged.puppy?.name).toBe('Dot');
    const back = unwrap(setMode(merged, 'classic', START - DAY_MS, '0'));
    expect(mergeGameStates(back, b).mode).toBe('classic');
  });
});

describe('boss clears and cosmetic-only rewards on the Puppy ledger', () => {
  it('records boss clears and unlocks cosmetic trophies/wearables at zero paw cost without affecting balance', () => {
    const base = puppy();
    const earned = 120;
    expect(pawBalance(base, earned)).toBe(120);

    // Requires a puppy and a non-empty scope
    expect(recordBossClear(createGameState(), 'law/contracts', START, 'no-pup')).toMatchObject({ ok: false, reason: 'no-puppy' });
    expect(recordBossClear(base, '   ', START, 'blank')).toMatchObject({ ok: false, reason: 'invalid-action' });
    // Cannot buy Boss rewards with paws
    expect(buy(base, 'boss-crown', 500, START, 'try-buy')).toMatchObject({ ok: false, reason: 'unknown-item' });
    expect(SHOP_ITEMS.some((item) => item.id.startsWith('boss-'))).toBe(false);
    expect(BOSS_REWARDS.every((reward) => reward.price === 0 && reward.kind === 'cosmetic')).toBe(true);

    // First clear unlocks boss-trophy-spark (requiredClears = 1), leaves spent and balance untouched
    const scope1 = bossScopeId('art-history', 'baroque');
    expect(parseBossClearScope(bossClearItemId(scope1))).toBe('art-history/baroque');
    expect(parseBossClearScope('bandana-red')).toBeNull();

    let state = unwrap(recordBossClear(base, scope1, START + 1, 'clear-1'));
    expect(hasClearedBoss(state, scope1)).toBe(true);
    expect(bossClearCount(state)).toBe(1);
    expect([...clearedBossScopes(state)]).toEqual(['art-history/baroque']);
    expect(state.spent).toBe(0);
    expect(pawBalance(state, earned)).toBe(120);

    // Re-clearing the same scope is idempotent (writes no duplicate event)
    const repeat = unwrap(recordBossClear(state, scope1, START + 2, 'clear-1-again'));
    expect(repeat).toBe(state);
    expect(repeat.ledger).toHaveLength(state.ledger.length);

    // Milestone check: trophy 1 is eligible now; 3-clear ribbon is not yet eligible
    expect(eligibleBossRewards(state).map((r) => r.id)).toEqual(['boss-trophy-spark']);
    expect(unlockBossReward(state, 'boss-ribbon', START + 3, 'too-early')).toMatchObject({ ok: false, reason: 'invalid-action' });

    state = unwrap(unlockBossReward(state, 'boss-trophy-spark', START + 4, 'unlock-trophy-1'));
    expect(ownedBossRewards(state).map((r) => r.id)).toEqual(['boss-trophy-spark']);
    expect(eligibleBossRewards(state)).toEqual([]);
    expect(state.spent).toBe(0);
    expect(pawBalance(state, earned)).toBe(120);

    // Pure trophies cannot be equipped on puppy slots
    expect(equip(state, 'boss-trophy-spark', START + 5, 'equip-trophy')).toMatchObject({ ok: false, reason: 'unknown-item' });

    // Clear 2 more decks -> 3 total clears -> Champion Ribbon (neck wearable) becomes eligible and equippable
    state = unwrap(recordBossClear(state, 'biology/genetics', START + 6, 'clear-2'));
    state = unwrap(recordBossClear(state, 'economics/micro', START + 7, 'clear-3'));
    expect(bossClearCount(state)).toBe(3);
    expect(eligibleBossRewards(state).map((r) => r.id)).toEqual(['boss-ribbon']);

    // Cannot equip before unlocking
    expect(equip(state, 'boss-ribbon', START + 8, 'equip-unowned')).toMatchObject({ ok: false, reason: 'not-owned' });
    state = unwrap(unlockBossReward(state, 'boss-ribbon', START + 9, 'unlock-ribbon'));
    state = unwrap(equip(state, 'boss-ribbon', START + 10, 'equip-ribbon'));
    expect(state.puppy?.equipped.neck).toBe('boss-ribbon');
    expect(state.spent).toBe(0);
    expect(pawBalance(state, earned)).toBe(120);
  });

  it('remains 100% replay-compatible with older clients that only know the original 5 event kinds and 3 slots', () => {
    // Build a ledger with boss clears, trophy unlock, wearable boss cosmetic, and equip.
    let modern = puppy();
    modern = unwrap(recordBossClear(modern, 'history/antiquity', START + 1, 'b1'));
    modern = unwrap(unlockBossReward(modern, 'boss-trophy-spark', START + 2, 't1'));
    modern = unwrap(recordBossClear(modern, 'law/torts', START + 3, 'b2'));
    modern = unwrap(recordBossClear(modern, 'music/harmony', START + 4, 'b3'));
    modern = unwrap(unlockBossReward(modern, 'boss-ribbon', START + 5, 'r1'));
    modern = unwrap(equip(modern, 'boss-ribbon', START + 6, 'e1'));

    // Serialize through JSON as Firestore/localStorage would deliver to an older client.
    const wireEvents = JSON.parse(JSON.stringify(modern.ledger)) as unknown[];

    // Simulate a strict pre-PR-3 older client reader & replayer (only original 5 kinds, 3 slots, original SHOP_ITEMS).
    const legacySlots = new Set(['neck', 'head', 'face']);
    const legacyValidTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
    const legacyRead = (raw: unknown): GameEvent | null => {
      if (!raw || typeof raw !== 'object') return null;
      const e = raw as Record<string, unknown>;
      if (typeof e.id !== 'string' || !e.id || e.id.includes('/') || !legacyValidTime(e.at)) return null;
      if (e.kind === 'adopt' && typeof e.breed === 'string' && typeof e.name === 'string') {
        return { id: e.id, at: e.at, kind: 'adopt', breed: e.breed as 'cocoa', name: e.name };
      }
      if (e.kind === 'mode' && (e.mode === 'classic' || e.mode === 'game')) {
        return { id: e.id, at: e.at, kind: 'mode', mode: e.mode };
      }
      if (e.kind === 'purchase' && typeof e.itemId === 'string' && legacyValidTime(e.price) &&
        (e.itemKind === 'food' || e.itemKind === 'cosmetic')) {
        return { id: e.id, at: e.at, kind: 'purchase', itemId: e.itemId, itemKind: e.itemKind, price: e.price };
      }
      if (e.kind === 'equip' && typeof e.slot === 'string' && legacySlots.has(e.slot) &&
        (typeof e.itemId === 'string' || e.itemId === null)) {
        return { id: e.id, at: e.at, kind: 'equip', slot: e.slot as 'neck' | 'head' | 'face', itemId: e.itemId };
      }
      return null;
    };

    const parsedByOlderClient = wireEvents.map(legacyRead);
    expect(parsedByOlderClient.every((event) => event !== null)).toBe(true);
    // Current readGameEvent agrees with the legacy parser on every event.
    expect(wireEvents.map(readGameEvent)).toEqual(parsedByOlderClient);

    const olderState = gameStateFromLedger(parsedByOlderClient as GameEvent[]);
    expect(olderState.spent).toBe(0);
    expect(pawBalance(olderState, 75)).toBe(75);
    expect(olderState.owned).toEqual([
      'boss-clear:history/antiquity',
      'boss-trophy-spark',
      'boss-clear:law/torts',
      'boss-clear:music/harmony',
      'boss-ribbon',
    ]);
    expect(olderState.puppy?.equipped.neck).toBe('boss-ribbon');

    // Older client buys kibble offline and merges back with the newer device: nothing is lost and spent stays 20.
    const olderOfflineBuy = unwrap(buy(olderState, 'kibble', 75, START + 10, 'legacy-kibble'));
    const converged = mergeGameStates(modern, olderOfflineBuy);
    expect(converged.spent).toBe(20);
    expect(pawBalance(converged, 75)).toBe(55);
    expect(converged.inventory.kibble).toBe(1);
    expect(bossClearCount(converged)).toBe(3);
    expect(ownedBossRewards(converged).map((r) => r.id)).toEqual(['boss-trophy-spark', 'boss-ribbon']);
    expect(mergeGameStates(olderOfflineBuy, modern)).toEqual(converged);
  });
});
