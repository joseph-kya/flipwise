// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameRepository } from '../game/persistence';
import { adopt, setMode } from '../game/state';
import type { LogStorage } from '../reviewStorage';
import type { AccountUser } from './client';
import { AccountController } from './account';
import { firebaseSetup } from './config';
import { AUTH_SETTLE_MS, AUTH_TIMEOUT_MESSAGE, REDIRECT_EXPLANATION } from './authRecovery';
import type { CloudAdapter, SyncSnapshot } from './engine';
import {
  buildMediaManifest,
  MEDIA_QUOTA_BASE_MS,
  MEDIA_RETRY_BASE_MS,
  MEDIA_UNAVAILABLE_MESSAGE,
  type MediaCloudAdapter,
} from './media';
import { emptyMeta, recordKey } from './merge';

const fake = vi.hoisted(() => ({
  ready: Promise.resolve<string | null>(null),
  autoEmit: true,
  initialUser: null as AccountUser | null,
  callback: null as ((user: AccountUser | null) => void) | null,
  unsub: vi.fn<() => void>(),
  signIn: vi.fn<() => Promise<void>>(),
  signOut: vi.fn<() => Promise<void>>(),
  prepareAccount: vi.fn<() => Promise<'same' | 'bound' | 'switched'>>(),
  getUidMeta: vi.fn<() => Promise<{ initialized: boolean; cursorRecords: number; cursorReviews: number; lastSyncedAt?: number } | null>>(),
  pending: vi.fn<(includeMedia?: boolean) => Promise<number>>(),
  pull: vi.fn<CloudAdapter['pull']>(),
  commit: vi.fn<CloudAdapter['commit']>(),
  media: undefined as MediaCloudAdapter | undefined,
  loadSnapshot: null as (() => SyncSnapshot) | null,
  markMediaUploaded: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('./client', () => ({ createFirebaseClient: () => ({
  redirectError: fake.ready,
  onUser: (cb: (user: AccountUser | null) => void) => {
    fake.callback = cb;
    if (fake.autoEmit) cb(fake.initialUser);
    return fake.unsub;
  },
  signIn: fake.signIn,
  signOut: fake.signOut,
  cloud: { pull: fake.pull, commit: fake.commit },
  ...(fake.media ? { media: fake.media } : {}),
}) }));
let controller: AccountController;
const userA: AccountUser = { uid: 'u1', name: 'Joseph', email: 'j@example.test', photoURL: null };
beforeEach(() => {
  vi.useFakeTimers();
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return values.size; },
    key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  } });
  fake.ready = Promise.resolve(null);
  fake.autoEmit = true;
  fake.initialUser = null;
  fake.callback = null;
  fake.unsub.mockReset();
  fake.signIn.mockReset();
  fake.signOut.mockReset().mockImplementation(async () => { fake.callback?.(null); });
  fake.prepareAccount.mockReset().mockResolvedValue('same');
  fake.getUidMeta.mockReset().mockResolvedValue({ initialized: true, cursorRecords: 0, cursorReviews: 0, lastSyncedAt: 1 });
  fake.pending.mockReset().mockResolvedValue(0);
  fake.pull.mockReset().mockResolvedValue([]);
  fake.commit.mockReset().mockResolvedValue(undefined);
  fake.media = undefined;
  fake.loadSnapshot = null;
  fake.markMediaUploaded.mockReset().mockResolvedValue(true);
  controller = new AccountController(
    {
      sync: {
        prepareAccount: fake.prepareAccount,
        getUidMeta: fake.getUidMeta,
        pending: fake.pending,
        load: async () =>
          fake.loadSnapshot
            ? fake.loadSnapshot()
            : { data: null, events: [], meta: emptyMeta('d', true), settings: null, binding: fake.initialUser?.uid ?? userA.uid },
        commit: async () => 'ok',
        setUidMeta: async () => {},
        markPushed: async () => true,
        markMediaUploaded: fake.markMediaUploaded,
        storeMediaBlobs: async () => 'ok',
      },
      subscribe: () => () => {},
    } as unknown as LogStorage,
    { onApplied: () => {}, onReplaced: () => {} },
    firebaseSetup({ VITE_FIREBASE_EMULATOR: '1' }),
  );
});
afterEach(() => { controller.dispose(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('account readiness and recovery', () => {
  it('holds the gate through redirect settlement, then applies the first auth observer event', async () => {
    let resolve!: (error: string | null) => void;
    fake.ready = new Promise((r) => { resolve = r; });
    const loading = controller.preload();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'loading', authSettled: false });
    await vi.advanceTimersByTimeAsync(50);
    expect(controller.getSnapshot().authSettled).toBe(false);
    resolve(null);
    await loading;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedOut', authSettled: true, authTimedOut: false });
  });
  it('keeps auth unsettled until the first signed-in user finishes preparing, never emitting settled+signedOut', async () => {
    let finishPrep!: (v: 'same') => void;
    fake.initialUser = userA;
    fake.prepareAccount.mockImplementation(() => new Promise((r) => { finishPrep = r; }));
    const states: Array<{ phase: string; authSettled: boolean }> = [];
    controller.subscribe(() => {
      const s = controller.getSnapshot();
      states.push({ phase: s.phase, authSettled: s.authSettled });
    });
    const loading = controller.preload();
    await vi.advanceTimersByTimeAsync(0);
    // Duplicate callback while preparing must not settle early or double-resolve
    fake.callback?.(userA);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'loading', authSettled: false });
    finishPrep('same');
    await loading;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedIn', authSettled: true, authTimedOut: false });
    expect(states.some((s) => s.authSettled && s.phase === 'signedOut')).toBe(false);
  });
  it('times out if redirectError hangs and accepts late settlement', async () => {
    let resolve!: (error: string | null) => void;
    fake.ready = new Promise((r) => { resolve = r; });
    const loading = controller.preload();
    await vi.advanceTimersByTimeAsync(AUTH_SETTLE_MS);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedOut', authSettled: true, authTimedOut: true, error: AUTH_TIMEOUT_MESSAGE });
    resolve(null);
    await loading;
    expect(controller.getSnapshot()).toMatchObject({ authTimedOut: false, error: '' });
  });
  it('times out if onUser never calls back after redirectError resolves, then accepts late callback once', async () => {
    fake.autoEmit = false;
    const loading = controller.preload();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.callback).not.toBeNull();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'loading', authSettled: false });
    await vi.advanceTimersByTimeAsync(AUTH_SETTLE_MS);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedOut', authSettled: true, authTimedOut: true, error: AUTH_TIMEOUT_MESSAGE });
    fake.callback?.(userA);
    fake.callback?.(userA);
    await loading;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedIn', authSettled: true, authTimedOut: false, error: '' });
  });
  it('cleans up engine, hint, and in-flight account preparation on sign-out', async () => {
    let finishPrep!: (v: 'same') => void;
    fake.initialUser = userA;
    fake.prepareAccount.mockImplementationOnce(() => new Promise((r) => { finishPrep = r; }));
    const loading = controller.preload();
    await vi.advanceTimersByTimeAsync(0);
    // Sign out while prepareAccount is still in flight
    fake.callback?.(null);
    finishPrep('same');
    await loading;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedOut', user: null, authSettled: true });
    expect(localStorage.getItem('flipwise.account.v1')).toBeNull();

    // Sign in cleanly, then sign out via controller.signOut()
    fake.callback?.(userA);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().phase).toBe('signedIn');
    expect(localStorage.getItem('flipwise.account.v1')).toBe('1');
    await controller.signOut(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'signedOut', user: null, status: { kind: 'idle' }, pending: 0 });
    expect(localStorage.getItem('flipwise.account.v1')).toBeNull();
  });
  it('unsubscribes and clears pending timers on dispose', async () => {
    fake.autoEmit = false;
    const loading = controller.preload();
    await vi.advanceTimersByTimeAsync(0);
    controller.dispose();
    await loading;
    expect(fake.unsub).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AUTH_SETTLE_MS);
    expect(controller.getSnapshot().authTimedOut).toBe(false);
  });
  it('opens sign-in synchronously after preload and retains cancellations across retries/reloads', async () => {
    await controller.preload();
    fake.signIn.mockRejectedValue(new Error('Sign-in was cancelled. Please try again.'));
    const attempt = controller.signIn();
    expect(fake.signIn).toHaveBeenCalledTimes(1); // before yielding to any microtask
    expect(localStorage.getItem('flipwise.account.v1')).toBe('1');
    await attempt;
    expect(controller.getSnapshot().failures).toBe(1);
    await controller.signIn();
    expect(controller.getSnapshot()).toMatchObject({ failures: 2, phase: 'signedOut' });
    expect(localStorage.getItem('flipwise.auth-failures.v1')).toBe('2');
  });
  it('shows and counts a redirect return without a user', async () => {
    fake.ready = Promise.resolve(REDIRECT_EXPLANATION);
    await controller.preload();
    expect(controller.getSnapshot()).toMatchObject({ error: REDIRECT_EXPLANATION, failures: 1, authSettled: true });
  });
});

describe('account sync triggers', () => {
  const start = async (user = userA) => {
    fake.initialUser = user;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    controller.start();
    await controller.preload();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().status.kind).toBe('synced');
  };
  const collections = () => fake.pull.mock.calls.map(([, collection]) => collection);

  it('coalesces visibility and online syncs for 30 seconds after success, while Sync now still runs', async () => {
    await start();
    expect(collections()).toEqual(['records', 'reviews']);
    await vi.advanceTimersByTimeAsync(29_999);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.pull).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.pull).toHaveBeenCalledTimes(4);
    await controller.syncNow();
    expect(fake.pull).toHaveBeenCalledTimes(6);
  });

  it('runs a visibility-triggered sync when a local write is pending', async () => {
    await start();
    fake.pending.mockResolvedValue(1);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(collections()).toEqual(['records', 'reviews', 'records', 'reviews']);
  });

  it('keeps unsynced puppy events in Focus mode and pushes them after Game mode is re-enabled', async () => {
    const uid = 'puppy-user';
    await start({ ...userA, uid });
    const update = (reduce: Parameters<typeof gameRepository.update>[1]) => gameRepository.update(gameRepository.getSnapshot(), reduce);
    update((state) => adopt(state, 'golden', 'Honey', Date.now(), 'adopt'));
    update((state) => setMode(state, 'classic', Date.now(), 'focus'));
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(collections()).toEqual(['records', 'reviews', 'records', 'reviews']);
    expect(fake.commit).not.toHaveBeenCalled();
    expect(gameRepository.pending(uid).map((event) => event.id)).toEqual(['adopt', 'focus']);

    update((state) => setMode(state, 'game', Date.now(), 'game'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(collections().slice(-3)).toEqual(['records', 'reviews', 'puppy']);
    expect(fake.commit).toHaveBeenCalledWith(uid, [
      expect.objectContaining({ collection: 'puppy', id: 'adopt' }),
      expect.objectContaining({ collection: 'puppy', id: 'focus' }),
      expect.objectContaining({ collection: 'puppy', id: 'game' }),
    ]);
    expect(gameRepository.pending(uid)).toEqual([]);
  });
});

describe('media sync graceful degradation and notice state', () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const makeMediaSnapshot = (uploaded = false): SyncSnapshot => {
    const manifest = buildMediaManifest('diagram.png', pngBytes, ['anki:g1:0']);
    const meta = emptyMeta('d', true);
    meta.media = { 'diagram.png': manifest };
    meta.records[recordKey('media', 'diagram.png')] = { u: 1_000, dev: 'd', h: 'h1', ...(uploaded ? {} : { dirty: true }) };
    if (uploaded) meta.uploadedMediaHashes = [manifest.hash];
    return {
      data: { subjects: [], media: { 'diagram.png': pngBytes }, packageName: 'test.apkg', notes: 0, revlog: [], warnings: [] },
      events: [],
      meta,
      settings: null,
      binding: userA.uid,
    };
  };

  it('shows a dismissible notice, keeps pending at 0, and skips sign-out warning when no storage bucket is configured', async () => {
    fake.media = undefined;
    fake.loadSnapshot = () => makeMediaSnapshot(false);
    fake.pending.mockImplementation(async (includeMedia = true) => (includeMedia ? 1 : 0));
    fake.initialUser = userA;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    controller.start();
    await controller.preload();
    await vi.advanceTimersByTimeAsync(0);

    expect(controller.getSnapshot()).toMatchObject({
      phase: 'signedIn',
      status: { kind: 'synced' },
      pending: 0,
      mediaNotice: {
        reason: 'unconfigured',
        dismissed: false,
        message: MEDIA_UNAVAILABLE_MESSAGE,
      },
    });

    // Dismissing keeps it dismissed across subsequent syncs.
    controller.dismissMediaNotice();
    expect(controller.getSnapshot().mediaNotice?.dismissed).toBe(true);
    await controller.syncNow();
    expect(controller.getSnapshot().mediaNotice?.dismissed).toBe(true);

    // Sign-out does not warn about unsynced local media when Storage is unconfigured.
    await controller.signOut(false);
    expect(controller.getSnapshot().confirmSignOut).toBeNull();
    expect(fake.signOut).toHaveBeenCalledTimes(1);
  });

  it('stops retrying for the session on permanent Storage errors (unauthorized / bucket-not-found) and keeps status synced', async () => {
    for (const [code, expectedReason] of [
      ['storage/unauthorized', 'unauthorized'],
      ['storage/bucket-not-found', 'bucket-not-found'],
    ] as const) {
      controller.dispose();
      const exists = vi.fn<MediaCloudAdapter['exists']>().mockRejectedValue(Object.assign(new Error(code), { code }));
      fake.media = { exists, upload: vi.fn(), download: vi.fn() };
      fake.loadSnapshot = () => makeMediaSnapshot(false);
      fake.pending.mockImplementation(async (includeMedia = true) => (includeMedia ? 1 : 0));
      fake.initialUser = userA;
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

      controller = new AccountController(
        {
          sync: {
            prepareAccount: fake.prepareAccount,
            getUidMeta: fake.getUidMeta,
            pending: fake.pending,
            load: async () => fake.loadSnapshot!(),
            commit: async () => 'ok',
            setUidMeta: async () => {},
            markPushed: async () => true,
            markMediaUploaded: fake.markMediaUploaded,
            storeMediaBlobs: async () => 'ok',
          },
          subscribe: () => () => {},
        } as unknown as LogStorage,
        { onApplied: () => {}, onReplaced: () => {} },
        firebaseSetup({ VITE_FIREBASE_EMULATOR: '1' }),
      );

      controller.start();
      await controller.preload();
      await vi.advanceTimersByTimeAsync(0);

      expect(controller.getSnapshot().status.kind).toBe('synced');
      expect(controller.getSnapshot().pending).toBe(0);
      expect(controller.getSnapshot().mediaNotice).toEqual({
        reason: expectedReason,
        dismissed: false,
        message: MEDIA_UNAVAILABLE_MESSAGE,
      });
      expect(exists).toHaveBeenCalledTimes(1);

      // Even after an hour of periodic polls + manual Sync now, Storage is NOT hammered.
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      await controller.syncNow();
      expect(exists).toHaveBeenCalledTimes(1);
    }
  });

  it('backs off exponentially on network and quota errors and clears the notice automatically upon recovery', async () => {
    let uploaded = false;
    let shouldFail: string | null = 'unavailable';
    const exists = vi.fn<MediaCloudAdapter['exists']>().mockImplementation(async () => {
      if (shouldFail) throw Object.assign(new Error(shouldFail), { code: shouldFail });
      uploaded = true;
      return true;
    });
    fake.media = { exists, upload: vi.fn(), download: vi.fn() };
    fake.loadSnapshot = () => makeMediaSnapshot(uploaded);
    fake.pending.mockImplementation(async (includeMedia = true) => (includeMedia && !uploaded ? 1 : 0));
    fake.initialUser = userA;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    controller.start();
    await controller.preload();
    await vi.advanceTimersByTimeAsync(0);

    expect(controller.getSnapshot().status.kind).toBe('synced');
    expect(controller.getSnapshot().mediaNotice).toEqual({
      reason: 'network',
      dismissed: false,
      message: MEDIA_UNAVAILABLE_MESSAGE,
    });
    expect(exists).toHaveBeenCalledTimes(1);

    // Attempt 2 fires after MEDIA_RETRY_BASE_MS (5s), still failing -> switches to quota error to test quota backoff.
    shouldFail = 'storage/quota-exceeded';
    await vi.advanceTimersByTimeAsync(MEDIA_RETRY_BASE_MS - 1);
    expect(exists).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(exists).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().mediaNotice?.reason).toBe('quota');

    // Quota backoff waits MEDIA_QUOTA_BASE_MS (5 min), NOT 5s.
    await vi.advanceTimersByTimeAsync(MEDIA_RETRY_BASE_MS * 4);
    expect(exists).toHaveBeenCalledTimes(2);

    // Recover before the 5-minute quota retry fires -> notice clears cleanly!
    shouldFail = null;
    await vi.advanceTimersByTimeAsync(MEDIA_QUOTA_BASE_MS);
    expect(exists).toHaveBeenCalledTimes(3);
    expect(controller.getSnapshot().mediaNotice).toBeNull();
    expect(controller.getSnapshot().status.kind).toBe('synced');
  });
});
