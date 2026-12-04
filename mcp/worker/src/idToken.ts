/**
 * Firebase ID token verification with Web Crypto (no Admin SDK), per
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 * RS256 against Google's securetoken JWKS; aud = project id; iss = securetoken.google.com/<project>.
 * Emulator tokens are unsigned (alg "none") and are accepted ONLY when `emulator` is true.
 */
import { fromB64 } from './crypto.js';

export const SECURETOKEN_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export interface FirebaseIdClaims {
  sub: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
  auth_time?: number;
  email?: string;
  [k: string]: unknown;
}

export class IdTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdTokenError';
  }
}

export interface Jwk extends JsonWebKey {
  kid?: string;
}

export type JwksFetcher = () => Promise<{ keys: Jwk[]; maxAgeSec: number }>;

export const fetchGoogleJwks: JwksFetcher = async () => {
  const res = await fetch(SECURETOKEN_JWKS_URL);
  if (!res.ok) throw new IdTokenError(`JWKS fetch failed (${res.status})`);
  const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '');
  return { keys: ((await res.json()) as { keys: Jwk[] }).keys, maxAgeSec: m ? Number(m[1]) : 3600 };
};

/** Per-isolate JWKS cache (respects Cache-Control max-age). */
let jwksCache: { at: number; ttl: number; keys: Map<string, Promise<CryptoKey>> } | null = null;
export const resetJwksCache = () => {
  jwksCache = null;
};

async function keyFor(kid: string, fetcher: JwksFetcher, nowMs: number): Promise<CryptoKey> {
  if (!jwksCache || nowMs - jwksCache.at > jwksCache.ttl * 1000 || !jwksCache.keys.has(kid)) {
    const { keys, maxAgeSec } = await fetcher();
    jwksCache = {
      at: nowMs,
      ttl: maxAgeSec,
      keys: new Map(
        keys
          .filter((k) => k.kid)
          .map((k) => [k.kid!, crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])]),
      ),
    };
  }
  const k = jwksCache.keys.get(kid);
  if (!k) throw new IdTokenError('ID token signed with an unknown key');
  return k;
}

const json = (part: string) => JSON.parse(new TextDecoder().decode(fromB64(part))) as Record<string, unknown>;

export interface VerifyOptions {
  projectId: string;
  emulator: boolean;
  nowMs?: number;
  jwks?: JwksFetcher;
  /** Allowed clock skew in seconds. */
  skewSec?: number;
}

export async function verifyFirebaseIdToken(token: string, opts: VerifyOptions): Promise<FirebaseIdClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new IdTokenError('Malformed ID token');
  let header: Record<string, unknown>;
  let claims: FirebaseIdClaims;
  try {
    header = json(parts[0]);
    claims = json(parts[1]) as FirebaseIdClaims;
  } catch {
    throw new IdTokenError('Malformed ID token');
  }
  const nowMs = opts.nowMs ?? Date.now();
  if (header.alg === 'none') {
    if (!opts.emulator) throw new IdTokenError('Unsigned ID token rejected');
  } else {
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new IdTokenError('ID token must be RS256 with a kid');
    const key = await keyFor(header.kid, opts.jwks ?? fetchGoogleJwks, nowMs);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) throw new IdTokenError('Bad ID token signature');
  }
  const now = Math.floor(nowMs / 1000);
  const skew = opts.skewSec ?? 60;
  if (claims.aud !== opts.projectId) throw new IdTokenError('ID token audience mismatch');
  if (claims.iss !== `https://securetoken.google.com/${opts.projectId}`) throw new IdTokenError('ID token issuer mismatch');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128) throw new IdTokenError('ID token has no subject');
  if (typeof claims.exp !== 'number' || claims.exp + skew <= now) throw new IdTokenError('ID token expired');
  if (typeof claims.iat !== 'number' || claims.iat - skew > now) throw new IdTokenError('ID token issued in the future');
  if (claims.auth_time !== undefined && (typeof claims.auth_time !== 'number' || claims.auth_time - skew > now)) throw new IdTokenError('ID token auth_time in the future');
  return claims;
}
