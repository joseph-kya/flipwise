import { AI_DATABASE_NAME } from '../ai/storage';
import { REVIEW_DATABASE_NAME } from '../reviewStorage';
import { BACKUPS_DATABASE_NAME } from '../safety/dailyBackup';
import { SOURCES_DATABASE_NAME } from '../sources/store';

export const FLIPWISE_DATABASES = [
  REVIEW_DATABASE_NAME,
  SOURCES_DATABASE_NAME,
  AI_DATABASE_NAME,
  BACKUPS_DATABASE_NAME,
] as const;

export function clearFlipwiseKeys(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): void {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith('flipwise')) storage.removeItem(key);
  }
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(new Error('Couldn’t clear device storage. Please try again.'));
    request.onblocked = () => reject(new Error('Close other Flipwise tabs or windows, then try again.'));
  });
}

export async function clearDeviceData(): Promise<void> {
  if (typeof indexedDB !== 'undefined') {
    await Promise.all(FLIPWISE_DATABASES.map(deleteDatabase));
  }
  clearFlipwiseKeys(localStorage);
  clearFlipwiseKeys(sessionStorage);
}
