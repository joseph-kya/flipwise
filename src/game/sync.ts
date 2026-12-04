import { SKEW_WINDOW_MS, type CloudAdapter } from '../sync/engine';
import { MAX_BATCH_WRITES } from '../sync/merge';
import type { GameRepository } from './persistence';
import { readGameEvent, type GameEvent } from './state';

/** One sync session for a bound account, using immutable documents in the account's puppy collection. */
export function createGameSync(repository: GameRepository, uid: string, cloud: CloudAdapter): () => Promise<void> {
  let running: Promise<void> | null = null;

  async function cycle(): Promise<void> {
    let cursor = repository.readCursor(uid);
    const docs = await cloud.pull(uid, 'puppy', Math.max(0, cursor - SKEW_WINDOW_MS));
    const confirmed: GameEvent[] = [];
    for (const doc of docs) {
      const event = readGameEvent(doc.data);
      if (event && event.id === doc.id) confirmed.push(event);
    }
    repository.confirm(uid, confirmed);
    for (const doc of docs) cursor = Math.max(cursor, doc.srv);
    if (docs.length) repository.saveCursor(uid, cursor, confirmed);

    const pending = repository.pending(uid);
    for (let i = 0; i < pending.length; i += MAX_BATCH_WRITES) {
      const batch = pending.slice(i, i + MAX_BATCH_WRITES);
      await cloud.commit(uid, batch.map(event => ({ collection: 'puppy', id: event.id, data: { ...event }, merge: false })));
      repository.confirm(uid, batch);
    }
  }

  return () => {
    running ??= cycle().finally(() => { running = null; });
    return running;
  };
}
