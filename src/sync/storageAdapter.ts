/**
 * MediaCloudAdapter over Firebase Cloud Storage.
 * Blobs are content-addressed under `users/{uid}/media/{sha256}` so identical media files
 * deduplicate across filenames and decks, and are immutable once uploaded.
 */
import {
  getBytes,
  getMetadata,
  ref,
  uploadBytes,
  type FirebaseStorage,
} from 'firebase/storage';
import { isMissingBucketMessage, MAX_MEDIA_BYTES, type MediaCloudAdapter } from './media';

const blobPath = (uid: string, hash: string) => `users/${uid}/media/${hash}`;

function isNotFound(e: unknown): boolean {
  const err = e as {
    code?: string;
    serverResponse?: string;
    customData?: { serverResponse?: string };
    message?: string;
  } | null;
  if (err?.code !== 'storage/object-not-found') return false;
  const detail = `${err.serverResponse ?? ''} ${err.customData?.serverResponse ?? ''} ${err.message ?? ''}`;
  // Firebase Storage SDK maps any HTTP 404 on getMetadata/getBytes to storage/object-not-found;
  // let missing-bucket / unprovisioned-Storage responses surface so sync can disable retries cleanly.
  return !isMissingBucketMessage(detail);
}

export function firebaseStorageAdapter(storage: FirebaseStorage): MediaCloudAdapter {
  return {
    async exists(uid, hash) {
      try {
        await getMetadata(ref(storage, blobPath(uid, hash)));
        return true;
      } catch (e) {
        if (isNotFound(e)) return false;
        throw e;
      }
    },
    async upload(uid, hash, bytes, mime) {
      await uploadBytes(ref(storage, blobPath(uid, hash)), bytes, {
        contentType: mime,
        cacheControl: 'public, max-age=31536000, immutable',
      });
    },
    async download(uid, hash) {
      try {
        const buf = await getBytes(ref(storage, blobPath(uid, hash)), MAX_MEDIA_BYTES);
        return new Uint8Array(buf);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },
  };
}
