/**
 * Library read cache for the Worker.
 *
 * Firestore's free tier bills one read per document listed, so re-listing a few-thousand-card
 * library on every tool call burns the daily quota (and then the user's own devices can't sync).
 *
 * - Per request: records/reviews are loaded at most once.
 * - Per isolate (per uid): the last library snapshot is kept for `maxAgeMs`. Within `freshMs` it is
 *   reused as is; after that, or after any commit, it is refreshed with a delta query (`srv >=`
 *   newest seen), which bills only the changed docs. Every writer stamps `srv` and nothing is
 *   hard-deleted, so the delta is complete. Commits carry `updateTime` preconditions, so even a
 *   stale snapshot can never cause a lost write; it only causes a conflict and a re-plan.
 */
import type { CloudDoc, FlipwiseDataSource, FlipwiseWriteStore, RestWrite, VersionedDoc } from '../../src/core/index.js';

type Sub = 'records' | 'reviews';

interface Snapshot {
  docs: VersionedDoc[];
  /** Newest `srv` (ms) seen; the next delta asks for `srv >= maxSrv`. */
  maxSrv: number;
  checkedAt: number;
  loadedAt: number;
  dirty: boolean;
}

interface Entry {
  records?: Snapshot;
  reviews?: Snapshot;
  touchedAt: number;
}

export class IsolateLibraryCache {
  private readonly map = new Map<string, Entry>();
  constructor(
    /** Reuse without asking Firestore at all. */
    readonly freshMs = 20_000,
    private readonly maxUsers = 16,
    private readonly now: () => number = Date.now,
    /** After this, do a full list again (safety net). */
    readonly maxAgeMs = 6 * 60 * 60_000,
  ) {}

  time(): number {
    return this.now();
  }

  get(uid: string, sub: Sub): Snapshot | null {
    const snap = this.map.get(uid)?.[sub];
    if (!snap) return null;
    if (this.now() - snap.loadedAt > this.maxAgeMs) return null;
    return snap;
  }

  put(uid: string, sub: Sub, snap: Snapshot): void {
    const prev = this.map.get(uid);
    this.map.delete(uid);
    if (this.map.size >= this.maxUsers) this.map.delete(this.map.keys().next().value as string);
    this.map.set(uid, { ...prev, [sub]: snap, touchedAt: this.now() });
  }

  /** After a write: keep the snapshot but refresh it (by delta) before the next use. */
  markDirty(uid: string): void {
    const e = this.map.get(uid);
    if (!e) return;
    if (e.records) e.records.dirty = true;
    if (e.reviews) e.reviews.dirty = true;
  }

  invalidate(uid: string): void {
    this.map.delete(uid);
  }

  get size(): number {
    return this.map.size;
  }
}

export const isolateCache = new IsolateLibraryCache();

export const versionOf = (docs: readonly VersionedDoc[]) => docs.reduce((m, d) => (d.updateTime > m ? d.updateTime : m), '');
const maxSrvOf = (docs: readonly VersionedDoc[]) => docs.reduce((m, d) => Math.max(m, d.doc.srv ?? 0), 0);

/** Replace by doc id, keeping order stable (changed docs move to the end). */
function mergeDelta(base: readonly VersionedDoc[], delta: readonly VersionedDoc[]): VersionedDoc[] {
  if (!delta.length) return base.slice();
  const changed = new Map(delta.map((d) => [d.doc.id, d]));
  return [...base.filter((d) => !changed.has(d.doc.id)), ...changed.values()];
}

type Inner = FlipwiseDataSource &
  FlipwiseWriteStore & {
    fetchReviewsVersioned?: () => Promise<VersionedDoc[]>;
    listChangedSince?: (sub: Sub, sinceMs: number) => Promise<VersionedDoc[]>;
  };

export class CachedStore implements FlipwiseDataSource, FlipwiseWriteStore {
  private loads: Partial<Record<Sub, Promise<VersionedDoc[]>>> = {};
  /** Full Firestore list calls actually made (for tests / logging). */
  listCalls = 0;
  /** Delta queries made. */
  deltaCalls = 0;

  constructor(
    private readonly inner: Inner,
    private readonly uidValue: string,
    private readonly shared: IsolateLibraryCache = isolateCache,
  ) {}

  uid(): Promise<string> {
    return Promise.resolve(this.uidValue);
  }

  private async fullList(sub: Sub): Promise<VersionedDoc[]> {
    this.listCalls++;
    if (sub === 'records') return this.inner.listRecordsVersioned();
    if (this.inner.fetchReviewsVersioned) return this.inner.fetchReviewsVersioned();
    return (await this.inner.fetchReviews()).map((doc) => ({ doc, updateTime: '' }));
  }

  private async refresh(sub: Sub): Promise<VersionedDoc[]> {
    const now = this.shared.time();
    const snap = this.shared.get(this.uidValue, sub);
    if (snap && !snap.dirty && now - snap.checkedAt <= this.shared.freshMs) return snap.docs;
    if (snap && this.inner.listChangedSince) {
      try {
        this.deltaCalls++;
        const delta = await this.inner.listChangedSince(sub, snap.maxSrv);
        const docs = mergeDelta(snap.docs, delta);
        this.shared.put(this.uidValue, sub, {
          docs,
          maxSrv: Math.max(snap.maxSrv, maxSrvOf(delta)),
          checkedAt: now,
          loadedAt: snap.loadedAt,
          dirty: false,
        });
        return docs;
      } catch {
        // Fall through to a full list (e.g. a missing index or a transient error).
      }
    }
    const docs = await this.fullList(sub);
    this.shared.put(this.uidValue, sub, { docs, maxSrv: maxSrvOf(docs), checkedAt: now, loadedAt: now, dirty: false });
    return docs;
  }

  private load(sub: Sub): Promise<VersionedDoc[]> {
    return (this.loads[sub] ??= this.refresh(sub).catch((e) => {
      delete this.loads[sub];
      throw e;
    }));
  }

  listRecordsVersioned(): Promise<VersionedDoc[]> {
    return this.load('records');
  }

  async fetchRecords(): Promise<CloudDoc[]> {
    return (await this.load('records')).map((v) => v.doc);
  }

  async fetchReviews(): Promise<CloudDoc[]> {
    return (await this.load('reviews')).map((v) => v.doc);
  }

  getDoc(path: string): Promise<VersionedDoc | null> {
    return this.inner.getDoc(path);
  }

  async commit(writes: readonly RestWrite[]): Promise<void> {
    try {
      await this.inner.commit(writes);
    } finally {
      this.invalidate();
    }
  }

  /** Drop this request's memo; the isolate snapshot is refreshed by delta on next use. */
  invalidate(): void {
    this.loads = {};
    this.shared.markDirty(this.uidValue);
  }
}
