import type { LibraryBackup } from "./anki/backup";
import { editCardContent, type CardContentEdit, type ImportedData } from "./anki/types";
import { loadReviewLog, withStableId, type ReviewEvent } from "./reviewLogCore";
import { loadSettings, saveSettings, type AppearanceSettings } from "./settings";
import { isSyncableReview } from "./sync/syncable";
import {
  BASELINE_U,
  LEGACY_U,
  SETTINGS_KEY,
  canonicalLog,
  emptyMeta,
  rebaseDecks,
  recordKey,
  uniformStamps,
  hashValue,
  markPushed,
  migrateMeta,
  pendingCount,
  stampDecks,
  stampDeletedMedia,
  stampEvents,
  stampSettings,
  type IsSyncable,
  type SyncMeta,
  type UidMeta,
} from "./sync/merge";
import { buildMediaManifest, collectMediaRefs, type MediaManifest } from "./sync/media";
import type { AccountPreparation, SettingsIO, SyncLocalStore, SyncSnapshot } from "./sync/engine";

export const REVIEW_DATABASE_NAME = 'flipwise';

export interface LogStorage {
  restoreBackup(backup: LibraryBackup): Promise<void>;
  read(): Promise<ReviewEvent[]>;
  /** Replace the log. Removed syncable entries become tombstones. */
  write(events: readonly ReviewEvent[]): Promise<void>;
  /** Append one rating; returns the full stored log (including anything sync merged in). */
  append(event: ReviewEvent): Promise<ReviewEvent[]>;
  /** Remove entries by id (undo, clear demo); returns the full stored log. */
  remove(ids: readonly string[]): Promise<ReviewEvent[]>;
  editCard(id: string, edit: CardContentEdit): Promise<ImportedData>;
  readDecks(): Promise<ImportedData | null>;
  /**
   * Store decks; `events` are unioned with the stored log (never replace it). Pass `base`, the
   * blob `data` was derived from: if storage moved on since (another tab, a sync), only the
   * caller's own change is applied on top instead of overwriting what arrived meanwhile.
   * A callback receives the current library inside the write transaction.
   */
  importDecks(data: ImportedData | ((current: ImportedData) => ImportedData), events: readonly ReviewEvent[], base?: ImportedData | null): Promise<ReviewEvent[]>;
  /** Explicitly delete media filenames locally and tombstone them for sync. */
  deleteMedia(filenames: readonly string[]): Promise<void>;
  /** Union events into the log (seeding); never removes anything. */
  appendMany(events: readonly ReviewEvent[]): Promise<ReviewEvent[]>;
  /** Record a settings change for sync (settings themselves live in localStorage). */
  noteSettings(settings: AppearanceSettings): Promise<void>;
  /** Called after every committed local mutation. */
  subscribe(listener: () => void): () => void;
  /** Called when another tab of this app changed the stored data: reload what is shown. */
  subscribeExternal(listener: () => void): () => void;
  /** Sync bookkeeping; null when IndexedDB is unavailable (sync is then disabled). */
  sync: SyncLocalStore | null;
}

export interface StorageOptions {
  name?: string;
  settings?: SettingsIO;
  isSyncable?: IsSyncable;
  now?: () => number;
}

const defaultSettingsIO: SettingsIO = { load: () => loadSettings(), save: (s) => saveSettings(s) };

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

async function run<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>): Promise<T> {
  const t = db.transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Transaction aborted"));
  });
  let result: T;
  try {
    result = await fn(t);
  } catch (e) {
    try { t.abort(); } catch { /* already finished */ }
    await done.catch(() => undefined);
    throw e;
  }
  await done;
  return result;
}

const randomId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

interface Stash {
  decks: ImportedData | null;
  events: ReviewEvent[];
  meta: SyncMeta;
  settings: AppearanceSettings | null;
}

export async function openReviewStorage(options: StorageOptions = {}): Promise<{
  storage: LogStorage;
  fallback: boolean;
}> {
  const settingsIO = options.settings ?? defaultSettingsIO;
  const isSyncable = options.isSyncable ?? isSyncableReview;
  const now = options.now ?? Date.now;
  const listeners = new Set<() => void>(), external = new Set<() => void>();
  const notify = (set: Set<() => void>) => set.forEach((l) => { try { l(); } catch { /* listener errors never break storage */ } });
  // Tell the app's other tabs, so none keeps showing (and later writing back) stale data.
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(`flipwise-storage:${options.name ?? REVIEW_DATABASE_NAME}`);
      channel.onmessage = () => notify(external);
      (channel as unknown as { unref?: () => void }).unref?.(); // never keeps a test runner alive
    }
  } catch { /* unsupported: other tabs catch up on reload */ }
  const emit = () => {
    notify(listeners);
    try { channel?.postMessage("changed"); } catch { /* closed */ }
  };
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
  const subscribeExternal = (l: () => void) => { external.add(l); return () => { external.delete(l); }; };
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(options.name ?? REVIEW_DATABASE_NAME, 3);
      r.onupgradeneeded = () => {
        for (const name of ["reviewLog", "decks", "sync"])
          if (!r.result.objectStoreNames.contains(name))
            r.result.createObjectStore(name);
      };
      r.onsuccess = () => {
        r.result.onversionchange = () => r.result.close();
        resolve(r.result);
      };
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error("Storage blocked"));
    });
    const ALL = ["reviewLog", "decks", "sync"];
    const getEvents = async (t: IDBTransaction) => ((await req(t.objectStore("reviewLog").get("events"))) ?? []) as ReviewEvent[];
    const getDecks = async (t: IDBTransaction) => ((await req(t.objectStore("decks").get("imported"))) ?? null) as ImportedData | null;
    const getMeta = async (t: IDBTransaction) => (await req(t.objectStore("sync").get("meta"))) as SyncMeta;
    const getBinding = async (t: IDBTransaction) =>
      ((await req(t.objectStore("sync").get("binding"))) as { uid: string | null } | undefined)?.uid ?? null;
    const putAll = (t: IDBTransaction, v: { events?: ReviewEvent[]; decks?: ImportedData | null; meta?: SyncMeta }) => {
      if (v.events) t.objectStore("reviewLog").put(v.events, "events");
      if (v.decks !== undefined) {
        if (v.decks) t.objectStore("decks").put(v.decks, "imported");
        else t.objectStore("decks").delete("imported");
      }
      if (v.meta) t.objectStore("sync").put(v.meta, "meta");
    };

    /** One transaction over log + decks + meta; stamps sync changes and bumps rev. */
    const mutate = async (fn: (events: ReviewEvent[], meta: SyncMeta) => ReviewEvent[] | null) => {
      const result = await run(db, ["reviewLog", "sync"], "readwrite", async (t) => {
        const events = await getEvents(t), meta = await getMeta(t);
        const next = fn(events, meta);
        if (!next) return events;
        putAll(t, { events: next, meta: { ...stampEvents(meta, events, next, isSyncable), rev: meta.rev + 1 } });
        return next;
      });
      emit();
      return result;
    };

    const sync: SyncLocalStore = {
      async load(): Promise<SyncSnapshot> {
        const settings = settingsIO.load();
        return run(db, ALL, "readonly", async (t) => ({
          events: await getEvents(t),
          data: await getDecks(t),
          meta: await getMeta(t),
          settings,
          binding: await getBinding(t),
        }));
      },
      async commit(uid, expectedRev, next, changed) {
        const result = await run(db, ALL, "readwrite", async (t) => {
          if ((await getBinding(t)) !== uid) return "foreign" as const;
          const meta = await getMeta(t);
          if (meta.rev !== expectedRev) return "conflict" as const;
          // Saved inside the checked transaction: if the tx then fails, the next reconcile only
          // re-stamps identical content, and a foreign account never receives these settings.
          if (changed.settings && next.settings) settingsIO.save(next.settings);
          putAll(t, {
            events: changed.events ? next.events : undefined,
            decks: changed.data ? next.data : undefined,
            meta: { ...next.meta, rev: meta.rev + 1 },
          });
          return "ok" as const;
        });
        // Other tabs show what this tab's sync merged in (this tab is told via onApplied).
        if (result === "ok" && (changed.data || changed.events || changed.settings)) {
          try { channel?.postMessage("changed"); } catch { /* closed */ }
        }
        return result;
      },
      async markPushed(uid, items, stale, staleRecords) {
        return run(db, ["sync"], "readwrite", async (t) => {
          if ((await getBinding(t)) !== uid) return false;
          const meta = await getMeta(t);
          t.objectStore("sync").put({ ...markPushed(meta, items, stale, staleRecords), rev: meta.rev + 1 }, "meta");
          return true;
        });
      },
      async markMediaUploaded(uid, hashes) {
        if (!hashes.length) return true;
        return run(db, ["sync"], "readwrite", async (t) => {
          if ((await getBinding(t)) !== uid) return false;
          const meta = await getMeta(t);
          const merged = [...new Set([...(meta.uploadedMediaHashes ?? []), ...hashes])];
          t.objectStore("sync").put({ ...meta, uploadedMediaHashes: merged, rev: meta.rev + 1 }, "meta");
          return true;
        });
      },
      async storeMediaBlobs(uid, files) {
        if (!files.length) return "ok" as const;
        let wrote = false;
        const result = await run(db, ["decks", "sync"], "readwrite", async (t) => {
          if ((await getBinding(t)) !== uid) return "foreign" as const;
          const meta = await getMeta(t);
          const prev = await getDecks(t);
          const nextMedia: Record<string, Uint8Array> = { ...(prev?.media ?? {}) };
          for (const { filename, hash, bytes } of files) {
            const manifest = meta.media?.[filename];
            const rec = meta.records[recordKey("media", filename)];
            // Never resurrect explicitly deleted media or overwrite a newer version with stale bytes.
            if (!manifest || manifest.hash !== hash || rec?.del) continue;
            nextMedia[filename] = bytes;
            wrote = true;
          }
          if (!wrote) return "ok" as const;
          const nextDecks: ImportedData = prev
            ? { ...prev, media: nextMedia }
            : { subjects: [], media: nextMedia, packageName: "Synced", notes: 0, revlog: [], warnings: [] };
          putAll(t, { decks: nextDecks, meta: { ...meta, rev: meta.rev + 1 } });
          return "ok" as const;
        });
        if (result === "ok" && wrote) {
          try { channel?.postMessage("changed"); } catch { /* closed */ }
        }
        return result;
      },
      async getUidMeta(uid) {
        return run(db, ["sync"], "readonly", async (t) => ((await req(t.objectStore("sync").get(`uid:${uid}`))) as UidMeta | undefined) ?? null);
      },
      async setUidMeta(uid, value) {
        await run(db, ["sync"], "readwrite", async (t) => { t.objectStore("sync").put(value, `uid:${uid}`); });
      },
      async noteSettings(settings) {
        await storage.noteSettings(settings);
      },
      async pending(includeMedia = true) {
        return run(db, ["sync"], "readonly", async (t) => pendingCount(await getMeta(t), includeMedia));
      },
      async prepareAccount(uid): Promise<AccountPreparation> {
        const currentSettings = settingsIO.load();
        let restoredSettings: AppearanceSettings | null = null;
        const outcome = await run(db, ALL, "readwrite", async (t) => {
          const store = t.objectStore("sync");
          const binding = ((await req(store.get("binding"))) as { uid: string | null } | undefined)?.uid ?? null;
          const meta = await getMeta(t);
          if (binding === uid) {
            if (!meta.bound) store.put({ ...meta, bound: true, rev: meta.rev + 1 }, "meta");
            return "same" as const;
          }
          if (binding === null) {
            store.put({ uid }, "binding");
            store.put({ ...meta, bound: true, rev: meta.rev + 1 }, "meta");
            return "first" as const;
          }
          // A different account: park the active data under the old uid, never upload it here.
          const stash: Stash = { decks: await getDecks(t), events: await getEvents(t), meta, settings: currentSettings };
          store.put(stash, `stash:${binding}`);
          const restore = (await req(store.get(`stash:${uid}`))) as Stash | undefined;
          if (restore) {
            putAll(t, { events: restore.events, decks: restore.decks, meta: { ...restore.meta, rev: meta.rev + 1 } });
            store.delete(`stash:${uid}`);
            restoredSettings = restore.settings;
          } else {
            const fresh = emptyMeta(meta.deviceId, true);
            fresh.rev = meta.rev + 1;
            fresh.records[SETTINGS_KEY] = { u: BASELINE_U, dev: meta.deviceId, h: hashValue(currentSettings), f: uniformStamps(currentSettings, BASELINE_U, meta.deviceId) };
            putAll(t, { events: [], decks: null, meta: fresh });
          }
          store.put({ uid }, "binding");
          return "switched" as const;
        });
        if (restoredSettings) settingsIO.save(restoredSettings);
        if (outcome === "switched") emit();
        return outcome;
      },
    };

    const storage: LogStorage = {
      sync,
      subscribe,
      subscribeExternal,
      readDecks: () => run(db, ["decks"], "readonly", getDecks),
      read: () => run(db, ["reviewLog"], "readonly", getEvents),
      write: async (events) => { await mutate(() => [...events]); },
      // isNew is derived (first live review of the card), never trusted from the caller, so
      // every device computes the identical log.
      append: (event) => mutate((events, meta) => (events.some((e) => e.id === event.id) || meta.tombs[event.id] ? null : canonicalLog([...events, event]))),
      remove: (ids) => {
        const drop = new Set(ids);
        // Canonical like every merge: dropping a card's first review makes the next one its new one.
        return mutate((events) => (events.some((e) => drop.has(e.id)) ? canonicalLog(events.filter((e) => !drop.has(e.id))) : null));
      },
      appendMany: (incoming) =>
        mutate((events, meta) => {
          const have = new Set(events.map((e) => e.id));
          const added = incoming.filter((e) => !have.has(e.id) && !meta.tombs[e.id]);
          return added.length ? canonicalLog([...events, ...added]) : null;
        }),
      editCard: async (id, edit) => {
        const data = await run(db, ["decks", "sync"], "readwrite", async (t) => {
          const prev = await getDecks(t), meta = await getMeta(t);
          const next = editCardContent(prev, id, edit);
          const stamped = stampDecks(meta, prev, next, now());
          t.objectStore("decks").put(next, "imported");
          t.objectStore("sync").put({ ...stamped, rev: meta.rev + 1 }, "meta");
          return next;
        });
        emit();
        return data;
      },
      restoreBackup: async (backup) => {
        await run(db, ALL, "readwrite", async (t) => {
          const events = await getEvents(t), prev = await getDecks(t), meta = await getMeta(t);
          // Review tombstones are permanent. A restored review gets a new identity
          // only if its old identity has already been deleted.
          const restored = backup.events.map(e => meta.tombs[e.id]
            ? { ...e, id: crypto.randomUUID() }
            : e);
          const time = now();
          // Only tombstone locally-present media removed by the confirmed restore;
          // never delete remote-only media this device has not downloaded.
          const nextMedia = backup.data?.media ?? {};
          const deletedMedia = Object.keys(prev?.media ?? {}).filter((name) => !(name in nextMedia));
          const decks = stampDecks(meta, prev, backup.data, time, { deletedMedia });
          const reviews = stampEvents(decks, events, restored, isSyncable);
          const stamped = stampSettings(reviews, backup.settings, time);
          putAll(t, { events: restored, decks: backup.data, meta: { ...stamped, rev: meta.rev + 1 } });
        });
        settingsIO.save(backup.settings);
        emit();
      },
      importDecks: async (input, incoming, base) => {
        const result = await run(db, ALL, "readwrite", async (t) => {
          const events = await getEvents(t), prev = await getDecks(t), meta = await getMeta(t);
          if (typeof input === 'function' && !prev) throw new Error('No editable library is available.');
          let data = typeof input === 'function' ? input(prev!) :
            base === undefined ? input : (rebaseDecks(prev, base, input) ?? input);
          if (prev?.media) {
            const missing = Object.keys(prev.media).filter((k) => !(k in data.media));
            if (missing.length) data = { ...data, media: { ...prev.media, ...data.media } };
          }
          const have = new Set(events.map((e) => e.id));
          const added = incoming.filter((e) => !have.has(e.id) && !meta.tombs[e.id]);
          const nextEvents = added.length ? canonicalLog([...events, ...added]) : events;
          const stamped = stampEvents(stampDecks(meta, prev, data, now()), events, nextEvents, isSyncable);
          putAll(t, { events: nextEvents, decks: data, meta: { ...stamped, rev: meta.rev + 1 } });
          return nextEvents;
        });
        emit();
        return result;
      },
      deleteMedia: async (filenames) => {
        if (!filenames.length) return;
        const drop = new Set(filenames);
        const changed = await run(db, ["decks", "sync"], "readwrite", async (t) => {
          const prev = await getDecks(t), meta = await getMeta(t);
          const nextMeta = stampDeletedMedia(meta, filenames, now());
          let nextDecks = prev;
          if (prev?.media && Object.keys(prev.media).some((k) => drop.has(k))) {
            const media: Record<string, Uint8Array> = {};
            for (const [k, v] of Object.entries(prev.media)) if (!drop.has(k)) media[k] = v;
            nextDecks = { ...prev, media };
          }
          if (nextMeta === meta && nextDecks === prev) return false;
          putAll(t, { decks: nextDecks, meta: { ...nextMeta, rev: meta.rev + 1 } });
          return true;
        });
        if (changed) emit();
      },
      noteSettings: async (settings) => {
        const changed = await run(db, ["sync"], "readwrite", async (t) => {
          const meta = await getMeta(t);
          const next = stampSettings(meta, settings, now());
          if (next === meta) return false;
          t.objectStore("sync").put({ ...next, rev: meta.rev + 1 }, "meta");
          return true;
        });
        if (changed) emit();
      },
    };

    // First open (or upgrade): seed legacy events, give id-less entries stable ids, create sync meta.
    await run(db, ALL, "readwrite", async (t) => {
      const logStore = t.objectStore("reviewLog");
      const exists = (await req(logStore.getKey("events"))) !== undefined;
      // Keep the legacy copy as a recovery backup; never delete during migration.
      let events = exists ? await getEvents(t) : loadReviewLog();
      if (!exists || events.some((e) => !e?.id)) {
        events = events.map((e) => withStableId(e) as ReviewEvent);
        logStore.put(events, "events");
      }
      const syncStore = t.objectStore("sync");
      let settings: AppearanceSettings | null = null;
      try { settings = settingsIO.load(); } catch { /* settings unavailable */ }
      const existing = (await req(syncStore.get("meta"))) as SyncMeta | undefined;
      const decks = await getDecks(t);
      if (!existing) {
        syncStore.put(migrateMeta(randomId(), decks, settings), "meta");
      } else {
        let updated = existing;
        // Meta from before per-field settings: record what each field holds now (same content
        // only), so the next change stamps just the fields it touches.
        const m = updated.records[SETTINGS_KEY];
        if (m && !m.f && settings && m.h === hashValue(settings)) {
          updated = { ...updated, records: { ...updated.records, [SETTINGS_KEY]: { ...m, f: uniformStamps(settings, m.u, m.dev) } } };
        }
        // Meta from before media sync: register pre-existing local media at LEGACY_U so it
        // uploads on the next sync without overriding newer cloud versions.
        if (decks?.media && Object.keys(decks.media).length) {
          const missing = Object.entries(decks.media).filter(([name]) => !updated.records[recordKey("media", name)]);
          if (missing.length) {
            const refsByFile = collectMediaRefs(decks.subjects);
            const mediaMap: Record<string, MediaManifest> = { ...(updated.media ?? {}) };
            const records = { ...updated.records };
            for (const [filename, bytes] of missing) {
              const manifest = buildMediaManifest(filename, bytes, refsByFile.get(filename) ?? []);
              mediaMap[filename] = manifest;
              records[recordKey("media", filename)] = {
                u: LEGACY_U,
                dev: updated.deviceId,
                h: hashValue(manifest),
                ...(updated.bound ? { dirty: true as const } : {}),
              };
            }
            updated = { ...updated, media: mediaMap, records };
          }
        }
        if (updated !== existing) syncStore.put(updated, "meta");
      }
    });
    return { storage, fallback: false };
  } catch {
    const readLog = async () => loadReviewLog();
    const writeLog = async (events: readonly ReviewEvent[]) => {
      localStorage.setItem("flipwise.reviewLog.v1", JSON.stringify(events));
      emit();
    };
    return {
      storage: {
        sync: null,
        subscribe,
        subscribeExternal,
        readDecks: async () => null,
        editCard: async () => { throw new Error("Card editing requires IndexedDB."); },
        restoreBackup: async () => { throw new Error("Restore requires IndexedDB."); },
        importDecks: async () => {
          throw new Error(
            "Import requires IndexedDB. Please enable browser storage.",
          );
        },
        deleteMedia: async () => undefined,
        read: readLog,
        write: writeLog,
        append: async (event) => { const next = [...(await readLog()), event]; await writeLog(next); return next; },
        appendMany: async (events) => { const cur = await readLog(); const have = new Set(cur.map((e) => e.id)); const next = [...cur, ...events.filter((e) => !have.has(e.id))]; await writeLog(next); return next; },
        remove: async (ids) => { const drop = new Set(ids); const next = (await readLog()).filter((e) => !drop.has(e.id)); await writeLog(next); return next; },
        noteSettings: async () => undefined,
      },
      fallback: true,
    };
  }
}
