/** Worker bindings, vars and secrets (see wrangler.jsonc and DEPLOY.md). */
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  /** KV namespace used by workers-oauth-provider (clients, grants, tokens, consent transactions). */
  OAUTH_KV: KVNamespace;
  LIBRARY_CACHE: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  /** Public origin of this Worker, e.g. https://flipwise-mcp.<you>.workers.dev (no trailing slash). */
  PUBLIC_URL: string;
  FIREBASE_PROJECT_ID: string;
  /** Firebase Web API key (secret put; public in the web app, but kept out of the repo). */
  FIREBASE_API_KEY: string;
  /** The sign-in page in the app, e.g. https://joseph-kya.github.io/flipwise/mcp-auth.html */
  SIGNIN_URL: string;
  /** Base64 32-byte AES-GCM key (secret) for refresh/ID tokens at rest. */
  TOKEN_ENC_KEY: string;
  /** "1" = local Firebase emulator: accept its unsigned ID tokens. Never set in production. */
  EMULATOR?: string;
  FIREBASE_AUTH_EMULATOR_HOST?: string;
  FIRESTORE_EMULATOR_HOST?: string;
  /** "1" = also allow loopback redirect URIs (tests, Claude Code / Codex CLI). */
  ALLOW_LOOPBACK_REDIRECTS?: string;
  /** Extra exact redirect URIs, comma separated. */
  EXTRA_REDIRECT_URIS?: string;
}

const on = (v: string | undefined) => /^(1|true|yes)$/i.test((v ?? '').trim());

export interface RuntimeConfig {
  publicUrl: string;
  projectId: string;
  apiKey: string;
  emulator: boolean;
  signinUrl: string;
  signinOrigin: string;
  firestoreBaseUrl: string;
  secureTokenBaseUrl: string;
  allowLoopback: boolean;
  extraRedirects: string[];
}

export function runtimeConfig(env: Env): RuntimeConfig {
  const emulator = on(env.EMULATOR);
  const need = (k: keyof Env) => {
    const v = String(env[k] ?? '').trim();
    if (!v) throw new Error(`Missing Worker setting ${String(k)} (see DEPLOY.md)`);
    return v;
  };
  const publicUrl = need('PUBLIC_URL').replace(/\/+$/, '');
  const signinUrl = need('SIGNIN_URL');
  const authHost = (env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099').replace(/^https?:\/\//, '');
  const fsHost = (env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').replace(/^https?:\/\//, '');
  return {
    publicUrl,
    projectId: need('FIREBASE_PROJECT_ID'),
    apiKey: emulator ? env.FIREBASE_API_KEY || 'demo-key' : need('FIREBASE_API_KEY'),
    emulator,
    signinUrl,
    signinOrigin: new URL(signinUrl).origin,
    firestoreBaseUrl: emulator ? `http://${fsHost}/v1` : 'https://firestore.googleapis.com/v1',
    secureTokenBaseUrl: emulator ? `http://${authHost}/securetoken.googleapis.com/v1` : 'https://securetoken.googleapis.com/v1',
    allowLoopback: on(env.ALLOW_LOOPBACK_REDIRECTS),
    extraRedirects: (env.EXTRA_REDIRECT_URIS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

/** Redirect URIs of the hosts we support (docs/mcp-design.md §4 host matrix). */
export const HOST_REDIRECT_URIS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'https://chatgpt.com/connector_platform_oauth_redirect',
] as const;

export function isAllowedRedirect(uri: string, cfg: Pick<RuntimeConfig, 'allowLoopback' | 'extraRedirects'>): boolean {
  if ((HOST_REDIRECT_URIS as readonly string[]).includes(uri) || cfg.extraRedirects.includes(uri)) return true;
  if (!cfg.allowLoopback) return false;
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.username && !u.password && !u.hash;
  } catch {
    return false;
  }
}
