/**
 * Builds a TokenProvider from Firebase runtime config + saved credentials
 * (or emulator env credentials / unsigned emulator UID when FLIPWISE_FIREBASE_EMULATOR=1).
 */
import type { TokenProvider } from '../core/types.js';
import { loadFirebaseConfig, type EnvRecord, type FirebaseRuntimeConfig } from './config.js';
import { defaultCredentialsPath, loadCredentials, saveCredentials } from './credentials.js';
import {
  createRefreshingTokenProvider,
  makeEmulatorUnsignedToken,
  signInWithPassword,
} from './tokenRefresh.js';

export interface ResolvedRuntime {
  config: FirebaseRuntimeConfig;
  getToken: TokenProvider;
}

export function createRuntimeFromEnv(env: EnvRecord = process.env): ResolvedRuntime {
  const config = loadFirebaseConfig(env);
  const credentialsPath = defaultCredentialsPath(env);

  // Explicit unsigned emulator UID escape hatch (only when FLIPWISE_FIREBASE_EMULATOR=1).
  const emulatorUid = (env.FLIPWISE_FIREBASE_EMULATOR_UID ?? '').trim();
  if (config.emulator && emulatorUid) {
    return {
      config,
      getToken: async () => ({
        uid: emulatorUid,
        idToken: makeEmulatorUnsignedToken(config.projectId, emulatorUid),
      }),
    };
  }

  // Optional emulator email/password env credentials for headless test runs.
  const emulatorEmail = (env.FLIPWISE_FIREBASE_EMULATOR_EMAIL ?? '').trim();
  const emulatorPassword = env.FLIPWISE_FIREBASE_EMULATOR_PASSWORD ?? '';
  if (config.emulator && emulatorEmail && emulatorPassword) {
    let innerProvider: TokenProvider | null = null;
    return {
      config,
      getToken: async () => {
        if (!innerProvider) {
          const auth = await signInWithPassword({
            apiKey: config.apiKey,
            email: emulatorEmail,
            password: emulatorPassword,
            identityToolkitBaseUrl: config.identityToolkitBaseUrl,
          });
          innerProvider = createRefreshingTokenProvider({
            apiKey: config.apiKey,
            refreshToken: auth.refreshToken,
            uid: auth.uid,
            secureTokenBaseUrl: config.secureTokenBaseUrl,
          });
        }
        return innerProvider();
      },
    };
  }

  // Standard path: load refresh token from ~/.flipwise-mcp/credentials.json (mode 0600).
  let cachedProvider: TokenProvider | null = null;
  const getToken: TokenProvider = async () => {
    if (!cachedProvider) {
      const creds = loadCredentials(credentialsPath);
      if (!creds) {
        throw new Error(
          `Not signed in (no credentials at ${credentialsPath}). Run \`flipwise-mcp login\` first.`,
        );
      }
      if (creds.projectId !== config.projectId) {
        throw new Error(
          `Saved credentials are for project "${creds.projectId}", but configured project is "${config.projectId}". Run \`flipwise-mcp login\` to switch projects.`,
        );
      }
      cachedProvider = createRefreshingTokenProvider({
        apiKey: config.apiKey,
        refreshToken: creds.refreshToken,
        uid: creds.uid,
        secureTokenBaseUrl: config.secureTokenBaseUrl,
        onRefreshTokenRotated: (nextRefreshToken) => {
          saveCredentials(
            {
              projectId: creds.projectId,
              uid: creds.uid,
              email: creds.email,
              refreshToken: nextRefreshToken,
              emulator: creds.emulator,
            },
            credentialsPath,
          );
        },
      });
    }
    return cachedProvider();
  };

  return { config, getToken };
}
