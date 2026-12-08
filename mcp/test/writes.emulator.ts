/**
 * Emulator integration for MCP writes (auth :9099, firestore :8080): MCP writes through the
 * Firestore REST API; app devices run the app's own SyncEngine + merge (src/sync/engine.ts,
 * src/sync/merge.ts) against the same Firestore and must materialize what MCP wrote, and devices
 * and MCP editing concurrently must converge without losing per-field settings.
 *   npm run test:emulator
 */
import { describe, expect, it } from 'vitest';
import { SyncEngine, type CloudAdapter, type SyncLocalStore, type SyncSnapshot } from '../../src/sync/engine';
import { emptyMeta, markPushed, pendingCount, stampDecks, stampSettings, type SyncState, type UidMeta } from '../../src/sync/merge';
import { DEFAULT_SETTINGS, type AppearanceSettings } from '../../src/settings';
import type { ImportedData } from '../../src/anki/types';
import { loadFirebaseConfig } from '../src/auth/config.js';
import { createRefreshingTokenProvider, signUpWithPassword } from '../src/auth/tokenRefresh.js';
import { materializeLibrary } from '../src/core/decoder.js';
import { FirestoreRestClient } from '../src/core/firestoreClient.js';
import { executeReadTool } from '../src/core/tools.js';
import { executeWriteTool, SCOPE_READ, SCOPE_WRITE, type WriteToolName } from '../src/core/writeTools.js';

const config = loadFirebaseConfig({ FLIPWISE_FIREBASE_EMULATOR: '1' });
const run = Date.now().toString(36);

/** The app's CloudAdapter, over REST (pull = docs with srv > since; commit = blind set + srv). */
function restCloud(client: FirestoreRestClient): CloudAdapter {
  return {
    async pull(_uid, name, sinceMs) {
      return (await client.listCollection(name)).filter((d) => d.srv > sinceMs);
    },
    async commit(_uid, writes) {
      if (writes.some((w) => w.merge)) throw new Error('review buckets are not used in these tests');
      await client.commit(writes.map((w) => ({ path: `${w.collection}/${w.id}`, data: w.data })));
    },
  };
}

/** In-memory SyncLocalStore with the same stamping as src/reviewStorage.ts. */
class Device implements SyncLocalStore {
  snap: SyncSnapshot;
  uidMeta = new Map<string, UidMeta>();
  clock: () => number = () => Date.now();
  constructor(id: string) {
    this.snap = { data: null, events: [], settings: { ...DEFAULT_SETTINGS }, meta: emptyMeta(id), binding: null };
  }
  async load() { return structuredClone(this.snap); }
  async commit(uid: string, expectedRev: number, next: SyncState) {
    if (this.snap.binding !== uid) return 'foreign' as const;
    if (this.snap.meta.rev !== expectedRev) return 'conflict' as const;
    this.snap = { ...structuredClone(next), binding: uid, meta: { ...structuredClone(next.meta), rev: expectedRev + 1 } };
    return 'ok' as const;
  }
  async markPushed(_uid: string, items: Parameters<typeof markPushed>[1], stale: readonly string[], staleRecords: readonly string[]) {
    this.snap.meta = { ...markPushed(this.snap.meta, items, stale, staleRecords), rev: this.snap.meta.rev + 1 };
    return true;
  }
  async getUidMeta(uid: string) { return this.uidMeta.get(uid) ?? null; }
  async setUidMeta(uid: string, m: UidMeta) { this.uidMeta.set(uid, m); }
  async noteSettings(s: AppearanceSettings) { this.snap.meta = stampSettings(this.snap.meta, s, this.clock()); }
  async pending() { return pendingCount(this.snap.meta); }
  async prepareAccount(uid: string) {
    this.snap.binding = uid;
    this.snap.meta = { ...this.snap.meta, bound: true, rev: this.snap.meta.rev + 1 };
    return 'first' as const;
  }
  /** A local deck edit, like storage.importDecks(). */
  editDecks(fn: (d: ImportedData) => void) {
    const next = structuredClone(this.snap.data!);
    fn(next);
    this.snap.meta = { ...stampDecks(this.snap.meta, this.snap.data, next, this.clock()), rev: this.snap.meta.rev + 1 };
    this.snap.data = next;
  }
  setSettings(patch: Partial<AppearanceSettings>) {
    this.snap.settings = { ...this.snap.settings!, ...patch };
    this.snap.meta = { ...stampSettings(this.snap.meta, this.snap.settings, this.clock()), rev: this.snap.meta.rev + 1 };
  }
}

async function account(label: string) {
  const user = await signUpWithPassword({ apiKey: config.apiKey, email: `mcpw-${label}-${run}@example.test`, password: 'emulator-only-secret', identityToolkitBaseUrl: config.identityToolkitBaseUrl });
  const getToken = createRefreshingTokenProvider({ apiKey: config.apiKey, refreshToken: user.refreshToken, uid: user.uid, secureTokenBaseUrl: config.secureTokenBaseUrl });
  const client = new FirestoreRestClient({ projectId: config.projectId, getToken, baseUrl: config.firestoreBaseUrl });
  const mcp = async (name: WriteToolName, args: unknown) => {
    const res = await executeWriteTool(name, args, { store: client, scopes: [SCOPE_READ, SCOPE_WRITE], deviceId: 'mcp:emulator' });
    if (res.isError) throw new Error(`${name}: ${res.content[0].text}`);
    return JSON.parse(res.content[0].text);
  };
  const device = async (id: string) => {
    const d = new Device(id);
    await d.prepareAccount(user.uid);
    const engine = new SyncEngine({ local: d, cloud: restCloud(client), uid: user.uid, isSyncable: () => true, timeoutMs: 0 });
    return { d, engine };
  };
  return { uid: user.uid, client, mcp, device };
}

const view = (data: ImportedData | null) =>
  (data?.subjects ?? []).map((s) => ({
    id: s.id, name: s.name, study: s.study ?? null,
    decks: s.lectures.map((l) => ({ id: l.id, title: l.title, study: l.study ?? null, cards: l.cards.map((c) => ({ id: (c as { stableId?: string }).stableId ?? c.id, front: c.front, back: c.back, tags: (c as { tags?: string[] }).tags ?? [] })) })),
  }));

describe('MCP writes against the Firebase emulator, read back by the app sync engine', () => {
  it('a fresh app device materializes exactly what MCP wrote (subjects, decks, cards, settings)', async () => {
    const acc = await account('fresh');
    await acc.mcp('create_subject', { name: 'Linear Algebra', collectionLabel: 'Sem 2' });
    const sid = 'anki-Sem%202%3A%3ALinear%20Algebra';
    const add = await acc.mcp('add_cards', { subjectId: sid, deckTitle: 'Vectors', dry_run: false, idempotency_key: `add-${run}-1`, cards: [
      { front: 'Define a **basis**.', back: 'A linearly independent spanning set.', tags: ['def'] },
      { front: '\\(\\dim \\mathbb{R}^n\\)', back: '\\(n\\)', type: 'basic_reverse' },
      { front: 'define a basis.', back: 'duplicate' },
    ] });
    expect(add).toMatchObject({ added: 3, skipped: [{ reason: 'duplicate_in_request' }], commits: 1 });
    // Retry with the same key: stored result, nothing written.
    expect(await acc.mcp('add_cards', { subjectId: sid, deckTitle: 'Vectors', dry_run: false, idempotency_key: `add-${run}-1`, cards: [
      { front: 'Define a **basis**.', back: 'A linearly independent spanning set.', tags: ['def'] },
      { front: '\\(\\dim \\mathbb{R}^n\\)', back: '\\(n\\)', type: 'basic_reverse' },
      { front: 'define a basis.', back: 'duplicate' },
    ] })).toMatchObject({ replayed: true });
    await acc.mcp('create_deck', { subjectId: sid, title: 'Matrices' });
    await acc.mcp('move_cards', { cardIds: [add.addedCardIds[0]], targetDeckId: `${sid}/Matrices` });
    await acc.mcp('update_study_settings', { scope: 'global', retention: 0.85, newPerDay: 30 });
    await acc.mcp('update_study_settings', { scope: 'subject', subjectId: sid, newPerDay: 7, requireLectureRead: true });
    await acc.mcp('set_lecture_read', { subject: 'Linear Algebra', deck: 'Matrices', read: true });
    await acc.mcp('import_cards', { dry_run: false, text: 'FLIPWISE CARDS v1\n# Deck: Sem 2::Linear Algebra::Eigen\nQ: What is an eigenvalue?\nA: \\(\\lambda\\) with \\(Av = \\lambda v\\), \\(v \\ne 0\\).\nEND FLIPWISE CARDS' });

    // Raw envelope as stored by Firestore.
    const raw = (await acc.client.listCollection('records')).find((d) => d.id === `card~${encodeURIComponent(add.addedCardIds[1])}`)!;
    expect(raw.data).toMatchObject({ c: 'card', dev: 'mcp:emulator' });
    expect(raw.srv).toBeGreaterThan(0);

    const { d, engine } = await acc.device('dev-fresh');
    await engine.sync();
    const v = view(d.snap.data);
    expect(d.snap.data!.subjects[0].requireLectureRead).toBe(true);
    expect(d.snap.data!.subjects[0].lectures.find((l) => l.id === 'Matrices')?.read).toBe(true);
    expect(d.snap.data!.subjects[0].lectures.find((l) => l.id === 'Vectors')?.read).toBeUndefined();
    expect(v).toEqual([{
      id: sid, name: 'Linear Algebra', study: { newPerDay: 7, preset: 'custom' },
      decks: [
        { id: 'Vectors', title: 'Vectors', study: null, cards: [
          { id: add.addedCardIds[1], front: '\\(\\dim \\mathbb{R}^n\\)', back: '\\(n\\)', tags: [] },
          { id: add.addedCardIds[2], front: '\\(n\\)', back: '\\(\\dim \\mathbb{R}^n\\)', tags: [] },
        ] },
        { id: 'Matrices', title: 'Matrices', study: null, cards: [{ id: add.addedCardIds[0], front: 'Define a <b>basis</b>.', back: 'A linearly independent spanning set.', tags: ['def'] }] },
        { id: 'Eigen', title: 'Eigen', study: null, cards: [expect.objectContaining({ front: 'What is an eigenvalue?' })] },
      ],
    }]);
    expect(d.snap.settings).toMatchObject({ retention: 0.85, newPerDay: 30, accent: 'blue' });
    // Nothing to repair or republish: MCP's records are exactly what a device would have written.
    expect(await d.pending()).toBe(0);
    expect((await engine.sync()).pushedWrites).toBe(0);

    // MCP's own read tools see the same library.
    const lib = materializeLibrary(await acc.client.fetchRecords());
    expect(lib.subjects.map((s) => s.decks.map((dk) => dk.cards.length))).toEqual([[2, 1, 1]]);
    const search = await executeReadTool('search', { query: 'eigenvalue' }, { dataSource: acc.client });
    expect(search.content[0].text).toContain('eigenvalue');

    // Soft delete reaches a synced device incrementally (srv cursor), and restore brings it back.
    await acc.mcp('delete_deck', { deckId: `${sid}/Vectors`, cascade: true });
    await engine.sync();
    expect(view(d.snap.data)[0].decks.map((x) => x.id)).toEqual(['Matrices', 'Eigen']);
    await acc.mcp('restore_deck', { deckId: `${sid}/Vectors` });
    await engine.sync();
    expect(view(d.snap.data)[0].decks.map((x) => x.id)).toEqual(['Vectors', 'Matrices', 'Eigen']);
  });

  for (const order of ['mcp-first', 'device-first'] as const) {
    it(`concurrent device + MCP edits converge (${order})`, async () => {
      const acc = await account(order);
      const { d, engine } = await acc.device(`dev-${order}`);
      // The device owns a course and has synced it.
      d.snap.data = {
        subjects: [{ id: 'anki-course', name: 'Course', total: 3, lectures: [{ id: 'L1', title: 'L1', cards: [1, 2, 3].map((n) => ({ id: `anki:g${n}:0`, stableId: `anki:g${n}:0`, guid: `g${n}`, ord: 0, template: 'Card 1', queuePosition: n, format: 'anki', tags: [], extra: {}, fields: { Front: `Q${n}`, Back: 'A' }, deckPath: 'Course::L1', front: `Q${n}`, back: 'A' })) }] }],
        media: {}, packageName: 'p', notes: 3, revlog: [], warnings: [],
      } as unknown as ImportedData;
      d.snap.meta = stampDecks(d.snap.meta, null, d.snap.data, Date.now());
      await engine.sync();
      await engine.sync();

      // Offline on the device: change accent + newPerDay, edit card 1 and card 3.
      const deviceEdit = () => {
        d.setSettings({ accent: 'pink', newPerDay: 11 });
        d.editDecks((x) => {
          x.subjects[0].lectures[0].cards[0].back = 'device back 1';
          x.subjects[0].lectures[0].cards[2].back = 'device back 3';
        });
      };
      // MCP: retention + reviewsPerDay (other fields), edits card 1 tags and card 2 front.
      const mcpEdit = async () => {
        await acc.mcp('update_study_settings', { scope: 'global', retention: 0.8, reviewsPerDay: 150 });
        await acc.mcp('update_card', { cardId: 'anki:g1:0', tags: ['mcp'] });
        await acc.mcp('update_card', { cardId: 'anki:g2:0', front: 'mcp front 2' });
      };
      if (order === 'mcp-first') {
        deviceEdit();
        await mcpEdit();   // device edits are still unsynced: truly concurrent
        await engine.sync();
      } else {
        deviceEdit();
        await engine.sync(); // device publishes first
        await mcpEdit();
      }
      await engine.sync();
      const second = await acc.device(`dev2-${order}`);
      await second.engine.sync();
      await engine.sync();

      // Per-field settings: nothing lost, whichever order.
      for (const s of [d.snap.settings, second.d.snap.settings])
        expect(s).toMatchObject({ accent: 'pink', newPerDay: 11, retention: 0.8, reviewsPerDay: 150 });
      // Different records: both sides' edits survive in both orders.
      const cards = (x: ImportedData | null) => view(x)[0].decks[0].cards;
      for (const data of [d.snap.data, second.d.snap.data]) {
        expect(cards(data)[1].front).toBe('mcp front 2');
        expect(cards(data)[2].back).toBe('device back 3');
      }
      // Same record (card 1): every replica agrees; LWW by (u, dev, h). MCP read the cloud before
      // writing, so in device-first it builds on the device's edit; in mcp-first its later clock wins.
      expect(cards(d.snap.data)).toEqual(cards(second.d.snap.data));
      expect(cards(d.snap.data)[0].tags).toEqual(['mcp']);
      expect(cards(d.snap.data)[0].back).toBe(order === 'device-first' ? 'device back 1' : 'A');
      // Cloud == replicas, and the network is quiet.
      const lib = materializeLibrary(await acc.client.fetchRecords());
      expect(lib.subjects[0].decks[0].cards.map((c) => [c.cardId, c.front, c.back, c.tags])).toEqual(cards(d.snap.data).map((c) => [c.id, c.front, c.back, c.tags]));
      expect((await engine.sync()).pushedWrites).toBe(0);
      expect((await second.engine.sync()).pushedWrites).toBe(0);
    });
  }
});

describe('delta reads (listChangedSince) against the emulator', () => {
  it('returns only docs stamped at/after the given server time, for records and reviews', async () => {
    const acc = await account('delta');
    await acc.mcp('create_subject', { name: 'Delta A' });
    const all = await acc.client.listRecordsVersioned();
    const maxSrv = Math.max(...all.map((d) => d.doc.srv));
    expect(await acc.client.listChangedSince('records', 0)).toHaveLength(all.length);
    await new Promise((r) => setTimeout(r, 5));
    await acc.mcp('create_subject', { name: 'Delta B' });
    const delta = await acc.client.listChangedSince('records', maxSrv + 1);
    expect(delta.map((d) => d.doc.data.c)).toEqual(['subject']);
    expect(JSON.stringify(delta[0].doc.data)).toContain('Delta B');
    expect(await acc.client.listChangedSince('reviews', 0)).toEqual([]);
  });
});
