import { describe, expect, it } from 'vitest';
import { CachedStore, IsolateLibraryCache } from '../src/cache.js';
import { CommitConflictError, type RestWrite, type VersionedDoc } from '../../src/core/index.js';

function fakeInner() {
  const docs: VersionedDoc[] = [{ doc: { key: 'subject~a', data: { u: 1 } } as never, updateTime: '2026-01-01T00:00:00Z' }];
  const inner = {
    lists: 0,
    reviews: 0,
    conflict: false,
    uid: async () => 'u1',
    listRecordsVersioned: async () => (inner.lists++, docs.slice()),
    fetchRecords: async () => docs.map((d) => d.doc),
    fetchReviews: async () => (inner.reviews++, []),
    getDoc: async () => null,
    commit: async (_w: readonly RestWrite[]) => {
      if (inner.conflict) throw new CommitConflictError('x');
      docs.push({ doc: { key: 'card~b', data: {} } as never, updateTime: '2026-01-02T00:00:00Z' });
    },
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
  it('per isolate: reused across requests within the TTL, keyed by uid, version tagged', async () => {
    let t = 0;
    const iso = new IsolateLibraryCache(20_000, 16, () => t);
    const inner = fakeInner();
    await new CachedStore(inner as never, 'u1', iso).fetchRecords();
    await new CachedStore(inner as never, 'u1', iso).fetchRecords();
    expect(inner.lists).toBe(1);
    expect(iso.get('u1')?.version).toBe('2026-01-01T00:00:00Z');
    await new CachedStore(inner as never, 'u2', iso).fetchRecords();
    expect(inner.lists).toBe(2);
    t = 25_000;
    await new CachedStore(inner as never, 'u1', iso).fetchRecords();
    expect(inner.lists).toBe(3);
  });
  it('a commit invalidates both levels so the next read is fresh', async () => {
    const iso = new IsolateLibraryCache();
    const inner = fakeInner();
    const s = new CachedStore(inner as never, 'u1', iso);
    expect(await s.fetchRecords()).toHaveLength(1);
    await s.commit([]);
    expect(iso.get('u1')).toBeNull();
    expect(await s.fetchRecords()).toHaveLength(2);
    expect(inner.lists).toBe(2);
    expect(iso.get('u1')?.version).toBe('2026-01-02T00:00:00Z');
  });
  it('a conflicting commit also invalidates (re-plan re-reads)', async () => {
    const iso = new IsolateLibraryCache();
    const inner = fakeInner();
    const s = new CachedStore(inner as never, 'u1', iso);
    await s.fetchRecords();
    inner.conflict = true;
    await expect(s.commit([])).rejects.toBeInstanceOf(CommitConflictError);
    await s.fetchRecords();
    expect(inner.lists).toBe(2);
  });
  it('evicts the oldest user beyond maxUsers', async () => {
    const iso = new IsolateLibraryCache(20_000, 2);
    const inner = fakeInner();
    for (const u of ['a', 'b', 'c']) await new CachedStore(inner as never, u, iso).fetchRecords();
    expect(iso.size).toBe(2);
    expect(iso.get('a')).toBeNull();
  });
});
