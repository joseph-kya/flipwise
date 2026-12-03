export type Provider = 'gemini' | 'openrouter';
/** 'auto': OpenRouter when it is connected, otherwise Gemini (Gemini's free tier often fails). */
export type ProviderChoice = Provider | 'auto';
export type Feature = 'chat' | 'quiz' | 'test';
export interface AiSettings {
  enabled: boolean;
  embeddings?: boolean;
  /** A saved 'gemini' or 'openrouter' is the student's explicit pick and is always kept. */
  provider: ProviderChoice;
  models: Partial<Record<Feature, string>>;
  /** One-time fixes already applied to these settings. */
  migrated?: string[];
}
export const defaultSettings: AiSettings = {
  enabled: false,
  provider: 'auto',
  models: {},
  // New settings start migrated, so a Lite pick made on a fresh install is never reset.
  migrated: ['lite-to-automatic'],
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
/**
 * The provider requests go to. Automatic prefers OpenRouter, then Gemini. An explicit pick is kept
 * whenever its key is there; only a pick with no key falls through to the one that is connected.
 */
export async function resolveProvider(choice: ProviderChoice): Promise<Provider> {
  const order: Provider[] =
    choice === 'gemini' ? ['gemini', 'openrouter'] : ['openrouter', 'gemini'];
  for (const provider of order) if (await getKey(provider)) return provider;
  return order[0];
}
/**
 * Lite used to be the automatic pick, and a Lite id could end up saved without the student ever
 * choosing it. Once, reset a saved Flash-Lite choice to Automatic; a Lite pick made after this
 * migration is respected.
 */
const liteReset = 'lite-to-automatic';
export async function getAiSettings(): Promise<AiSettings> {
  const stored = await readLocal<AiSettings>('settings');
  const settings: AiSettings = { ...defaultSettings, ...stored };
  if (!stored || stored.migrated?.includes(liteReset)) return settings;
  const models = Object.fromEntries(
    Object.entries(settings.models ?? {}).filter(([, id]) => !/flash-lite/.test(id ?? '')),
  ) as AiSettings['models'];
  const migrated = { ...settings, models, migrated: [...(stored.migrated ?? []), liteReset] };
  await writeLocal('settings', migrated);
  return migrated;
}
