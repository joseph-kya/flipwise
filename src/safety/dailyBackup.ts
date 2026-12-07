import { decodeBackup, encodeBackup, type LibraryBackup } from '../anki/backup';
import type { ImportedData } from '../anki/types';

/**
 * Automatic daily local backups live in their own device-only IndexedDB database.
 * They never enter the synced `flipwise` database or Firestore, and reuse the
 * versioned `flipwise-backup` format (which excludes AI keys and credentials).
 */
export const BACKUPS_DATABASE_NAME = 'flipwise-backups';
export const MAX_DAILY_BACKUPS = 7;

const META_STORE = 'meta';
const PAYLOAD_STORE = 'payloads';

export interface DailyBackupSummary {
  day: string;
  createdAt: string;
  cards: number;
  reviews: number;
  bytes: number;
}

interface DailyBackupPayloadRow {
  day: string;
  payload: string;
}

export type DailyBackupRunResult =
  | { status: 'saved'; day: string; summary: DailyBackupSummary }
  | { status: 'skipped-exists'; day: string }
  | { status: 'skipped-empty'; day: string }
  | { status: 'unavailable'; day: string };

export interface DailyBackupStoreOptions {
  dbName?: string;
  now?: () => number;
  maxKeep?: number;
}

export interface DailyBackupStore {
  list(): Promise<DailyBackupSummary[]>;
  readPayload(day: string): Promise<string | null>;
  readBackup(day: string): Promise<LibraryBackup | null>;
  runIfDue(read: () => Promise<LibraryBackup>): Promise<DailyBackupRunResult>;
  subscribe(listener: () => void): () => void;
}

export function localDayKey(time: Date | number = Date.now()): string {
  const d = time instanceof Date ? time : new Date(time);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function hasBackupWorthyData(backup: LibraryBackup): boolean {
  if (backup.data && backup.data.subjects.length > 0) return true;
  if (backup.events.some((e) => !e.demo)) return true;
  if (backup.sources.length > 0) return true;
  return false;
}

export function formatBackupSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function dailyBackupFilename(day: string): string {
  return `Flipwise.backup.${day}.json`;
}

function countCards(data: ImportedData | null): number {
  if (!data) return 0;
  let total = 0;
  for (const subject of data.subjects) {
    for (const lecture of subject.lectures) total += lecture.cards.length;
  }
  return total;
}

function byteLength(text: string): number {
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).byteLength : text.length;
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

function openDb(dbName: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(META_STORE)) {
          request.result.createObjectStore(META_STORE, { keyPath: 'day' });
        }
        if (!request.result.objectStoreNames.contains(PAYLOAD_STORE)) {
          request.result.createObjectStore(PAYLOAD_STORE, { keyPath: 'day' });
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function runTx<T>(
  dbName: string,
  stores: string[],
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false }> {
  const db = await openDb(dbName);
  if (!db) return { ok: false };
  try {
    const tx = db.transaction(stores, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    });
    let value: T;
    try {
      value = await fn(tx);
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      await done.catch(() => undefined);
      throw e;
    }
    await done;
    return { ok: true, value };
  } finally {
    db.close();
  }
}

export function createDailyBackupStore(options: DailyBackupStoreOptions = {}): DailyBackupStore {
  const dbName = options.dbName ?? BACKUPS_DATABASE_NAME;
  const now = options.now ?? Date.now;
  const maxKeep = Math.max(1, options.maxKeep ?? MAX_DAILY_BACKUPS);
  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((listener) => {
      try { listener(); } catch { /* listener errors never break backups */ }
    });
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    async list() {
      const res = await runTx(dbName, [META_STORE], 'readonly', async (tx) => {
        const rows = (await req(tx.objectStore(META_STORE).getAll())) as DailyBackupSummary[];
        return rows.sort((a, b) => b.day.localeCompare(a.day));
      });
      return res.ok ? res.value : [];
    },

    async readPayload(day) {
      const res = await runTx(dbName, [PAYLOAD_STORE], 'readonly', async (tx) => {
        const row = (await req(tx.objectStore(PAYLOAD_STORE).get(day))) as DailyBackupPayloadRow | undefined;
        return row?.payload ?? null;
      });
      return res.ok ? res.value : null;
    },

    async readBackup(day) {
      const payload = await this.readPayload(day);
      return payload === null ? null : decodeBackup(payload);
    },

    async runIfDue(read) {
      const timestamp = now();
      const day = localDayKey(timestamp);
      const existing = await runTx(dbName, [META_STORE], 'readonly', async (tx) =>
        (await req(tx.objectStore(META_STORE).getKey(day))) !== undefined,
      );
      if (!existing.ok) return { status: 'unavailable', day };
      if (existing.value) return { status: 'skipped-exists', day };

      const backup = await read();
      if (!hasBackupWorthyData(backup)) return { status: 'skipped-empty', day };

      const payload = encodeBackup(backup);
      const summary: DailyBackupSummary = {
        day,
        createdAt: new Date(timestamp).toISOString(),
        cards: countCards(backup.data),
        reviews: backup.events.length,
        bytes: byteLength(payload),
      };

      const saved = await runTx(dbName, [META_STORE, PAYLOAD_STORE], 'readwrite', async (tx) => {
        const metaStore = tx.objectStore(META_STORE);
        const payloadStore = tx.objectStore(PAYLOAD_STORE);
        // Guard against a concurrent tab finishing today's backup while we encoded.
        if ((await req(metaStore.getKey(day))) !== undefined) return false;
        metaStore.put(summary);
        payloadStore.put({ day, payload } satisfies DailyBackupPayloadRow);

        const allKeys = ((await req(metaStore.getAllKeys())) as string[]).sort((a, b) => b.localeCompare(a));
        for (const staleDay of allKeys.slice(maxKeep)) {
          metaStore.delete(staleDay);
          payloadStore.delete(staleDay);
        }
        return true;
      });

      if (!saved.ok) return { status: 'unavailable', day };
      if (!saved.value) return { status: 'skipped-exists', day };
      emit();
      return { status: 'saved', day, summary };
    },
  };
}

export const dailyBackups = createDailyBackupStore();
