// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatHref, loadTurns, saveTurns, type ChatScope } from './chatScope';
import {
  MAX_THREADS_PER_SCOPE,
  MAX_TURNS_PER_THREAD,
  activeThread,
  chatStorageKey,
  deleteThread,
  deriveChatTitle,
  emptyChatStore,
  formatRelativeDate,
  loadChatStore,
  saveChatStore,
  setActiveThread,
  upsertThread,
} from './chatStore';

interface FakeTurn {
  question: string;
  text: string;
  sources: unknown[];
  status: 'done';
}

const turn = (question: string, text = `Answer to ${question}`): FakeTurn => ({
  question,
  text,
  sources: [],
  status: 'done',
});

const subjectScope: ChatScope = { kind: 'subject', subjectId: 'analysis-1' };
const lectureScope: ChatScope = { kind: 'subject', subjectId: 'analysis-1', lectureId: 'sequences' };
const noteScope: ChatScope = { kind: 'note', courseSlug: 'analysis-1', noteSlug: 'limits' };
const allScope: ChatScope = { kind: 'all' };

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

let mockLocalStorage: Storage;

beforeEach(() => {
  mockLocalStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: mockLocalStorage });
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('chatStorageKey & deriveChatTitle', () => {
  it('matches the legacy flipwise.chat:${chatHref(scope)} key for every scope kind', () => {
    for (const scope of [allScope, subjectScope, lectureScope, noteScope]) {
      expect(chatStorageKey(scope)).toBe(`flipwise.chat:${chatHref(scope)}`);
    }
  });

  it('derives compact single-line titles from the first question', () => {
    expect(deriveChatTitle([turn('  What is   a Cauchy\nsequence?  ')])).toBe('What is a Cauchy sequence?');
    expect(deriveChatTitle([])).toBe('New chat');
    const long = 'a'.repeat(100);
    const derived = deriveChatTitle(long);
    expect(derived.length).toBeLessThanOrEqual(72);
    expect(derived.endsWith('…')).toBe(true);
  });
});

describe('formatRelativeDate', () => {
  const now = new Date(2026, 11, 3, 16, 0, 0).getTime(); // Dec 3, 2026 16:00

  it('formats minutes, hours, yesterday, days, and short calendar dates', () => {
    expect(formatRelativeDate(now - 20_000, now)).toBe('Just now');
    expect(formatRelativeDate(now - 5 * 60_000, now)).toBe('5m ago');
    expect(formatRelativeDate(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(formatRelativeDate(now - 26 * 3_600_000, now)).toBe('Yesterday');
    expect(formatRelativeDate(now - 4 * 86_400_000, now)).toBe('4d ago');
    expect(formatRelativeDate(new Date(2026, 10, 18, 10, 0).getTime(), now)).toBe('Nov 18');
    expect(formatRelativeDate(new Date(2025, 10, 18, 10, 0).getTime(), now)).toBe('Nov 18, 2025');
  });
});

describe('migration from legacy single-array history', () => {
  it('migrates a legacy sessionStorage array into the first thread in localStorage without dropping turns', () => {
    const legacyKey = chatStorageKey(subjectScope);
    const legacyTurns = [turn('What is a limit?', 'Epsilon-delta.'), turn('Give an example', '1/n -> 0')];
    sessionStorage.setItem(legacyKey, JSON.stringify(legacyTurns));

    const now = 1_700_000_000_000;
    const store = loadChatStore<FakeTurn>(subjectScope, undefined, now);

    expect(store.version).toBe(1);
    expect(store.threads).toHaveLength(1);
    expect(store.activeId).toBe(store.threads[0].id);
    expect(store.threads[0].title).toBe('What is a limit?');
    expect(store.threads[0].turns).toEqual(legacyTurns);
    expect(store.threads[0].createdAt).toBe(now);
    expect(store.threads[0].updatedAt).toBe(now);

    // Persisted in localStorage under the same prefix and cleaned from sessionStorage.
    const persisted = JSON.parse(localStorage.getItem(legacyKey)!);
    expect(persisted.version).toBe(1);
    expect(persisted.threads).toHaveLength(1);
    expect(sessionStorage.getItem(legacyKey)).toBeNull();

    // Deleting the migrated thread does not resurrect it on reload.
    const cleared = deleteThread(store, store.threads[0].id);
    saveChatStore(subjectScope, cleared);
    const reloaded = loadChatStore<FakeTurn>(subjectScope);
    expect(reloaded.threads).toEqual([]);
    expect(reloaded.activeId).toBeNull();
  });

  it('migrates a legacy raw array if stored directly in localStorage', () => {
    const key = chatStorageKey(noteScope);
    localStorage.setItem(key, JSON.stringify([turn('Explain continuity')]));

    const store = loadChatStore<FakeTurn>(noteScope);
    expect(store.threads).toHaveLength(1);
    expect(store.threads[0].title).toBe('Explain continuity');
    expect(JSON.parse(localStorage.getItem(key)!).version).toBe(1);
  });

  it('keeps legacy sessionStorage intact if localStorage throws and still returns migrated thread', () => {
    const key = chatStorageKey(subjectScope);
    sessionStorage.setItem(key, JSON.stringify([turn('Private mode question')]));
    vi.spyOn(mockLocalStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    const store = loadChatStore<FakeTurn>(subjectScope);
    expect(store.threads).toHaveLength(1);
    expect(store.threads[0].title).toBe('Private mode question');
    expect(sessionStorage.getItem(key)).not.toBeNull();
  });

  it('handles corrupt JSON gracefully', () => {
    localStorage.setItem(chatStorageKey(allScope), '{not-json');
    expect(loadChatStore(allScope)).toEqual(emptyChatStore());
  });
});

describe('multi-thread store operations', () => {
  it('creates, updates, switches, and deletes threads while isolating scopes', () => {
    let store = emptyChatStore<FakeTurn>();
    store = upsertThread(store, null, [turn('First question')], 1000);
    const firstId = store.activeId!;
    expect(store.threads).toHaveLength(1);
    expect(store.threads[0].title).toBe('First question');

    // Start a new chat and ask a second question.
    store = setActiveThread(store, null);
    expect(store.activeId).toBeNull();
    store = upsertThread(store, store.activeId, [turn('Second question')], 2000);
    const secondId = store.activeId!;
    expect(store.threads.map((t) => t.id)).toEqual([secondId, firstId]);

    // Switch back to the first thread without changing its updatedAt order.
    store = setActiveThread(store, firstId);
    expect(activeThread(store)?.title).toBe('First question');
    expect(store.threads.map((t) => t.id)).toEqual([secondId, firstId]);

    // Adding a follow-up to the first thread bumps it to the top and keeps its original title.
    store = upsertThread(store, firstId, [turn('First question'), turn('Follow-up')], 3000);
    expect(store.threads.map((t) => t.id)).toEqual([firstId, secondId]);
    expect(store.threads[0].title).toBe('First question');
    expect(store.threads[0].turns).toHaveLength(2);

    saveChatStore(subjectScope, store);
    expect(loadChatStore(lectureScope).threads).toEqual([]);
    expect(loadChatStore<FakeTurn>(subjectScope).threads).toHaveLength(2);

    // Deleting an inactive thread keeps the active thread unchanged.
    store = deleteThread(store, secondId);
    expect(store.activeId).toBe(firstId);
    expect(store.threads).toHaveLength(1);

    // Deleting the active thread falls back to null when no threads remain.
    store = deleteThread(store, firstId);
    expect(store.activeId).toBeNull();
    expect(store.threads).toEqual([]);
  });

  it('clamps turns per thread and caps total threads per scope', () => {
    const manyTurns = Array.from({ length: 25 }, (_, i) => turn(`Q${i + 1}`));
    let store = upsertThread(emptyChatStore<FakeTurn>(), null, manyTurns, 1000);
    expect(store.threads[0].turns).toHaveLength(MAX_TURNS_PER_THREAD);
    expect(store.threads[0].turns[0].question).toBe('Q6');

    for (let i = 0; i < MAX_THREADS_PER_SCOPE + 5; i++) {
      store = upsertThread(store, null, [turn(`Thread ${i}`)], 2000 + i);
    }
    expect(store.threads).toHaveLength(MAX_THREADS_PER_SCOPE);
    expect(store.threads[0].title).toBe(`Thread ${MAX_THREADS_PER_SCOPE + 4}`);
  });
});

describe('backwards-compatible loadTurns / saveTurns', () => {
  it('migrates legacy sessionStorage and round-trips active thread turns', () => {
    sessionStorage.setItem(chatStorageKey(lectureScope), JSON.stringify([turn('Legacy Q')]));
    expect(loadTurns<FakeTurn>(lectureScope)).toEqual([turn('Legacy Q')]);

    saveTurns(lectureScope, [turn('Legacy Q'), turn('New Q')]);
    expect(loadTurns<FakeTurn>(lectureScope)).toHaveLength(2);
    expect(loadChatStore<FakeTurn>(lectureScope).threads).toHaveLength(1);

    saveTurns(lectureScope, []);
    expect(loadTurns<FakeTurn>(lectureScope)).toEqual([]);
  });
});
