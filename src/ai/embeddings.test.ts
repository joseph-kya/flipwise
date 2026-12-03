// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  buildSearchIndex,
  clearSearchIndex,
  duplicateThreshold,
  embeddingModel,
  findDuplicates,
  searchIndexProgress,
  semanticSearch,
} from './embeddings';
import { setKey, writeLocal } from './storage';
import { usage } from './providers';
import type { SearchDocument } from '../search/keyword';

const card = (id: string, title: string, text: string): SearchDocument => ({
  id,
  title,
  text,
  href: `#/${id}`,
  kind: 'card',
});
const source = card('one', 'Conjunction', 'Both propositions hold.');
const other = card('two', 'Vectors', 'Magnitude and direction.');

/** Mock embedder: texts mentioning conjunction/AND point along axis 0, everything else axis 1. */
const axis = (text: string) =>
  Array.from({ length: 768 }, (_, i) =>
    i === (/conjunction|logical and|both/i.test(text) ? 0 : 1) ? 1 : 0,
  );
function gemini(url: string, init: RequestInit) {
  const body = JSON.parse(String(init.body));
  if (url.endsWith(':batchEmbedContents'))
    return Response.json({
      embeddings: body.requests.map((r: any) => ({
        values: axis(r.content.parts[0].text),
      })),
    });
  return Response.json({
    embedding: { values: axis(body.content.parts[0].text) },
  });
}
const texts = (mock: ReturnType<typeof vi.fn>, call: number) => {
  const body = JSON.parse(mock.mock.calls[call][1].body);
  return (body.requests ?? [body]).map((r: any) => r.content.parts[0].text);
};

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  await clearSearchIndex();
  await writeLocal('usage:gemini:' + embeddingModel, undefined);
  await writeLocal('settings', { enabled: true, embeddings: true });
  await setKey('gemini', 'fake-test-key');
});
afterEach(() => vi.unstubAllGlobals());

it('batches 768-d document embeddings and re-embeds only changed text', async () => {
  const mock = vi.fn(gemini);
  vi.stubGlobal('fetch', mock);
  const progress = vi.fn();
  await buildSearchIndex([source, other], progress);
  expect(progress).toHaveBeenLastCalledWith(2, 2);
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock.mock.calls[0][0]).toBe(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents',
  );
  const body = JSON.parse(String(mock.mock.calls[0][1]!.body));
  expect(body.requests[0]).toMatchObject({
    model: 'models/gemini-embedding-2',
    outputDimensionality: 768,
  });
  expect(texts(mock, 0)[0]).toBe(
    'title: Conjunction | text: Both propositions hold.',
  );
  expect(mock.mock.calls[0][1]!.headers).toMatchObject({
    'x-goog-api-key': 'fake-test-key',
  });

  await buildSearchIndex([source, other], progress);
  expect(mock).toHaveBeenCalledTimes(1);

  const changed = { ...other, text: 'Changed content.' };
  expect(await searchIndexProgress([source, changed])).toEqual({
    done: 1,
    total: 2,
  });
  await buildSearchIndex([source, changed], progress);
  expect(mock).toHaveBeenCalledTimes(2);
  // A single changed item uses the plain embedContent endpoint.
  expect(mock.mock.calls[1][0]).toMatch(/:embedContent$/);
  expect((await usage('gemini', embeddingModel)).count).toBe(2);
});

it('ranks by meaning with the query prefix and returns nothing when nothing is close', async () => {
  vi.stubGlobal('fetch', vi.fn(gemini));
  await buildSearchIndex([source, other], vi.fn());
  const mock = vi.fn(gemini);
  vi.stubGlobal('fetch', mock);
  const matches = await semanticSearch([source, other], 'logical AND');
  expect(matches.map((m) => m.document.id)).toEqual(['one']);
  expect(texts(mock, 0)).toEqual(['task: search result | query: logical AND']);
  expect(await semanticSearch([source], 'magnitude')).toEqual([]);
});

it('keeps finished batches on 429, records the cooldown and resumes after it', async () => {
  const many = Array.from({ length: 40 }, (_, i) =>
    card(`c${i}`, `Card ${i}`, `Text ${i}`),
  );
  const mock = vi
    .fn(gemini)
    .mockImplementationOnce(gemini)
    .mockResolvedValueOnce(
      Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }),
    );
  vi.stubGlobal('fetch', mock);
  await expect(buildSearchIndex(many, vi.fn())).rejects.toThrow('paused');
  expect(await searchIndexProgress(many)).toEqual({ done: 32, total: 40 });
  // While cooling down nothing is sent: search falls back (caller) instead of hammering.
  await expect(semanticSearch(many, 'x')).rejects.toThrow('paused');
  expect(mock).toHaveBeenCalledTimes(2);
  const current = await usage('gemini', embeddingModel);
  expect(current.blockedUntil).toBeGreaterThan(Date.now());
  await writeLocal('usage:gemini:' + embeddingModel, {
    ...current,
    blockedUntil: Date.now() - 1,
  });
  const progress = vi.fn();
  await buildSearchIndex(many, progress);
  expect(progress).toHaveBeenCalledWith(32, 40);
  expect(progress).toHaveBeenLastCalledWith(40, 40);
  expect(mock).toHaveBeenCalledTimes(3);
});

it('stops for the day on a daily-quota 429', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { error: { message: 'EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier' } },
        { status: 429 },
      ),
    ),
  );
  await expect(buildSearchIndex([source], vi.fn())).rejects.toThrow(
    'Out for today',
  );
  expect((await usage('gemini', embeddingModel)).out).toBe(true);
});

it('flags near-duplicate new cards in one request and stays silent while opted out', async () => {
  vi.stubGlobal('fetch', vi.fn(gemini));
  await buildSearchIndex([source, other], vi.fn());
  const mock = vi.fn(gemini);
  vi.stubGlobal('fetch', mock);
  const incoming = [
    card('new-1', 'What is a conjunction?', 'Both hold.'),
    card('new-2', 'Unrelated', 'Something else entirely'),
  ];
  const matches = await findDuplicates(incoming, [source]);
  expect(mock).toHaveBeenCalledTimes(1);
  expect(matches).toHaveLength(1);
  expect(matches[0]).toMatchObject({
    candidate: { id: 'new-1' },
    document: { id: 'one' },
  });
  expect(matches[0].score).toBeGreaterThanOrEqual(duplicateThreshold);
  // A card already in the deck is never its own duplicate.
  expect(await findDuplicates([source], [source])).toEqual([]);

  await writeLocal('settings', { enabled: true, embeddings: false });
  expect(await semanticSearch([source], 'anything')).toEqual([]);
  expect(await findDuplicates(incoming, [source])).toEqual([]);
  await writeLocal('settings', { enabled: false, embeddings: true });
  expect(await findDuplicates(incoming, [source])).toEqual([]);
  expect(mock).toHaveBeenCalledTimes(1);
});

it('indexes a long note in chunks and links matches back to the whole note', async () => {
  const mock = vi.fn(gemini);
  vi.stubGlobal('fetch', mock);
  const note: SearchDocument = {
    id: 'notes',
    href: '#/notes/topic',
    title: 'Topic notes',
    kind: 'note',
    text: 'conjunction '.repeat(150) + 'b'.repeat(100),
  };
  await buildSearchIndex([note], vi.fn());
  expect(texts(mock, 0)).toHaveLength(2);
  const edited = { ...note, text: note.text.slice(0, 1800) + 'edited ending' };
  await buildSearchIndex([edited], vi.fn());
  expect(mock).toHaveBeenCalledTimes(2);
  const matches = await semanticSearch([edited], 'conjunction');
  expect(matches.map((match) => match.document)).toEqual([edited]);
});
