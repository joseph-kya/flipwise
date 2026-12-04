/**
 * Browser side of the OAuth flow (the provider's defaultHandler):
 *   GET  /authorize      validate (PKCE S256, redirect allowlist) -> consent page
 *   POST /authorize      approve/deny -> redirect to the app's sign-in page (SIGNIN_URL)
 *   POST /auth/callback  sign-in page posts {state, idToken, refreshToken}; verify, seal, hand off
 *   POST /auth/finish    same-origin, browser-bound (cookie) -> completeAuthorization -> client
 */
import { AuthorizationError } from '@cloudflare/workers-oauth-provider';
import { SCOPE_READ, SCOPE_WRITE } from '../../src/core/index.js';
import { b64url, open, seal } from './crypto.js';
import { isAllowedRedirect, runtimeConfig, type Env, type RuntimeConfig } from './env.js';
import { refreshIdToken } from './firebaseTokens.js';
import { rtAad, type GrantProps } from './grant.js';
import { consentPage, errorPage, handoffPage, page } from './html.js';
import { verifyFirebaseIdToken } from './idToken.js';

const HANDOFF_TTL_MS = 5 * 60_000;
const handoffAad = (state: string) => `handoff:${state}`;

function fail(e: unknown): Response {
  if (e instanceof AuthorizationError) {
    if (e.redirectTo) return new Response(null, { status: 302, headers: { Location: e.redirectTo, 'Cache-Control': 'no-store' } });
    return errorPage(e.description || e.code);
  }
  console.error('auth flow error', e instanceof Error ? e.message : e);
  return errorPage(e instanceof Error ? e.message : 'Unexpected error', 400);
}

async function getAuthorize(request: Request, env: Env, cfg: RuntimeConfig): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const authReq = await oauth.parseAuthRequest(request);
  if (!authReq.codeChallenge || authReq.codeChallengeMethod !== 'S256') return errorPage('PKCE with S256 is required.');
  if (!isAllowedRedirect(authReq.redirectUri, cfg)) return errorPage(`Redirect URI not allowed: ${authReq.redirectUri}`);
  const d = await oauth.describeConsent(authReq);
  const tx = await oauth.beginConsent(authReq);
  return consentPage(
    {
      handle: tx.handle,
      clientName: d.clientName,
      clientDomain: d.clientDomain,
      redirectHost: d.redirectHost,
      redirectIsLoopback: d.redirectIsLoopback,
      writeRequested: authReq.scope.includes(SCOPE_WRITE),
    },
    tx.headers,
  );
}

async function postAuthorize(request: Request, env: Env, cfg: RuntimeConfig): Promise<Response> {
  const form = await request.clone().formData();
  const handle = String(form.get('handle') ?? '');
  const oauth = env.OAUTH_PROVIDER;
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const scope = form.get('write') === '1' ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ];
  const approved = await oauth.approveConsent(request, handle, { scope });
  const up = await oauth.beginUpstream(approved.request, { data: { scope }, headers: approved.headers });
  const target = new URL(cfg.signinUrl);
  target.searchParams.set('state', up.state);
  target.searchParams.set('callback', `${cfg.publicUrl}/auth/callback`);
  up.headers.set('Location', target.toString());
  return new Response(null, { status: 302, headers: up.headers });
}

async function postCallback(request: Request, env: Env, cfg: RuntimeConfig): Promise<Response> {
  const origin = request.headers.get('Origin');
  if (origin !== cfg.signinOrigin) return errorPage('Sign-in came from an unexpected page.', 403);
  const form = await request.formData();
  const state = String(form.get('state') ?? '');
  const idToken = String(form.get('idToken') ?? '');
  const refreshToken = String(form.get('refreshToken') ?? '');
  if (!state || !idToken || !refreshToken || state.length > 200) return errorPage('Incomplete sign-in response.');
  const claims = await verifyFirebaseIdToken(idToken, { projectId: cfg.projectId, emulator: cfg.emulator });
  // Prove the refresh token works and belongs to the same user before storing it.
  const fresh = await refreshIdToken(cfg.secureTokenBaseUrl, cfg.apiKey, refreshToken);
  if (fresh.uid !== claims.sub) return errorPage('Sign-in tokens belong to different users.', 403);
  const rt = await seal(env.TOKEN_ENC_KEY, fresh.refreshToken, rtAad(claims.sub));
  const sealed = await seal(
    env.TOKEN_ENC_KEY,
    JSON.stringify({ uid: claims.sub, email: typeof claims.email === 'string' ? claims.email : undefined, rt, exp: Date.now() + HANDOFF_TTL_MS }),
    handoffAad(state),
  );
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  return handoffPage(`/auth/finish?state=${encodeURIComponent(state)}`, sealed, nonce);
}

async function postFinish(request: Request, env: Env, cfg: RuntimeConfig): Promise<Response> {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(cfg.publicUrl).origin) return errorPage('Unexpected origin.', 403);
  const state = new URL(request.url).searchParams.get('state') ?? '';
  const form = await request.clone().formData();
  let hand: { uid: string; email?: string; rt: string; exp: number };
  try {
    hand = JSON.parse(await open(env.TOKEN_ENC_KEY, String(form.get('h') ?? ''), handoffAad(state)));
  } catch {
    return errorPage('Sign-in hand-off was invalid.', 403);
  }
  if (!(hand.exp > Date.now())) return errorPage('Sign-in took too long. Start again.');
  const up = await env.OAUTH_PROVIDER.finishUpstream<{ scope: string[] }>(request);
  const props: GrantProps = { v: 1, uid: hand.uid, rt: hand.rt };
  const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
    request: up.request,
    userId: hand.uid,
    metadata: { email: hand.email, connectedAt: new Date().toISOString() },
    scope: up.data.scope,
    props,
  });
  up.headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers: up.headers });
}

export const authApp = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      const cfg = runtimeConfig(env);
      if (url.pathname === '/authorize' && request.method === 'GET') return await getAuthorize(request, env, cfg);
      if (url.pathname === '/authorize' && request.method === 'POST') return await postAuthorize(request, env, cfg);
      if (url.pathname === '/auth/callback' && request.method === 'POST') return await postCallback(request, env, cfg);
      if (url.pathname === '/auth/finish' && request.method === 'POST') return await postFinish(request, env, cfg);
      if (url.pathname === '/' && request.method === 'GET')
        return page('Flipwise MCP', `<h1>Flipwise MCP</h1><div class="card"><p>Remote MCP endpoint: <code>${cfg.publicUrl}/mcp</code></p><p><small>Add it as a custom connector in Claude or ChatGPT.</small></p></div>`);
      return new Response('Not found', { status: 404 });
    } catch (e) {
      return fail(e);
    }
  },
};
