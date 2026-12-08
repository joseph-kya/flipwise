/**
 * Local end-to-end test of the remote MCP Worker. Run: npm run e2e:worker (from mcp/).
 * Expects the Firebase auth+firestore emulators (emulators:exec does that) and starts
 * `wrangler dev --env local` itself (local KV, no Cloudflare account), then:
 * DCR -> authorize (PKCE S256) -> consent (read / read+write) -> scripted sign-in hand-off with an
 * emulator user -> token -> MCP StreamableHTTP client (list tools, list_subjects, search, add_cards),
 * plus negative checks (redirect allowlist, PKCE, origin, read-only write call, revocation).
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.E2E_WORKER_PORT ?? 8787);
const BASE = `http://127.0.0.1:${PORT}`;
const SIGNIN_ORIGIN = 'http://127.0.0.1:5173';
const AUTH_EMU = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'}`;
const REDIRECT = 'http://127.0.0.1:53682/callback';
const b64url = (b) => Buffer.from(b).toString('base64url');

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${extra}`);
  }
}

// --- wrangler dev ---------------------------------------------------------------------------
function startWorker() {
  const key = randomBytes(32).toString('base64');
  const child = spawn(
    'npx',
    ['wrangler', 'dev', '--env', 'local', '--port', String(PORT), '--ip', '127.0.0.1', '--var', `TOKEN_ENC_KEY:${key}`, '--var', 'FIREBASE_API_KEY:demo-key', '--persist-to', resolve(here, '../.wrangler/e2e-state')],
    { cwd: resolve(here, '..'), env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  return { child, log: () => log };
}

async function waitReady(w) {
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    try {
      if ((await fetch(`${BASE}/`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`wrangler dev did not start:\n${w.log()}`);
}

// --- tiny cookie jar --------------------------------------------------------------------------
const jar = new Map();
function keep(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair, ...attrs] = c.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (/max-age=0/i.test(attrs.join(';')) || !value) jar.delete(name);
    else jar.set(name, value);
  }
  return res;
}
const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
const form = (o) => new URLSearchParams(o).toString();
const FORM = 'application/x-www-form-urlencoded';

async function req(path, init = {}) {
  const url = path.startsWith('http') ? path : `${BASE}${path}`;
  const headers = new Headers(init.headers ?? {});
  if (jar.size && url.startsWith(BASE)) headers.set('Cookie', cookie());
  return keep(await fetch(url, { redirect: 'manual', ...init, headers }));
}

// --- Firebase emulator user ---------------------------------------------------------------
async function emulatorUser(email) {
  const res = await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret-pass-123', returnSecureToken: true }),
  });
  const body = await res.json();
  if (!body.idToken) throw new Error(`emulator signUp failed: ${JSON.stringify(body)}`);
  return { idToken: body.idToken, refreshToken: body.refreshToken, uid: body.localId };
}

// --- OAuth client ------------------------------------------------------------------------
async function register(redirectUris = [REDIRECT]) {
  const res = await req('/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'E2E Client', redirect_uris: redirectUris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function pkce() {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

function authorizeUrl(clientId, challenge, { scope = 'flipwise:read', method = 'S256', redirect = REDIRECT, state = 'st-123' } = {}) {
  const u = new URL(`${BASE}/authorize`);
  u.search = form({ response_type: 'code', client_id: clientId, redirect_uri: redirect, scope, state, resource: `${BASE}/mcp`, ...(challenge ? { code_challenge: challenge, code_challenge_method: method } : {}) });
  return u.toString();
}

/** Browser part: consent -> sign-in page -> callback -> finish. Returns the client redirect URL. */
async function browserFlow(clientId, challenge, user, { write, scope, signinOrigin = SIGNIN_ORIGIN } = {}) {
  const consent = await req(authorizeUrl(clientId, challenge, { scope }));
  const html = await consent.text();
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
  if (consent.status !== 200 || !handle) throw new Error(`consent page failed (${consent.status}): ${html.slice(0, 300)}`);
  const writeChecked = /name="write" value="1" checked/.test(html);
  const approve = await req('/authorize', { method: 'POST', headers: { 'Content-Type': FORM, Origin: BASE }, body: form({ handle, decision: 'approve', ...(write ? { write: '1' } : {}) }) });
  const signin = new URL(approve.headers.get('location') ?? '');
  const state = signin.searchParams.get('state');
  const callback = signin.searchParams.get('callback');
  if (approve.status !== 302 || !state || callback !== `${BASE}/auth/callback`) throw new Error(`approve failed (${approve.status})`);
  // What public/mcp-auth.html does after Google sign-in: form-POST the Firebase tokens to the Worker.
  const cb = await req(callback, { method: 'POST', headers: { 'Content-Type': FORM, Origin: signinOrigin }, body: form({ state, idToken: user.idToken, refreshToken: user.refreshToken }) });
  const cbHtml = await cb.text();
  if (cb.status !== 200) return { callbackStatus: cb.status, writeChecked };
  const action = /<form id="f" method="post" action="([^"]+)"/.exec(cbHtml)?.[1]?.replace(/&amp;/g, '&');
  const h = /name="h" value="([^"]+)"/.exec(cbHtml)?.[1];
  const fin = await req(action, { method: 'POST', headers: { 'Content-Type': FORM, Origin: BASE }, body: form({ h }) });
  return { redirect: fin.headers.get('location'), finishStatus: fin.status, writeChecked, cbHtml };
}

async function token(params) {
  const res = await req('/token', { method: 'POST', headers: { 'Content-Type': FORM }, body: form(params) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function connect(user, { write, scope }) {
  const { body: client } = await register();
  const { verifier, challenge } = pkce();
  const flow = await browserFlow(client.client_id, challenge, user, { write, scope });
  const code = new URL(flow.redirect).searchParams.get('code');
  const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: `${BASE}/mcp` });
  if (t.status !== 200) throw new Error(`token exchange failed: ${JSON.stringify(t.body)}`);
  return { ...t.body, clientId: client.client_id, flow };
}

async function mcpClient(accessToken) {
  const client = new Client({ name: 'flipwise-e2e', version: '0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } });
  await client.connect(transport);
  return client;
}

const parse = (r) => {
  const text = r.content?.[0]?.text ?? 'null';
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
};
const rejected = async (res) => res.status === 400 ? !/name="handle"/.test(await res.text()) : res.status === 302 && /[?&]error=/.test(res.headers.get('location') ?? '');

// --- run -----------------------------------------------------------------------------------
async function main() {
  const w = startWorker();
  const stop = () => {
    try {
      process.kill(-w.child.pid, 'SIGTERM');
    } catch {}
  };
  process.on('exit', stop);
  try {
    await waitReady(w);
    console.log('worker ready at', BASE);

    console.log('metadata');
    const as = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
    check('RFC 8414: S256 only', JSON.stringify(as.code_challenge_methods_supported) === '["S256"]');
    check('RFC 8414: DCR endpoint', as.registration_endpoint === `${BASE}/register`);
    check('RFC 8414: CIMD advertised', as.client_id_metadata_document_supported === true);
    check('RFC 8414: scopes', as.scopes_supported?.includes('flipwise:write'));
    const pr = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`)).json();
    check('RFC 9728: resource = /mcp', pr.resource === `${BASE}/mcp` && pr.authorization_servers?.[0] === BASE);
    const unauth = await fetch(`${BASE}/mcp`, { method: 'POST' });
    check('401 + WWW-Authenticate resource_metadata', unauth.status === 401 && /resource_metadata=/.test(unauth.headers.get('www-authenticate') ?? ''));

    console.log('registration allowlist');
    check('DCR accepts Claude callbacks', (await register(['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'])).status === 201);
    check('DCR accepts ChatGPT callback', (await register(['https://chatgpt.com/connector_platform_oauth_redirect'])).status === 201);
    const evil = await register(['https://evil.example/cb']);
    check('DCR rejects other redirect URIs', evil.status === 400, JSON.stringify(evil.body));

    const user = await emulatorUser(`e2e-${Date.now()}@example.com`);

    console.log('authorize negatives');
    const { body: c0 } = await register();
    const noPkce = await req(authorizeUrl(c0.client_id, null));
    check('authorize without PKCE is rejected', await rejected(noPkce), String(noPkce.status));
    const plain = await req(authorizeUrl(c0.client_id, 'x'.repeat(43), { method: 'plain' }));
    check('authorize with plain PKCE is rejected', await rejected(plain), String(plain.status));
    const badRedirect = await req(authorizeUrl(c0.client_id, pkce().challenge, { redirect: 'http://127.0.0.1:9/other' }));
    check('authorize with unregistered redirect is rejected', badRedirect.status === 400);
    const wrongOrigin = await browserFlow(c0.client_id, pkce().challenge, user, { signinOrigin: 'https://evil.example' });
    check('callback from another origin is rejected', wrongOrigin.callbackStatus === 403);
    const forged = await browserFlow(c0.client_id, pkce().challenge, { ...user, idToken: user.idToken.replace(/\.[^.]*\./, `.${b64url(JSON.stringify({ sub: 'x', aud: 'demo-flipwise', iss: 'https://securetoken.google.com/other', exp: 9e9, iat: 1 }))}.`) });
    check('callback with a bad ID token is rejected', forged.callbackStatus >= 400);

    console.log('bad PKCE verifier');
    {
      const { body: client } = await register();
      const { challenge } = pkce();
      const flow = await browserFlow(client.client_id, challenge, user, {});
      const code = new URL(flow.redirect).searchParams.get('code');
      const bad = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: pkce().verifier });
      check('token with wrong code_verifier -> invalid_grant', bad.status === 400 && bad.body.error === 'invalid_grant', JSON.stringify(bad.body));
      const flow2 = await browserFlow(client.client_id, challenge, user, {});
      const code2 = new URL(flow2.redirect).searchParams.get('code');
      const badRedir = await token({ grant_type: 'authorization_code', code: code2, redirect_uri: 'http://127.0.0.1:9/other', client_id: client.client_id, code_verifier: 'x'.repeat(43) });
      check('token with wrong redirect_uri is rejected', badRedir.status === 400, JSON.stringify(badRedir.body));
    }

    console.log('write grant');
    const wg = await connect(user, { write: true, scope: 'flipwise:read flipwise:write' });
    check('consent pre-ticks write when requested', wg.flow.writeChecked);
    check('write grant scope', wg.scope?.split(' ').sort().join(' ') === 'flipwise:read flipwise:write', wg.scope);
    const mw = await mcpClient(wg.access_token);
    const wTools = (await mw.listTools()).tools.map((t) => t.name);
    check('write grant lists 22 tools', wTools.length === 22 && wTools.includes('add_cards') && wTools.includes('set_lecture_read'), String(wTools.length));
    const cards = [{ front: 'What is the powerhouse of the cell?', back: 'The mitochondrion' }, { front: 'Unit of force?', back: 'Newton' }];
    const dry = parse(await mw.callTool({ name: 'add_cards', arguments: { subjectName: 'E2E Biology', deckTitle: 'Lecture 1', cards } }));
    check('add_cards dry_run writes nothing', dry?.dryRun === true && dry.commits === 0 && dry.added === 2, JSON.stringify(dry));
    const real = await mw.callTool({ name: 'add_cards', arguments: { subjectName: 'E2E Biology', deckTitle: 'Lecture 1', cards, dry_run: false } });
    const realBody = parse(real);
    check('add_cards real commits', !real.isError && realBody?.dryRun === false && realBody.commits >= 1 && realBody.upserts === 4, JSON.stringify(real.content).slice(0, 300));
    const again = parse(await mw.callTool({ name: 'add_cards', arguments: { subjectName: 'E2E Biology', deckTitle: 'Lecture 1', cards, dry_run: false } }));
    check('add_cards repeat is deduped (fresh read after commit)', again?.added === 0 && again.skipped?.length === 2 && again.writes === 0, JSON.stringify(again).slice(0, 300));
    await mw.close();

    console.log('read-only grant');
    const rg = await connect(user, { write: false, scope: 'flipwise:read' });
    check('read grant scope', rg.scope === 'flipwise:read', rg.scope);
    const mr = await mcpClient(rg.access_token);
    const rTools = (await mr.listTools()).tools.map((t) => t.name);
    check('read grant lists 6 read tools only', rTools.length === 6 && rTools.includes('onboarding_guide') && !rTools.includes('add_cards'), rTools.join(','));
    const subjects = parse(await mr.callTool({ name: 'list_subjects', arguments: {} }));
    check('list_subjects sees the written subject', JSON.stringify(subjects).includes('E2E Biology'), JSON.stringify(subjects).slice(0, 200));
    const found = parse(await mr.callTool({ name: 'search', arguments: { query: 'mitochondrion' } }));
    check('search finds the new card', JSON.stringify(found).includes('powerhouse'), JSON.stringify(found).slice(0, 200));
    let denied = null;
    try {
      await mr.callTool({ name: 'add_cards', arguments: { subjectName: 'X', deckTitle: 'Y', cards, dry_run: false } });
    } catch (e) {
      denied = e;
    }
    check('read grant cannot call add_cards (403 insufficient_scope)', denied && /403|insufficient_scope|scope/i.test(String(denied?.message ?? denied)), String(denied?.message));
    const raw = await fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${rg.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'delete_cards', arguments: { cardIds: ['x'] } } }),
    });
    check('raw write call -> HTTP 403 insufficient_scope', raw.status === 403 && /insufficient_scope/.test(raw.headers.get('www-authenticate') ?? ''), raw.headers.get('www-authenticate'));
    await mr.close();

    console.log('refresh + revocation');
    const ref = await token({ grant_type: 'refresh_token', refresh_token: rg.refresh_token, client_id: rg.clientId });
    check('refresh_token grant works (Firebase refresh via emulator)', ref.status === 200 && !!ref.body.access_token, JSON.stringify(ref.body));
    const mr2 = await mcpClient(ref.body.access_token);
    check('refreshed token can call tools', JSON.stringify(parse(await mr2.callTool({ name: 'list_subjects', arguments: {} }))).includes('E2E Biology'));
    await mr2.close();
    const rev = await req('/token', { method: 'POST', headers: { 'Content-Type': FORM }, body: form({ token: ref.body.refresh_token, token_type_hint: 'refresh_token', client_id: rg.clientId }) });
    check('revocation endpoint answers 200', rev.status === 200);
    const after = await token({ grant_type: 'refresh_token', refresh_token: ref.body.refresh_token, client_id: rg.clientId });
    check('revoked grant cannot refresh', after.status === 400, JSON.stringify(after.body));
    const afterMcp = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${ref.body.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{}' });
    check('revoked grant access token is rejected', afterMcp.status === 401);
  } finally {
    stop();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
