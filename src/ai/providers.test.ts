// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { AiError, OPENROUTER_DEFAULT_MODEL, availableModels, generate, modelChain, nextReset, streamReply, usage } from './providers';
import { defaultSettings, getAiSettings, readLocal, resolveProvider, setKey, writeLocal } from './storage';

afterEach(() => vi.unstubAllGlobals());

it('finds the next provider midnight through a Pacific clock change', () => {
  expect(nextReset('gemini', new Date('2026-03-08T08:01Z')).toISOString()).toBe(
    '2026-03-09T07:00:00.000Z',
  );
  expect(nextReset('gemini', new Date('2026-11-01T07:01Z')).toISOString()).toBe(
    '2026-11-02T08:00:00.000Z',
  );
  expect(
    nextReset('openrouter', new Date('2026-11-01T07:01Z')).toISOString(),
  ).toBe('2026-11-02T00:00:00.000Z');
});

it('falls back after 429 and leaves the first model cooling down', async () => {
  await setKey('gemini', 'fake-test-key');
  await writeLocal('settings', {
    enabled: true,
    provider: 'gemini',
    models: {},
  });
  const list = () =>
    Response.json({
      models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'].map((id) => ({
        name: 'models/' + id,
        supportedGenerationMethods: ['generateContent'],
      })),
    });
  const reply = () =>
    Response.json({ candidates: [{ content: { parts: [{ text: '[]' }] } }] });
  const fetch = vi
    .fn()
    .mockImplementationOnce(list)
    .mockResolvedValueOnce(
      Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }),
    )
    .mockImplementationOnce(reply)
    .mockImplementationOnce(reply);
  vi.stubGlobal('fetch', fetch);
  const schema = { type: 'array', items: { type: 'string' } };
  expect((await generate('quiz', 'question', schema)).model).toBe(
    'gemini-3.1-flash-lite',
  );
  expect(
    JSON.parse(fetch.mock.calls[2][1].body).generationConfig.responseSchema,
  ).toEqual(schema);
  expect(fetch.mock.calls[2][0]).toContain(':generateContent');
  expect(
    (await usage('gemini', 'gemini-3.5-flash-lite')).blockedUntil,
  ).toBeGreaterThan(Date.now());
  await generate('quiz', 'question', schema);
  // The model list is cached: no second listing request before the next reply.
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch.mock.calls[3][0]).toContain('gemini-3.1-flash-lite');
});

it('uses free OpenRouter models and applies the shared daily limit', async () => {
  await setKey('openrouter', 'fake-test-key');
  await writeLocal('settings', {
    enabled: true,
    provider: 'openrouter',
    models: {},
  });
  const list = () =>
    Response.json({
      data: [
        { id: 'a:free', supported_parameters: ['structured_outputs'] },
        { id: 'paid', pricing: { prompt: '1', completion: '1' } },
      ],
    });
  const mock = vi
    .fn()
    .mockImplementationOnce(list)
    .mockImplementationOnce(list)
    .mockResolvedValueOnce(
      Response.json({ error: 'daily limit' }, { status: 429 }),
    );
  vi.stubGlobal('fetch', mock);
  expect(await availableModels('openrouter', 'fake-test-key')).toEqual([
    { id: 'a:free', name: 'a:free', structured: true },
  ]);
  await expect(
    generate('quiz', 'question', { type: 'object' }),
  ).rejects.toThrow('Out for today');
  expect(JSON.parse(mock.mock.calls[2][1].body).response_format.type).toBe(
    'json_schema',
  );
  expect(await usage('openrouter', 'all')).toMatchObject({
    count: 1,
    out: true,
  });
});

const sse = (chunks: string[]) =>
  new Response(chunks.map((c) => `data: ${c}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
const geminiList = (ids: string[]) => () =>
  Response.json({
    models: ids.map((id) => ({
      name: 'models/' + id,
      supportedGenerationMethods: ['generateContent'],
    })),
  });
async function useGemini() {
  await setKey('gemini', 'fake-key-' + Math.random());
  await writeLocal('settings', {
    ...defaultSettings,
    enabled: true,
    provider: 'gemini',
    models: {},
  });
}

it('streams Gemini chat with a system prompt and real multi-turn roles', async () => {
  await useGemini();
  const piece = (text: string) =>
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] });
  const fetch = vi
    .fn()
    .mockImplementationOnce(geminiList(['gemini-3.5-flash-lite', 'gemini-3.8-flash']))
    .mockResolvedValueOnce(sse([piece('A limit '), piece('is $L$.')]));
  vi.stubGlobal('fetch', fetch);
  const seen: string[] = [];
  const reply = await streamReply(
    'chat',
    {
      system: 'Be a tutor.',
      messages: [
        { role: 'user', text: 'Q1' },
        { role: 'assistant', text: 'A1' },
        { role: 'user', text: 'Q2' },
      ],
    },
    (text) => seen.push(text),
  );
  expect(seen).toEqual(['A limit ', 'A limit is $L$.']);
  expect(reply).toMatchObject({ text: 'A limit is $L$.', model: 'gemini-3.8-flash' });
  const [url, init] = fetch.mock.calls[1];
  expect(url).toContain('gemini-3.8-flash:streamGenerateContent?alt=sse');
  const body = JSON.parse(init.body);
  expect(body.systemInstruction.parts[0].text).toBe('Be a tutor.');
  expect(body.contents.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
  expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
});

it('retries once without a thinking setting the model rejects', async () => {
  await useGemini();
  const fetch = vi
    .fn()
    .mockImplementationOnce(geminiList(['gemini-3.8-flash']))
    .mockResolvedValueOnce(
      Response.json({ error: { message: 'thinking_level is not supported' } }, { status: 400 }),
    )
    .mockResolvedValueOnce(
      Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
    );
  vi.stubGlobal('fetch', fetch);
  expect((await generate('chat', 'hi')).text).toBe('ok');
  expect(JSON.parse(fetch.mock.calls[2][1].body).generationConfig.thinkingConfig).toBeUndefined();
});

it('strips JSON-Schema-only keys Gemini rejects', async () => {
  await useGemini();
  const fetch = vi
    .fn()
    .mockImplementationOnce(geminiList(['gemini-3.0-flash-lite']))
    .mockResolvedValueOnce(
      Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
    );
  vi.stubGlobal('fetch', fetch);
  await generate('test', 'x', {
    type: 'object',
    additionalProperties: false,
    properties: { a: { type: 'string' } },
  });
  expect(JSON.parse(fetch.mock.calls[1][1].body).generationConfig.responseSchema).toEqual({
    type: 'object',
    properties: { a: { type: 'string' } },
  });
});

it('names the failure: rejected key, unreachable network, no setup', async () => {
  await useGemini();
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementationOnce(geminiList(['gemini-3.8-flash']))
      .mockResolvedValueOnce(
        Response.json(
          { error: { message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } },
          { status: 400 },
        ),
      ),
  );
  await expect(generate('chat', 'hi')).rejects.toMatchObject({ kind: 'key' });

  await useGemini();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  const offline = await generate('chat', 'hi').catch((e) => e);
  expect(offline).toBeInstanceOf(AiError);
  expect(offline.kind).toBe('network');
  expect(offline.message).toMatch(/Can't reach Gemini/);

  await writeLocal('settings', { enabled: false, provider: 'gemini', models: {} });
  await expect(generate('chat', 'hi')).rejects.toMatchObject({ kind: 'setup' });
});

it('defaults chat to a full Flash model, never Lite, and skips non-text models', () => {
  const models = [
    'gemini-3.5-flash-lite',
    'gemini-3.9-flash-preview-tts',
    'gemini-3.8-flash-image',
    'gemini-4.1-flash',
    'gemini-3.8-flash',
    'gemini-4-pro',
  ].map((id) => ({ id, name: id, structured: true }));
  const chat = modelChain('gemini', 'chat', models).map((m) => m.id);
  expect(chat[0]).toBe('gemini-3.8-flash');
  expect(chat).not.toContain('gemini-3.9-flash-preview-tts');
  expect(chat).not.toContain('gemini-3.8-flash-image');
  expect(chat.indexOf('gemini-4.1-flash')).toBeLessThan(chat.indexOf('gemini-3.5-flash-lite'));
  expect(modelChain('gemini', 'chat', models, 'gemini-4-pro')[0].id).toBe('gemini-4-pro');
  expect(modelChain('gemini', 'test', models)[0].id).toBe('gemini-3.5-flash-lite');
});

it('falls through models that are already out for today', async () => {
  await useGemini();
  for (const id of ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-4-hydrogen'])
    await writeLocal(`usage:gemini:${id}`, { day: (await usage('gemini', id)).day, count: 20, out: true });
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      geminiList(['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-4-hydrogen', 'gemini-2.9-flash-lite']),
    )
    .mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
  vi.stubGlobal('fetch', fetch);
  expect((await generate('chat', 'hi')).model).toBe('gemini-2.9-flash-lite');
});

it('skips a preferred model that 404s and answers with the next one', async () => {
  await useGemini();
  const ok = () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  const fetch = vi
    .fn()
    .mockImplementationOnce(geminiList(['gemini-5.1-flash', 'gemini-5.0-flash', 'gemini-4.9-flash', 'gemini-4.8-flash-lite']))
    .mockResolvedValueOnce(Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ error: { message: 'model not available on free tier' } }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }))
    .mockImplementationOnce(ok)
    .mockImplementationOnce(ok);
  vi.stubGlobal('fetch', fetch);
  // Three unusable models don't use up the three attempts.
  expect((await generate('chat', 'hi')).model).toBe('gemini-4.8-flash-lite');
  // And they are not asked again this session.
  expect((await generate('chat', 'again')).model).toBe('gemini-4.8-flash-lite');
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(JSON.parse(fetch.mock.calls[4][1].body).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
});

it('resets a saved Flash-Lite choice to Automatic once, then respects new choices', async () => {
  await writeLocal('settings', {
    enabled: true,
    provider: 'gemini',
    models: { chat: 'gemini-3.5-flash-lite', quiz: 'gemini-3.1-flash-lite', test: 'gemini-4-hydrogen' },
  });
  expect((await getAiSettings()).models).toEqual({ test: 'gemini-4-hydrogen' });
  const saved = await readLocal<{ migrated: string[] }>('settings');
  expect(saved?.migrated).toContain('lite-to-automatic');
  await writeLocal('settings', { ...saved, models: { chat: 'gemini-3.5-flash-lite' } });
  expect((await getAiSettings()).models).toEqual({ chat: 'gemini-3.5-flash-lite' });
});

it('Automatic prefers OpenRouter, falls back to Gemini, and keeps an explicit pick', async () => {
  expect(defaultSettings.provider).toBe('auto');
  await setKey('openrouter');
  await setKey('gemini', 'g');
  expect(await resolveProvider('auto')).toBe('gemini');
  await setKey('openrouter', 'o');
  expect(await resolveProvider('auto')).toBe('openrouter');
  expect(await resolveProvider('gemini')).toBe('gemini');
  expect(await resolveProvider('openrouter')).toBe('openrouter');
  await setKey('gemini');
  expect(await resolveProvider('gemini')).toBe('openrouter');
  await setKey('openrouter');
});

it('leads every OpenRouter feature with the fast default model', () => {
  const models = ['google/gemma-4-31b-it:free', OPENROUTER_DEFAULT_MODEL].map((id) => ({ id, name: id, structured: true }));
  for (const feature of ['chat', 'quiz', 'test'] as const)
    expect(modelChain('openrouter', feature, models)[0].id).toBe(OPENROUTER_DEFAULT_MODEL);
});

it('migrates an old implicit provider=gemini to auto once, then respects an explicit Gemini pick', async () => {
  await setKey('gemini', 'g-key');
  await setKey('openrouter', 'or-key');
  // Pre-auto stored settings (only lite-to-automatic had run).
  await writeLocal('settings', {
    enabled: true,
    provider: 'gemini',
    models: {},
    migrated: ['lite-to-automatic'],
  });
  const migrated = await getAiSettings();
  expect(migrated.provider).toBe('auto');
  expect(migrated.migrated).toContain('provider-to-auto');
  expect(await resolveProvider(migrated.provider)).toBe('openrouter');

  // An explicit Gemini pick made after migration is preserved across reloads.
  await writeLocal('settings', { ...migrated, provider: 'gemini' });
  const kept = await getAiSettings();
  expect(kept.provider).toBe('gemini');
  expect(await resolveProvider(kept.provider)).toBe('gemini');

  await setKey('gemini');
  await setKey('openrouter');
});

it('routes chat, quiz and test to OpenRouter Gemma default when both keys exist and provider was old gemini', async () => {
  await writeLocal('usage:openrouter:all', undefined);
  await setKey('gemini', 'g-key');
  await setKey('openrouter', 'or-key');
  await writeLocal('settings', {
    enabled: true,
    provider: 'gemini',
    models: {},
    migrated: ['lite-to-automatic'],
  });
  const openRouterList = () =>
    Response.json({
      data: [
        { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B', supported_parameters: ['structured_outputs'] },
        { id: OPENROUTER_DEFAULT_MODEL, name: 'Gemma 4 26B A4B', supported_parameters: ['structured_outputs'] },
      ],
    });
  const okReply = () =>
    Response.json({ choices: [{ message: { content: 'ok' } }] });
  const mock = vi.fn((url: string) => {
    if (String(url).includes('/api/v1/models')) return Promise.resolve(openRouterList());
    return Promise.resolve(okReply());
  });
  vi.stubGlobal('fetch', mock);

  for (const feature of ['chat', 'quiz', 'test'] as const) {
    const reply = await generate(feature, 'hello');
    expect(reply.provider).toBe('openrouter');
    expect(reply.model).toBe(OPENROUTER_DEFAULT_MODEL);
  }
  await setKey('gemini');
  await setKey('openrouter');
});
