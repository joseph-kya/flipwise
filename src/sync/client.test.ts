// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirebaseSetup } from './config';

const mocks = vi.hoisted(() => ({
  initializeApp: vi.fn((_cfg: unknown, _name?: string) => ({ name: 'flipwise' })),
  initializeAuth: vi.fn(() => ({ authStateReady: () => Promise.resolve(), currentUser: null })),
  getRedirectResult: vi.fn(() => Promise.resolve(null)),
  onAuthStateChanged: vi.fn(() => () => {}),
  initializeFirestore: vi.fn(() => ({})),
  connectAuthEmulator: vi.fn(),
  connectFirestoreEmulator: vi.fn(),
  getStorage: vi.fn(() => ({ maxOperationRetryTime: 120_000, maxUploadRetryTime: 600_000 })),
  connectStorageEmulator: vi.fn(),
  getMetadata: vi.fn(),
  getBytes: vi.fn(),
  uploadBytes: vi.fn(),
  ref: vi.fn((_s: unknown, path: string) => ({ path })),
}));

vi.mock('firebase/app', () => ({ initializeApp: mocks.initializeApp }));
vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: class {
    setCustomParameters() {}
  },
  browserLocalPersistence: {},
  browserPopupRedirectResolver: {},
  connectAuthEmulator: mocks.connectAuthEmulator,
  getRedirectResult: mocks.getRedirectResult,
  indexedDBLocalPersistence: {},
  initializeAuth: mocks.initializeAuth,
  onAuthStateChanged: mocks.onAuthStateChanged,
  signInWithPopup: vi.fn(),
  signInWithRedirect: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('firebase/firestore/lite', () => ({
  connectFirestoreEmulator: mocks.connectFirestoreEmulator,
  initializeFirestore: mocks.initializeFirestore,
}));
vi.mock('firebase/storage', () => ({
  connectStorageEmulator: mocks.connectStorageEmulator,
  getStorage: mocks.getStorage,
  getMetadata: mocks.getMetadata,
  getBytes: mocks.getBytes,
  uploadBytes: mocks.uploadBytes,
  ref: mocks.ref,
}));
vi.mock('./firestoreAdapter', () => ({
  firestoreAdapter: () => ({ pull: vi.fn(), commit: vi.fn() }),
}));

const baseConfig = {
  apiKey: 'k',
  authDomain: 'flipwise.firebaseapp.com',
  projectId: 'flipwise-prod',
  messagingSenderId: '123',
  appId: '1:123:web:abc',
};

describe('Firebase client Storage initialization and adapter error handling', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.initializeApp.mockClear();
    mocks.getStorage.mockReset().mockImplementation(() => ({ maxOperationRetryTime: 120_000, maxUploadRetryTime: 600_000 }));
    mocks.connectStorageEmulator.mockClear();
    mocks.getMetadata.mockReset();
    mocks.getBytes.mockReset();
    mocks.uploadBytes.mockReset();
  });

  it('does not initialize Firebase Storage when storageBucket is missing or empty', async () => {
    const { createFirebaseClient } = await import('./client');
    const setup: FirebaseSetup = {
      emulator: false,
      config: { ...baseConfig, storageBucket: '' },
    };
    const client = createFirebaseClient(setup);
    expect(mocks.getStorage).not.toHaveBeenCalled();
    expect(client.media).toBeUndefined();
    expect(mocks.initializeApp).toHaveBeenCalledWith(baseConfig, 'flipwise');
  });

  it('falls back cleanly to no media adapter if getStorage throws at startup', async () => {
    mocks.getStorage.mockImplementation(() => {
      throw Object.assign(new Error('No default bucket'), { code: 'storage/no-default-bucket' });
    });
    const { createFirebaseClient } = await import('./client');
    const setup: FirebaseSetup = {
      emulator: false,
      config: { ...baseConfig, storageBucket: 'invalid-bucket' },
    };
    const client = createFirebaseClient(setup);
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);
    expect(client.media).toBeUndefined();
    expect(client.cloud).toBeDefined();
  });

  it('caps Storage SDK retry times when storageBucket is configured', async () => {
    const storageObj = { maxOperationRetryTime: 120_000, maxUploadRetryTime: 600_000 };
    mocks.getStorage.mockReturnValue(storageObj);
    const { createFirebaseClient } = await import('./client');
    const setup: FirebaseSetup = {
      emulator: false,
      config: { ...baseConfig, storageBucket: 'flipwise-prod.firebasestorage.app' },
    };
    const client = createFirebaseClient(setup);
    expect(mocks.getStorage).toHaveBeenCalledTimes(1);
    expect(storageObj.maxOperationRetryTime).toBeLessThanOrEqual(15_000);
    expect(storageObj.maxUploadRetryTime).toBeLessThanOrEqual(30_000);
    expect(client.media).toBeDefined();
  });

  it('distinguishes ordinary object-not-found from missing-bucket 404 in firebaseStorageAdapter', async () => {
    const { firebaseStorageAdapter } = await import('./storageAdapter');
    const adapter = firebaseStorageAdapter({} as never);
    const hash = 'a'.repeat(64);

    // Ordinary missing object -> exists returns false, download returns null.
    mocks.getMetadata.mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 'storage/object-not-found' }));
    expect(await adapter.exists('u1', hash)).toBe(false);

    mocks.getBytes.mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 'storage/object-not-found' }));
    expect(await adapter.download('u1', hash)).toBeNull();

    // Missing bucket masquerading as object-not-found -> surfaces error so engine stops retrying.
    mocks.getMetadata.mockRejectedValueOnce(
      Object.assign(new Error('Not found'), {
        code: 'storage/object-not-found',
        serverResponse: 'Bucket flipwise.firebasestorage.app does not exist.',
      }),
    );
    await expect(adapter.exists('u1', hash)).rejects.toMatchObject({ code: 'storage/object-not-found' });
  });
});
