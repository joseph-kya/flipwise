/**
 * Library read cache for the Worker.
 *
 * Firestore's free tier bills one read per document listed, so re-listing a few-thousand-card
 * library on every tool call burns the daily quota (and then the user's own devices can't sync).
 *
 * - Per request: records/reviews are loaded at most once.
 * - Per isolate: reuse the last snapshot for `freshMs`; refresh by delta after that or after a commit.
 * - Workers KV: seed a cold isolate with a snapshot for the same uid and collection. Refresh it
 *   by delta (`srv >=` newest seen) before use, with a periodic full list as a safety net.
 * Every writer stamps `srv` and nothing is hard-deleted. Commit `updateTime` preconditions protect
 * against conflicting writes even when a snapshot is stale.
 */
import type { CloudDoc, FlipwiseDataSource, FlipwiseWriteStore, RestWrite, VersionedDoc } from '../../src/core/index.js';

type Sub = 'records' | 'reviews';
interface LibraryKV {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
}
const SCHEMA_VERSION = 1;
const PERSIST_INTERVAL_MS = 5 * 60_000;
const MAX_KV_VALUE_BYTES = 25 * 1024 * 1024;

interface PersistedSnapshot {
  version: number;
  docs: VersionedDoc[];
  /** Newest `srv` (ms) seen; the next delta asks for `srv >= maxSrv`. */
  maxSrv: number;
  savedAt: number;
  /** Time of the last full list, preserved by delta refreshes. */
  loadedAt: number;
}

interface Snapshot extends Pick<PersistedSnapshot, 'docs' | 'maxSrv' | 'loadedAt'> {
  checkedAt: number;
  dirty: boolean;
  persistence: { lastAttemptAt: number; pending: boolean };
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
    readonly maxAgeMs = 7 * 24 * 60 * 60_000,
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
    const persistence = prev?.[sub]?.persistence;
    if (persistence) {
      // Share the write throttle with any concurrent refreshes for this collection.
      persistence.lastAttemptAt = Math.max(persistence.lastAttemptAt, snap.persistence.lastAttemptAt);
      persistence.pending ||= snap.persistence.pending;
      snap.persistence = persistence;
    }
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
function mergeDelta(base: VersionedDoc[], delta: readonly VersionedDoc[]): VersionedDoc[] {
  if (!delta.length) return base;
  const changed = new Map(delta.map((d) => [d.doc.id, d]));
  const unchanged = base.filter((d) => {
    const next = changed.get(d.doc.id);
    if (!next) return true;
    // The inclusive cursor also returns unchanged docs at the boundary.
    if (!d.updateTime || next.updateTime !== d.updateTime) return false;
    changed.delete(d.doc.id);
    return true;
  });
  return changed.size ? [...unchanged, ...changed.values()] : base;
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
    private readonly kv?: LibraryKV,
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

  private key(sub: Sub): string {
    return `${this.uidValue}:${sub}`;
  }

  private async readPersisted(sub: Sub): Promise<PersistedSnapshot | null> {
    try {
      const snap = await this.kv?.get(this.key(sub), 'json') as PersistedSnapshot | null | undefined;
      if (snap?.version === SCHEMA_VERSION && Number.isFinite(snap.maxSrv) &&
          Number.isFinite(snap.savedAt) && Number.isFinite(snap.loadedAt) && Array.isArray(snap.docs) &&
          snap.docs.every((d) => typeof d?.updateTime === 'string' && typeof d.doc?.id === 'string' &&
            Number.isFinite(d.doc.srv) && d.doc.data && typeof d.doc.data === 'object')) return snap;
    } catch { /* A missing or unreadable cache falls back to Firestore. */ }
    return null;
  }

  private async persist(sub: Sub, snap: Snapshot): Promise<void> {
    const { persistence } = snap;
    const now = this.shared.time();
    if (!this.kv || !persistence.pending || now - persistence.lastAttemptAt < PERSIST_INTERVAL_MS) return;
    persistence.lastAttemptAt = now;
    persistence.pending = false;
    try {
      const { docs, maxSrv, loadedAt } = snap;
      const value = JSON.stringify({ version: SCHEMA_VERSION, docs, maxSrv, loadedAt, savedAt: now });
      if (value.length > MAX_KV_VALUE_BYTES || new TextEncoder().encode(value).byteLength > MAX_KV_VALUE_BYTES) return;
      await this.kv.put(this.key(sub), value);
    } catch {
      // Retry on a subsequent refresh after the throttle window.
      persistence.pending = true;
    }
  }

  private async refresh(sub: Sub): Promise<VersionedDoc[]> {
    const now = this.shared.time();
    const snap = this.shared.get(this.uidValue, sub);
    if (snap && !snap.dirty && now - snap.checkedAt <= this.shared.freshMs) {
      await this.persist(sub, snap);
      return snap.docs;
    }
    const persisted = !snap && this.kv ? await this.readPersisted(sub) : null;
    const base = snap ?? persisted;
    const persistence = snap?.persistence ?? { lastAttemptAt: persisted?.savedAt ?? -Infinity, pending: false };
    let next: Snapshot | undefined;
    if (base && now - base.loadedAt <= this.shared.maxAgeMs && this.inner.listChangedSince) {
      try {
        this.deltaCalls++;
        const delta = await this.inner.listChangedSince(sub, base.maxSrv);
        const docs = mergeDelta(base.docs, delta);
        persistence.pending ||= docs !== base.docs;
        next = {
          docs,
          maxSrv: Math.max(base.maxSrv, maxSrvOf(delta)),
          checkedAt: now,
          loadedAt: base.loadedAt,
          dirty: false,
          persistence,
        };
      } catch {
        // Fall through to a full list (e.g. a missing index or a transient error).
      }
    }
    if (!next) {
      const docs = await this.fullList(sub);
      persistence.pending = true;
      next = { docs, maxSrv: maxSrvOf(docs), checkedAt: now, loadedAt: now, dirty: false, persistence };
    }
    this.shared.put(this.uidValue, sub, next);
    await this.persist(sub, next);
    return next.docs;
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
