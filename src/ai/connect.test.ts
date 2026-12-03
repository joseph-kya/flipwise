// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { beginOpenRouter, finishOpenRouter, geminiModels } from './connect';
import { getKey, setKey, getAiSettings, writeLocal } from './storage';
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});
it('validates Gemini with a header, handles paginated available models', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        models: [
          { name: 'models/a', supportedGenerationMethods: ['generateContent'] },
        ],
        nextPageToken: 'next',
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        models: [
          {
            name: 'models/embed',
            supportedGenerationMethods: ['embedContent'],
          },
        ],
      }),
    );
  vi.stubGlobal('fetch', fetch);
  expect(await geminiModels('secret')).toEqual([
    { id: 'a', name: 'models/a', structured: true },
  ]);
  expect(fetch.mock.calls[0][1].headers).toEqual({
    'x-goog-api-key': 'secret',
  });
  expect(fetch.mock.calls[1][0]).toContain('pageToken=next');
});
it.each([
  [401, {}, 'key did not work'],
  [403, { error: 'permission denied for project' }, 'Workspace'],
  [429, {}, 'limiting'],
])('reports Gemini %s safely', async (status, body, message) => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(Response.json(body, { status: status as number })),
  );
  await expect(geminiModels('secret')).rejects.toThrow(message as string);
});
it('round trips PKCE S256, persists the key and cleans callback URL', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const url = new URL(await beginOpenRouter('http://localhost/flipwise/'));
  const verifier = sessionStorage.getItem('flipwise.ai.pkce')!;
  expect(verifier.length).toBeGreaterThanOrEqual(43);
  expect(url.searchParams.get('callback_url')).toBe(
    'http://localhost/flipwise/',
  );
  const digest = Buffer.from(
    await webcrypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(verifier),
    ),
  ).toString('base64url');
  expect(url.searchParams.get('code_challenge')).toBe(digest);
  history.replaceState(null, '', '/flipwise/?code=one-use&keep=yes');
  const fetch = vi.fn().mockResolvedValue(Response.json({ key: 'device-key' }));
  vi.stubGlobal('fetch', fetch);
  expect(await finishOpenRouter()).toBe(true);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    code: 'one-use',
    code_verifier: verifier,
    code_challenge_method: 'S256',
  });
  expect(location.search).toBe('?keep=yes');
  expect(location.hash).toBe('#/settings/ai');
  expect(sessionStorage.getItem('flipwise.ai.pkce')).toBeNull();
  expect(await getKey('openrouter')).toBe('device-key');
  await setKey('openrouter');
  expect(await getKey('openrouter')).toBeUndefined();
});
it('rejects callback without verifier and strips code', async () => {
  history.replaceState(null, '', '/?code=expired');
  await expect(finishOpenRouter()).rejects.toThrow('expired');
  expect(location.search).toBe('');
});
it('stores device settings separately', async () => {
  await writeLocal('settings', {
    enabled: true,
    provider: 'gemini',
    models: {},
  });
  expect((await getAiSettings()).enabled).toBe(true);
});
