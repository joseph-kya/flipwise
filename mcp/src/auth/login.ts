/**
 * Interactive CLI login for flipwise-mcp.
 * Supports:
 *   1. Loopback browser Google Sign-In (`http://127.0.0.1:<port>/callback`) via Firebase JS SDK.
 *   2. Email/password REST sign-in (`accounts:signInWithPassword`, or `accounts:signUp` in emulator).
 * Stores only the user's Firebase refresh token in ~/.flipwise-mcp/credentials.json (0600).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { loadFirebaseConfig, type FirebaseRuntimeConfig } from './config.js';
import { defaultCredentialsPath, saveCredentials } from './credentials.js';
import { signInWithPassword, signUpWithPassword } from './tokenRefresh.js';

export interface LoginOptions {
  method?: 'browser' | 'password';
  email?: string;
  password?: string;
  signup?: boolean;
  noBrowser?: boolean;
  timeoutMs?: number;
  credentialsPath?: string;
}

function openExternalUrl(url: string): void {
  try {
    if (process.platform === 'darwin') {
      const child = spawn('open', [url], { stdio: 'ignore', detached: true });
      child.unref();
    } else if (process.platform === 'win32') {
      const child = spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
      child.unref();
    }
  } catch {
    // Non-fatal: the URL is always printed for manual opening.
  }
}

function renderLoginHtml(config: FirebaseRuntimeConfig, state: string): string {
  const safeConfig = JSON.stringify({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
  });
  const emulatorHost = config.emulator && config.authEmulatorHost
    ? JSON.stringify(`http://${config.authEmulatorHost}`)
    : 'null';
  const safeState = JSON.stringify(state);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Flipwise MCP — Sign In</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f1115; color: #f1f5f9; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { background: #181c24; border: 1px solid #2b3240; border-radius: 14px; padding: 28px; max-width: 420px; width: calc(100% - 32px); box-shadow: 0 12px 32px rgba(0,0,0,.35); }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p { color: #9aa4b2; font-size: 0.92rem; line-height: 1.5; margin: 0 0 18px; }
    button { width: 100%; padding: 12px 16px; border-radius: 10px; border: 0; background: #3b82f6; color: #fff; font-weight: 600; font-size: 0.96rem; cursor: pointer; }
    button:disabled { opacity: 0.6; cursor: wait; }
    .status { margin-top: 14px; font-size: 0.88rem; color: #cbd5e1; white-space: pre-wrap; }
    .error { color: #f87171; }
    .ok { color: #4ade80; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Sign in to Flipwise MCP</h1>
    <p>Grants this local read-only MCP server access to your own synced Flipwise flashcards via your Firebase account. No admin or service-account keys are used.</p>
    <button id="btn">Continue with Google</button>
    <div id="status" class="status"></div>
  </div>
  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
    import {
      getAuth,
      GoogleAuthProvider,
      signInWithPopup,
      signInWithRedirect,
      getRedirectResult,
      connectAuthEmulator,
    } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';

    const config = ${safeConfig};
    const emulatorUrl = ${emulatorHost};
    const state = ${safeState};

    const app = initializeApp(config);
    const auth = getAuth(app);
    if (emulatorUrl) connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });

    const btn = document.getElementById('btn');
    const status = document.getElementById('status');

    function setStatus(msg, cls = '') {
      status.className = 'status ' + cls;
      status.textContent = msg;
    }

    async function finish(user) {
      if (!user || !user.refreshToken) {
        setStatus('Sign-in succeeded, but no refresh token was returned.', 'error');
        return;
      }
      setStatus('Saving credentials to local CLI…');
      const res = await fetch('/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state,
          uid: user.uid,
          email: user.email || '',
          refreshToken: user.refreshToken,
        }),
      });
      if (!res.ok) {
        setStatus('Local callback failed: ' + (await res.text()), 'error');
        return;
      }
      btn.disabled = true;
      setStatus('Signed in as ' + (user.email || user.uid) + '. You can close this tab and return to your terminal.', 'ok');
    }

    getRedirectResult(auth).then((res) => {
      if (res && res.user) finish(res.user);
    }).catch((err) => {
      setStatus('Redirect sign-in failed: ' + (err?.message || err), 'error');
    });

    btn.addEventListener('click', async () => {
      btn.disabled = true;
      setStatus('Opening Google sign-in…');
      const provider = new GoogleAuthProvider();
      try {
        const cred = await signInWithPopup(auth, provider);
        await finish(cred.user);
      } catch (err) {
        if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
          setStatus('Popup blocked — falling back to redirect…');
          await signInWithRedirect(auth, provider);
          return;
        }
        btn.disabled = false;
        setStatus('Sign-in error: ' + (err?.message || err), 'error');
      }
    });
  </script>
</body>
</html>`;
}

function readJsonBody(req: IncomingMessage, maxBytes = 16_384): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Callback payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new Error('Invalid JSON payload'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function runBrowserLoopbackLogin(
  config: FirebaseRuntimeConfig,
  options: LoginOptions,
): Promise<{ uid: string; email?: string; refreshToken: string }> {
  const state = randomBytes(24).toString('hex');
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;

  return new Promise((resolve, reject) => {
    let settled = false;

    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/login')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(renderLoginHtml(config, state));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/callback') {
        try {
          const body = await readJsonBody(req);
          if (body.state !== state) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('State mismatch');
            return;
          }
          const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
          const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
          const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : undefined;
          if (!uid || !refreshToken) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Missing uid or refreshToken');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true }));
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            server.close();
            resolve({ uid, email, refreshToken });
          }
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(err instanceof Error ? err.message : 'Bad request');
        }
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close();
        reject(new Error(`Login timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }
    }, timeoutMs);

    server.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        settled = true;
        clearTimeout(timer);
        server.close();
        reject(new Error('Failed to bind loopback port'));
        return;
      }
      const loginUrl = `http://127.0.0.1:${addr.port}/`;
      console.error(`Flipwise MCP loopback sign-in listening at: ${loginUrl}`);
      console.error('Complete sign-in in your browser (press Ctrl+C to cancel).');
      if (!options.noBrowser) {
        openExternalUrl(loginUrl);
      }
    });
  });
}

async function runPasswordLogin(
  config: FirebaseRuntimeConfig,
  options: LoginOptions,
): Promise<{ uid: string; email: string; refreshToken: string }> {
  let email = options.email?.trim() ?? '';
  let password = options.password ?? '';

  if (!email || !password) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      if (!email) email = (await rl.question('Firebase email: ')).trim();
      if (!password) password = await rl.question('Firebase password: ');
    } finally {
      rl.close();
    }
  }

  if (!email || !password) {
    throw new Error('Email and password are required for password sign-in.');
  }

  if (options.signup) {
    if (!config.emulator) {
      throw new Error('--signup is only supported when FLIPWISE_FIREBASE_EMULATOR=1.');
    }
    const created = await signUpWithPassword({
      apiKey: config.apiKey,
      email,
      password,
      identityToolkitBaseUrl: config.identityToolkitBaseUrl,
    });
    return { uid: created.uid, email: created.email, refreshToken: created.refreshToken };
  }

  const signedIn = await signInWithPassword({
    apiKey: config.apiKey,
    email,
    password,
    identityToolkitBaseUrl: config.identityToolkitBaseUrl,
  });
  return { uid: signedIn.uid, email: signedIn.email, refreshToken: signedIn.refreshToken };
}

export async function runLogin(options: LoginOptions = {}): Promise<void> {
  const config = loadFirebaseConfig();
  const method =
    options.method ??
    (options.email || options.password || options.signup ? 'password' : 'browser');

  const result =
    method === 'password'
      ? await runPasswordLogin(config, options)
      : await runBrowserLoopbackLogin(config, options);

  const targetPath = options.credentialsPath ?? defaultCredentialsPath();
  saveCredentials(
    {
      projectId: config.projectId,
      uid: result.uid,
      email: result.email,
      refreshToken: result.refreshToken,
      emulator: config.emulator,
    },
    targetPath,
  );

  console.error(
    `Signed in as ${result.email ?? result.uid} (project: ${config.projectId}${config.emulator ? ', emulator' : ''}).`,
  );
  console.error(`Saved credentials (mode 0600) to ${targetPath}`);
}
