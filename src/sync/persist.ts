/**
 * Ask the browser to keep Flipwise's storage instead of evicting it under pressure (Safari also
 * clears script storage of sites not used for a while). Unsynced reviews live only on the device
 * until they upload, so this protects the outbox. Asked at meaningful moments (startup with data,
 * sign-in, first import), at most once a week, because Firefox shows a prompt.
 */
const KEY = 'flipwise.persist-asked.v1';
export const PERSIST_WARNING_DISMISSED_KEY = 'flipwise.persist-warning-dismissed.v1';
const WEEK_MS = 7 * 24 * 60 * 60_000;

export type PersistenceStatus = 'unknown' | 'persisted' | 'denied' | 'unsupported';
export type StorageManagerLike = { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean> };

let currentStatus: PersistenceStatus = 'unknown';
const listeners = new Set<() => void>();

function updateStatus(next: PersistenceStatus): void {
  if (next === currentStatus) return;
  currentStatus = next;
  listeners.forEach((listener) => {
    try { listener(); } catch { /* listener errors never break persistence checks */ }
  });
}

export function getPersistenceStatus(): PersistenceStatus {
  return currentStatus;
}

export function subscribePersistence(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function isPersistWarningDismissed(
  store: Pick<Storage, 'getItem'> | null = defaultStorage(),
): boolean {
  try {
    return store?.getItem(PERSIST_WARNING_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissPersistWarning(
  store: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  try {
    store?.setItem(PERSIST_WARNING_DISMISSED_KEY, '1');
  } catch {
    // Dismissal still holds for this session in component state.
  }
}

export function clearPersistWarningDismissal(
  store: Pick<Storage, 'removeItem'> | null = defaultStorage(),
): void {
  try {
    store?.removeItem(PERSIST_WARNING_DISMISSED_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export async function checkPersistentStorage(
  manager?: StorageManagerLike,
  now = Date.now(),
  store: Pick<Storage, 'getItem' | 'setItem'> | null = defaultStorage(),
  options: { request?: boolean } = {},
): Promise<PersistenceStatus> {
  const usingDefault = manager === undefined;
  const target = usingDefault && typeof navigator !== 'undefined' ? navigator.storage : manager;
  const finish = (status: PersistenceStatus): PersistenceStatus => {
    if (usingDefault) updateStatus(status);
    return status;
  };
  try {
    if (!target || (!target.persist && !target.persisted)) return finish('unsupported');
    if (await target.persisted?.()) return finish('persisted');
    if (options.request === false) {
      return finish(target.persisted ? 'denied' : 'unsupported');
    }
    if (!target.persist) return finish('denied');
    const last = Number(store?.getItem(KEY) ?? 0);
    if (last && now - last < WEEK_MS) return finish('denied');
    try {
      store?.setItem(KEY, String(now));
    } catch {
      // Proceed even if localStorage is unavailable or full.
    }
    return finish((await target.persist()) ? 'persisted' : 'denied');
  } catch {
    return finish('denied');
  }
}

export async function requestPersistentStorage(
  manager?: StorageManagerLike,
  now = Date.now(),
  store: Pick<Storage, 'getItem' | 'setItem'> | null = defaultStorage(),
): Promise<boolean> {
  return (await checkPersistentStorage(manager, now, store, { request: true })) === 'persisted';
}
