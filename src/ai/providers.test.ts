// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { availableModels, generate, nextReset, usage } from './providers';
import { setKey, writeLocal } from './storage';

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
    .mockImplementationOnce(list)
    .mockImplementationOnce(reply);
  vi.stubGlobal('fetch', fetch);
  const schema = { type: 'array', items: { type: 'string' } };
  expect((await generate('quiz', 'question', schema)).model).toBe(
    'gemini-3.1-flash-lite',
  );
  expect(
    JSON.parse(fetch.mock.calls[2][1].body).generationConfig.responseSchema,
  ).toEqual(schema);
  expect(
    (await usage('gemini', 'gemini-3.5-flash-lite')).blockedUntil,
  ).toBeGreaterThan(Date.now());
  await generate('quiz', 'question', schema);
  expect(fetch.mock.calls[4][0]).toContain('gemini-3.1-flash-lite');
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
