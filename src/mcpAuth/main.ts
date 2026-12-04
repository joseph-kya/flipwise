/**
 * MCP sign-in page (mcp-auth.html). Reached from the Flipwise MCP Worker after the user approves
 * access in Claude/ChatGPT: signs in with Google via Firebase Auth (or the emulator), then
 * form-POSTs { state, idToken, refreshToken } to the Worker's /auth/callback. Uses its own Firebase
 * app instance with session-only persistence, so it never touches the app's signed-in session.
 */
import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  connectAuthEmulator,
  getRedirectResult,
  initializeAuth,
  signInWithPopup,
  signInWithRedirect,
  type User,
} from 'firebase/auth';
import { firebaseSetup } from '../sync/config';
import { allowedWorkerOrigins, parseHandoff, type HandoffParams } from './handoff';

const KEY = 'flipwise.mcpAuth.handoff';
const $ = (id: string) => document.getElementById(id)!;

function show(msg: string, busy = false) {
  $('msg').textContent = msg;
  ($('go') as HTMLButtonElement).disabled = busy;
}

function post(p: HandoffParams, idToken: string, refreshToken: string) {
  sessionStorage.removeItem(KEY);
  const f = document.createElement('form');
  f.method = 'POST';
  f.action = p.callback;
  for (const [k, v] of Object.entries({ state: p.state, idToken, refreshToken })) {
    const i = document.createElement('input');
    i.type = 'hidden';
    i.name = k;
    i.value = v;
    f.appendChild(i);
  }
  document.body.appendChild(f);
  f.submit();
}

async function finish(p: HandoffParams, user: User) {
  show('Signed in. Returning to your AI app…', true);
  post(p, await user.getIdToken(true), user.refreshToken);
}

async function main() {
  const setup = firebaseSetup();
  if (!setup) return show('Flipwise accounts are not configured on this site.', true);
  const env = import.meta.env as Record<string, string | undefined>;
  const allowed = allowedWorkerOrigins(env.VITE_MCP_WORKER_ORIGIN, location.hostname, setup.emulator);
  const fromUrl = parseHandoff(location.search, allowed);
  const saved = sessionStorage.getItem(KEY);
  const parsed = 'error' in fromUrl && saved ? parseHandoff(saved, allowed) : fromUrl;
  if ('error' in parsed) return show(parsed.error, true);
  // Strip tokens-to-be from the URL bar; keep the params for a redirect round trip.
  sessionStorage.setItem(KEY, `?${new URLSearchParams({ state: parsed.state, callback: parsed.callback })}`);
  history.replaceState(null, '', location.pathname);
  $('dest').textContent = new URL(parsed.callback).host;

  const app = initializeApp(setup.config, 'flipwise-mcp-auth');
  const auth = initializeAuth(app, { persistence: browserSessionPersistence, popupRedirectResolver: browserPopupRedirectResolver });
  if (setup.emulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });

  const back = await getRedirectResult(auth).catch(() => null);
  if (back?.user) return finish(parsed, back.user);

  show('');
  $('go').addEventListener('click', async () => {
    show('Opening Google sign-in…', true);
    const provider = new GoogleAuthProvider();
    try {
      await finish(parsed, (await signInWithPopup(auth, provider)).user);
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') return signInWithRedirect(auth, provider);
      show(code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' ? 'Sign-in was cancelled.' : 'Sign-in failed. Please try again.');
    }
  });
}

main().catch(() => show('Something went wrong. Start again from your AI app.', true));
