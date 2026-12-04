/** In-memory FlipwiseWriteStore with Firestore commit semantics (atomic, preconditions, srv). */
import { CommitConflictError, type FlipwiseWriteStore, type RestWrite, type VersionedDoc } from '../../src/core/firestoreClient.js';

export class FakeStore implements FlipwiseWriteStore {
  docs = new Map<string, { data: Record<string, unknown>; updateTime: string; srv: number }>();
  clock = 1_000;
  commits: RestWrite[][] = [];
  /** Called before each commit is applied (simulate a concurrent writer). */
  beforeCommit?: (n: number) => void;
  constructor(readonly userId = 'uid-test') {}

  async uid() { return this.userId; }

  put(path: string, data: Record<string, unknown>) {
    const t = ++this.clock;
    this.docs.set(path, { data: structuredClone(data), updateTime: `t${t}`, srv: t });
  }

  async listRecordsVersioned(): Promise<VersionedDoc[]> {
    return [...this.docs.entries()]
      .filter(([p]) => p.startsWith('records/'))
      .map(([p, v]) => ({ doc: { id: p.slice('records/'.length), data: structuredClone(v.data), srv: v.srv }, updateTime: v.updateTime }));
  }

  async getDoc(path: string): Promise<VersionedDoc | null> {
    const v = this.docs.get(path);
    return v ? { doc: { id: path.split('/').pop()!, data: structuredClone(v.data), srv: v.srv }, updateTime: v.updateTime } : null;
  }

  async commit(writes: readonly RestWrite[]) {
    this.beforeCommit?.(this.commits.length);
    if (writes.length > 500) throw new Error('too many writes');
    for (const w of writes) {
      const cur = this.docs.get(w.path);
      if (w.precondition === false && cur) throw new CommitConflictError(`${w.path} exists`);
      if (typeof w.precondition === 'string' && cur?.updateTime !== w.precondition) throw new CommitConflictError(`${w.path} changed`);
    }
    this.commits.push([...writes]);
    for (const w of writes) this.put(w.path, w.data);
  }

  /** Cloud docs in the shape the app's mergePulled() consumes. */
  cloudDocs() {
    return [...this.docs.entries()].filter(([p]) => p.startsWith('records/')).map(([p, v]) => ({ id: p.slice(8), data: structuredClone(v.data), srv: v.srv }));
  }
}
