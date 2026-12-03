// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  buildSearchIndex,
  clearSearchIndex,
  embeddingModel,
  findDuplicate,
  searchIndexProgress,
  semanticSearch,
} from './embeddings';
import { setKey, writeLocal } from './storage';
import { usage } from './providers';
import type { SearchDocument } from '../search/keyword';

const source: SearchDocument = {
  id: 'one',
  title: 'Conjunction',
  text: 'Both propositions hold.',
  href: '#/one',
  kind: 'card',
};
const other: SearchDocument = {
  id: 'two',
  title: 'Vectors',
  text: 'Magnitude and direction.',
  href: '#/two',
  kind: 'card',
};
const success = () =>
  Response.json({
    embedding: {
      values: Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0)),
    },
  });

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  await clearSearchIndex();
  await writeLocal('usage:gemini:' + embeddingModel, undefined);
  await writeLocal('settings', { enabled: true, embeddings: true });
  await setKey('gemini', 'fake-test-key');
});
afterEach(() => vi.unstubAllGlobals());

it('stores 768 dimensions and indexes only changed material', async () => {
  const mock = vi.fn().mockImplementation(success);
  vi.stubGlobal('fetch', mock);
  const progress = vi.fn();
  await buildSearchIndex([source, other], progress);
  expect(progress).toHaveBeenLastCalledWith(2, 2);
  expect(mock.mock.calls[0][0]).toContain('/gemini-embedding-2:embedContent');
  expect(JSON.parse(mock.mock.calls[0][1].body).outputDimensionality).toBe(768);
  await buildSearchIndex([source, other], progress);
  expect(mock).toHaveBeenCalledTimes(2);
  const changed = { ...other, text: 'Changed content.' };
  expect(await searchIndexProgress([source, changed])).toEqual({
    done: 1,
    total: 2,
  });
  await buildSearchIndex([source, changed], progress);
  expect(mock).toHaveBeenCalledTimes(3);
  expect(await semanticSearch([source, changed], 'logical AND')).toHaveLength(
    2,
  );
  expect(JSON.parse(mock.mock.calls[3][1].body).content.parts[0].text).toBe(
    'task: search result | query: logical AND',
  );
});

it('preserves partial progress on 429 and resumes after the cooldown', async () => {
  const mock = vi
    .fn()
    .mockImplementationOnce(success)
    .mockResolvedValueOnce(
      Response.json({}, { status: 429, headers: { 'Retry-After': '60' } }),
    )
    .mockImplementation(success);
  vi.stubGlobal('fetch', mock);
  await expect(buildSearchIndex([source, other], vi.fn())).rejects.toThrow(
    'paused',
  );
  expect(await searchIndexProgress([source, other])).toEqual({
    done: 1,
    total: 2,
  });
  expect((await usage('gemini', embeddingModel)).count).toBe(2);
  await expect(semanticSearch([source], 'test')).rejects.toThrow('paused');
  expect(mock).toHaveBeenCalledTimes(2);
  const current = await usage('gemini', embeddingModel);
  await writeLocal('usage:gemini:' + embeddingModel, {
    ...current,
    blockedUntil: Date.now() - 1,
  });
  await buildSearchIndex([source, other], vi.fn());
  expect(mock).toHaveBeenCalledTimes(3);
});

it('warns for a near duplicate and makes no lookup while opted out', async () => {
  const mock = vi.fn().mockImplementation(success);
  vi.stubGlobal('fetch', mock);
  await buildSearchIndex([source], vi.fn());
  expect(
    await findDuplicate([{ ...source, id: 'new' }], [source]),
  ).toMatchObject({ document: source, score: 1 });
  expect(await findDuplicate([source], [source])).toBeUndefined();
  await writeLocal('settings', { enabled: true, embeddings: false });
  expect(await semanticSearch([source], 'anything')).toEqual([]);
  expect(await findDuplicate([other], [source])).toBeUndefined();
  expect(mock).toHaveBeenCalledTimes(2);
});

it('indexes a long note in independent chunks and keeps the existing note link', async () => {
  const mock = vi.fn().mockImplementation(success);
  vi.stubGlobal('fetch', mock);
  const note: SearchDocument = {
    id: 'notes',
    href: '#/notes/topic',
    title: 'Topic notes',
    kind: 'note',
    text: 'a'.repeat(1799) + ' ' + 'b'.repeat(100),
  };
  await buildSearchIndex([note], vi.fn());
  expect(mock).toHaveBeenCalledTimes(2);
  const edited = { ...note, text: note.text.slice(0, 1800) + 'edited ending' };
  await buildSearchIndex([edited], vi.fn());
  expect(mock).toHaveBeenCalledTimes(3);
  const matches = await semanticSearch([edited], 'Topic');
  expect(matches.map((match) => match.document.href)).toEqual([note.href]);
});
