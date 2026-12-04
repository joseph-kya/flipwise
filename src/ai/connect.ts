import { setKey } from './storage';
export interface AiModel {
  id: string;
  name: string;
  structured: boolean;
}
export async function geminiModels(key: string): Promise<AiModel[]> {
  const models: AiModel[] = [];
  let page = '';
  do {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models${page ? `?pageToken=${encodeURIComponent(page)}` : ''}`,
      { headers: { 'x-goog-api-key': key } },
    );
    if (!response.ok) {
      let detail = '';
      try {
        detail = JSON.stringify(await response.json()).toLowerCase();
      } catch {}
      if (
        response.status === 403 &&
        /permission|project|workspace|school/.test(detail)
      )
        throw new Error(
          'Your school or Workspace account may be blocked. Try a personal account or verify your project in AI Studio.',
        );
      if ([400, 401, 403].includes(response.status))
        throw new Error(
          'That key did not work. Copy the whole key from AI Studio and try again.',
        );
      if (response.status === 429)
        throw new Error('Google is limiting requests. Please try again later.');
      throw new Error(
        'Could not reach Google. Check your connection and try again.',
      );
    }
    const data = await response.json();
    for (const m of data.models ?? [])
      if (m.supportedGenerationMethods?.includes('generateContent'))
        models.push({
          id: m.name.replace(/^models\//, ''),
          name: m.displayName ?? m.name,
          structured: true,
        });
    page = data.nextPageToken ?? '';
  } while (page);
  return models;
}
const VERIFIER = 'flipwise.ai.pkce';
const RETURN = 'flipwise.ai.return';
/** Where the app lands after the OpenRouter redirect (Settings › AI unless a flow asked otherwise). */
export function openRouterReturnHash(): string {
  try {
    const h = sessionStorage.getItem(RETURN);
    return h && h.startsWith('#/') ? h : '#/settings/ai';
  } catch {
    return '#/settings/ai';
  }
}
/**
 * A connection was started on this tab but never came back with a code: typically a brand-new
 * OpenRouter account, whose sign-up ends on OpenRouter's home page instead of the Authorize screen.
 */
export function hasPendingOpenRouter(): boolean {
  try {
    return !!sessionStorage.getItem(VERIFIER) && !new URL(location.href).searchParams.has('code');
  } catch {
    return false;
  }
}
export async function beginOpenRouter(
  root = new URL(import.meta.env.BASE_URL, location.origin).href,
  returnHash = '#/settings/ai',
): Promise<string> {
  try {
    sessionStorage.setItem(RETURN, returnHash);
  } catch {}
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64(bytes);
  sessionStorage.setItem(VERIFIER, verifier);
  const challenge = base64(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    ),
  );
  const url = new URL('https://openrouter.ai/auth');
  url.searchParams.set('callback_url', root);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.href;
}
function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
let callback: Promise<boolean> | undefined;
export function finishOpenRouter(): Promise<boolean> {
  if (callback) return callback;
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  if (!code) return Promise.resolve(false);
  callback = (async () => {
    const verifier = sessionStorage.getItem(VERIFIER);
    url.searchParams.delete('code');
    history.replaceState(null, '', url.pathname + url.search + openRouterReturnHash());
    sessionStorage.removeItem(VERIFIER);
    sessionStorage.removeItem(RETURN);
    if (!verifier)
      throw new Error('Connection expired. Connect OpenRouter again.');
    try {
      const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          code_verifier: verifier,
          code_challenge_method: 'S256',
        }),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (typeof data.key !== 'string' || !data.key) throw new Error();
      await setKey('openrouter', data.key);
      return true;
    } catch {
      throw new Error('Could not connect OpenRouter. Please connect again.');
    }
  })().finally(() => {
    callback = undefined;
  });
  return callback;
}
