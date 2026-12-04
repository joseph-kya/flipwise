/**
 * Firestore REST v1 client (reads; writes via documents:commit when write tools are enabled).
 * Uses only standard `fetch` (no Node-only APIs, no Firebase Admin SDK).
 * Authenticates every request with `Authorization: Bearer <Firebase ID token>`,
 * so `firestore.rules` (`request.auth.uid == uid`) is enforced natively.
 */
import { fromFirestoreDocument, type FirestoreRestDocument } from './decoder.js';
import type { CloudDoc, FlipwiseDataSource, TokenProvider } from './types.js';
import { toFirestoreFields } from './firestoreValue.js';

/** A record doc plus the Firestore `updateTime` used as a commit precondition. */
export interface VersionedDoc {
  doc: CloudDoc;
  updateTime: string;
}

/** One document write inside an atomic commit. `data: null` is not allowed (no hard deletes). */
export interface RestWrite {
  /** Path below `users/{uid}/`, e.g. `records/card~x` or `mcp/idem-abc`. */
  path: string;
  data: Record<string, unknown>;
  /** `false` = must not exist; string = must still have this updateTime; undefined = none. */
  precondition?: false | string;
}

/** Read + atomic-commit surface used by the write tools (REST client, or an in-memory fake). */
export interface FlipwiseWriteStore {
  uid(): Promise<string>;
  listRecordsVersioned(): Promise<VersionedDoc[]>;
  getDoc(path: string): Promise<VersionedDoc | null>;
  /** Atomic: all writes apply or none. Stamps `srv` with the server time. Max 500 writes. */
  commit(writes: readonly RestWrite[]): Promise<void>;
}

/** A failed precondition (someone wrote in between): callers re-read and retry. */
export class CommitConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommitConflictError';
  }
}

export const PROD_FIRESTORE_BASE_URL = 'https://firestore.googleapis.com/v1';
export const EMULATOR_FIRESTORE_BASE_URL = 'http://127.0.0.1:8080/v1';

export interface FirestoreRestClientOptions {
  projectId: string;
  getToken: TokenProvider;
  /** Override base URL (e.g. `http://127.0.0.1:8080/v1` for the Firebase emulator). */
  baseUrl?: string;
  /** Optional custom fetch implementation (for testing or custom runtimes). */
  fetchImpl?: typeof fetch;
  /** Documents per page (Firestore REST max is 300 for listDocuments). */
  pageSize?: number;
  /** Defensive cap on pages fetched per collection to prevent runaway loops. */
  maxPages?: number;
}

export class FirestoreRestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'FirestoreRestError';
    this.status = status;
    this.code = code;
  }
}

interface ListDocumentsResponse {
  documents?: FirestoreRestDocument[];
  nextPageToken?: string;
  error?: { code?: number; message?: string; status?: string };
}

export class FirestoreRestClient implements FlipwiseDataSource, FlipwiseWriteStore {
  private readonly projectId: string;
  private readonly getToken: TokenProvider;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pageSize: number;
  private readonly maxPages: number;

  constructor(options: FirestoreRestClientOptions) {
    if (!options.projectId.trim()) {
      throw new Error('FirestoreRestClient requires a non-empty projectId');
    }
    this.projectId = options.projectId.trim();
    this.getToken = options.getToken;
    this.baseUrl = (options.baseUrl ?? PROD_FIRESTORE_BASE_URL).replace(/\/+$/, '');
    // Bound wrapper: Workers throw "Illegal invocation" when fetch is called as a method of another object.
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.pageSize = Math.min(300, Math.max(1, options.pageSize ?? 300));
    this.maxPages = Math.max(1, options.maxPages ?? 100);
  }

  private collectionUrl(uid: string, subcollection: 'records' | 'reviews'): string {
    const project = encodeURIComponent(this.projectId);
    const user = encodeURIComponent(uid);
    return `${this.baseUrl}/projects/${project}/databases/(default)/documents/users/${user}/${subcollection}`;
  }

  async listCollection(subcollection: 'records' | 'reviews'): Promise<CloudDoc[]> {
    return (await this.listVersioned(subcollection)).map((v) => v.doc);
  }

  private async listVersioned(subcollection: 'records' | 'reviews'): Promise<VersionedDoc[]> {
    const { idToken, uid } = await this.getToken();
    const out: VersionedDoc[] = [];
    let pageToken: string | undefined;

    for (let page = 0; page < this.maxPages; page++) {
      const url = new URL(this.collectionUrl(uid, subcollection));
      url.searchParams.set('pageSize', String(this.pageSize));
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const res = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
          Accept: 'application/json',
        },
      });

      if (res.status === 404) {
        return out;
      }

      const body = (await res.json().catch(() => ({}))) as ListDocumentsResponse;

      if (!res.ok) {
        const apiStatus = body.error?.status;
        const apiMessage = body.error?.message ?? res.statusText ?? 'Firestore request failed';
        if (res.status === 401) {
          throw new FirestoreRestError(
            `Authentication rejected by Firestore (${apiMessage}). Run \`flipwise-mcp login\` to sign in again.`,
            res.status,
            apiStatus ?? 'UNAUTHENTICATED',
          );
        }
        if (res.status === 403) {
          throw new FirestoreRestError(
            `Permission denied reading users/${uid}/${subcollection} (${apiMessage}). Check your account and Firestore rules.`,
            res.status,
            apiStatus ?? 'PERMISSION_DENIED',
          );
        }
        throw new FirestoreRestError(
          `Firestore REST error (${res.status}): ${apiMessage}`,
          res.status,
          apiStatus,
        );
      }

      if (Array.isArray(body.documents)) {
        for (const rawDoc of body.documents) {
          const decoded = fromFirestoreDocument(rawDoc);
          if (decoded) out.push({ doc: decoded, updateTime: rawDoc.updateTime ?? '' });
        }
      }

      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }

    return out;
  }

  fetchRecords(): Promise<CloudDoc[]> {
    return this.listCollection('records');
  }

  fetchReviews(): Promise<CloudDoc[]> {
    return this.listCollection('reviews');
  }

  fetchReviewsVersioned(): Promise<VersionedDoc[]> {
    return this.listVersioned('reviews');
  }

  async uid(): Promise<string> {
    return (await this.getToken()).uid;
  }

  listRecordsVersioned(): Promise<VersionedDoc[]> {
    return this.listVersioned('records');
  }

  /**
   * Docs whose server stamp `srv` is at or after `sinceMs` (every writer stamps it; nothing is
   * hard-deleted). Bills one read per returned doc (one if none), instead of one per library doc.
   */
  async listChangedSince(subcollection: 'records' | 'reviews', sinceMs: number): Promise<VersionedDoc[]> {
    const { idToken, uid } = await this.getToken();
    const parent = `${this.baseUrl}/${this.docName(encodeURIComponent(uid), '').replace(/\/$/, '')}`;
    const res = await this.fetchImpl(`${parent}:runQuery`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: subcollection }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'srv' },
              op: 'GREATER_THAN_OR_EQUAL',
              value: { timestampValue: new Date(Math.max(0, sinceMs)).toISOString() },
            },
          },
          orderBy: [{ field: { fieldPath: 'srv' }, direction: 'ASCENDING' }],
        },
      }),
    });
    const body = (await res.json().catch(() => null)) as
      | Array<{ document?: FirestoreRestDocument }>
      | { error?: ListDocumentsResponse['error'] }
      | null;
    if (!res.ok || !Array.isArray(body)) {
      throw restError(res.status, (body as { error?: ListDocumentsResponse['error'] } | null)?.error, `querying users/${uid}/${subcollection}`);
    }
    const out: VersionedDoc[] = [];
    for (const row of body) {
      if (!row.document) continue;
      const doc = fromFirestoreDocument(row.document);
      if (doc) out.push({ doc, updateTime: row.document.updateTime ?? '' });
    }
    return out;
  }

  private docName(uid: string, path: string): string {
    return `projects/${this.projectId}/databases/(default)/documents/users/${uid}/${path}`;
  }

  async getDoc(path: string): Promise<VersionedDoc | null> {
    const { idToken, uid } = await this.getToken();
    const url = `${this.baseUrl}/${this.docName(encodeURIComponent(uid), path.split('/').map(encodeURIComponent).join('/'))}`;
    const res = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${idToken}`, Accept: 'application/json' } });
    if (res.status === 404) return null;
    const body = (await res.json().catch(() => ({}))) as FirestoreRestDocument & ListDocumentsResponse;
    if (!res.ok) throw restError(res.status, body.error, `reading users/${uid}/${path}`);
    const doc = fromFirestoreDocument(body);
    return doc ? { doc, updateTime: body.updateTime ?? '' } : null;
  }

  async commit(writes: readonly RestWrite[]): Promise<void> {
    if (writes.length === 0) return;
    if (writes.length > 500) throw new Error(`Commit of ${writes.length} writes exceeds Firestore's 500-write limit`);
    const { idToken, uid } = await this.getToken();
    const url = `${this.baseUrl}/projects/${encodeURIComponent(this.projectId)}/databases/(default)/documents:commit`;
    const body = {
      writes: writes.map((w) => ({
        update: { name: this.docName(uid, w.path), fields: toFirestoreFields(w.data) },
        // `srv` = server time, exactly like the app adapter's serverTimestamp().
        updateTransforms: [{ fieldPath: 'srv', setToServerValue: 'REQUEST_TIME' }],
        ...(w.precondition === false
          ? { currentDocument: { exists: false } }
          : typeof w.precondition === 'string' && w.precondition
            ? { currentDocument: { updateTime: w.precondition } }
            : {}),
      })),
    };
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return;
    const err = ((await res.json().catch(() => ({}))) as ListDocumentsResponse).error;
    const status = err?.status ?? '';
    if (['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED', 'NOT_FOUND'].includes(status) || res.status === 409) {
      throw new CommitConflictError(err?.message ?? 'Precondition failed');
    }
    throw restError(res.status, err, `writing users/${uid}`);
  }
}

function restError(status: number, err: ListDocumentsResponse['error'], what: string): FirestoreRestError {
  const msg = err?.message ?? 'Firestore request failed';
  if (status === 401)
    return new FirestoreRestError(`Authentication rejected by Firestore (${msg}). Run \`flipwise-mcp login\` to sign in again.`, status, 'UNAUTHENTICATED');
  if (status === 403)
    return new FirestoreRestError(`Permission denied ${what} (${msg}). Check your account and Firestore rules.`, status, 'PERMISSION_DENIED');
  return new FirestoreRestError(`Firestore REST error (${status}) ${what}: ${msg}`, status, err?.status);
}
