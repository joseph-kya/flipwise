export type Provider = 'gemini' | 'openrouter';
export type Feature = 'chat' | 'quiz' | 'test';
export interface AiSettings {
  enabled: boolean;
  embeddings?: boolean;
  provider: Provider;
  models: Partial<Record<Feature, string>>;
}
export const defaultSettings: AiSettings = {
  enabled: false,
  provider: 'gemini',
  models: {},
};
/** Separate device-only database. Never enters deck, settings-sync or review payloads. */
export async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('flipwise-ai', 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('local'))
        request.result.createObjectStore('local');
      if (!request.result.objectStoreNames.contains('vectors'))
        request.result.createObjectStore('vectors', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Device storage unavailable'));
  });
}
export async function readLocal<T>(id: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('local');
    const request = tx.objectStore('local').get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Could not read device storage'));
    tx.oncomplete = () => db.close();
  });
}
export async function writeLocal(id: string, value: unknown): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('local', 'readwrite');
    if (value === undefined) tx.objectStore('local').delete(id);
    else tx.objectStore('local').put(value, id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(new Error('Could not save on this device'));
    };
  });
}
export const getKey = (provider: Provider) =>
  readLocal<string>(`key:${provider}`);
export const setKey = (provider: Provider, key?: string) =>
  writeLocal(`key:${provider}`, key);
export const getAiSettings = async () => ({
  ...defaultSettings,
  ...(await readLocal<AiSettings>('settings')),
});
