/**
 * Sync orchestration: pull -> merge -> commit locally -> push, plus content-deduped media blob
 * transfer against (SyncLocalStore, CloudAdapter, MediaCloudAdapter). No Firebase imports, so
 * tests can drive full cycles with an in-memory cloud.
 */
import type { AppearanceSettings } from '../settings';
import {
  MEDIA_CONCURRENCY,
  planMediaDownloads,
  planMediaUploads,
  sha256Hex,
  type MediaCloudAdapter,
} from './media';
import {
  chunk,
  mergePulled,
  planPush,
  type CloudCollection,
  type CloudDoc,
  type CloudWrite,
  type IsSyncable,
  type PushItem,
  type RecordKey,
  type SyncState,
  type UidMeta,
} from './merge';

export interface SettingsIO {
  load(): AppearanceSettings;
  save(settings: AppearanceSettings): void;
}

export type SyncSnapshot = SyncState & { binding: string | null };
export type AccountPreparation = 'same' | 'first' | 'switched';

export interface SyncLocalStore {
  load(): Promise<SyncSnapshot>;
  /**
   * Atomically replace data + meta if nobody mutated since `expectedRev` and the device is
   * still bound to `uid` ('foreign' = another account took over: abort, never retry).
   */
  commit(uid: string, expectedRev: number, next: SyncState, changed: { data: boolean; events: boolean; settings: boolean }): Promise<'ok' | 'conflict' | 'foreign'>;
  /** Clear confirmed items; refused (false) if the device is no longer bound to `uid`. */
  markPushed(uid: string, items: readonly PushItem[], stale: readonly string[], staleRecords: readonly RecordKey[]): Promise<boolean>;
  /** Record content hashes confirmed present in cloud storage; refused (false) if foreign. */
  markMediaUploaded(uid: string, hashes: readonly string[]): Promise<boolean>;
  /**
   * Atomically store downloaded (or locally copied) media bytes into `decks.media` if the device
   * is still bound to `uid` and each filename's manifest still expects `hash` (not deleted/updated).
   */
  storeMediaBlobs(uid: string, files: ReadonlyArray<{ filename: string; hash: string; bytes: Uint8Array }>): Promise<'ok' | 'foreign'>;
  getUidMeta(uid: string): Promise<UidMeta | null>;
  setUidMeta(uid: string, meta: UidMeta): Promise<void>;
  noteSettings(settings: AppearanceSettings): Promise<void>;
  pending(includeMedia?: boolean): Promise<number>;
  /** Bind/stash/restore local data for `uid` (see docs/sync-model.md, Accounts). */
  prepareAccount(uid: string): Promise<AccountPreparation>;
}

export interface CloudAdapter {
  /** Docs in users/{uid}/{collection} with server time > sinceMs, all pages. */
  pull(uid: string, collection: CloudCollection, sinceMs: number): Promise<CloudDoc[]>;
  /** One atomic batch (<= 500 writes). Adapter stamps the server time `srv`. */
  commit(uid: string, writes: readonly CloudWrite[]): Promise<void>;
}

export type SyncStatus =
  | { kind: 'idle' }
  | { kind: 'syncing' }
  | { kind: 'synced'; at: number }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export interface MediaSyncReport {
  uploaded: number;
  downloaded: number;
  copiedLocally: number;
  manifestWrites: number;
  failed: number;
  oversize: string[];
}

export interface SyncReport {
  pulledRecords: number;
  pulledReviews: number;
  pushedWrites: number;
  batches: number;
  changed: { data: boolean; events: boolean; settings: boolean };
  oversize: RecordKey[];
  media?: MediaSyncReport;
}

export const SKEW_WINDOW_MS = 2 * 60_000;

export class AccountChangedError extends Error {
  constructor() {
    super('Signed-in account changed during sync');
    this.name = 'AccountChangedError';
  }
}

export class OfflineError extends Error {
  constructor(message = 'Offline') {
    super(message);
    this.name = 'OfflineError';
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  ms <= 0
    ? p
    : new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new OfflineError('Timed out')), ms);
        p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
      });

/** Run async work over `items` with bounded concurrency. */
async function mapPool<T>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      await fn(items[i]);
    }
  });
  await Promise.all(workers);
}

export interface EngineOptions {
  local: SyncLocalStore;
  cloud: CloudAdapter;
  uid: string;
  isSyncable: IsSyncable;
  /** Optional content-addressed blob storage for media sync. */
  media?: MediaCloudAdapter;
  /** When true, kick media blob transfer lazily in the background after metadata sync. */
  backgroundMedia?: boolean;
  now?: () => number;
  timeoutMs?: number;
  isOnline?: () => boolean;
  onApplied?: (state: SyncState, changed: SyncReport['changed']) => void;
  onStatus?: (status: SyncStatus) => void;
  onMediaStatus?: (report: MediaSyncReport) => void;
  syncGame?: () => Promise<void>;
}

export class SyncEngine {
  status: SyncStatus = { kind: 'idle' };
  private running: Promise<SyncReport> | null = null;
  private again = false;
  private mediaRunning: Promise<MediaSyncReport> | null = null;
  private mediaAgain = false;

  constructor(private readonly o: EngineOptions) {}

  private setStatus(status: SyncStatus) {
    this.status = status;
    this.o.onStatus?.(status);
  }

  /** Run one cycle; concurrent callers share it and a follow-up cycle runs once. */
  sync(): Promise<SyncReport> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const run = async (): Promise<SyncReport> => {
      let report: SyncReport;
      do {
        this.again = false;
        report = await this.cycle();
      } while (this.again);
      return report;
    };
    this.running = run().finally(() => { this.running = null; });
    return this.running;
  }

  /**
   * Transfer pending media blobs (uploads before their manifests push; downloads verified by
   * SHA-256). Failures on individual blobs are isolated so cards/reviews and other blobs never
   * lose progress and failed blobs retry on the next run.
   */
  syncMedia(): Promise<MediaSyncReport> {
    if (!this.o.media) {
      return Promise.resolve({ uploaded: 0, downloaded: 0, copiedLocally: 0, manifestWrites: 0, failed: 0, oversize: [] });
    }
    if (this.mediaRunning) {
      this.mediaAgain = true;
      return this.mediaRunning;
    }
    const run = async (): Promise<MediaSyncReport> => {
      let report: MediaSyncReport;
      do {
        this.mediaAgain = false;
        report = await this.mediaCycle();
      } while (this.mediaAgain);
      return report;
    };
    this.mediaRunning = run().finally(() => { this.mediaRunning = null; });
    return this.mediaRunning;
  }

  private async mediaCycle(): Promise<MediaSyncReport> {
    const media = this.o.media!;
    const { local, cloud, uid, isSyncable } = this.o;
    const timeout = this.o.timeoutMs ?? 30_000;
    const report: MediaSyncReport = { uploaded: 0, downloaded: 0, copiedLocally: 0, manifestWrites: 0, failed: 0, oversize: [] };
    if (this.o.isOnline && !this.o.isOnline()) return report;

    // 1. Upload missing unique blobs (content-deduped), then push their ready manifests.
    const upSnap = await local.load();
    if (upSnap.binding !== uid) throw new AccountChangedError();
    const uploadPlan = planMediaUploads(upSnap);
    report.oversize.push(...uploadPlan.oversize);

    let anyConfirmed = false;
    await mapPool(uploadPlan.toUpload, MEDIA_CONCURRENCY, async (job) => {
      try {
        const alreadyThere = await withTimeout(media.exists(uid, job.hash), timeout);
        if (!alreadyThere) {
          await withTimeout(media.upload(uid, job.hash, job.bytes, job.mime), timeout);
          report.uploaded++;
        }
        const ok = await local.markMediaUploaded(uid, [job.hash]);
        if (!ok) throw new AccountChangedError();
        anyConfirmed = true;
      } catch (e) {
        if (e instanceof AccountChangedError) throw e;
        report.failed++;
      }
    });

    const pushSnap = await local.load();
    if (pushSnap.binding !== uid) throw new AccountChangedError();
    const ready = new Set(pushSnap.meta.uploadedMediaHashes ?? []);
    const mediaPlan = planPush(pushSnap, isSyncable, { readyMediaHashes: ready, onlyMedia: true });
    if (anyConfirmed || mediaPlan.items.length || mediaPlan.staleRecords.length) {
      for (const batch of chunk(mediaPlan.items)) {
        try {
          await withTimeout(cloud.commit(uid, batch.map((i) => i.write)), timeout);
          if (!(await local.markPushed(uid, batch, [], []))) throw new AccountChangedError();
          report.manifestWrites += batch.length;
        } catch (e) {
          if (e instanceof AccountChangedError) throw e;
          report.failed++;
        }
      }
      if (mediaPlan.staleRecords.length) {
        await local.markPushed(uid, [], [], mediaPlan.staleRecords);
      }
    }

    // 2. Fulfill missing remote media (first via local hash copies, then via Cloud Storage).
    const downSnap = await local.load();
    if (downSnap.binding !== uid) throw new AccountChangedError();
    const downloadPlan = planMediaDownloads(downSnap);
    report.oversize.push(...downloadPlan.oversize);

    let storedAny = false;
    if (downloadPlan.localCopies.length) {
      const res = await local.storeMediaBlobs(uid, downloadPlan.localCopies);
      if (res === 'foreign') throw new AccountChangedError();
      report.copiedLocally += downloadPlan.localCopies.length;
      storedAny = true;
    }

    await mapPool(downloadPlan.toDownload, MEDIA_CONCURRENCY, async (job) => {
      try {
        const bytes = await withTimeout(media.download(uid, job.hash), timeout);
        if (!bytes || sha256Hex(bytes) !== job.hash) {
          report.failed++;
          return;
        }
        const res = await local.storeMediaBlobs(uid, job.filenames.map((filename) => ({ filename, hash: job.hash, bytes })));
        if (res === 'foreign') throw new AccountChangedError();
        report.downloaded++;
        storedAny = true;
      } catch (e) {
        if (e instanceof AccountChangedError) throw e;
        report.failed++;
      }
    });

    if (storedAny) {
      const after = await local.load();
      if (after.binding === uid) {
        this.o.onApplied?.(after, { data: true, events: false, settings: false });
      }
    }
    this.o.onMediaStatus?.(report);
    return report;
  }

  private async cycle(): Promise<SyncReport> {
    const { local, cloud, uid, isSyncable } = this.o;
    const now = this.o.now ?? Date.now;
    const timeout = this.o.timeoutMs ?? 30_000;
    if (this.o.isOnline && !this.o.isOnline()) {
      this.setStatus({ kind: 'offline' });
      throw new OfflineError();
    }
    this.setStatus({ kind: 'syncing' });
    try {
      const uidMeta: UidMeta = (await local.getUidMeta(uid)) ?? { initialized: false, cursorRecords: 0, cursorReviews: 0 };
      const full = !uidMeta.initialized;
      const first = await local.load();
      if (first.binding !== uid) throw new AccountChangedError();
      if (first.settings) await local.noteSettings(first.settings);

      const since = (cursor: number) => (full ? 0 : Math.max(0, cursor - SKEW_WINDOW_MS));
      const records = await withTimeout(cloud.pull(uid, 'records', since(uidMeta.cursorRecords)), timeout);
      const reviews = await withTimeout(cloud.pull(uid, 'reviews', since(uidMeta.cursorReviews)), timeout);

      let changed = { data: false, events: false, settings: false };
      for (let attempt = 0; ; attempt++) {
        const snap = await local.load();
        if (snap.binding !== uid) throw new AccountChangedError();
        const merged = mergePulled(snap, { records, reviews }, { full, isSyncable });
        const result = await local.commit(uid, snap.meta.rev, merged.state, merged.changed);
        if (result === 'foreign') throw new AccountChangedError();
        if (result === 'ok') {
          changed = merged.changed;
          if (changed.data || changed.events || changed.settings) this.o.onApplied?.(merged.state, changed);
          break;
        }
        if (attempt >= 8) throw new Error('Local data kept changing during sync; will retry.');
      }

      const maxSrv = (docs: CloudDoc[], prev: number) => docs.reduce((m, d) => Math.max(m, d.srv), prev);
      const cursors: UidMeta = {
        ...uidMeta,
        cursorRecords: maxSrv(records, full ? 0 : uidMeta.cursorRecords),
        cursorReviews: maxSrv(reviews, full ? 0 : uidMeta.cursorReviews),
      };
      await local.setUidMeta(uid, cursors);

      const pushFrom = await local.load();
      if (pushFrom.binding !== uid) throw new AccountChangedError();
      // Only push non-deleted media manifests whose blob is already confirmed in Cloud Storage.
      const readyMediaHashes = this.o.media
        ? new Set(pushFrom.meta.uploadedMediaHashes ?? [])
        : new Set<string>();
      const plan = planPush(pushFrom, isSyncable, { readyMediaHashes });
      const batches = chunk(plan.items);
      let pushedWrites = 0;
      for (const batch of batches) {
        await withTimeout(cloud.commit(uid, batch.map((i) => i.write)), timeout);
        if (!(await local.markPushed(uid, batch, [], []))) throw new AccountChangedError();
        pushedWrites += batch.length;
      }
      if (plan.stale.length || plan.staleRecords.length) await local.markPushed(uid, [], plan.stale, plan.staleRecords);

      let mediaReport: MediaSyncReport | undefined;
      if (this.o.media) {
        if (this.o.backgroundMedia) {
          void this.syncMedia().catch(() => undefined);
        } else {
          mediaReport = await this.syncMedia();
          pushedWrites += mediaReport.manifestWrites;
          if (mediaReport.downloaded > 0 || mediaReport.copiedLocally > 0) changed = { ...changed, data: true };
        }
      }

      await local.setUidMeta(uid, { ...cursors, initialized: true, lastSyncedAt: now() });
      if (this.o.syncGame) await withTimeout(this.o.syncGame(), timeout);
      if (plan.oversize.length)
        this.setStatus({ kind: 'error', message: `${plan.oversize.length} card${plan.oversize.length === 1 ? ' is' : 's are'} too large to sync` });
      else this.setStatus({ kind: 'synced', at: now() });
      return {
        pulledRecords: records.length,
        pulledReviews: reviews.length,
        pushedWrites,
        batches: batches.length,
        changed,
        oversize: plan.oversize,
        ...(mediaReport ? { media: mediaReport } : {}),
      };
    } catch (e) {
      const offline = e instanceof OfflineError || isUnavailable(e) || (this.o.isOnline ? !this.o.isOnline() : false);
      this.setStatus(offline ? { kind: 'offline' } : { kind: 'error', message: errorMessage(e) });
      throw e;
    }
  }
}

export function isUnavailable(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === 'unavailable' || code === 'deadline-exceeded' || code === 'auth/network-request-failed';
}

export function errorMessage(e: unknown): string {
  const code = (e as { code?: string } | null)?.code;
  if (code === 'permission-denied') return 'Permission denied by the server';
  if (code === 'resource-exhausted') return 'Daily sync quota reached; will retry later';
  return e instanceof Error ? e.message : String(e);
}
