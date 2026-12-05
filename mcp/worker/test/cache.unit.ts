import { describe, expect, it, vi } from 'vitest';
import { CachedStore, IsolateLibraryCache } from '../src/cache.js';
import { CommitConflictError, type RestWrite, type VersionedDoc } from '../../src/core/index.js';

const vd = (id: string, srv: number, updateTime = `t${srv}`): VersionedDoc => ({ doc: { id, data: {}, srv }, updateTime });

function fakeKV() {
  const values = new Map<string, string>();
  return {
    values,
    get: vi.fn(async (key: string, _type: 'json'): Promise<unknown> => JSON.parse(values.get(key) ?? 'null')),
    put: vi.fn(async (key: string, value: string) => { values.set(key, value); }),
  };
}

function fakeInner({ delta = true } = {}) {
  let clock = 10;
  const docs = new Map<string, VersionedDoc>([['subject~a', vd('subject~a', 10)]]);
  const inner = {
    lists: 0,
    deltas: 0,
    reviews: 0,
    conflict: false,
    docs,
    uid: async () => 'u1',
    listRecordsVersioned: async () => (inner.lists++, [...docs.values()]),
    fetchRecords: async () => [...docs.values()].map((d) => d.doc),
    fetchReviews: async () => (inner.reviews++, []),
    getDoc: async () => null,
    write: (id: string) => docs.set(id, vd(id, ++clock)),
    commit: async (_w: readonly RestWrite[]) => {
      if (inner.conflict) {
        inner.write('subject~a'); // someone else wrote in between
        throw new CommitConflictError('x');
      }
      inner.write(`card~${clock}`);
    },
    ...(delta
      ? {
          listChangedSince: vi.fn(async (sub: string, since: number) => {
            inner.deltas++;
            return sub === 'records' ? [...docs.values()].filter((d) => d.doc.srv >= since) : [];
          }),
        }
      : {}),
  };
  return inner;
}

describe('library cache', () => {
  it('per request: one list for many reads', async () => {
    const inner = fakeInner();
    const s = new CachedStore(inner as never, 'u1', new IsolateLibraryCache());
    await Promise.all([s.fetchRecords(), s.listRecordsVersioned(), s.fetchRecords()]);
    await s.fetchReviews();
    await s.fetchReviews();
    expect(inner.lists).toBe(1);
    expect(inner.reviews).toBe(1);
  });

  it('per isolate: reused within freshMs, then refreshed by a delta query instead of a full list', async () => {
    let t = 0;
    const iso = new IsolateLibraryCache(20_000, 16, () => t);
    const inner = fakeInner();
    await new CachedStore(inner as never, 'u1', iso).fetchRecords();
    await new CachedStore(inner as never, 'u1', iso).fetchRecords();
    expect([inner.lists, inner.deltas]).toEqual([1, 0]);
    await new CachedStore(inner as never, 'u2', iso).fetchRecords();
    expect(inner.lists).toBe(2);
    t = 25_000;
    inner.write('card~new');
    const docs = await new CachedStore(inner as never, 'u1', iso).fetchRecords();
    expect([inner.lists, inner.deltas]).toEqual([2, 1]);
    expect(docs.map((d) => d.id)).toContain('card~new');
  });

  it('after a commit the next read sees the write via delta, not a full re-list', async () => {
    const iso = new IsolateLibraryCache();
    const inner = fakeInner();
    const s = new CachedStore(inner as never, 'u1', iso);
    expect(await s.fetchRecords()).toHaveLength(1);
    for (let i = 0; i < 5; i++) {
      await s.commit([]);
      await s.fetchRecords();
    }
    expect(await s.fetchRecords()).toHaveLength(6);
    expect(inner.lists).toBe(1);
    expect(inner.deltas).toBe(5);
  });

  it('a conflicting commit refreshes so the re-plan sees the newer version', async () => {
    const iso = new IsolateLibraryCache();
    const inner = fakeInner();
    const s = new CachedStore(inner as never, 'u1', iso);
    await s.listRecordsVersioned();
    inner.conflict = true;
    await expect(s.commit([])).rejects.toBeInstanceOf(CommitConflictError);
    const after = await s.listRecordsVersioned();
    expect(after.find((d) => d.doc.id === 'subject~a')?.updateTime).toBe('t11');
    expect(after).toHaveLength(1);
  });

  it('without delta support (or after maxAge) it falls back to a full list', async () => {
    let t = 0;
    const iso = new IsolateLibraryCache(20_000, 16, () => t, 60_000);
    const inner = fakeInner({ delta: false });
    const s = new CachedStore(inner as never, 'u1', iso);
    await s.fetchRecords();
    await s.commit([]);
    await s.fetchRecords();
    expect(inner.lists).toBe(2);
    const withDelta = fakeInner();
    await new CachedStore(withDelta as never, 'u9', iso).fetchRecords();
    t = 70_000;
    await new CachedStore(withDelta as never, 'u9', iso).fetchRecords();
    expect([withDelta.lists, withDelta.deltas]).toEqual([2, 0]);
  });

  it('evicts the oldest user beyond maxUsers', async () => {
    const iso = new IsolateLibraryCache(20_000, 2);
    const inner = fakeInner();
    for (const u of ['a', 'b', 'c']) await new CachedStore(inner as never, u, iso).fetchRecords();
    expect(iso.size).toBe(2);
    expect(iso.get('a', 'records')).toBeNull();
  });

  it('hydrates a cold isolate and then queries Firestore from the stored cursor', async () => {
    const kv = fakeKV();
    const inner = fakeInner();
    let t = 0;
    const cold = (uid = 'u1') => new CachedStore(inner, uid, new IsolateLibraryCache(20_000, 16, () => t), kv);
    await cold().fetchRecords();
    await cold().fetchReviews();
    inner.write('card~new');
    t = 6 * 60 * 60_000 + 1;
    expect(await cold().listRecordsVersioned()).toEqual([...inner.docs.values()]);
    expect(inner.listChangedSince).toHaveBeenCalledWith('records', 10);
    expect([inner.lists, inner.reviews]).toEqual([1, 1]);
    expect([...kv.values.keys()]).toEqual(['u1:records', 'u1:reviews']);
    await cold('u2').fetchRecords();
    expect(inner.lists).toBe(2);
  });

  it('throttles changed snapshots and persists pending changes on a later refresh', async () => {
    const kv = fakeKV();
    const inner = fakeInner();
    let t = 0;
    let iso = new IsolateLibraryCache(20_000, 16, () => t);
    const store = () => new CachedStore(inner, 'u1', iso, kv);
    await store().fetchRecords();
    t = 60_000;
    iso = new IsolateLibraryCache(20_000, 16, () => t);
    const committed = store();
    await committed.commit([]);
    expect(await committed.fetchRecords()).toHaveLength(2);
    expect(kv.put).toHaveBeenCalledTimes(1);
    t = 300_000;
    await store().fetchRecords();
    expect(kv.put).toHaveBeenCalledTimes(2);
    expect(JSON.parse(kv.values.get('u1:records')!)).toMatchObject({ maxSrv: 11, savedAt: t, loadedAt: 0 });
    t = 600_000;
    await store().fetchRecords();
    expect(kv.put).toHaveBeenCalledTimes(2);
    expect([inner.lists, inner.deltas]).toEqual([1, 3]);
  });

  it('falls back to Firestore on KV read errors and retries failed persistence later', async () => {
    const kv = fakeKV();
    const inner = fakeInner();
    let t = 0;
    const iso = new IsolateLibraryCache(20_000, 16, () => t);
    const store = () => new CachedStore(inner, 'u1', iso, kv);
    kv.get.mockRejectedValueOnce(new Error('KV read unavailable'));
    kv.put.mockRejectedValueOnce(new Error('KV write unavailable'));
    expect(await store().fetchRecords()).toHaveLength(1);
    expect([inner.lists, inner.deltas]).toEqual([1, 0]);
    t = 25_000;
    await store().fetchRecords();
    expect(kv.put).toHaveBeenCalledTimes(1);
    t = 300_000;
    await store().fetchRecords();
    expect(kv.put).toHaveBeenCalledTimes(2);
    expect(kv.values.has('u1:records')).toBe(true);
  });

  it('does a full list for a schema mismatch', async () => {
    const kv = fakeKV();
    const inner = fakeInner();
    const store = () => new CachedStore(inner, 'u1', new IsolateLibraryCache(), kv);
    await store().fetchRecords();
    const saved = JSON.parse(kv.values.get('u1:records')!);
    kv.values.set('u1:records', JSON.stringify({ ...saved, version: 999 }));
    await store().fetchRecords();
    expect([inner.lists, inner.deltas]).toEqual([2, 0]);
  });

  it('does a full list if the KV delta fails or the full snapshot has aged out', async () => {
    const kv = fakeKV();
    const inner = fakeInner();
    let t = 0;
    const store = () => new CachedStore(inner, 'u1', new IsolateLibraryCache(20_000, 16, () => t), kv);
    await store().fetchRecords();
    inner.listChangedSince!.mockRejectedValueOnce(new Error('delta unavailable'));
    t = 300_000;
    await store().fetchRecords();
    t += 7 * 24 * 60 * 60_000 + 1;
    await store().fetchRecords();
    expect(inner.listChangedSince).toHaveBeenCalledTimes(1);
    expect(inner.lists).toBe(3);
  });
});
