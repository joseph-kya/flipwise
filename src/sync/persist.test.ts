import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkPersistentStorage,
  clearPersistWarningDismissal,
  dismissPersistWarning,
  getPersistenceStatus,
  isPersistWarningDismissed,
  PERSIST_WARNING_DISMISSED_KEY,
  requestPersistentStorage,
  subscribePersistence,
} from './persist';

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

describe('persistent storage status and warning dismissal', () => {
  const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');

  afterEach(() => {
    if (originalStorage) Object.defineProperty(navigator, 'storage', originalStorage);
    else delete (navigator as unknown as Record<string, unknown>).storage;
  });

  it('reports persisted when already persistent without prompting persist()', async () => {
    const store = memoryStore();
    const persist = vi.fn(async () => false);
    const status = await checkPersistentStorage(
      { persisted: async () => true, persist },
      1_000,
      store,
    );
    expect(status).toBe('persisted');
    expect(persist).not.toHaveBeenCalled();
  });

  it('reports denied when persist() returns false and stays denied during weekly throttle', async () => {
    const store = memoryStore();
    const persist = vi.fn(async () => false);
    const manager = { persisted: async () => false, persist };

    expect(await checkPersistentStorage(manager, 10_000, store)).toBe('denied');
    expect(persist).toHaveBeenCalledTimes(1);

    // Still denied within 7 days, without re-prompting.
    expect(await checkPersistentStorage(manager, 20_000, store)).toBe('denied');
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('reports unsupported when StorageManager is unavailable', async () => {
    const store = memoryStore();
    expect(await checkPersistentStorage({}, 1_000, store)).toBe('unsupported');
  });

  it('reports denied when persist() throws', async () => {
    const store = memoryStore();
    const manager = {
      persisted: async () => false,
      persist: async () => { throw new Error('blocked'); },
    };
    expect(await checkPersistentStorage(manager, 1_000, store)).toBe('denied');
  });

  it('notifies subscribers when navigator.storage denies persistence', async () => {
    const store = memoryStore();
    const events: string[] = [];
    const unsubscribe = subscribePersistence(() => events.push(getPersistenceStatus()));

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { persisted: async () => false, persist: async () => false },
    });

    const granted = await requestPersistentStorage(undefined, 1_000, store);
    unsubscribe();

    expect(granted).toBe(false);
    expect(getPersistenceStatus()).toBe('denied');
    expect(events).toContain('denied');
  });

  it('persists and clears warning dismissal', () => {
    const store = memoryStore();
    expect(isPersistWarningDismissed(store)).toBe(false);
    dismissPersistWarning(store);
    expect(store.map.get(PERSIST_WARNING_DISMISSED_KEY)).toBe('1');
    expect(isPersistWarningDismissed(store)).toBe(true);
    clearPersistWarningDismissal(store);
    expect(isPersistWarningDismissed(store)).toBe(false);
  });
});
