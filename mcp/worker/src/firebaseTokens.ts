/**
 * Firebase refresh-token exchange (securetoken API) and a short per-isolate ID-token cache.
 * Refresh tokens only ever leave this module sealed (see crypto.ts).
 */
import { OAuthError } from '@cloudflare/workers-oauth-provider';

export interface FreshIdToken {
  idToken: string;
  uid: string;
  /** ms epoch */
  expiresAt: number;
  refreshToken: string;
}

/** Firebase errors that mean the refresh token can never work again. */
const DEAD = /TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND|INVALID_GRANT_TYPE|PROJECT_NUMBER_MISMATCH/;

export class FirebaseRefreshError extends Error {
  constructor(
    message: string,
    readonly dead: boolean,
  ) {
    super(message);
    this.name = 'FirebaseRefreshError';
  }
}

export async function refreshIdToken(secureTokenBaseUrl: string, apiKey: string, refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<FreshIdToken> {
  const res = await fetchImpl(`${secureTokenBaseUrl}/token?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as {
    id_token?: string;
    user_id?: string;
    expires_in?: string;
    refresh_token?: string;
    error?: { message?: string };
  };
  if (!res.ok || !body.id_token || !body.user_id) {
    const msg = body.error?.message ?? `HTTP ${res.status}`;
    throw new FirebaseRefreshError(`Firebase token refresh failed: ${msg}`, res.status === 400 && DEAD.test(msg));
  }
  return {
    idToken: body.id_token,
    uid: body.user_id,
    expiresAt: Date.now() + Number(body.expires_in ?? 3600) * 1000,
    refreshToken: body.refresh_token ?? refreshToken,
  };
}

/** Map a refresh failure at the OAuth token endpoint: dead Firebase session => invalid_grant (grant gets revoked). */
export function toOAuthError(e: unknown): OAuthError {
  if (e instanceof FirebaseRefreshError && e.dead)
    return new OAuthError('invalid_grant', { description: 'The Flipwise sign-in expired or was revoked. Connect again.' });
  return new OAuthError('temporarily_unavailable', { description: 'Could not reach Firebase Auth. Try again.', statusCode: 503 });
}

/** Per-isolate cache: sealed-refresh-token hash -> ID token (until 5 min before expiry). */
const cache = new Map<string, FreshIdToken>();
const MAX = 64;
export function cachedIdToken(key: string, now = Date.now()): FreshIdToken | null {
  const hit = cache.get(key);
  if (hit && hit.expiresAt - 5 * 60_000 > now) return hit;
  if (hit) cache.delete(key);
  return null;
}
export function rememberIdToken(key: string, t: FreshIdToken): void {
  if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, t);
}
