/**
 * Pure helpers for the MCP sign-in page (mcp-auth.html): decide where Firebase tokens may be sent.
 * Tokens only ever go to the configured Worker origin's /auth/callback (or a loopback Worker when
 * the page itself runs on loopback or against the emulator), never to an arbitrary `callback`.
 */
export interface HandoffParams {
  state: string;
  callback: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function allowedWorkerOrigins(configured: string | undefined, pageHost: string, emulator: boolean): string[] {
  const out = (configured ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s));
  if (emulator || LOOPBACK.has(pageHost)) out.push('http://127.0.0.1:8787', 'http://localhost:8787');
  return out;
}

/** Returns the validated params, or an error message to show. */
export function parseHandoff(search: string, allowedOrigins: readonly string[]): HandoffParams | { error: string } {
  const q = new URLSearchParams(search);
  const state = q.get('state') ?? '';
  const callback = q.get('callback') ?? '';
  if (!state || state.length > 200 || !/^[A-Za-z0-9_-]+$/.test(state)) return { error: 'This sign-in link is incomplete. Start again from your AI app.' };
  let url: URL;
  try {
    url = new URL(callback);
  } catch {
    return { error: 'This sign-in link is invalid.' };
  }
  if (!allowedOrigins.includes(url.origin) || url.pathname !== '/auth/callback' || url.search || url.hash)
    return { error: 'This sign-in link points to an unknown server, so Flipwise won’t send your sign-in there.' };
  return { state, callback: url.toString() };
}
