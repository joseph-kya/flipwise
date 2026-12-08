/**
 * Pure media sync domain: content hashing (SHA-256), media manifest records,
 * card reference extraction, and content-deduped upload/download planning.
 * No Firebase imports and no I/O.
 */
import { mediaType } from '../anki/mediaType';
import { stableCardId, type ImportedCard } from '../anki/types';
import type { Subject } from '../demoSubjects';

export interface MediaManifest {
  /** SHA-256 hex digest (64 lowercase hex chars) of the raw media bytes. */
  hash: string;
  /** Original Anki media filename (also the Firestore `media~<encoded>` record id). */
  filename: string;
  /** Raw byte length. */
  size: number;
  /** MIME type derived from filename. */
  mime: string;
  /** Sorted unique card stableIds referencing this media filename (may be empty). */
  refs: string[];
}

export interface MediaCloudAdapter {
  /** Check whether a content-addressed blob already exists in cloud storage. */
  exists(uid: string, hash: string): Promise<boolean>;
  /** Upload a content-addressed blob to `users/{uid}/media/{hash}`. */
  upload(uid: string, hash: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** Download a content-addressed blob from `users/{uid}/media/{hash}` (null if absent). */
  download(uid: string, hash: string): Promise<Uint8Array | null>;
}

/** Max individual media file size (20 MiB, mirrored in storage.rules). */
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
/** Bounded background transfer concurrency to respect network & free-tier limits. */
export const MEDIA_CONCURRENCY = 3;
export const SHA256_RE = /^[a-f0-9]{64}$/;

/** Initial exponential backoff for transient network / Storage errors (5 s). */
export const MEDIA_RETRY_BASE_MS = 5_000;
/** Cap for exponential backoff on transient network / Storage errors (30 min). */
export const MEDIA_RETRY_MAX_MS = 30 * 60_000;
/** Initial backoff for quota-exceeded errors (5 min), capped at 60 min. */
export const MEDIA_QUOTA_BASE_MS = 5 * 60_000;
export const MEDIA_QUOTA_MAX_MS = 60 * 60_000;
/** Re-probe interval after permanent Storage errors (unauthorized / bucket-not-found): 6 hours. */
export const MEDIA_PERMANENT_REPROBE_MS = 6 * 60 * 60_000;
export const MEDIA_UNAVAILABLE_MESSAGE = 'Media isn’t syncing — it stays on this device.';

export type MediaFailureReason =
  | 'unconfigured'
  | 'unauthorized'
  | 'bucket-not-found'
  | 'quota'
  | 'network';

export interface MediaErrorClassification {
  reason: Exclude<MediaFailureReason, 'unconfigured'>;
  /** Stop retrying for the rest of the session (re-probe only after a long interval or restart). */
  permanent: boolean;
  /** Abort remaining blobs in the current batch instead of hammering Storage. */
  abortBatch: boolean;
}

export type MediaSyncState =
  | { kind: 'ok' }
  | { kind: 'unconfigured' }
  | {
      kind: 'backoff';
      reason: 'quota' | 'network';
      attempts: number;
      nextRetryAt: number;
    }
  | {
      kind: 'disabled';
      reason: 'unauthorized' | 'bucket-not-found';
      reprobeAt: number;
    };

const UNAUTHORIZED_CODES = new Set([
  'storage/unauthorized',
  'storage/unauthenticated',
  'storage/unauthorized-app',
  'permission-denied',
]);

const BUCKET_NOT_FOUND_CODES = new Set([
  'storage/bucket-not-found',
  'storage/project-not-found',
  'storage/no-default-bucket',
  'storage/invalid-default-bucket',
  'storage/invalid-url',
  'storage/unsupported-environment',
  'storage/app-deleted',
]);

const QUOTA_CODES = new Set([
  'storage/quota-exceeded',
  'resource-exhausted',
]);

const MISSING_BUCKET_RE = /no\s+such\s+bucket|bucket[^\n]{0,160}(?:not\s+(?:found|exist)|does\s+not\s+exist)|storage\s+has\s+not\s+been\s+set\s+up/i;

export function isMissingBucketMessage(text: string): boolean {
  return MISSING_BUCKET_RE.test(text);
}

/**
 * Classify a Cloud Storage adapter error so media sync degrades cleanly:
 * - unauthorized / unauthenticated / bucket-not-found / unprovisioned Spark bucket -> permanent (session stop)
 * - quota exceeded -> longer exponential backoff
 * - network / timeout / transient -> exponential backoff with cap
 */
export function classifyMediaError(
  error: unknown,
  op: 'exists' | 'upload' | 'download' = 'upload',
): MediaErrorClassification {
  const err = error as {
    code?: string;
    status?: number;
    status_?: number;
    serverResponse?: string;
    customData?: { serverResponse?: string };
    message?: string;
  } | null;
  const code = typeof err?.code === 'string' ? err.code : '';
  const status = typeof err?.status === 'number'
    ? err.status
    : typeof err?.status_ === 'number'
      ? err.status_
      : 0;
  const detail = `${err?.serverResponse ?? ''} ${err?.customData?.serverResponse ?? ''} ${err?.message ?? ''}`;

  if (UNAUTHORIZED_CODES.has(code) || status === 401 || status === 403) {
    return { reason: 'unauthorized', permanent: true, abortBatch: true };
  }
  if (BUCKET_NOT_FOUND_CODES.has(code) || isMissingBucketMessage(detail)) {
    return { reason: 'bucket-not-found', permanent: true, abortBatch: true };
  }
  if (QUOTA_CODES.has(code) || status === 402 || status === 429) {
    return { reason: 'quota', permanent: false, abortBatch: true };
  }
  // On upload, HTTP 404 or object-not-found cannot mean "missing object" — it means the bucket/endpoint does not exist.
  if (op === 'upload' && (code === 'storage/object-not-found' || status === 404)) {
    return { reason: 'bucket-not-found', permanent: true, abortBatch: true };
  }
  return { reason: 'network', permanent: false, abortBatch: true };
}

/** Capped exponential backoff delay for retryable media storage errors. */
export function mediaBackoffDelayMs(reason: 'quota' | 'network', attempts: number): number {
  const base = reason === 'quota' ? MEDIA_QUOTA_BASE_MS : MEDIA_RETRY_BASE_MS;
  const max = reason === 'quota' ? MEDIA_QUOTA_MAX_MS : MEDIA_RETRY_MAX_MS;
  const exp = Math.max(0, Math.min(20, attempts - 1));
  return Math.min(base * 2 ** exp, max);
}

// ---------------------------------------------------------------------------
// Synchronous FIPS 180-4 SHA-256 (works inside IndexedDB transactions and all JS runtimes)

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const hashCache = new WeakMap<Uint8Array, string>();

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** Compute lowercase hex SHA-256 of raw bytes (cached per Uint8Array instance). */
export function sha256Hex(bytes: Uint8Array): string {
  const cached = hashCache.get(bytes);
  if (cached !== undefined) return cached;

  const len = bytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x1_0000_0000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) & ~63);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const hex = [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, '0')).join('');
  hashCache.set(bytes, hex);
  return hex;
}

// ---------------------------------------------------------------------------
// Manifest construction, validation & card reference extraction

const IMG_SRC_RE = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
const SOUND_RE = /\[sound:([^\]]+)\]/gi;
const EXTERNAL_URL_RE = /^(?:https?:|data:|blob:|mailto:|obsidian:)/i;

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function normalizeMediaRef(raw: string): string | null {
  const trimmed = decodeHtmlEntities(raw.trim());
  if (!trimmed || EXTERNAL_URL_RE.test(trimmed)) return null;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

/** Extract all local image and audio filenames referenced in an HTML/Anki text string. */
export function extractMediaNames(text: string): string[] {
  const out = new Set<string>();
  let match: RegExpExecArray | null;
  IMG_SRC_RE.lastIndex = 0;
  while ((match = IMG_SRC_RE.exec(text)) !== null) {
    const name = normalizeMediaRef(match[1] ?? match[2] ?? match[3] ?? '');
    if (name) out.add(name);
  }
  SOUND_RE.lastIndex = 0;
  while ((match = SOUND_RE.exec(text)) !== null) {
    const name = normalizeMediaRef(match[1] ?? '');
    if (name) out.add(name);
  }
  return [...out];
}

/** Map each referenced media filename to sorted, unique card stableIds. */
export function collectMediaRefs(subjects: readonly Subject[]): Map<string, string[]> {
  const map = new Map<string, Set<string>>();
  const add = (name: string, cardId: string) => {
    let set = map.get(name);
    if (!set) map.set(name, (set = new Set()));
    set.add(cardId);
  };
  for (const s of subjects) {
    for (const l of s.lectures) {
      for (const c of l.cards) {
        const cardId = stableCardId(s.id, l.id, c);
        const imported = c as Partial<ImportedCard>;
        const texts = [
          c.front,
          c.back,
          ...(c.source ? [c.source] : []),
          ...Object.values(imported.fields ?? {}),
          ...Object.values(imported.extra ?? {}),
        ];
        for (const t of texts) {
          if (typeof t !== 'string' || (!t.includes('<img') && !t.includes('<IMG') && !t.includes('[sound:'))) continue;
          for (const name of extractMediaNames(t)) add(name, cardId);
        }
      }
    }
  }
  const out = new Map<string, string[]>();
  for (const [name, set] of map) out.set(name, [...set].sort());
  return out;
}

export function buildMediaManifest(
  filename: string,
  bytes: Uint8Array,
  refs: readonly string[] = [],
): MediaManifest {
  return {
    hash: sha256Hex(bytes),
    filename,
    size: bytes.byteLength,
    mime: mediaType(filename),
    refs: [...new Set(refs)].sort(),
  };
}

export function parseMediaManifest(raw: unknown): MediaManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.hash !== 'string' || !SHA256_RE.test(o.hash) ||
    typeof o.filename !== 'string' || !o.filename ||
    typeof o.size !== 'number' || !Number.isSafeInteger(o.size) || o.size < 0 ||
    typeof o.mime !== 'string' || !o.mime
  ) return null;
  const refs = Array.isArray(o.refs) && o.refs.every((r) => typeof r === 'string')
    ? [...new Set(o.refs as string[])].sort()
    : [];
  return { hash: o.hash, filename: o.filename, size: o.size, mime: o.mime, refs };
}

/** Find bytes already stored locally under any filename matching `hash` (local content dedupe). */
export function findLocalBytesByHash(
  media: Record<string, Uint8Array> | undefined,
  hash: string,
): Uint8Array | null {
  if (!media) return null;
  for (const bytes of Object.values(media)) {
    if (bytes instanceof Uint8Array && sha256Hex(bytes) === hash) return bytes;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Content-deduped upload / download planning

export interface MediaUploadJob {
  hash: string;
  bytes: Uint8Array;
  mime: string;
  filenames: string[];
}

export interface MediaUploadPlan {
  toUpload: MediaUploadJob[];
  /** Filenames whose bytes exceed MAX_MEDIA_BYTES; skipped without aborting sync. */
  oversize: string[];
}

export interface MediaDownloadJob {
  hash: string;
  size: number;
  mime: string;
  filenames: string[];
}

export interface MediaDownloadPlan {
  /** Missing filenames that can be fulfilled from identical local bytes under another name (0 network). */
  localCopies: Array<{ filename: string; hash: string; bytes: Uint8Array }>;
  toDownload: MediaDownloadJob[];
  /** Filenames whose declared manifest size exceeds MAX_MEDIA_BYTES. */
  oversize: string[];
}

export interface MediaPlanState {
  data: { media?: Record<string, Uint8Array> } | null;
  meta: {
    records: Record<string, { u: number; del?: true; dirty?: true }>;
    media?: Record<string, MediaManifest>;
    uploadedMediaHashes?: string[];
  };
}

const MEDIA_PREFIX = 'media~';
const mediaKey = (filename: string) => `${MEDIA_PREFIX}${encodeURIComponent(filename)}`;

/**
 * Plan unique content-addressed blobs that need uploading before their `media~*` manifests can push.
 * Deduplicates by SHA-256 hash and skips hashes already confirmed uploaded.
 */
export function planMediaUploads(state: MediaPlanState): MediaUploadPlan {
  const confirmed = new Set(state.meta.uploadedMediaHashes ?? []);
  const byHash = new Map<string, MediaUploadJob>();
  const oversize: string[] = [];
  const manifests = state.meta.media ?? {};

  for (const [filename, manifest] of Object.entries(manifests)) {
    const rec = state.meta.records[mediaKey(filename)];
    if (!rec || !rec.dirty || rec.del || rec.u <= 0) continue;
    if (confirmed.has(manifest.hash)) continue;
    const local = state.data?.media?.[filename];
    const bytes = local && sha256Hex(local) === manifest.hash
      ? local
      : findLocalBytesByHash(state.data?.media, manifest.hash);
    if (!bytes) continue;
    if (bytes.byteLength > MAX_MEDIA_BYTES) {
      oversize.push(filename);
      continue;
    }
    const existing = byHash.get(manifest.hash);
    if (existing) existing.filenames.push(filename);
    else byHash.set(manifest.hash, { hash: manifest.hash, bytes, mime: manifest.mime, filenames: [filename] });
  }
  return { toUpload: [...byHash.values()], oversize };
}

/**
 * Plan missing remote media blobs to download for this device.
 * Deduplicates by SHA-256 hash and fulfills matching local hashes with zero network calls.
 */
export function planMediaDownloads(state: MediaPlanState): MediaDownloadPlan {
  const localCopies: Array<{ filename: string; hash: string; bytes: Uint8Array }> = [];
  const byHash = new Map<string, MediaDownloadJob>();
  const oversize: string[] = [];
  const manifests = state.meta.media ?? {};
  const localMedia = state.data?.media;

  for (const [filename, manifest] of Object.entries(manifests)) {
    const rec = state.meta.records[mediaKey(filename)];
    if (rec?.del) continue;
    const cur = localMedia?.[filename];
    if (cur instanceof Uint8Array && sha256Hex(cur) === manifest.hash) continue;
    const localMatch = findLocalBytesByHash(localMedia, manifest.hash);
    if (localMatch) {
      localCopies.push({ filename, hash: manifest.hash, bytes: localMatch });
      continue;
    }
    if (manifest.size > MAX_MEDIA_BYTES) {
      oversize.push(filename);
      continue;
    }
    const existing = byHash.get(manifest.hash);
    if (existing) existing.filenames.push(filename);
    else byHash.set(manifest.hash, { hash: manifest.hash, size: manifest.size, mime: manifest.mime, filenames: [filename] });
  }
  return { localCopies, toDownload: [...byHash.values()], oversize };
}
