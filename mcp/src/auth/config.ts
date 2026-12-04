/**
 * Firebase configuration loader for flipwise-mcp.
 * Never hard-codes any production API key or project ID.
 */
import { EMULATOR_FIRESTORE_BASE_URL, PROD_FIRESTORE_BASE_URL } from '../core/firestoreClient.js';

export const PROD_SECURE_TOKEN_BASE_URL = 'https://securetoken.googleapis.com/v1';
export const PROD_IDENTITY_TOOLKIT_BASE_URL = 'https://identitytoolkit.googleapis.com/v1';

export interface FirebaseRuntimeConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  emulator: boolean;
  firestoreBaseUrl: string;
  secureTokenBaseUrl: string;
  identityToolkitBaseUrl: string;
  authEmulatorHost?: string;
}

export type EnvRecord = Record<string, string | undefined>;

export function isEmulatorEnv(env: EnvRecord = process.env): boolean {
  const raw = (env.FLIPWISE_FIREBASE_EMULATOR ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

export function loadFirebaseConfig(env: EnvRecord = process.env): FirebaseRuntimeConfig {
  const emulator = isEmulatorEnv(env);
  const projectId = (env.FLIPWISE_FIREBASE_PROJECT_ID ?? '').trim();
  const apiKey = (env.FLIPWISE_FIREBASE_API_KEY ?? '').trim();
  const authDomain = (env.FLIPWISE_FIREBASE_AUTH_DOMAIN ?? '').trim();

  if (emulator) {
    const authHost = (env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099').trim().replace(/^https?:\/\//, '');
    const firestoreHost = (env.FIRESTORE_EMULATOR_HOST ?? '').trim().replace(/^https?:\/\//, '');
    const resolvedProject = projectId || 'demo-flipwise';
    return {
      projectId: resolvedProject,
      apiKey: apiKey || 'demo-key',
      authDomain: authDomain || '127.0.0.1',
      emulator: true,
      firestoreBaseUrl: firestoreHost ? `http://${firestoreHost}/v1` : EMULATOR_FIRESTORE_BASE_URL,
      secureTokenBaseUrl: `http://${authHost}/securetoken.googleapis.com/v1`,
      identityToolkitBaseUrl: `http://${authHost}/identitytoolkit.googleapis.com/v1`,
      authEmulatorHost: authHost,
    };
  }

  const missing: string[] = [];
  if (!projectId) missing.push('FLIPWISE_FIREBASE_PROJECT_ID');
  if (!apiKey) missing.push('FLIPWISE_FIREBASE_API_KEY');
  if (missing.length > 0) {
    throw new Error(
      `Missing required Firebase environment variable(s): ${missing.join(', ')}. ` +
        'Find these in Firebase Console -> Project settings -> General -> Your apps (Web app config), ' +
        'or set FLIPWISE_FIREBASE_EMULATOR=1 for local emulator testing.',
    );
  }

  return {
    projectId,
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    emulator: false,
    firestoreBaseUrl: PROD_FIRESTORE_BASE_URL,
    secureTokenBaseUrl: PROD_SECURE_TOKEN_BASE_URL,
    identityToolkitBaseUrl: PROD_IDENTITY_TOOLKIT_BASE_URL,
  };
}
