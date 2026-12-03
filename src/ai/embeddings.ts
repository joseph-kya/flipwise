import { database, getAiSettings, getKey } from './storage';
import {
  AiUnavailable,
  nextReset,
  recordRateLimit,
  updateUsage,
  usage,
} from './providers';
import type { SearchDocument } from '../search/keyword';

export const embeddingModel = 'gemini-embedding-2';
export const duplicateThreshold = 0.94;
const dimensions = 768;
interface VectorRecord {
  id: string;
  hash: string;
  vector: Float32Array;
}

async function vectors<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('vectors', mode);
      transaction.onabort = () =>
        reject(new Error('Search index storage is unavailable.'));
      const request = operation(transaction.objectStore('vectors'));
      transaction.oncomplete = () => resolve(request.result);
    });
  } finally {
    db.close();
  }
}

export const clearSearchIndex = () =>
  vectors('readwrite', (store) => store.clear());
const readIndex = () =>
  vectors<VectorRecord[]>('readonly', (store) => store.getAll());

function documentInput(document: SearchDocument) {
  return `title: ${document.title || 'none'} | text: ${document.title} — ${document.text} ${document.tags?.join(' ') ?? ''}`.slice(
    0,
    10000,
  );
}

function chunks(documents: readonly SearchDocument[]) {
  return documents.flatMap((document) => {
    if (document.kind === 'card') return [document];
    const blocks = document.text.match(/.{1,1800}(?:\s|$)|.{1,1800}/gu) ?? [];
    return blocks.map((text, index) => ({
      ...document,
      id: `${document.id}:chunk:${index}`,
      text,
    }));
  });
}

async function hash(text: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
    ),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
}

async function matchIndex(documents: readonly SearchDocument[]) {
  const index = new Map(
    (await readIndex()).map((record) => [record.id, record]),
  );
  return Promise.all(
    chunks(documents).map(async (document) => {
      const input = documentInput(document);
      const fingerprint = await hash(input);
      const record = index.get(document.id);
      return {
        document,
        input,
        fingerprint,
        record: record?.hash === fingerprint ? record : undefined,
      };
    }),
  );
}

export async function embeddingsReady() {
  const settings = await getAiSettings();
  return Boolean(
    settings.enabled && settings.embeddings && (await getKey('gemini')),
  );
}

async function embed(
  input: string,
  signal?: AbortSignal,
): Promise<Float32Array> {
  signal?.throwIfAborted();
  const settings = await getAiSettings();
  const key =
    settings.enabled && settings.embeddings && (await getKey('gemini'));
  if (!key) throw new Error('Enable embeddings and connect Gemini first.');
  const current = await usage('gemini', embeddingModel);
  if (current.out) throw new AiUnavailable(nextReset('gemini'));
  if (current.blockedUntil && current.blockedUntil > Date.now()) {
    throw new AiUnavailable(
      new Date(current.blockedUntil),
      'Embedding requests paused',
    );
  }
  signal?.throwIfAborted();
  await updateUsage('gemini', embeddingModel, {}, true);
  const model = 'models/' + embeddingModel;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/${model}:embedContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model,
        content: { parts: [{ text: input }] },
        outputDimensionality: dimensions,
      }),
      signal,
    },
  );
  if (response.status === 429) {
    const until = await recordRateLimit('gemini', embeddingModel, response);
    throw new AiUnavailable(new Date(until), 'Embedding requests paused');
  }
  if (!response.ok) throw new Error('Gemini could not build the search index.');
  const values: unknown = (await response.json()).embedding?.values;
  if (
    !Array.isArray(values) ||
    values.length !== dimensions ||
    !values.every(
      (value) => typeof value === 'number' && Number.isFinite(value),
    )
  ) {
    throw new Error('Gemini returned an invalid embedding.');
  }
  const norm = Math.hypot(...values);
  if (!norm) throw new Error('Gemini returned an empty embedding.');
  return Float32Array.from(values, (value) => value / norm);
}

export async function searchIndexProgress(
  documents: readonly SearchDocument[],
) {
  const items = await matchIndex(documents);
  return {
    done: items.filter((item) => item.record).length,
    total: items.length,
  };
}

export async function buildSearchIndex(
  documents: readonly SearchDocument[],
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
) {
  const run = async () => {
    const items = await matchIndex(documents);
    let done = items.filter((item) => item.record).length;
    onProgress(done, items.length);
    for (const { document, input, fingerprint, record } of items) {
      if (record) continue;
      const vector = await embed(input, signal);
      signal?.throwIfAborted();
      await vectors('readwrite', (store) =>
        store.put({ id: document.id, hash: fingerprint, vector }),
      );
      onProgress(++done, items.length);
    }
  };
  if (navigator.locks)
    await navigator.locks.request('flipwise-search-index', { signal }, run);
  else await run();
}

function cosine(a: Float32Array, b: Float32Array) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

export async function semanticSearch(
  documents: readonly SearchDocument[],
  query: string,
  signal?: AbortSignal,
) {
  if (!query.trim() || !(await embeddingsReady())) return [];
  const indexed = (await matchIndex(documents)).filter((item) => item.record);
  if (!indexed.length) return [];
  const vector = await embed(
    `task: search result | query: ${query.slice(0, 2000)}`,
    signal,
  );
  const seen = new Set<string>();
  return indexed
    .map((item) => ({
      document: item.document,
      score: cosine(vector, item.record!.vector),
    }))
    .filter((result) => result.score >= 0.45)
    .sort((a, b) => b.score - a.score)
    .filter(({ document }) => {
      if (seen.has(document.href)) return false;
      seen.add(document.href);
      return true;
    })
    .slice(0, 12);
}

export async function findDuplicate(
  incoming: readonly SearchDocument[],
  existing: readonly SearchDocument[],
  signal?: AbortSignal,
) {
  if (!(await embeddingsReady())) return;
  const indexed = (await matchIndex(existing)).filter((item) => item.record);
  if (!indexed.length) return;
  for (const card of incoming) {
    const eligible = indexed.filter((item) => item.document.id !== card.id);
    if (!eligible.length) continue;
    const candidate = await embed(documentInput(card), signal);
    const match = eligible.reduce<
      { document: SearchDocument; score: number } | undefined
    >((best, item) => {
      const score = cosine(candidate, item.record!.vector);
      return score >= duplicateThreshold && (!best || score > best.score)
        ? { document: item.document, score }
        : best;
    }, undefined);
    if (match) return { candidate: card, ...match };
  }
}
