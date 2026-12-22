import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { SyncEngine } from '../sync/engine';
import { MemoryCloud } from '../sync/memoryCloud';
import { isSyncableReview } from '../sync/syncable';
import { makeDevice, review } from '../sync/testkit';
import { GameRepository } from './persistence';
import { earnedPaws } from './points';
import { adopt, buyAndEquip } from './state';
import { createGameSync } from './sync';

const UID = 'study-account';
const NOW = 1_800_000_000_000;

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    get length() { return values.size; },
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    key: (index: number) => [...values.keys()][index] ?? null,
  };
}

const stateOf = (repo: GameRepository) => repo.getSnapshot().state;
const adoptOn = (repo: GameRepository) => repo.update(repo.getSnapshot(), state => adopt(state, 'golden', 'Paws', NOW, 'adopt'));
const buyOn = (repo: GameRepository, item: string, id: string, earned = 500) =>
  repo.update(repo.getSnapshot(), state => buyAndEquip(state, item, earned, NOW, id, `${id}-wear`));

describe('game persistence', () => {
  it('restores persisted state safely after reload and ignores malformed data', () => {
    const storage = memoryStorage();
    const repo = new GameRepository(() => storage);
    expect(adoptOn(repo).ok).toBe(true);
    expect(buyOn(repo, 'scarf-knit', 'bought').ok).toBe(true);
    storage.setItem('flipwise.puppy.v1.guest:corrupt', '{bad json');
    expect(stateOf(new GameRepository(() => storage))).toEqual(stateOf(repo));
  });

  it('keeps state in memory when private-mode access or quota writes throw', () => {
    const storage = memoryStorage();
    const privateRepo = new GameRepository(() => { throw Error('Access denied'); });
    const quotaRepo = new GameRepository(() => ({ ...storage, setItem: () => { throw Error('Quota exceeded'); } }));
    for (const repo of [privateRepo, quotaRepo]) {
      expect(adoptOn(repo).ok).toBe(true);
      expect(buyOn(repo, 'scarf-knit', 'bought').ok).toBe(true);
      expect(stateOf(repo).puppy?.equipped.neck).toBe('scarf-knit');
    }
  });

  it('rebases a purchase on the latest persisted state from another tab', () => {
    const storage = memoryStorage();
    const tabA = new GameRepository(() => storage);
    const tabB = new GameRepository(() => storage);
    adoptOn(tabA);
    const stale = tabB.getSnapshot();
    buyOn(tabA, 'bandana-star', 'bought-a', 120);
    expect(tabB.update(stale, state => buyAndEquip(state, 'scarf-knit', 120, NOW, 'bought-b', 'wear'))).toMatchObject({ ok: false, reason: 'insufficient-balance' });
    expect(stateOf(tabB).spent).toBe(90);
  });

  it('moves a first guest to the account, stashes it on a switch, and rejects stale actions', () => {
    const storage = memoryStorage();
    const repo = new GameRepository(() => storage);
    adoptOn(repo);
    repo.bind(UID, true);
    const old = repo.getSnapshot();
    expect(old.state.puppy?.name).toBe('Paws');
    repo.bind('second-account', false);
    expect(stateOf(repo).puppy).toBeUndefined();
    expect(repo.update(old, state => adopt(state, 'golden', 'Stale', NOW, 'stale'))).toMatchObject({ ok: false });
    expect(repo.pending('second-account')).toEqual([]);
    expect(stateOf(new GameRepository(() => storage)).puppy).toBeUndefined();
    repo.bind(UID, false);
    expect(stateOf(repo)).toEqual(old.state);
    expect(repo.pending(UID).map(event => event.id)).toEqual(['adopt']);
  });
});

describe('game sync', () => {
  it('pulls v1 food and retired cosmetics, then reloads without rewriting any events', async () => {
    const cloud = new MemoryCloud();
    const adapter = cloud.as(UID);
    const storage = memoryStorage();
    const repo = new GameRepository(() => storage);
    repo.bind(UID, true);
    const events = [
      { id: 'a', at: NOW, kind: 'adopt', breed: 'spotty', name: 'Pip' },
      { id: 'b', at: NOW + 1, kind: 'purchase', itemKind: 'food', itemId: 'kibble', price: 20 },
      { id: 'c', at: NOW + 2, kind: 'feed', itemId: 'kibble', fullness: 35, cleans: false },
      { id: 'd', at: NOW + 3, kind: 'purchase', itemKind: 'cosmetic', itemId: 'party-hat', price: 90 },
      { id: 'e', at: NOW + 4, kind: 'equip', itemId: 'party-hat', slot: 'head' },
    ];
    await adapter.commit(UID, events.map(data => ({ collection: 'puppy', id: data.id, data, merge: false })));
    await createGameSync(repo, UID, adapter)();
    const restored = new GameRepository(() => storage);
    expect(stateOf(restored)).toMatchObject({
      spent: 110, inventory: { kibble: 0 }, owned: ['beret'], puppy: { equipped: { head: 'beret' } },
    });
    expect(stateOf(restored).ledger).toEqual(events);
    expect(restored.pending(UID)).toEqual([]);
  });

  it('keeps both offline purchases through concurrent pushes, a retry, and a reload', async () => {
    const cloud = new MemoryCloud();
    const storageA = memoryStorage();
    const storageB = memoryStorage();
    const a = new GameRepository(() => storageA);
    const b = new GameRepository(() => storageB);
    a.bind(UID, true);
    b.bind(UID, true);
    adoptOn(a);
    const [devA, devB] = await Promise.all([makeDevice('puppy-a'), makeDevice('puppy-b')]);
    const adapter = cloud.as(UID);
    await Promise.all([devA.local.prepareAccount(UID), devB.local.prepareAccount(UID)]);
    const connect = (device: typeof devA, repository: GameRepository) => new SyncEngine({
      uid: UID, local: device.local, cloud: adapter, isSyncable: isSyncableReview,
      syncGame: createGameSync(repository, UID, adapter), timeoutMs: 0,
    });
    const engineA = connect(devA, a);
    const engineB = connect(devB, b);
    const timestamp = new Date(NOW - 1000).toISOString();
    await devA.storage.appendMany(Array.from({ length: 20 }, (_, i) => review(`rating-${i}`, i, timestamp)));
    await engineA.sync();
    await engineB.sync();
    expect(stateOf(b)).toEqual(stateOf(a));
    const balanceA = earnedPaws((await devA.state()).events, NOW, 'UTC').total;
    const balanceB = earnedPaws((await devB.state()).events, NOW, 'UTC').total;
    expect([balanceA, balanceB]).toEqual([90, 90]);
    expect(buyOn(a, 'bandana-star', 'bandana', balanceA).ok).toBe(true);
    expect(buyOn(b, 'scarf-knit', 'scarf', balanceB).ok).toBe(true);
    cloud.failOnCommit = cloud.commits + 1;
    await expect(engineA.sync()).rejects.toThrow('network lost');
    expect(engineA.status.kind).toBe('offline');
    expect(a.pending(UID).map(event => event.id)).toEqual(['bandana', 'bandana-wear']);
    await Promise.all([engineA.sync(), engineB.sync()]);
    await Promise.all([engineA.sync(), engineB.sync()]);
    const reloaded = new GameRepository(() => storageA);
    expect(reloaded.pending(UID)).toEqual([]);
    expect(stateOf(reloaded)).toEqual(stateOf(b));
    expect(stateOf(b)).toMatchObject({ spent: 170, owned: ['bandana-star', 'scarf-knit'] });
    expect(cloud.list(UID, 'puppy').map(doc => doc.id).sort()).toEqual(['adopt', 'bandana', 'bandana-wear', 'scarf', 'scarf-wear']);
  });

  it('keeps an account outbox isolated while another account signs in and syncs', async () => {
    const cloud = new MemoryCloud();
    const storage = memoryStorage();
    const repo = new GameRepository(() => storage);
    repo.bind(UID, true);
    adoptOn(repo);
    repo.bind('other', false);
    const syncOther = createGameSync(repo, 'other', cloud.as('other'));
    await syncOther();
    expect(cloud.list('other', 'puppy')).toEqual([]);
    expect(repo.pending(UID).map(event => event.id)).toEqual(['adopt']);
    expect(stateOf(repo).puppy).toBeUndefined();
  });

  it('advances the durable cursor only after its pulled events are persisted', async () => {
    const cloud = new MemoryCloud();
    cloud.clock = 300_000;
    const writer = new GameRepository(() => null);
    writer.bind(UID, true);
    adoptOn(writer);
    await createGameSync(writer, UID, cloud.as(UID))();

    const storage = memoryStorage();
    const failing = new GameRepository(() => ({ ...storage, setItem: () => { throw Error('Quota exceeded'); } }));
    failing.bind(UID, true);
    await createGameSync(failing, UID, cloud.as(UID))();
    expect(stateOf(failing).puppy?.name).toBe('Paws');
    expect(failing.readCursor(UID)).toBe(0);

    const reader = new GameRepository(() => storage);
    reader.bind(UID, true);
    await createGameSync(reader, UID, cloud.as(UID))();
    expect(reader.readCursor(UID)).toBe(300_001);
    expect(stateOf(new GameRepository(() => storage))).toEqual(stateOf(reader));
  });
});
