/**
 * Firestore REST v1 read-only client.
 * Uses only standard `fetch` (no Node-only APIs, no Firebase Admin SDK).
 * Authenticates every request with `Authorization: Bearer <Firebase ID token>`,
 * so `firestore.rules` (`request.auth.uid == uid`) is enforced natively.
 */
import { fromFirestoreDocument, type FirestoreRestDocument } from './decoder.js';
import type { CloudDoc, FlipwiseDataSource, TokenProvider } from './types.js';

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

export class FirestoreRestClient implements FlipwiseDataSource {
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
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.pageSize = Math.min(300, Math.max(1, options.pageSize ?? 300));
    this.maxPages = Math.max(1, options.maxPages ?? 100);
  }

  private collectionUrl(uid: string, subcollection: 'records' | 'reviews'): string {
    const project = encodeURIComponent(this.projectId);
    const user = encodeURIComponent(uid);
    return `${this.baseUrl}/projects/${project}/databases/(default)/documents/users/${user}/${subcollection}`;
  }

  async listCollection(subcollection: 'records' | 'reviews'): Promise<CloudDoc[]> {
    const { idToken, uid } = await this.getToken();
    const out: CloudDoc[] = [];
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
          if (decoded) out.push(decoded);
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
}
