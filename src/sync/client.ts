/**
 * Firebase entry point. Only ever loaded with a dynamic import, so a signed-out first visit
 * never downloads Firebase.
 */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
  type Auth,
} from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, type Firestore } from 'firebase/firestore/lite';
import { connectStorageEmulator, getStorage, type FirebaseStorage } from 'firebase/storage';
import type { CloudAdapter } from './engine';
import type { MediaCloudAdapter } from './media';
import type { FirebaseSetup } from './config';
import { markRedirect, redirectPending, redirectReturnMessage } from './authRecovery';
import { firestoreAdapter } from './firestoreAdapter';
import { firebaseStorageAdapter } from './storageAdapter';

export interface AccountUser {
  uid: string;
  name: string;
  email: string;
  photoURL: string | null;
}

export interface FirebaseClient {
  onUser(cb: (user: AccountUser | null) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Error from a sign-in redirect that just returned, if any. */
  redirectError: Promise<string | null>;
  cloud: CloudAdapter;
  media?: MediaCloudAdapter;
}

let instance: { app: FirebaseApp; auth: Auth; db: Firestore; storage: FirebaseStorage | null } | null = null;

/** Detect installed display mode for callers that need installation-specific UI. */
export function isStandalonePwa(): boolean {
  try {
    return (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia?.('(display-mode: standalone)').matches === true;
  } catch {
    return false;
  }
}

const CANCELLED = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']);
const NEEDS_REDIRECT = new Set(['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported']);

export function friendlyAuthError(e: unknown): string {
  const code = (e as { code?: string } | null)?.code ?? '';
  if (CANCELLED.has(code)) return 'Sign-in was cancelled. Please try again.';
  if (code === 'auth/network-request-failed') return 'No connection. Try again when you’re online.';
  if (code === 'auth/unauthorized-domain') return 'This address isn’t authorised for sign-in.';
  if (code === 'auth/too-many-requests') return 'Too many attempts. Try again later.';
  return 'Sign-in failed. Please try again.';
}

export function createFirebaseClient(setup: FirebaseSetup): FirebaseClient {
  if (!instance) {
    const appConfig = setup.config.storageBucket
      ? setup.config
      : {
          apiKey: setup.config.apiKey,
          authDomain: setup.config.authDomain,
          projectId: setup.config.projectId,
          messagingSenderId: setup.config.messagingSenderId,
          appId: setup.config.appId,
        };
    const app = initializeApp(appConfig, 'flipwise');
    const auth = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
    // Firestore Lite (REST, no cache): our IndexedDB outbox is the offline story, so no second local copy.
    const db = initializeFirestore(app, { ignoreUndefinedProperties: true });
    let storage: FirebaseStorage | null = null;
    if (setup.config.storageBucket) {
      try {
        storage = getStorage(app);
        // Keep Firebase Storage SDK's own retry loops bounded so an unprovisioned Spark bucket
        // or network outage never keeps retrying in the background for minutes.
        storage.maxOperationRetryTime = 15_000;
        storage.maxUploadRetryTime = 30_000;
        if (setup.emulator) {
          connectStorageEmulator(storage, '127.0.0.1', 9199);
        }
      } catch {
        storage = null;
      }
    }
    if (setup.emulator) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
    instance = { app, auth, db, storage };
  }
  const { auth, db, storage } = instance;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const returning = redirectPending();
  // Neither a transient null observer event nor an empty redirect result alone settles auth.
  const redirectError = Promise.all([
    auth.authStateReady(),
    getRedirectResult(auth).then(() => null, (e) => friendlyAuthError(e)),
  ]).then(([, error]) => {
    markRedirect(false);
    return redirectReturnMessage(returning, !!auth.currentUser) ?? error;
  });
  const redirect = () => {
    markRedirect(true); // record before leaving; the account hint is also set by the controller
    return signInWithRedirect(auth, provider);
  };
  return {
    onUser: (cb) =>
      onAuthStateChanged(auth, (u) =>
        cb(u ? { uid: u.uid, name: u.displayName ?? u.email ?? 'Signed in', email: u.email ?? '', photoURL: u.photoURL } : null),
      ),
    redirectError,
    async signIn() {
      // Emulator-only switch exercises the real redirect handler without exposing a production hook.
      if (setup.emulator && new URLSearchParams(location.search).get('authTest') === 'redirect') return redirect();
      try {
        await signInWithPopup(auth, provider);
      } catch (e) {
        const code = (e as { code?: string })?.code ?? '';
        if (NEEDS_REDIRECT.has(code)) return redirect();
        throw new Error(friendlyAuthError(e));
      }
    },
    signOut: () => fbSignOut(auth),
    cloud: firestoreAdapter(db),
    ...(storage ? { media: firebaseStorageAdapter(storage) } : {}),
  };
}
