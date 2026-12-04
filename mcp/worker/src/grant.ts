/**
 * What the OAuth grant carries (workers-oauth-provider encrypts props with a key wrapped by the
 * token, and we additionally seal tokens with TOKEN_ENC_KEY, so KV never sees a plaintext token).
 */
import { OAuthError, GrantType, type TokenExchangeCallbackOptions, type TokenExchangeCallbackResult } from '@cloudflare/workers-oauth-provider';
import { open, seal, sha256Hex } from './crypto.js';
import type { Env, RuntimeConfig } from './env.js';
import { runtimeConfig } from './env.js';
import { cachedIdToken, FirebaseRefreshError, refreshIdToken, rememberIdToken, toOAuthError } from './firebaseTokens.js';

export interface GrantProps {
  v: 1;
  uid: string;
  /** Sealed Firebase refresh token (aad `rt:<uid>`). */
  rt: string;
}

export interface AccessProps extends GrantProps {
  /** Sealed Firebase ID token (aad `it:<uid>`) and its expiry (ms). */
  it?: string;
  itExp?: number;
}

export const rtAad = (uid: string) => `rt:${uid}`;
const itAad = (uid: string) => `it:${uid}`;

/** Access tokens live a bit shorter than the Firebase ID token they carry (1 h). */
export const ACCESS_TOKEN_TTL = 50 * 60;

export async function tokenExchangeCallback(o: TokenExchangeCallbackOptions<Env>): Promise<TokenExchangeCallbackResult | void> {
  if (o.grantType !== GrantType.AUTHORIZATION_CODE && o.grantType !== GrantType.REFRESH_TOKEN) return;
  const cfg = runtimeConfig(o.env);
  const props = o.props as GrantProps;
  let fresh;
  let rt = '';
  try {
    rt = await open(o.env.TOKEN_ENC_KEY, props.rt, rtAad(props.uid));
    fresh = await refreshIdToken(cfg.secureTokenBaseUrl, cfg.apiKey, rt);
    if (fresh.uid !== props.uid) throw new FirebaseRefreshError('Firebase user changed', true);
  } catch (e) {
    if (e instanceof FirebaseRefreshError) throw toOAuthError(e);
    // Undecryptable props (key rotated / tampered): the grant can never work again.
    throw new OAuthError('invalid_grant', { description: 'Stored sign-in could not be read. Connect again.' });
  }
  const newProps: GrantProps = fresh.refreshToken === rt
    ? props
    : { ...props, rt: await seal(o.env.TOKEN_ENC_KEY, fresh.refreshToken, rtAad(props.uid)) };
  const accessTokenProps: AccessProps = { ...newProps, it: await seal(o.env.TOKEN_ENC_KEY, fresh.idToken, itAad(props.uid)), itExp: fresh.expiresAt };
  rememberIdToken(await sha256Hex(newProps.rt), fresh);
  return { accessTokenProps, ...(newProps !== props ? { newProps } : {}), accessTokenTTL: ACCESS_TOKEN_TTL };
}

/** ID token for an API call: from the access token props, else the isolate cache, else a refresh. */
export async function idTokenFor(props: AccessProps, cfg: RuntimeConfig, env: Env): Promise<{ idToken: string; uid: string }> {
  const now = Date.now();
  if (props.it && (props.itExp ?? 0) - 2 * 60_000 > now) {
    return { idToken: await open(env.TOKEN_ENC_KEY, props.it, itAad(props.uid)), uid: props.uid };
  }
  const key = await sha256Hex(props.rt);
  const hit = cachedIdToken(key, now);
  if (hit) return { idToken: hit.idToken, uid: hit.uid };
  const fresh = await refreshIdToken(cfg.secureTokenBaseUrl, cfg.apiKey, await open(env.TOKEN_ENC_KEY, props.rt, rtAad(props.uid)));
  if (fresh.uid !== props.uid) throw new Error('Firebase user changed; reconnect Flipwise.');
  rememberIdToken(key, fresh);
  return { idToken: fresh.idToken, uid: fresh.uid };
}
