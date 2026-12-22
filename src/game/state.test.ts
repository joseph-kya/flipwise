import { describe, expect, it } from 'vitest';
import {
  adopt, buy, buyAndEquip, createGameState, DAY_MS, equip, feed, gameStateFromLedger,
  mergeGameStates, pawBalance, puppyCondition, readGameEvent, setMode, treat, unequip, updatePuppy,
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
  it('adopts once, defaults to the breed name, supports updating breed/name, and keeps the puppy across mode switches', () => {
    const adopted = unwrap(adopt(createGameState(), 'golden', '  ', START, 'a'));
    expect(adopted).toMatchObject({ mode: 'game', game: 'puppy', puppy: { breed: 'golden', name: 'Honey', fullness: 100 } });
    expect(adopt(adopted, 'spotty', '', START + 1, 'other')).toMatchObject({ ok: false, reason: 'already-adopted' });

    const withScarf = unwrap(buyAndEquip(adopted, 'scarf-knit', 200, START + 2, 'buy-s', 'eq-s'));
    const updated = unwrap(updatePuppy(withScarf, 'spotty', '  Spot  ', START + 3, 're-adopt'));
    expect(updated.puppy).toMatchObject({ breed: 'spotty', name: 'Spot', equipped: { neck: 'scarf-knit' } });
    expect(updated.spent).toBe(80);
    // No-op when breed and name are unchanged
    expect(updatePuppy(updated, 'spotty', 'Spot', START + 4, 'noop').state).toBe(updated);

    const classic = unwrap(setMode(updated, 'classic', START + 5, 'classic'));
    expect(classic).toMatchObject({ mode: 'classic', puppy: updated.puppy });
    expect(unwrap(setMode(classic, 'game', START + 6, 'game')).mode).toBe('game');
  });

  it('buys and feeds in 1 tap with treat(), and consumes leftover legacy inventory for free first', () => {
    const adopted = puppy();
    expect(treat(adopted, 'kibble', 19, afterDays(2), 'p1', 'f1')).toMatchObject({ ok: false, reason: 'insufficient-balance' });
    const fed = unwrap(treat(adopted, 'kibble', 20, afterDays(2), 'p1', 'f1'));
    expect(pawBalance(fed, 20)).toBe(0);
    expect(fed.inventory.kibble).toBe(0);
    expect(fed.puppy?.fullness).toBeCloseTo(75);
    expect(fed.ledger.filter((e) => e.kind === 'purchase' || e.kind === 'feed')).toHaveLength(2);

    // If a legacy device already stocked a portion, treat() uses it at zero additional cost.
    const legacyStocked = unwrap(buy(adopted, 'kibble', 20, START + 1, 'legacy-buy'));
    expect(legacyStocked.inventory.kibble).toBe(1);
    const usedLegacy = unwrap(treat(legacyStocked, 'kibble', 20, afterDays(2), 'unused-p', 'use-f'));
    expect(usedLegacy.spent).toBe(20);
    expect(usedLegacy.inventory.kibble).toBe(0);
    expect(usedLegacy.puppy?.fullness).toBeCloseTo(75);
    expect(feed(usedLegacy, 'kibble', afterDays(2), 'second-feed')).toMatchObject({ ok: false, reason: 'out-of-stock' });
  });

  it('buys and equips cosmetics in 1 tap and replaces or clears only the selected slot', () => {
    const adopted = puppy();
    expect(equip(adopted, 'scarf-knit', START, 'equip')).toMatchObject({ ok: false, reason: 'not-owned' });
    let state = unwrap(buyAndEquip(adopted, 'scarf-knit', 500, START, 'buy-scarf', 'eq-scarf'));
    expect(state.puppy?.equipped).toEqual({ neck: 'scarf-knit' });
    expect(buy(state, 'scarf-knit', 500, START, 'again')).toMatchObject({ ok: false, reason: 'already-owned' });

    state = unwrap(buyAndEquip(state, 'goggles', 500, START + 10, 'buy-g', 'eq-g'));
    state = unwrap(buyAndEquip(state, 'bowtie', 500, START + 20, 'buy-b', 'eq-b'));
    expect(state.puppy?.equipped).toEqual({ neck: 'bowtie', face: 'goggles' });
    expect(unwrap(unequip(state, 'neck', START + 30, 'unequip')).puppy?.equipped).toEqual({ face: 'goggles' });
  });
});

describe('puppy condition (warm 3-mood model)', () => {
  it('decays gently through happy → cozy → hungry and never starves, thins, or becomes stinky', () => {
    const state = puppy();
    expect(puppyCondition(createGameState(), START)).toBeNull();
    expect(puppyCondition(state, START)).toEqual({ fullness: 100, mood: 'happy', hungrySince: null });
    expect(puppyCondition(state, afterDays(1))).toMatchObject({ fullness: 65, mood: 'cozy' });
    const hungry = puppyCondition(state, afterDays(2));
    expect(hungry).toMatchObject({ fullness: 30, mood: 'hungry' });
    expect(hungry?.hungrySince).toBeCloseTo(START + (60 / 35) * DAY_MS, 0);
    // Even after a long break, companion stays warmly hungry (never starving/thin/stinky)
    expect(puppyCondition(state, afterDays(10000))).toMatchObject({ fullness: 0, mood: 'hungry' });
    expect(puppyCondition(state, START - 3 * DAY_MS)?.fullness).toBe(100);
  });

  it('keeps hunger onset through a small snack and pauses decay with a backward clock', () => {
    const adopted = puppy();
    const before = puppyCondition(adopted, afterDays(2.5))!;
    const fed = unwrap(treat(adopted, 'treat', 100, afterDays(2.5), 'p-t', 'f-t'));
    expect(puppyCondition(fed, START)).toEqual(puppyCondition(fed, afterDays(2.5)));
    expect(puppyCondition(fed, afterDays(2.5))?.hungrySince).toBe(before.hungrySince);
  });
});

describe('legacy ledger compatibility & merging', () => {
  it('gracefully replays retired grad-cap, bandana-red, glasses, bath, and bone events without losing paws or cosmetics', () => {
    const legacyEvents: GameEvent[] = [
      { id: 'e1', at: START, kind: 'adopt', breed: 'golden', name: 'Honey' },
      { id: 'e2', at: START + 1, kind: 'purchase', itemId: 'grad-cap', itemKind: 'cosmetic', price: 250 },
      { id: 'e3', at: START + 2, kind: 'equip', slot: 'head', itemId: 'grad-cap' },
      { id: 'e4', at: START + 3, kind: 'purchase', itemId: 'bandana-red', itemKind: 'cosmetic', price: 80 },
      { id: 'e5', at: START + 4, kind: 'equip', slot: 'neck', itemId: 'bandana-red' },
      { id: 'e6', at: START + 5, kind: 'purchase', itemId: 'glasses', itemKind: 'cosmetic', price: 150 },
      { id: 'e7', at: START + 6, kind: 'equip', slot: 'face', itemId: 'glasses' },
      { id: 'e8', at: START + 7, kind: 'purchase', itemId: 'bath', itemKind: 'food', price: 25 },
      { id: 'e9', at: afterDays(2), kind: 'feed', itemId: 'bath', fullness: 0, cleans: true },
      { id: 'e10', at: afterDays(2) + 10, kind: 'purchase', itemId: 'bone', itemKind: 'food', price: 35 },
      { id: 'e11', at: afterDays(2) + 20, kind: 'feed', itemId: 'bone', fullness: 55, cleans: false },
    ];
    // Every legacy record still validates through readGameEvent
    for (const raw of legacyEvents) {
      expect(readGameEvent(raw)).toEqual(raw);
    }
    const state = gameStateFromLedger(legacyEvents);
    expect(state.spent).toBe(250 + 80 + 150 + 25 + 35);
    expect(state.owned).toEqual(['crown-gold', 'bandana-star', 'goggles']);
    expect(state.puppy?.equipped).toEqual({
      head: 'crown-gold',
      neck: 'bandana-star',
      face: 'goggles',
    });
    expect(state.inventory.bath).toBe(0);
    expect(state.inventory.bone).toBe(0);
    // Bath didn't alter fullness, bone restored +55 on top of 30 → 85
    expect(puppyCondition(state, afterDays(2) + 20)?.fullness).toBeCloseTo(85, 1);
    // Cannot accidentally re-buy already-migrated crown-gold
    expect(buy(state, 'crown-gold', 1000, afterDays(3), 'dup')).toMatchObject({ ok: false, reason: 'already-owned' });
  });

  it('unions both purchases, never double-charges a replay, and resolves equipment per slot', () => {
    const base = puppy();
    const left = unwrap(buyAndEquip(base, 'bandana-star', 200, START, 'left-buy', 'left-wear'));
    const right = unwrap(buyAndEquip(base, 'bowtie', 200, START, 'right-buy', 'right-wear'));
    const merged = mergeGameStates(left, right);
    expect(merged.spent).toBe(190);
    expect(merged.owned).toEqual(['bandana-star', 'bowtie']);
    expect(merged.puppy?.equipped.neck).toBe('bowtie');
    expect(mergeGameStates(right, left)).toEqual(merged);
    expect(mergeGameStates(merged, left)).toEqual(merged);
  });

  it('retains offline feeds but only consumes the available portion', () => {
    const stocked = unwrap(buy(puppy(), 'kibble', 20, START, 'one-portion'));
    const a = unwrap(feed(stocked, 'kibble', afterDays(2), 'a'));
    const b = unwrap(feed(stocked, 'kibble', afterDays(2), 'b'));
    const merged = mergeGameStates(a, b);
    expect(merged.ledger.filter(event => event.kind === 'feed')).toHaveLength(2);
    expect(merged.inventory.kibble).toBe(0);
    expect(puppyCondition(merged, afterDays(2))?.fullness).toBeCloseTo(75);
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
