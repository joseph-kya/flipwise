/**
 * Firebase Auth REST token refresh & email/password sign-in helpers.
 * Pure `fetch` implementation — works identically in Node.js and Cloudflare Workers.
 */
import type { AuthSession, TokenProvider } from '../core/types.js';
import { PROD_IDENTITY_TOOLKIT_BASE_URL, PROD_SECURE_TOKEN_BASE_URL } from './config.js';

export class FirebaseAuthError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'FirebaseAuthError';
    this.code = code;
    this.status = status;
  }
}

export interface RefreshTokenResult {
  idToken: string;
  refreshToken: string;
  uid: string;
  expiresInSeconds: number;
}

export interface PasswordAuthResult extends RefreshTokenResult {
  email: string;
}

interface SecureTokenResponse {
  id_token?: string;
  refresh_token?: string;
  user_id?: string;
  expires_in?: string;
  error?: { code?: number; message?: string; status?: string };
}

interface IdentityToolkitResponse {
  idToken?: string;
  refreshToken?: string;
  localId?: string;
  email?: string;
  expiresIn?: string;
  error?: { code?: number; message?: string };
}

export async function refreshIdToken(options: {
  apiKey: string;
  refreshToken: string;
  secureTokenBaseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<RefreshTokenResult> {
  const baseUrl = (options.secureTokenBaseUrl ?? PROD_SECURE_TOKEN_BASE_URL).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const url = `${baseUrl}/token?key=${encodeURIComponent(options.apiKey)}`;
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: options.refreshToken,
  }).toString();

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
  });

  const data = (await res.json().catch(() => ({}))) as SecureTokenResponse;
  if (!res.ok) {
    const code = data.error?.message ?? data.error?.status ?? `HTTP_${res.status}`;
    const hint =
      code === 'TOKEN_EXPIRED' ||
      code === 'INVALID_REFRESH_TOKEN' ||
      code === 'USER_DISABLED' ||
      code === 'USER_NOT_FOUND'
        ? ' Run `flipwise-mcp login` to sign in again.'
        : '';
    throw new FirebaseAuthError(
      `Failed to refresh Firebase ID token (${code}).${hint}`,
      code,
      res.status,
    );
  }

  if (!data.id_token || !data.user_id) {
    throw new FirebaseAuthError(
      'Firebase securetoken response was missing id_token or user_id.',
      'INVALID_RESPONSE',
      res.status,
    );
  }

  const expiresInSeconds = Math.max(60, Number(data.expires_in) || 3600);
  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token || options.refreshToken,
    uid: data.user_id,
    expiresInSeconds,
  };
}

async function passwordEndpoint(
  endpoint: 'accounts:signInWithPassword' | 'accounts:signUp',
  options: {
    apiKey: string;
    email: string;
    password: string;
    identityToolkitBaseUrl?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<PasswordAuthResult> {
  const baseUrl = (options.identityToolkitBaseUrl ?? PROD_IDENTITY_TOOLKIT_BASE_URL).replace(
    /\/+$/,
    '',
  );
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const url = `${baseUrl}/${endpoint}?key=${encodeURIComponent(options.apiKey)}`;

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      email: options.email,
      password: options.password,
      returnSecureToken: true,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as IdentityToolkitResponse;
  if (!res.ok) {
    const code = data.error?.message ?? `HTTP_${res.status}`;
    throw new FirebaseAuthError(`Firebase Auth error (${code}).`, code, res.status);
  }

  if (!data.idToken || !data.refreshToken || !data.localId) {
    throw new FirebaseAuthError(
      'Firebase Auth response was missing idToken, refreshToken, or localId.',
      'INVALID_RESPONSE',
      res.status,
    );
  }

  return {
    idToken: data.idToken,
    refreshToken: data.refreshToken,
    uid: data.localId,
    email: data.email ?? options.email,
    expiresInSeconds: Math.max(60, Number(data.expiresIn) || 3600),
  };
}

export function signInWithPassword(options: {
  apiKey: string;
  email: string;
  password: string;
  identityToolkitBaseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<PasswordAuthResult> {
  return passwordEndpoint('accounts:signInWithPassword', options);
}

export function signUpWithPassword(options: {
  apiKey: string;
  email: string;
  password: string;
  identityToolkitBaseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<PasswordAuthResult> {
  return passwordEndpoint('accounts:signUp', options);
}

/**
 * Create an unsigned JWT accepted by the local Firebase Firestore emulator
 * (only when FLIPWISE_FIREBASE_EMULATOR=1). Never valid in production Firebase.
 */
export function makeEmulatorUnsignedToken(projectId: string, uid: string): string {
  const b64url = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: 'none', typ: 'JWT' });
  const payload = b64url({
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: nowSec,
    user_id: uid,
    sub: uid,
    iat: nowSec,
    exp: nowSec + 3600,
    firebase: { identities: {}, sign_in_provider: 'custom' },
  });
  return `${header}.${payload}.`;
}

export interface RefreshingTokenProviderOptions {
  apiKey: string;
  refreshToken: string;
  uid?: string;
  secureTokenBaseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Refresh this many ms before the token actually expires (default 60_000 ms). */
  refreshBufferMs?: number;
  onRefreshTokenRotated?: (newRefreshToken: string) => void | Promise<void>;
}

/**
 * Caches the 1-hour Firebase ID token in memory and refreshes via securetoken
 * before expiry. Deduplicates concurrent refresh calls.
 */
export function createRefreshingTokenProvider(
  options: RefreshingTokenProviderOptions,
): TokenProvider {
  const now = options.now ?? (() => Date.now());
  const bufferMs = options.refreshBufferMs ?? 60_000;
  let currentRefreshToken = options.refreshToken;
  let cached: { session: AuthSession; expiresAtMs: number } | null = null;
  let inFlight: Promise<AuthSession> | null = null;

  return async () => {
    if (cached && now() < cached.expiresAtMs - bufferMs) {
      return cached.session;
    }
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const result = await refreshIdToken({
          apiKey: options.apiKey,
          refreshToken: currentRefreshToken,
          secureTokenBaseUrl: options.secureTokenBaseUrl,
          fetchImpl: options.fetchImpl,
        });
        if (result.refreshToken && result.refreshToken !== currentRefreshToken) {
          currentRefreshToken = result.refreshToken;
          await options.onRefreshTokenRotated?.(result.refreshToken);
        }
        const session: AuthSession = {
          idToken: result.idToken,
          uid: result.uid || options.uid || '',
        };
        cached = {
          session,
          expiresAtMs: now() + result.expiresInSeconds * 1000,
        };
        return session;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };
}
