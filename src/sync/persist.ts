/**
 * Ask the browser to keep Flipwise's storage instead of evicting it under pressure (Safari also
 * clears script storage of sites not used for a while). Unsynced reviews live only on the device
 * until they upload, so this protects the outbox. Asked at meaningful moments (sign-in, first
 * import), at most once a week, because Firefox shows a prompt.
 */
const KEY = 'flipwise.persist-asked.v1';
const WEEK_MS = 7 * 24 * 60 * 60_000;

type StorageManagerLike = { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean> };

export async function requestPersistentStorage(
  manager: StorageManagerLike | undefined = typeof navigator !== 'undefined' ? navigator.storage : undefined,
  now = Date.now(),
  store: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): Promise<boolean> {
  try {
    if (!manager?.persist) return false;
    if (await manager.persisted?.()) return true;
    const last = Number(store?.getItem(KEY) ?? 0);
    if (last && now - last < WEEK_MS) return false;
    store?.setItem(KEY, String(now));
    return await manager.persist();
  } catch {
    return false;
  }
}
