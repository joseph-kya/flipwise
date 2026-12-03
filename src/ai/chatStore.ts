import type { ChatScope } from './chatScope';

export const CHAT_STORE_VERSION = 1;
export const MAX_TURNS_PER_THREAD = 20;
export const MAX_THREADS_PER_SCOPE = 30;
const MAX_TITLE_LENGTH = 72;

export interface ChatThread<T = unknown> {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turns: T[];
}

export interface ChatStore<T = unknown> {
  version: 1;
  activeId: string | null;
  threads: ChatThread<T>[];
}

function scopeHref(scope: ChatScope): string {
  const part = encodeURIComponent;
  if (scope.kind === 'note')
    return `#/practice/chat/@note/${part(scope.courseSlug)}/${part(scope.noteSlug)}`;
  if (scope.kind === 'subject')
    return `#/practice/chat/${part(scope.subjectId)}${scope.lectureId ? `/${part(scope.lectureId)}` : ''}`;
  return '#/practice/chat';
}

export function chatStorageKey(scope: ChatScope): string {
  return `flipwise.chat:${scopeHref(scope)}`;
}

export function emptyChatStore<T = unknown>(): ChatStore<T> {
  return { version: CHAT_STORE_VERSION, activeId: null, threads: [] };
}

export function createThreadId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    /* fallback below */
  }
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Auto-derive a compact single-line title from the first question (or a raw string). */
export function deriveChatTitle(source: string | readonly unknown[], fallback = 'New chat'): string {
  let raw = '';
  if (typeof source === 'string') {
    raw = source;
  } else {
    const first = source[0];
    if (first && typeof first === 'object' && 'question' in first && typeof (first as { question: unknown }).question === 'string') {
      raw = (first as { question: string }).question;
    }
  }
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  if (clean.length <= MAX_TITLE_LENGTH) return clean;
  return `${clean.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

function getStorage(name: 'localStorage' | 'sessionStorage'): Storage | undefined {
  try {
    const storage = globalThis[name];
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return storage;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function safeRead(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeWrite(storage: Storage | undefined, key: string, value: string): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    /* ignore */
  }
}

function filterTurns<T>(items: readonly unknown[], isValidTurn?: (item: unknown) => item is T): T[] {
  const valid = isValidTurn ? items.filter(isValidTurn) : (items as T[]);
  return valid.slice(-MAX_TURNS_PER_THREAD);
}

function sortThreads<T>(threads: readonly ChatThread<T>[]): ChatThread<T>[] {
  return [...threads].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_THREADS_PER_SCOPE);
}

function parseStore<T>(
  raw: unknown,
  isValidTurn: ((item: unknown) => item is T) | undefined,
  now: number,
): ChatStore<T> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as { version?: unknown; activeId?: unknown; threads?: unknown };
  if (candidate.version !== CHAT_STORE_VERSION || !Array.isArray(candidate.threads)) return null;

  const threads: ChatThread<T>[] = [];
  const seen = new Set<string>();
  for (const item of candidate.threads) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Partial<ChatThread<unknown>>;
    const id = typeof t.id === 'string' && t.id.trim() ? t.id : createThreadId();
    if (seen.has(id)) continue;
    seen.add(id);
    const turns = Array.isArray(t.turns) ? filterTurns(t.turns, isValidTurn) : [];
    const createdAt = typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) ? t.createdAt : now;
    const updatedAt = typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) ? t.updatedAt : createdAt;
    const title =
      typeof t.title === 'string' && t.title.trim() ? t.title.trim() : deriveChatTitle(turns);
    threads.push({ id, title, createdAt, updatedAt, turns });
  }

  const sorted = sortThreads(threads);
  const activeId =
    candidate.activeId === null
      ? null
      : typeof candidate.activeId === 'string' && sorted.some((t) => t.id === candidate.activeId)
        ? candidate.activeId
        : (sorted[0]?.id ?? null);

  return { version: CHAT_STORE_VERSION, activeId, threads: sorted };
}

function migrateLegacyArray<T>(
  raw: unknown,
  isValidTurn: ((item: unknown) => item is T) | undefined,
  now: number,
): ChatStore<T> | null {
  if (!Array.isArray(raw)) return null;
  const turns = filterTurns(raw, isValidTurn);
  if (!turns.length) return emptyChatStore<T>();
  const id = createThreadId();
  const thread: ChatThread<T> = {
    id,
    title: deriveChatTitle(turns),
    createdAt: now,
    updatedAt: now,
    turns,
  };
  return { version: CHAT_STORE_VERSION, activeId: id, threads: [thread] };
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Load all chat threads for a scope from localStorage.
 * Migrates any legacy single-array history (from sessionStorage or localStorage) into the first thread.
 */
export function loadChatStore<T = unknown>(
  scope: ChatScope,
  isValidTurn?: (item: unknown) => item is T,
  now = Date.now(),
): ChatStore<T> {
  const key = chatStorageKey(scope);
  const local = getStorage('localStorage');
  const session = getStorage('sessionStorage');
  const localRaw = parseJson(safeRead(local, key));

  const parsedLocal = parseStore<T>(localRaw, isValidTurn, now);
  if (parsedLocal) return parsedLocal;

  const migratedLocal = migrateLegacyArray<T>(localRaw, isValidTurn, now);
  if (migratedLocal) {
    saveChatStore(scope, migratedLocal);
    return migratedLocal;
  }

  const sessionRaw = parseJson(safeRead(session, key));
  const parsedSession = parseStore<T>(sessionRaw, isValidTurn, now);
  if (parsedSession) {
    if (safeWrite(local, key, JSON.stringify(parsedSession))) {
      safeRemove(session, key);
    }
    return parsedSession;
  }

  const migratedSession = migrateLegacyArray<T>(sessionRaw, isValidTurn, now);
  if (migratedSession) {
    if (safeWrite(local, key, JSON.stringify(migratedSession))) {
      safeRemove(session, key);
    }
    return migratedSession;
  }

  return emptyChatStore<T>();
}

/** Persist the thread list for a scope to localStorage (falling back to sessionStorage if blocked). */
export function saveChatStore<T = unknown>(scope: ChatScope, store: ChatStore<T>): void {
  const key = chatStorageKey(scope);
  const normalized: ChatStore<T> = {
    version: CHAT_STORE_VERSION,
    activeId: store.activeId,
    threads: sortThreads(
      store.threads.map((thread) => ({
        ...thread,
        turns: thread.turns.slice(-MAX_TURNS_PER_THREAD),
      })),
    ),
  };
  if (
    normalized.activeId !== null &&
    !normalized.threads.some((t) => t.id === normalized.activeId)
  ) {
    normalized.activeId = normalized.threads[0]?.id ?? null;
  }
  const serialized = JSON.stringify(normalized);
  if (!safeWrite(getStorage('localStorage'), key, serialized)) {
    safeWrite(getStorage('sessionStorage'), key, serialized);
  }
}

export function activeThread<T>(store: ChatStore<T>): ChatThread<T> | null {
  if (!store.activeId) return null;
  return store.threads.find((t) => t.id === store.activeId) ?? null;
}

/** Update an existing thread's turns or create a new thread if threadId is null. */
export function upsertThread<T>(
  store: ChatStore<T>,
  threadId: string | null,
  turns: readonly T[],
  now = Date.now(),
): ChatStore<T> {
  const clamped = turns.slice(-MAX_TURNS_PER_THREAD);
  if (!clamped.length) return store;

  const existing = threadId ? store.threads.find((t) => t.id === threadId) : undefined;
  if (existing) {
    const title =
      existing.title && existing.title !== 'New chat'
        ? existing.title
        : deriveChatTitle(clamped);
    const updated: ChatThread<T> = {
      ...existing,
      title,
      updatedAt: now,
      turns: clamped,
    };
    const threads = sortThreads([updated, ...store.threads.filter((t) => t.id !== existing.id)]);
    return { version: CHAT_STORE_VERSION, activeId: existing.id, threads };
  }

  const id = threadId ?? createThreadId();
  const created: ChatThread<T> = {
    id,
    title: deriveChatTitle(clamped),
    createdAt: now,
    updatedAt: now,
    turns: clamped,
  };
  const threads = sortThreads([created, ...store.threads]);
  return { version: CHAT_STORE_VERSION, activeId: id, threads };
}

export function setActiveThread<T>(store: ChatStore<T>, threadId: string | null): ChatStore<T> {
  if (threadId === null) return { ...store, activeId: null };
  if (!store.threads.some((t) => t.id === threadId)) return store;
  return { ...store, activeId: threadId };
}

export function deleteThread<T>(store: ChatStore<T>, threadId: string): ChatStore<T> {
  const remaining = store.threads.filter((t) => t.id !== threadId);
  if (remaining.length === store.threads.length) return store;
  const activeId =
    store.activeId === threadId ? (remaining[0]?.id ?? null) : store.activeId;
  return { version: CHAT_STORE_VERSION, activeId, threads: remaining };
}

/** Compact relative timestamp for the chat list ("Just now", "5m ago", "3h ago", "Yesterday", "4d ago", "Nov 18"). */
export function formatRelativeDate(timestamp: number, now = Date.now()): string {
  const diffMs = Math.max(0, now - timestamp);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;

  const thenDate = new Date(timestamp);
  const nowDate = new Date(now);
  const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const startOfThen = new Date(thenDate.getFullYear(), thenDate.getMonth(), thenDate.getDate()).getTime();
  const calDays = Math.round((startOfToday - startOfThen) / 86_400_000);

  if (calDays <= 1) return 'Yesterday';
  if (calDays < 7) return `${calDays}d ago`;

  const sameYear = thenDate.getFullYear() === nowDate.getFullYear();
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(thenDate);
}

/** Backwards-compatible wrapper: loads the active chat thread's turns (migrating legacy history if present). */
export function loadTurns<T>(scope: ChatScope): T[] {
  const store = loadChatStore<T>(scope);
  return activeThread(store)?.turns ?? [];
}

/** Backwards-compatible wrapper: saves turns to the active chat thread (creating one if needed). */
export function saveTurns<T>(scope: ChatScope, turns: readonly T[]): void {
  const store = loadChatStore<T>(scope);
  if (!turns.length) {
    if (store.activeId) {
      saveChatStore(scope, deleteThread(store, store.activeId));
    }
    return;
  }
  saveChatStore(scope, upsertThread(store, store.activeId, turns));
}
