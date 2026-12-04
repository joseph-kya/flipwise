/**
 * MCP write engine: behaves like one more app device under the robust-sync contract.
 *
 *   read all records (with Firestore updateTime)
 *   -> materialize the live library exactly like the app (syncContract.materialize)
 *   -> apply the tool's mutation to that library
 *   -> decompose before/after and diff by hash (the app's stampDecks rules)
 *   -> envelope { c, id, u, dev, h, d | del } with u = max(now, cloud.u + 1)
 *   -> commit atomically via documents:commit, `srv` = REQUEST_TIME, every write guarded by an
 *      updateTime / exists:false precondition; on conflict re-read and re-plan (idempotent).
 *
 * Pure apart from the injected FlipwiseWriteStore, so it runs on Node and Workers.
 */
import { hashValue, parseRecordKey, readRecordDoc } from './decoder.js';
import { CommitConflictError, type FlipwiseWriteStore, type RestWrite, type VersionedDoc } from './firestoreClient.js';
import {
  decompose,
  materialize,
  MAX_BATCH_BYTES,
  MAX_BATCH_WRITES,
  MAX_RECORD_BYTES,
  nextU,
  SETTINGS_KEY,
  type AppLibrary,
  type SyncRecord,
} from './syncContract.js';
import type { RecordCollection, RecordKey } from './types.js';
import { sha256Hex } from './vendor/cardText.js';

export const DEFAULT_MCP_DEVICE_ID = 'mcp:local';
export const IDEMPOTENCY_COLLECTION = 'mcp_idempotency';
const MAX_ATTEMPTS = 5;

/** A mistake the caller can fix (bad id, refused operation); surfaced verbatim. */
export class WriteToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WriteToolError';
  }
}

export interface CloudVersion {
  key: RecordKey;
  c: RecordCollection;
  id: string;
  u: number;
  dev: string;
  h: string;
  del: boolean;
  d: Record<string, unknown> | null;
  raw: Record<string, unknown>;
  updateTime: string;
}

export interface Snapshot {
  versions: Map<RecordKey, CloudVersion>;
  /** Live (non-deleted) subject/deck/card records. */
  live: Map<RecordKey, SyncRecord>;
  /** What the app would materialize from `live`. Never mutate: use `cloneLibrary`. */
  lib: AppLibrary;
  /** decompose(lib): normalized records the diff starts from. */
  before: Map<RecordKey, SyncRecord>;
  settings: CloudVersion | null;
}

export function buildSnapshot(docs: readonly VersionedDoc[]): Snapshot {
  const versions = new Map<RecordKey, CloudVersion>();
  const live = new Map<RecordKey, SyncRecord>();
  let settings: CloudVersion | null = null;
  for (const { doc, updateTime } of docs) {
    const r = readRecordDoc(doc);
    if (!r) continue;
    const v: CloudVersion = { key: r.key, c: r.c, id: r.id, u: r.u, dev: r.dev, h: r.h, del: !!r.del, d: r.d, raw: doc.data, updateTime };
    versions.set(r.key, v);
    if (r.c === 'settings') {
      if (r.key === SETTINGS_KEY) settings = v;
      continue;
    }
    if (!r.del && r.d) live.set(r.key, { c: r.c, id: r.id, d: r.d });
  }
  const lib = materialize(live.values());
  return { versions, live, lib, before: decompose(lib), settings };
}

export const cloneLibrary = (lib: AppLibrary): AppLibrary => structuredClone(lib);

export interface PlannedWrite extends RestWrite {
  key: string;
  kind: 'upsert' | 'delete' | 'settings' | 'meta';
  bytes: number;
}

const RANK: Record<string, number> = { settings: 0, subject: 1, deck: 2, card: 3 };

/**
 * Diff two decomposed libraries into record writes, following stampDecks: changed or new records
 * get a fresh version; records that disappeared get a tombstone. Unchanged records cost nothing.
 * Tombstones written by MCP keep the deleted payload in `mcpPrev` (ignored by the app, which
 * reads `d: null` for any `del: true` doc) so the restore_* tools can bring them back.
 */
export function diffWrites(
  snap: Snapshot,
  after: AppLibrary,
  opts: { now: number; dev: string; opId: string },
): PlannedWrite[] {
  const next = decompose(after);
  const out: PlannedWrite[] = [];
  const pre = (key: string) => {
    const v = snap.versions.get(key);
    return v ? v.updateTime || undefined : (false as const);
  };
  for (const [key, rec] of next) {
    const was = snap.before.get(key);
    const h = hashValue(rec.d);
    const cloud = snap.versions.get(key);
    if (was && hashValue(was.d) === h && cloud && !cloud.del) continue;
    const data = { c: rec.c, id: rec.id, u: nextU(opts.now, cloud?.u), dev: opts.dev, h, d: rec.d };
    out.push(planned(key, 'upsert', `records/${key}`, data, pre(key)));
  }
  for (const [key, rec] of snap.before) {
    if (next.has(key)) continue;
    const cloud = snap.versions.get(key);
    if (!cloud || cloud.del) continue; // a placeholder-only record or already deleted
    const data = { c: rec.c, id: rec.id, u: nextU(opts.now, cloud.u), dev: opts.dev, h: '', del: true, d: null, mcpPrev: rec.d, mcpOp: opts.opId };
    out.push(planned(key, 'delete', `records/${key}`, data, pre(key)));
  }
  return sortWrites(out);
}

export function planned(key: string, kind: PlannedWrite['kind'], path: string, data: Record<string, unknown>, precondition: false | string | undefined): PlannedWrite {
  const bytes = JSON.stringify(data).length;
  if (kind !== 'meta' && bytes > MAX_RECORD_BYTES)
    throw new WriteToolError(`Record ${key} would be ${bytes} bytes; Flipwise syncs records up to ${MAX_RECORD_BYTES} bytes. Shorten the card text.`);
  return { key, kind, path, data, bytes, ...(precondition !== undefined ? { precondition } : {}) };
}

export function sortWrites(writes: PlannedWrite[]): PlannedWrite[] {
  const rank = (w: PlannedWrite) => (w.kind === 'meta' ? 9 : RANK[parseRecordKey(w.key)?.c ?? 'card'] ?? 9);
  return writes.sort((a, b) => rank(a) - rank(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Split into Firestore commits: at most 500 writes and ~8 MB each (same as the app's chunk()). */
export function chunkWrites<T extends { bytes: number }>(items: readonly T[], maxWrites = MAX_BATCH_WRITES, maxBytes = MAX_BATCH_BYTES): T[][] {
  const out: T[][] = [];
  let cur: T[] = [], size = 0;
  for (const item of items) {
    if (cur.length && (cur.length >= maxWrites || size + item.bytes > maxBytes)) { out.push(cur); cur = []; size = 0; }
    cur.push(item);
    size += item.bytes;
  }
  if (cur.length) out.push(cur);
  return out;
}

export interface MutationOutput<R> {
  /** The library after the change (start from cloneLibrary(snap.lib)); omit for no record change. */
  lib?: AppLibrary;
  /** Extra writes (settings record). */
  extra?: PlannedWrite[];
  result: R;
}

export interface WriteRunContext {
  store: FlipwiseWriteStore;
  deviceId?: string;
  now?: () => number;
  newOpId?: () => string;
}

export interface WriteRunOptions {
  tool: string;
  dryRun: boolean;
  idempotencyKey?: string;
  /** Arguments that define the request (hashed to detect a reused key with different input). */
  args: unknown;
}

export interface WriteSummary {
  dryRun: boolean;
  opId: string;
  writes: number;
  commits: number;
  attempts: number;
  /** Records that would change / changed, by kind. */
  upserts: number;
  tombstones: number;
  replayed?: true;
  preview?: Array<{ op: 'upsert' | 'delete' | 'settings'; key: string }>;
}

const idemPath = (tool: string, key: string) => `${IDEMPOTENCY_COLLECTION}/idem-${sha256Hex(`${tool}\u0000${key}`).slice(0, 40)}`;

function randomOpId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return `op-${c?.randomUUID ? c.randomUUID() : Math.random().toString(36).slice(2)}`;
}

/**
 * Run one write tool: snapshot -> mutate -> diff -> chunked precondition commits, re-planning on
 * conflicts. A re-plan after a partial commit is safe: already-applied records hash-match and are
 * skipped. With an idempotency key the result is stored in the last commit, so a retry with the
 * same key returns the stored result instead of writing again.
 */
export async function runWrite<R>(
  ctx: WriteRunContext,
  opts: WriteRunOptions,
  mutate: (snap: Snapshot) => MutationOutput<R>,
): Promise<{ summary: WriteSummary; result: R }> {
  const dev = ctx.deviceId ?? DEFAULT_MCP_DEVICE_ID;
  const now = ctx.now ?? Date.now;
  const opId = (ctx.newOpId ?? randomOpId)();
  const argsHash = hashValue(opts.args);
  const idem = opts.idempotencyKey && !opts.dryRun ? idemPath(opts.tool, opts.idempotencyKey) : null;

  for (let attempt = 1; ; attempt++) {
    if (idem) {
      const prior = await ctx.store.getDoc(idem);
      if (prior) {
        if (prior.doc.data.argsHash !== argsHash)
          throw new WriteToolError(`idempotency_key "${opts.idempotencyKey}" was already used for ${String(prior.doc.data.tool)} with different arguments. Use a new key.`);
        const stored = JSON.parse(String(prior.doc.data.result ?? '{}')) as { summary: WriteSummary; result: R };
        return { summary: { ...stored.summary, replayed: true }, result: stored.result };
      }
    }
    const snap = buildSnapshot(await ctx.store.listRecordsVersioned());
    const out = mutate(snap);
    const t = now();
    const writes = sortWrites([
      ...(out.extra ?? []),
      ...(out.lib ? diffWrites(snap, out.lib, { now: t, dev, opId }) : []),
    ]);
    const summary: WriteSummary = {
      dryRun: opts.dryRun,
      opId,
      writes: writes.length,
      commits: 0,
      attempts: attempt,
      upserts: writes.filter((w) => w.kind === 'upsert').length,
      tombstones: writes.filter((w) => w.kind === 'delete').length,
    };
    if (opts.dryRun) {
      summary.preview = writes.slice(0, 50).map((w) => ({ op: w.kind === 'delete' ? 'delete' : w.kind === 'settings' ? 'settings' : 'upsert', key: w.key }));
      return { summary, result: out.result };
    }
    const chunks = chunkWrites(writes);
    if (idem) {
      const record = { summary: { ...summary, commits: Math.max(1, chunks.length) }, result: out.result };
      const meta = planned(idem, 'meta', idem, { tool: opts.tool, key: opts.idempotencyKey, argsHash, opId, at: new Date(t).toISOString(), result: JSON.stringify(record) }, false);
      const last = chunks[chunks.length - 1];
      if (last && last.length < MAX_BATCH_WRITES && last.reduce((n, w) => n + w.bytes, 0) + meta.bytes <= MAX_BATCH_BYTES) last.push(meta);
      else chunks.push([meta]);
    }
    try {
      for (const batch of chunks) {
        await ctx.store.commit(batch);
        summary.commits++;
      }
      return { summary, result: out.result };
    } catch (e) {
      if (!(e instanceof CommitConflictError) || attempt >= MAX_ATTEMPTS) {
        if (e instanceof CommitConflictError)
          throw new WriteToolError(`Your Flipwise data kept changing during the write (${attempt} attempts). Try again in a moment.`);
        throw e;
      }
      // Someone (a device, another tool call) wrote in between: re-read and re-plan.
    }
  }
}
