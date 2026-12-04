/**
 * Library read cache for the Worker.
 *
 * - Per request: `listRecordsVersioned`/`fetchRecords`/`fetchReviews` hit Firestore at most once,
 *   so a batch of tool calls (or a write tool's plan step) does not re-list the whole library.
 * - Per isolate: a short-TTL entry per uid, tagged with the newest record `updateTime`
 *   (the version of what it holds). Any commit, successful or conflicting, drops both levels,
 *   so a write's re-plan after a precondition conflict always re-reads fresh data, and stale
 *   reads can never cause a lost write (commits carry `updateTime` preconditions).
 */
import type { CloudDoc, FlipwiseDataSource, FlipwiseWriteStore, RestWrite, VersionedDoc } from '../../src/core/index.js';

interface Entry {
  at: number;
  version: string;
  records?: VersionedDoc[];
  reviews?: CloudDoc[];
}

export class IsolateLibraryCache {
  private readonly map = new Map<string, Entry>();
  constructor(
    readonly ttlMs = 20_000,
    private readonly maxUsers = 16,
    private readonly now: () => number = Date.now,
  ) {}

  get(uid: string): Entry | null {
    const e = this.map.get(uid);
    if (!e) return null;
    if (this.now() - e.at > this.ttlMs) {
      this.map.delete(uid);
      return null;
    }
    return e;
  }

  put(uid: string, patch: Partial<Omit<Entry, 'at'>>): void {
    const prev = this.get(uid);
    this.map.delete(uid);
    if (this.map.size >= this.maxUsers) this.map.delete(this.map.keys().next().value as string);
    this.map.set(uid, { at: prev?.at ?? this.now(), version: patch.version ?? prev?.version ?? '', records: patch.records ?? prev?.records, reviews: patch.reviews ?? prev?.reviews });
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

export class CachedStore implements FlipwiseDataSource, FlipwiseWriteStore {
  private records?: Promise<VersionedDoc[]>;
  private reviews?: Promise<CloudDoc[]>;
  /** Firestore list calls actually made (for tests / logging). */
  listCalls = 0;

  constructor(
    private readonly inner: FlipwiseDataSource & FlipwiseWriteStore,
    private readonly uidValue: string,
    private readonly shared: IsolateLibraryCache = isolateCache,
  ) {}

  uid(): Promise<string> {
    return Promise.resolve(this.uidValue);
  }

  listRecordsVersioned(): Promise<VersionedDoc[]> {
    if (!this.records) {
      const hit = this.shared.get(this.uidValue)?.records;
      this.records = hit
        ? Promise.resolve(hit)
        : (this.listCalls++,
          this.inner.listRecordsVersioned().then(
            (docs) => {
              this.shared.put(this.uidValue, { records: docs, version: versionOf(docs) });
              return docs;
            },
            (e) => {
              this.records = undefined;
              throw e;
            },
          ));
    }
    return this.records;
  }

  async fetchRecords(): Promise<CloudDoc[]> {
    return (await this.listRecordsVersioned()).map((v) => v.doc);
  }

  fetchReviews(): Promise<CloudDoc[]> {
    if (!this.reviews) {
      const hit = this.shared.get(this.uidValue)?.reviews;
      this.reviews = hit
        ? Promise.resolve(hit)
        : (this.listCalls++,
          this.inner.fetchReviews().then(
            (docs) => {
              this.shared.put(this.uidValue, { reviews: docs });
              return docs;
            },
            (e) => {
              this.reviews = undefined;
              throw e;
            },
          ));
    }
    return this.reviews;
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

  invalidate(): void {
    this.records = undefined;
    this.reviews = undefined;
    this.shared.invalidate(this.uidValue);
  }
}
