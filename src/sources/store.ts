import { useEffect, useState } from 'react';
import { makeSource, type Source } from './source';

/**
 * Imported sources live in their own IndexedDB database on this device. They are not part of
 * cloud sync: sync works on subject, deck, card and settings records only.
 */
export const SOURCES_DATABASE_NAME = 'flipwise-sources';
const STORE = 'sources';

let dbName = SOURCES_DATABASE_NAME;
let cache: Map<string, Source> | null = null;
let loading: Promise<Map<string, Source>> | null = null;
const listeners = new Set<() => void>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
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

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>, required = false): Promise<T | undefined> {
  const db = await openDb();
  if (!db) {
    if (required) throw new Error('Source notes storage is unavailable.');
    return undefined;
  }
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    });
  } finally {
    db.close();
  }
}

/** All sources, read once per session and then served from memory. */
export function loadSources(): Promise<Source[]> {
  if (cache) return Promise.resolve([...cache.values()]);
  loading ??= withStore<Source[]>('readonly', (store) => store.getAll() as IDBRequest<Source[]>)
    .catch(() => undefined)
    .then((rows) => (cache = new Map((rows ?? []).map((row) => [row.id, row]))));
  return loading.then((map) => [...map.values()]);
}

/** Replace device-local sources in one transaction after a confirmed library restore. */
export async function replaceSources(sources: readonly Source[]): Promise<void> {
  await withStore('readwrite', store => {
    const cleared = store.clear();
    for (const source of sources) store.put(source);
    return cleared;
  }, true);
  cache = new Map(sources.map(source => [source.id, source]));
  loading = null;
  listeners.forEach(listener => listener());
}

export const peekSources = (): Source[] | null => (cache ? [...cache.values()] : null);

export function subscribeSources(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export type SaveStatus = 'added' | 'unchanged' | 'replaced';

/**
 * Saves a source for a subject. The same subject + title is the same source: an identical hash
 * is left alone, a changed one replaces it in place. Never a duplicate.
 */
export async function saveSource(
  subjectId: string,
  title: string,
  markdown: string,
  now = Date.now(),
): Promise<{ status: SaveStatus; source: Source }> {
  const map = cache ?? new Map((await loadSources()).map((s) => [s.id, s]));
  const next = makeSource(subjectId, title, markdown, now);
  const existing = map.get(next.id);
  if (existing?.hash === next.hash) return { status: 'unchanged', source: existing };
  await withStore('readwrite', (store) => store.put(next));
  map.set(next.id, next);
  cache = map;
  listeners.forEach((listener) => listener());
  return { status: existing ? 'replaced' : 'added', source: next };
}

/** Sources (optionally of one subject), kept current while mounted. */
export function useSources(subjectId?: string): Source[] {
  const pick = () =>
    (peekSources() ?? [])
      .filter((s) => !subjectId || s.subjectId === subjectId)
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  const [sources, setSources] = useState(pick);
  useEffect(() => {
    let active = true;
    const update = () => active && setSources(pick());
    void loadSources().then(update);
    const stop = subscribeSources(update);
    return () => {
      active = false;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId]);
  return sources;
}

/** Tests: forget the in-memory copy (a "reload") and optionally point at another database. */
export function resetSourceCache(name?: string) {
  cache = null;
  loading = null;
  if (name) dbName = name;
}
