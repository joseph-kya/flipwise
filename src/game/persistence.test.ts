import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { SyncEngine } from '../sync/engine';
import { MemoryCloud } from '../sync/memoryCloud';
import { isSyncableReview } from '../sync/syncable';
import { makeDevice, review } from '../sync/testkit';
import { GameRepository } from './persistence';
import { earnedPaws } from './points';
import { adopt, buy, feed } from './state';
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
  repo.update(repo.getSnapshot(), state => buy(state, item, earned, NOW, id));

describe('game persistence', () => {
  it('restores persisted state safely after reload and ignores malformed data', () => {
    const storage = memoryStorage();
    const repo = new GameRepository(() => storage);
    expect(adoptOn(repo).ok).toBe(true);
    expect(buyOn(repo, 'kibble', 'bought').ok).toBe(true);
    expect(repo.update(repo.getSnapshot(), state => feed(state, 'kibble', NOW + 100, 'ate')).ok).toBe(true);
    storage.setItem('flipwise.puppy.v1.guest:corrupt', '{bad json');
    expect(stateOf(new GameRepository(() => storage))).toEqual(stateOf(repo));
  });

  it('keeps state in memory when private-mode access or quota writes throw', () => {
    const storage = memoryStorage();
    const privateRepo = new GameRepository(() => { throw Error('Access denied'); });
    const quotaRepo = new GameRepository(() => ({ ...storage, setItem: () => { throw Error('Quota exceeded'); } }));
    for (const repo of [privateRepo, quotaRepo]) {
      expect(adoptOn(repo).ok).toBe(true);
      expect(buyOn(repo, 'treat', 'bought').ok).toBe(true);
      expect(stateOf(repo).inventory.treat).toBe(1);
    }
  });

  it('rebases a purchase on the latest persisted state from another tab', () => {
    const storage = memoryStorage();
    const tabA = new GameRepository(() => storage);
    const tabB = new GameRepository(() => storage);
    adoptOn(tabA);
    const stale = tabB.getSnapshot();
    buyOn(tabA, 'kibble', 'bought-a', 20);
    expect(tabB.update(stale, state => buy(state, 'treat', 20, NOW, 'bought-b'))).toMatchObject({ ok: false, reason: 'insufficient-balance' });
    expect(stateOf(tabB).spent).toBe(20);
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
    await devA.storage.appendMany(Array.from({ length: 5 }, (_, i) => review(`rating-${i}`, i, timestamp)));
    await engineA.sync();
    await engineB.sync();
    expect(stateOf(b)).toEqual(stateOf(a));
    const balanceA = earnedPaws((await devA.state()).events, NOW, 'UTC').total;
    const balanceB = earnedPaws((await devB.state()).events, NOW, 'UTC').total;
    expect([balanceA, balanceB]).toEqual([20, 20]);
    expect(buyOn(a, 'kibble', 'kibble', balanceA).ok).toBe(true);
    expect(buyOn(b, 'treat', 'treat', balanceB).ok).toBe(true);
    cloud.failOnCommit = cloud.commits + 1;
    await expect(engineA.sync()).rejects.toThrow('network lost');
    expect(engineA.status.kind).toBe('offline');
    expect(a.pending(UID).map(event => event.id)).toEqual(['kibble']);
    await Promise.all([engineA.sync(), engineB.sync()]);
    await Promise.all([engineA.sync(), engineB.sync()]);
    const reloaded = new GameRepository(() => storageA);
    expect(reloaded.pending(UID)).toEqual([]);
    expect(stateOf(reloaded)).toEqual(stateOf(b));
    expect(stateOf(b)).toMatchObject({ spent: 28, inventory: { kibble: 1, treat: 1 } });
    expect(cloud.list(UID, 'puppy').map(doc => doc.id).sort()).toEqual(['adopt', 'kibble', 'treat']);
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
