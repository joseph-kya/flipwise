import { database, getAiSettings, getKey } from './storage';
import {
  AiUnavailable,
  nextReset,
  recordRateLimit,
  updateUsage,
  usage,
} from './providers';
import type { SearchDocument } from '../search/keyword';

/**
 * Opt-in semantic index (docs/ai-features.md §8). Card and note text goes to Google once per
 * change; the 768-d vectors stay in this device's IndexedDB and are never synced.
 */
export const embeddingModel = 'gemini-embedding-2';
/** Cosine similarity at or above this reads as "the same card". Tuned on mocks only: see report. */
export const duplicateThreshold = 0.92;
const minimumMatch = 0.45;
const dimensions = 768;
/** Texts per batchEmbedContents request. One HTTP request is one counted request. */
const batchSize = 32;
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${embeddingModel}`;

interface VectorRecord {
  id: string;
  hash: string;
  vector: Float32Array;
}

async function vectors<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('vectors', mode);
      transaction.onabort = () =>
        reject(new Error('Search index storage is unavailable.'));
      const request = operation(transaction.objectStore('vectors'));
      transaction.oncomplete = () => resolve(request?.result as T);
    });
  } finally {
    db.close();
  }
}

export const clearSearchIndex = () =>
  vectors<undefined>('readwrite', (store) => store.clear());
const readIndex = () =>
  vectors<VectorRecord[]>('readonly', (store) => store.getAll());

/** Official document prefix for gemini-embedding-2 retrieval. */
const documentInput = (document: SearchDocument) =>
  `title: ${document.title || 'none'} | text: ${document.text} ${document.tags?.join(' ') ?? ''}`
    .trim()
    .slice(0, 8000);
const queryInput = (query: string) =>
  `task: search result | query: ${query.trim().slice(0, 2000)}`;

/** Notes are split into ~1,800-character chunks (~400 tokens); cards are one vector each. */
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

/** Hashing every card and note on each chat turn was measurable; text → digest is stable. */
const hashCache = new Map<string, string>();
async function hash(text: string) {
  const cached = hashCache.get(text);
  if (cached) return cached;
  if (hashCache.size > 20000) hashCache.clear();
  const digest = await sha256(text);
  hashCache.set(text, digest);
  return digest;
}
async function sha256(text: string) {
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

function toVector(values: unknown): Float32Array {
  if (
    !Array.isArray(values) ||
    values.length !== dimensions ||
    !values.every((value) => typeof value === 'number' && Number.isFinite(value))
  )
    throw new Error('Gemini returned an invalid embedding.');
  const norm = Math.hypot(...values);
  if (!norm) throw new Error('Gemini returned an empty embedding.');
  return Float32Array.from(values, (value) => value / norm);
}

/** Embeds texts in one request; checks the local usage counter and records 429s first. */
async function embed(
  inputs: readonly string[],
  signal?: AbortSignal,
): Promise<Float32Array[]> {
  signal?.throwIfAborted();
  const settings = await getAiSettings();
  const key =
    settings.enabled && settings.embeddings && (await getKey('gemini'));
  if (!key) throw new Error('Enable embeddings and connect Gemini first.');
  const current = await usage('gemini', embeddingModel);
  if (current.out) throw new AiUnavailable(nextReset('gemini'));
  if (current.blockedUntil && current.blockedUntil > Date.now())
    throw new AiUnavailable(
      new Date(current.blockedUntil),
      'Embedding requests paused',
    );
  await updateUsage('gemini', embeddingModel, {}, true);
  const single = inputs.length === 1;
  const request = (text: string) => ({
    model: `models/${embeddingModel}`,
    content: { parts: [{ text }] },
    outputDimensionality: dimensions,
  });
  const response = await fetch(
    `${endpoint}:${single ? 'embedContent' : 'batchEmbedContents'}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(
        single ? request(inputs[0]) : { requests: inputs.map(request) },
      ),
      signal,
    },
  );
  if (response.status === 429) {
    const until = await recordRateLimit('gemini', embeddingModel, response);
    const out = (await usage('gemini', embeddingModel)).out;
    throw out
      ? new AiUnavailable(new Date(until))
      : new AiUnavailable(new Date(until), 'Embedding requests paused');
  }
  if (!response.ok) throw new Error('Gemini could not build the search index.');
  const data = await response.json();
  const list: unknown[] = single
    ? [data.embedding?.values]
    : (data.embeddings ?? []).map((item: { values?: unknown }) => item?.values);
  if (list.length !== inputs.length)
    throw new Error('Gemini returned an incomplete batch.');
  return list.map(toVector);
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

/**
 * Indexes only new or changed text (hash per item), saving after every batch so a 429, a closed
 * tab or a pause keeps what is done. Runs once per device at a time (Web Locks where available).
 */
export async function buildSearchIndex(
  documents: readonly SearchDocument[],
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
) {
  const run = async () => {
    const items = await matchIndex(documents);
    const todo = items.filter((item) => !item.record);
    let done = items.length - todo.length;
    onProgress(done, items.length);
    for (let start = 0; start < todo.length; start += batchSize) {
      const batch = todo.slice(start, start + batchSize);
      const embedded = await embed(
        batch.map((item) => item.input),
        signal,
      );
      signal?.throwIfAborted();
      await vectors('readwrite', (store) => {
        batch.forEach((item, i) =>
          store.put({
            id: item.document.id,
            hash: item.fingerprint,
            vector: embedded[i],
          }),
        );
      });
      done += batch.length;
      onProgress(done, items.length);
    }
  };
  if (typeof navigator !== 'undefined' && navigator.locks)
    await navigator.locks.request('flipwise-search-index', { signal }, run);
  else await run();
}

function cosine(a: Float32Array, b: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export interface SemanticMatch {
  document: SearchDocument;
  score: number;
}

/** Nearest indexed items to the query, one per link. Empty when off, unindexed or nothing close. */
export async function semanticSearch(
  documents: readonly SearchDocument[],
  query: string,
  signal?: AbortSignal,
  limit = 12,
): Promise<SemanticMatch[]> {
  if (!query.trim() || !(await embeddingsReady())) return [];
  const indexed = (await matchIndex(documents)).filter((item) => item.record);
  if (!indexed.length) return [];
  const [vector] = await embed([queryInput(query)], signal);
  const seen = new Set<string>();
  const byId = new Map(documents.map((document) => [document.id, document]));
  return indexed
    .map((item) => ({
      // Note chunks link back to the whole note, keeping its full text for display.
      document: byId.get(item.document.id.replace(/:chunk:\d+$/, '')) ?? item.document,
      score: cosine(vector, item.record!.vector),
    }))
    .filter((result) => result.score >= minimumMatch)
    .sort((a, b) => b.score - a.score)
    .filter(({ document }) => {
      if (seen.has(document.href)) return false;
      seen.add(document.href);
      return true;
    })
    .slice(0, limit);
}

export interface DuplicateMatch {
  candidate: SearchDocument;
  document: SearchDocument;
  score: number;
}

/**
 * Near-duplicates of new cards among already-indexed cards. One batch request for up to
 * `batchSize` new cards; returns the closest existing card per new card, best first.
 */
export async function findDuplicates(
  incoming: readonly SearchDocument[],
  existing: readonly SearchDocument[],
  signal?: AbortSignal,
): Promise<DuplicateMatch[]> {
  if (!incoming.length || !(await embeddingsReady())) return [];
  const indexed = (await matchIndex(existing)).filter(
    (item) => item.record && item.document.kind === 'card',
  );
  const existingIds = new Set(existing.map((document) => document.id));
  const fresh = incoming
    .filter((card) => !existingIds.has(card.id))
    .slice(0, batchSize);
  if (!indexed.length || !fresh.length) return [];
  const embedded = await embed(fresh.map(documentInput), signal);
  const matches: DuplicateMatch[] = [];
  fresh.forEach((candidate, i) => {
    let best: DuplicateMatch | undefined;
    for (const item of indexed) {
      const score = cosine(embedded[i], item.record!.vector);
      if (score >= duplicateThreshold && (!best || score > best.score))
        best = { candidate, document: item.document, score };
    }
    if (best) matches.push(best);
  });
  return matches.sort((a, b) => b.score - a.score);
}
