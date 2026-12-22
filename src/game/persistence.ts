import { createGameState, gameStateFromLedger, readGameEvent, type GameEvent, type GameResult, type GameState } from './state';

const PREFIX = 'flipwise.puppy.v1.';
const BINDING_KEY = `${PREFIX}account`;
type GameStorage = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
type Listener = () => void;
type StoredEvent = { event: GameEvent; confirmed: boolean };

interface Profile {
  entries: Map<string, StoredEvent>;
  snapshot: GameSnapshot;
  loaded: boolean;
}
export interface GameSnapshot { uid: string | null; state: GameState }

const prefixFor = (uid: string | null) => `${PREFIX}${uid === null ? 'guest' : `account.${encodeURIComponent(uid)}`}:`;
const keyFor = (uid: string | null, id: string) => `${prefixFor(uid)}${encodeURIComponent(id)}`;
const cursorKey = (uid: string) => `${PREFIX}cursor.${encodeURIComponent(uid)}`;

function browserStorage(): GameStorage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function decode(raw: string | null): StoredEvent | null {
  try {
    const stored = JSON.parse(raw ?? 'null');
    const event = readGameEvent(stored?.event);
    return event ? { event, confirmed: stored.confirmed === true } : null;
  } catch {
    return null;
  }
}

/** Each action has its own key, so another tab can't overwrite it with an older snapshot. */
export class GameRepository {
  private profiles = new Map<string | null, Profile>();
  private listeners = new Set<Listener>();
  private localListeners = new Set<Listener>();
  private binding: string | null = null;
  private guestStudyUid: string | null = null;
  private bindingLoaded = false;
  private bindingInMemory = false;

  constructor(private readonly io: () => GameStorage | null = browserStorage) {}

  private readBinding(refresh = false): void {
    if (this.bindingInMemory || (this.bindingLoaded && !refresh)) return;
    try {
      const saved = JSON.parse(this.io()?.getItem(BINDING_KEY) ?? 'null');
      this.binding = typeof saved?.uid === 'string' ? saved.uid : null;
      this.guestStudyUid = saved?.guestStudy === true ? this.binding : null;
    } catch { /* use memory */ }
    this.bindingLoaded = true;
  }

  private profile(uid: string | null): Profile {
    let profile = this.profiles.get(uid);
    if (!profile) {
      profile = { entries: new Map(), snapshot: { uid, state: createGameState() }, loaded: false };
      this.profiles.set(uid, profile);
    }
    if (!profile.loaded) this.refresh(uid);
    return profile;
  }

  private refresh(uid: string | null): void {
    const profile = this.profiles.get(uid)!;
    profile.loaded = true;
    let changed = false;
    try {
      const store = this.io();
      const prefix = prefixFor(uid);
      if (store) for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key?.startsWith(prefix)) continue;
        const entry = decode(store.getItem(key));
        if (!entry || key !== keyFor(uid, entry.event.id)) continue;
        const previous = profile.entries.get(entry.event.id);
        if (!previous || (!previous.confirmed && entry.confirmed)) profile.entries.set(entry.event.id, entry);
        changed ||= !previous;
      }
    } catch { /* Keep in-memory changes if storage is blocked. */ }
    if (changed) this.materialize(profile);
  }

  private materialize(profile: Profile): void {
    profile.snapshot = { ...profile.snapshot, state: gameStateFromLedger([...profile.entries.values()].map(entry => entry.event)) };
  }

  private write(uid: string | null, entries: readonly StoredEvent[]): boolean {
    const profile = this.profile(uid);
    let changed = false;
    for (const entry of entries) {
      const previous = profile.entries.get(entry.event.id);
      if (previous && (previous.confirmed || !entry.confirmed)) continue;
      profile.entries.set(entry.event.id, entry);
      try { this.io()?.setItem(keyFor(uid, entry.event.id), JSON.stringify(entry)); } catch { /* use memory */ }
      changed ||= !previous;
    }
    if (changed) this.materialize(profile);
    return changed;
  }

  private emit(): void { this.listeners.forEach(listener => listener()); }

  getSnapshot = (): GameSnapshot => {
    this.readBinding();
    return this.profile(this.binding).snapshot;
  };

  private fromOtherTab = (event: StorageEvent): void => {
    if (!event.key?.startsWith(PREFIX)) return;
    if (event.key === BINDING_KEY) this.bindingLoaded = false;
    this.readBinding();
    if (event.key !== BINDING_KEY && !event.key.startsWith(prefixFor(this.binding))) return;
    this.profile(this.binding);
    this.refresh(this.binding);
    this.emit();
  };

  subscribe = (listener: Listener): (() => void) => {
    if (this.listeners.size === 0) globalThis.window?.addEventListener('storage', this.fromOtherTab);
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) globalThis.window?.removeEventListener('storage', this.fromOtherTab);
    };
  };

  subscribeLocal = (listener: Listener): (() => void) => {
    this.localListeners.add(listener);
    return () => { this.localListeners.delete(listener); };
  };

  bind(uid: string, takeGuest: boolean): void {
    this.readBinding(true);
    if (this.binding === uid) return;
    const guestStudy = this.binding === null && takeGuest;
    if (guestStudy) {
      this.profile(null);
      this.refresh(null);
      this.write(uid, [...this.profile(null).entries.values()]);
    }
    this.binding = uid;
    this.guestStudyUid = guestStudy ? uid : null;
    this.profile(uid);
    this.refresh(uid);
    try {
      const store = this.io();
      this.bindingInMemory = !store;
      store?.setItem(BINDING_KEY, JSON.stringify({ uid, guestStudy }));
    } catch { this.bindingInMemory = true; }
    this.emit();
  }

  sharesStudyProfile(previous: string | null, current: string | null): boolean {
    return previous === current || (previous === null && current === this.guestStudyUid);
  }

  update(expected: GameSnapshot, reduce: (state: GameState) => GameResult): GameResult {
    this.readBinding(true);
    const uid = this.binding;
    const profile = this.profile(uid);
    if (expected.uid !== uid) {
      return { ok: false, state: profile.snapshot.state, reason: 'invalid-action' };
    }
    this.refresh(uid);
    const result = reduce(profile.snapshot.state);
    if (result.ok && result.state !== profile.snapshot.state) {
      const added = result.state.ledger.filter(event => !profile.entries.has(event.id));
      if (added.length) {
        this.write(uid, added.map(event => ({ event, confirmed: false })));
        this.localListeners.forEach(listener => listener());
        this.emit();
      }
    } else if (expected !== profile.snapshot) {
      this.emit();
    }
    return result.ok ? { ok: true, state: profile.snapshot.state } : result;
  }

  pending(uid: string): GameEvent[] {
    const profile = this.profile(uid);
    this.refresh(uid);
    return profile.snapshot.state.ledger.filter(event => !profile.entries.get(event.id)?.confirmed);
  }

  confirm(uid: string, events: readonly GameEvent[]): void {
    if (this.write(uid, events.map(event => ({ event, confirmed: true }))) && uid === this.binding) this.emit();
  }

  readCursor(uid: string): number {
    try {
      const cursor = Number(this.io()?.getItem(cursorKey(uid)) ?? 0);
      return Number.isFinite(cursor) && cursor >= 0 ? cursor : 0;
    } catch { return 0; }
  }

  saveCursor(uid: string, cursor: number, pulled: readonly GameEvent[]): void {
    try {
      const store = this.io();
      // Check the receipts before persisting a cursor. In-memory actions survive private mode
      // for this session, and a reload will still pull any event that couldn't be saved.
      if (store && pulled.every(event => decode(store.getItem(keyFor(uid, event.id)))?.confirmed)) {
        store.setItem(cursorKey(uid), String(Math.max(this.readCursor(uid), cursor)));
      }
    } catch { /* Retry from the last durable cursor on reload. */ }
  }
}

export const gameRepository = new GameRepository();
