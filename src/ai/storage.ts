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
const liteReset = 'lite-to-automatic';
const providerAuto = 'provider-to-auto';
export const defaultSettings: AiSettings = {
  enabled: false,
  provider: 'auto',
  models: {},
  // New settings start migrated, so explicit picks made on a fresh install are never reset.
  migrated: [liteReset, providerAuto],
};
export const AI_DATABASE_NAME = 'flipwise-ai';

/** Separate device-only database. Never enters deck, settings-sync or review payloads. */
export async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(AI_DATABASE_NAME, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('local'))
        request.result.createObjectStore('local');
      if (!request.result.objectStoreNames.contains('vectors'))
        request.result.createObjectStore('vectors', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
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
 * Pure provider resolution given which providers have keys saved on this device.
 * Automatic prefers OpenRouter, then Gemini. An explicit pick is kept whenever its key is there;
 * only a pick with no key falls through to the one that is connected.
 */
export function resolveProviderChoice(
  choice: ProviderChoice,
  connected: Record<Provider, boolean>,
): Provider | null {
  const order: Provider[] =
    choice === 'gemini' ? ['gemini', 'openrouter'] : ['openrouter', 'gemini'];
  return order.find((provider) => connected[provider]) ?? null;
}

/**
 * The provider requests go to. Automatic prefers OpenRouter, then Gemini. An explicit pick is kept
 * whenever its key is there; only a pick with no key falls through to the one that is connected.
 */
export async function resolveProvider(choice: ProviderChoice): Promise<Provider> {
  const order: Provider[] =
    choice === 'gemini' ? ['gemini', 'openrouter'] : ['openrouter', 'gemini'];
  const [hasOpenRouter, hasGemini] = await Promise.all([
    getKey('openrouter').then(Boolean),
    getKey('gemini').then(Boolean),
  ]);
  return (
    resolveProviderChoice(choice, {
      openrouter: hasOpenRouter,
      gemini: hasGemini,
    }) ?? order[0]
  );
}
/**
 * One-time migrations on stored AI settings:
 * 1. `lite-to-automatic`: Lite used to be the automatic pick, and a Lite id could end up saved
 *    without the student ever choosing it. Reset once; a later explicit Lite pick is respected.
 * 2. `provider-to-auto`: Before 'auto' existed, defaultSettings had `provider: 'gemini'`, so
 *    toggling AI on or changing any setting persisted `provider: 'gemini'` implicitly. Reset once
 *    to 'auto' so connecting OpenRouter actually uses OpenRouter; a later explicit Gemini pick is
 *    respected.
 */
export async function getAiSettings(): Promise<AiSettings> {
  const stored = await readLocal<AiSettings>('settings');
  if (!stored) return { ...defaultSettings };
  let settings: AiSettings = { ...defaultSettings, ...stored };
  const applied = new Set(stored.migrated ?? []);
  let changed = false;

  if (!applied.has(liteReset)) {
    const models = Object.fromEntries(
      Object.entries(settings.models ?? {}).filter(
        ([, id]) => !/flash-lite/.test(id ?? ''),
      ),
    ) as AiSettings['models'];
    settings = { ...settings, models };
    applied.add(liteReset);
    changed = true;
  }

  if (!applied.has(providerAuto)) {
    if (settings.provider === 'gemini') {
      settings = { ...settings, provider: 'auto' };
    }
    applied.add(providerAuto);
    changed = true;
  }

  if (!changed) return settings;
  const migrated: AiSettings = { ...settings, migrated: [...applied] };
  await writeLocal('settings', migrated);
  return migrated;
}
