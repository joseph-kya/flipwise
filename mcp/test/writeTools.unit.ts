import { describe, expect, it } from 'vitest';
import { emptyMeta, mergePulled, mergeSettings, stampDecks, type SyncState } from '../../src/sync/merge';
import { DEFAULT_SETTINGS } from '../../src/settings';
import { hashValue, recordKey } from '../src/core/decoder.js';
import { decompose, MAX_BATCH_WRITES, type AppLibrary } from '../src/core/syncContract.js';
import { chunkWrites } from '../src/core/writeEngine.js';
import { executeWriteTool, normalizeFront, SCOPE_READ, SCOPE_WRITE, WRITE_TOOLS, type WriteToolName } from '../src/core/writeTools.js';
import { FakeStore } from './helpers/fakeStore.js';

const NOW = 1_800_000_000_000;
const DEV = 'mcp:test';

function card(n: number, lesson = 'L1', front = `Q${n}`) {
  return { id: `anki:g${n}:0`, stableId: `anki:g${n}:0`, guid: `g${n}`, ord: 0, template: 'Card 1', queuePosition: n, format: 'anki' as const, tags: [], extra: {}, fields: { Front: front, Back: 'A' }, deckPath: `Sem::Course::${lesson}`, front, back: 'A' };
}
function library(cardsPerDeck = 3, decks = ['L1', 'L2'], id = 'anki-course'): AppLibrary {
  let n = 0;
  return { subjects: [{ id, name: 'Course', collectionLabel: 'Sem', total: 0, dailyNew: 20, lectures: decks.map((l) => ({ id: l, title: `Lecture ${l}`, cards: Array.from({ length: cardsPerDeck }, () => card(++n, l)) })) }] };
}
/** Seed records exactly as a device push would (planPush envelope). */
function seed(store: FakeStore, lib: AppLibrary, u = 100, dev = 'dev-a') {
  for (const [key, r] of decompose(lib)) store.put(`records/${key}`, { c: r.c, id: r.id, u, dev, h: hashValue(r.d), d: r.d });
}
function ctx(store: FakeStore, scopes = [SCOPE_READ, SCOPE_WRITE]) {
  let op = 0;
  return { store, scopes, deviceId: DEV, now: () => NOW, newOpId: () => `op-${++op}` };
}
async function call(store: FakeStore, name: WriteToolName, args: unknown, c = ctx(store)) {
  const res = await executeWriteTool(name, args, c);
  const text = res.content[0].text;
  return { error: res.isError ? text : undefined, out: res.isError ? undefined : JSON.parse(text) };
}
/** What a fresh app device materializes from the cloud, via the app's own merge. */
function appView(store: FakeStore): SyncState {
  const state: SyncState = { data: null, events: [], settings: null, meta: { ...emptyMeta('dev-z', true) } };
  return mergePulled(state, { records: store.cloudDocs(), reviews: [] }, { full: true, isSyncable: () => true }).state;
}
const appCards = (s: SyncState) => (s.data?.subjects ?? []).flatMap((sub) => sub.lectures.flatMap((l) => l.cards.map((c) => ({ deck: `${sub.id}/${l.id}`, id: (c as { stableId?: string }).stableId ?? c.id, front: c.front }))));

describe('gating & catalogue', () => {
  it('refuses without flipwise:write and annotates destructive tools only', async () => {
    const store = new FakeStore();
    const r = await call(store, 'create_subject', { name: 'X' }, ctx(store, [SCOPE_READ]));
    expect(r.error).toMatch(/flipwise:write/);
    expect(store.commits).toHaveLength(0);
    for (const t of WRITE_TOOLS) {
      expect(t.annotations.readOnlyHint).toBe(false);
      expect(t.annotations.destructiveHint).toBe(t.name.startsWith('delete_'));
      expect(t.annotations.openWorldHint).toBe(false);
    }
    expect(WRITE_TOOLS.map((t) => t.name)).toHaveLength(19);
    expect(WRITE_TOOLS.map((t) => t.name)).toContain('set_lecture_read');
  });
  it('validates input with actionable messages', async () => {
    const store = new FakeStore();
    expect((await call(store, 'add_cards', { deckId: 'a/b', cards: [] })).error).toMatch(/cards/);
    expect((await call(store, 'add_cards', { deckId: 'a/b', cards: [{ front: 'x', back: 'y', tags: ['bad tag'] }] })).error).toMatch(/letters, digits/);
    expect((await call(store, 'add_cards', { cards: [{ front: 'x', back: 'y' }] })).error).toMatch(/deckId, or subjectId/);
    expect((await call(store, 'add_cards', { deckId: 'a/b', cards: Array(201).fill({ front: 'x', back: 'y' }) })).error).toMatch(/at most 200/);
    expect((await call(store, 'update_study_settings', { scope: 'subject', subjectId: 's', retention: 0.9 })).error).toMatch(/global/);
    expect((await call(store, 'update_study_settings', { scope: 'global' })).error).toMatch(/nothing to change/);
    expect((await call(store, 'rename_deck', { deckId: 'nope/x', title: 'T' })).error).toMatch(/Deck not found/);
    expect((await call(store, 'create_deck', { subjectId: 'analysis-1', title: 'T' })).error).toMatch(/demo|not found/i);
  });
});

describe('record envelope', () => {
  it('create_subject writes c/id/u/dev/h/d with an exists:false precondition, then is a no-op', async () => {
    const store = new FakeStore();
    const r = await call(store, 'create_subject', { name: 'Linear Algebra', collectionLabel: 'Sem 2' });
    expect(r.out).toMatchObject({ subjectId: 'anki-Sem%202%3A%3ALinear%20Algebra', created: true, writes: 1, commits: 1 });
    const [w] = store.commits[0];
    expect(w.precondition).toBe(false);
    expect(w.path).toBe(`records/${recordKey('subject', r.out.subjectId)}`);
    expect(w.data).toEqual({ c: 'subject', id: r.out.subjectId, u: NOW, dev: DEV, h: hashValue(w.data.d), d: { id: r.out.subjectId, name: 'Linear Algebra', collectionLabel: 'Sem 2', dailyNew: 20, pos: 0 } });
    expect(appView(store).data?.subjects.map((s) => s.name)).toEqual(['Linear Algebra']);
    const again = await call(store, 'create_subject', { name: 'Linear Algebra', collectionLabel: 'Sem 2' });
    expect(again.out).toMatchObject({ created: false, writes: 0 });
    expect(store.commits).toHaveLength(1);
  });
  it('u beats a cloud version from a clock far ahead (hybrid clock) and uses updateTime preconditions', async () => {
    const store = new FakeStore();
    seed(store, library(), NOW + 5_000_000);
    const pre = store.docs.get(`records/${recordKey('subject', 'anki-course')}`)!.updateTime;
    await call(store, 'rename_subject', { subjectId: 'anki-course', name: 'Renamed' });
    const [w] = store.commits[0];
    expect(w.data.u).toBe(NOW + 5_000_001);
    expect(w.precondition).toBe(pre);
    expect(appView(store).data?.subjects[0].name).toBe('Renamed');
  });
  it('writes exactly the records the app\'s stampDecks would dirty (pos renumbering included)', async () => {
    const store = new FakeStore();
    const lib = library(4);
    seed(store, lib);
    await call(store, 'delete_cards', { cardIds: ['anki:g1:0'] });
    const next = structuredClone(lib);
    next.subjects[0].lectures[0].cards.shift();
    const meta = { ...emptyMeta('d', true) };
    for (const [k, r] of decompose(lib)) meta.records[k] = { u: 100, dev: 'dev-a', h: hashValue(r.d) };
    const stamped = stampDecks(meta, lib as never, next as never, NOW);
    const dirty = Object.entries(stamped.records).filter(([, m]) => m.dirty).map(([k]) => k).sort();
    expect(store.commits[0].map((w) => w.path.slice(8)).sort()).toEqual(dirty);
    const tomb = store.commits[0].find((w) => w.data.del)!;
    expect(tomb.data).toMatchObject({ c: 'card', id: 'anki:g1:0', h: '', del: true, d: null, dev: DEV, mcpOp: 'op-1' });
  });
});

describe('add_cards', () => {
  it('dry_run by default, then writes basic + reverse cards the app materializes; dedupes', async () => {
    const store = new FakeStore();
    seed(store, library());
    const args = { deckId: 'anki-course/L1', cards: [
      { front: 'What is \\(e^{i\\pi}\\)?', back: '\\(-1\\)', type: 'basic_reverse', tags: ['euler'] },
      { front: '  q1 ', back: 'dup of existing Q1' },
      { front: 'what is \\(e^{i\\pi}\\)?', back: 'dup in request' },
    ] };
    const dry = await call(store, 'add_cards', args);
    expect(dry.out).toMatchObject({ dryRun: true, added: 2, commits: 0 });
    expect(dry.out.skipped.map((s: { reason: string }) => s.reason)).toEqual(['duplicate_front', 'duplicate_in_request']);
    expect(store.commits).toHaveLength(0);
    const real = await call(store, 'add_cards', { ...args, dry_run: false });
    expect(real.out).toMatchObject({ dryRun: false, added: 2, writes: 2, commits: 1 });
    const cards = appCards(appView(store)).filter((c) => c.deck === 'anki-course/L1');
    expect(cards).toHaveLength(5);
    const [fwd, rev] = cards.slice(3);
    expect(fwd.front).toBe('What is \\(e^{i\\pi}\\)?');
    expect(rev.front).toBe('\\(-1\\)');
    expect(fwd.id.endsWith(':0') && rev.id.endsWith(':1')).toBe(true);
    // Running it again adds nothing (deterministic ids + dedupe).
    expect((await call(store, 'add_cards', { ...args, dry_run: false })).out).toMatchObject({ added: 0, writes: 0 });
  });
  it('creates subject and deck when targeting by name, and honours idempotency_key', async () => {
    const store = new FakeStore();
    const args = { subjectName: 'Physics 1', collectionLabel: 'Sem 1', deckTitle: 'Kinematics', cards: [{ front: 'v?', back: 'dx/dt' }], dry_run: false, idempotency_key: 'key-12345678' };
    const first = await call(store, 'add_cards', args);
    expect(first.out).toMatchObject({ added: 1, writes: 3, created: ['subject:anki-Sem%201%3A%3APhysics%201', 'deck:anki-Sem%201%3A%3APhysics%201/Kinematics'] });
    expect(store.commits[0].some((w) => w.path.startsWith('mcp_idempotency/'))).toBe(true);
    const replay = await call(store, 'add_cards', args);
    expect(replay.out).toMatchObject({ replayed: true, added: 1 });
    expect(store.commits).toHaveLength(1);
    const misuse = await call(store, 'add_cards', { ...args, cards: [{ front: 'other', back: 'x' }] });
    expect(misuse.error).toMatch(/different arguments/);
    const s = appView(store).data!.subjects[0];
    expect(s).toMatchObject({ name: 'Physics 1', collectionLabel: 'Sem 1', dailyNew: 18 });
    expect(s.lectures[0]).toMatchObject({ title: 'Kinematics' });
  });
});

describe('edits, moves, deletes, restores', () => {
  it('update_card edits the note, checks expected_hash and toggles the reverse card', async () => {
    const store = new FakeStore();
    seed(store, library());
    const h = store.docs.get(`records/${recordKey('card', 'anki:g1:0')}`)!.data.h as string;
    expect((await call(store, 'update_card', { cardId: 'anki:g1:0', front: 'x', expected_hash: 'stale' })).error).toMatch(/changed since/);
    const r = await call(store, 'update_card', { cardId: 'anki:g1:0', front: 'New **front**', tags: ['t1'], type: 'basic_reverse', expected_hash: h });
    expect(r.out.changes).toEqual(['added reverse anki:g1:1']);
    let cards = appCards(appView(store));
    expect(cards.find((c) => c.id === 'anki:g1:0')?.front).toBe('New <b>front</b>');
    expect(cards.find((c) => c.id === 'anki:g1:1')?.front).toBe('A');
    await call(store, 'update_card', { cardId: 'anki:g1:0', type: 'basic' });
    cards = appCards(appView(store));
    expect(cards.some((c) => c.id === 'anki:g1:1')).toBe(false);
  });
  it('move_cards moves between subjects; delete/restore round-trips through the app merge', async () => {
    const store = new FakeStore();
    seed(store, library());
    await call(store, 'create_subject', { name: 'Other' });
    await call(store, 'create_deck', { subjectId: 'anki-Other', title: 'Inbox' });
    const mv = await call(store, 'move_cards', { cardIds: ['anki:g1:0', 'missing'], targetDeckId: 'anki-Other/Inbox' });
    expect(mv.out).toMatchObject({ moved: 1, notFound: ['missing'] });
    expect(appCards(appView(store)).find((c) => c.id === 'anki:g1:0')?.deck).toBe('anki-Other/Inbox');

    expect((await call(store, 'delete_cards', { cardIds: ['anki:g2:0'], dry_run: true })).out).toMatchObject({ dryRun: true, deleted: 1 });
    await call(store, 'delete_cards', { cardIds: ['anki:g2:0'] });
    expect(appCards(appView(store)).some((c) => c.id === 'anki:g2:0')).toBe(false);
    const rs = await call(store, 'restore_cards', { cardIds: ['anki:g2:0', 'anki:g3:0'] });
    expect(rs.out).toMatchObject({ restored: 1, problems: [{ cardId: 'anki:g3:0', reason: 'not_deleted' }] });
    expect(appCards(appView(store)).find((c) => c.id === 'anki:g2:0')?.deck).toBe('anki-course/L1');
  });
  it('delete_subject refuses non-empty, cascades with cascade=true, restore_subject brings everything back', async () => {
    const store = new FakeStore();
    seed(store, library());
    expect((await call(store, 'delete_subject', { subjectId: 'anki-course' })).error).toMatch(/cascade=true/);
    const del = await call(store, 'delete_subject', { subjectId: 'anki-course', cascade: true });
    expect(del.out).toMatchObject({ deletedDecks: 2, deletedCards: 6, tombstones: 9 });
    expect(appView(store).data?.subjects ?? []).toEqual([]);
    expect((await call(store, 'restore_deck', { deckId: 'anki-course/L1' })).error).toMatch(/restore_subject first/);
    const back = await call(store, 'restore_subject', { subjectId: 'anki-course' });
    expect(back.out).toMatchObject({ restored: true, decks: 2, cards: 6 });
    const view = appView(store);
    expect(appCards(view)).toHaveLength(6);
    expect(view.data!.subjects[0].name).toBe('Course');
  });
  it('delete_deck + restore_deck; device tombstones are reported as not recoverable', async () => {
    const store = new FakeStore();
    seed(store, library());
    expect((await call(store, 'delete_deck', { deckId: 'anki-course/L2' })).error).toMatch(/3 card/);
    await call(store, 'delete_deck', { deckId: 'anki-course/L2', cascade: true });
    expect(appView(store).data!.subjects[0].lectures.map((l) => l.id)).toEqual(['L1']);
    expect((await call(store, 'restore_deck', { deckId: 'anki-course/L2' })).out).toMatchObject({ restored: true, cards: 3 });
    store.put(`records/${recordKey('card', 'anki:g9:0')}`, { c: 'card', id: 'anki:g9:0', u: 5, dev: 'dev-a', h: '', del: true, d: null });
    expect((await call(store, 'restore_cards', { cardIds: ['anki:g9:0'] })).error).toMatch(/deleted_on_device_not_recoverable/);
  });
});

describe('import_cards', () => {
  const TEXT = `FLIPWISE CARDS v1\n# Deck: Sem::Course::Lecture L3\nQ: Fresh question?\nA: Fresh answer.\nTags: a b\n\nQ: Q1\nA: duplicate of an existing front\nEND FLIPWISE CARDS`;
  it('parses with the app parser, merges into the matching subject, dedupes, is idempotent', async () => {
    const store = new FakeStore();
    // The course came from an earlier AI import, so it has the parser's subject id.
    seed(store, library(3, ['L1', 'L2'], 'anki-Sem%3A%3ACourse'));
    const dry = await call(store, 'import_cards', { text: TEXT });
    expect(dry.out).toMatchObject({ dryRun: true, parsedCards: 2, added: 1, skipped: [{ reason: 'duplicate_front' }] });
    const real = await call(store, 'import_cards', { text: TEXT, dry_run: false });
    expect(real.out).toMatchObject({ added: 1, created: ['deck:anki-Sem%3A%3ACourse/Lecture%20L3'] });
    // Same parsed subject id: the new deck lands in the existing subject.
    expect(appView(store).data!.subjects.map((s) => [s.id, s.lectures.length])).toEqual([['anki-Sem%3A%3ACourse', 3]]);
    expect((await call(store, 'import_cards', { text: TEXT, dry_run: false })).out).toMatchObject({ added: 0, unchanged: 1, writes: 0 });
  });
  it('reports parser errors and offers allow_partial for cut-off text', async () => {
    const store = new FakeStore();
    expect((await call(store, 'import_cards', { text: 'hello' })).error).toMatch(/doesn.t look like Flipwise cards/);
    const cut = 'FLIPWISE CARDS v1\n# Deck: A::B::C\nQ: one\nA: 1\n\nQ: two\nA: 2\n\nQ: three\nA: th';
    expect((await call(store, 'import_cards', { text: cut })).error).toMatch(/allow_partial=true/);
    expect((await call(store, 'import_cards', { text: cut, allow_partial: true, dry_run: false })).out).toMatchObject({ added: 2 });
  });
});

describe('update_study_settings', () => {
  it('global: per-field stamps; untouched fields keep their old version so devices keep newer values', async () => {
    const store = new FakeStore();
    // An older client's settings doc without field stamps.
    const d = { ...DEFAULT_SETTINGS, accent: 'teal' };
    store.put('records/settings~appearance', { c: 'settings', id: 'appearance', u: 500, dev: 'dev-a', h: hashValue(d), d });
    const r = await call(store, 'update_study_settings', { scope: 'global', retention: 0.85, newPerDay: 25 });
    expect(r.out.changed).toEqual(['retention', 'newPerDay']);
    const w = store.commits[0][0].data as { u: number; f: Record<string, { u: number; dev: string }>; d: Record<string, unknown>; h: string };
    expect(w.f.retention).toEqual({ u: NOW, dev: DEV });
    expect(w.f.accent).toEqual({ u: 500, dev: 'dev-a' });
    expect(w.h).toBe(hashValue(w.d));
    // A device that changed its accent offline (u 600) merges: keeps its accent, takes retention.
    const local = { ...DEFAULT_SETTINGS, accent: 'pink' as const };
    const f = Object.fromEntries(Object.keys(local).map((k) => [k, { u: 500, dev: 'dev-a', h: hashValue((local as Record<string, unknown>)[k]) }]));
    f.accent = { u: 600, dev: 'dev-a', h: hashValue('pink') };
    const merged = mergeSettings({ settings: local, m: { u: 600, dev: 'dev-a', h: hashValue(local), f } }, { u: w.u, dev: DEV, d: w.d, f: Object.fromEntries(Object.entries(w.f).map(([k, s]) => [k, { ...s, h: '' }])) }, 'dev-a');
    expect(merged.settings).toMatchObject({ accent: 'pink', retention: 0.85, newPerDay: 25 });
    expect(merged.m.dirty).toBe(true); // the device republishes its newer accent
    expect((await call(store, 'update_study_settings', { scope: 'global', retention: 0.85 })).out).toMatchObject({ writes: 0, note: 'Already set.' });
  });
  it('global with no settings doc writes only the changed fields', async () => {
    const store = new FakeStore();
    await call(store, 'update_study_settings', { scope: 'global', reviewsPerDay: null, newPerDay: 10 });
    const w = store.commits[0][0];
    expect(w.precondition).toBe(false);
    expect(w.data.d).toEqual({ reviewsPerDay: null, newPerDay: 10 });
  });
  it('subject and deck limits follow editLimits/resetLimits', async () => {
    const store = new FakeStore();
    seed(store, library());
    await call(store, 'update_study_settings', { scope: 'subject', subjectId: 'anki-course', newPerDay: 15, targetDate: '2027-02-01' });
    await call(store, 'update_study_settings', { scope: 'deck', deckId: 'anki-course/L2', reviewsPerDay: 50 });
    let s = appView(store).data!.subjects[0];
    expect(s.study).toEqual({ newPerDay: 15, targetDate: '2027-02-01', preset: 'custom' });
    expect(s.lectures[1].study).toEqual({ reviewsPerDay: 50, preset: 'custom' });
    await call(store, 'update_study_settings', { scope: 'deck', deckId: 'anki-course/L2', reviewsPerDay: null });
    s = appView(store).data!.subjects[0];
    expect(s.lectures[1].study).toBeUndefined();
    await call(store, 'update_study_settings', { scope: 'subject', subjectId: 'anki-course', requireLectureRead: true });
    s = appView(store).data!.subjects[0];
    expect(s.requireLectureRead).toBe(true);
    expect(s.study).toEqual({ newPerDay: 15, targetDate: '2027-02-01', preset: 'custom' });
    await call(store, 'update_study_settings', { scope: 'subject', subjectId: 'anki-course', requireLectureRead: false });
    s = appView(store).data!.subjects[0];
    expect(s.requireLectureRead).toBeUndefined();
    expect((await call(store, 'update_study_settings', { scope: 'global', requireLectureRead: true })).error).toMatch(/per-subject/);
  });
});

describe('set_lecture_read', () => {
  it('supports dry_run, resolves by id or human name/title, is idempotent, and round-trips into app merge', async () => {
    const store = new FakeStore();
    seed(store, library());

    // dry_run previews the deck upsert without committing.
    const dry = await call(store, 'set_lecture_read', { subject: 'Course', deck: 'Lecture L1', read: true, dry_run: true });
    expect(dry.out).toMatchObject({
      dryRun: true,
      subjectId: 'anki-course',
      deckId: 'anki-course/L1',
      read: true,
      previousRead: false,
      changed: true,
      writes: 1,
      commits: 0,
      preview: [{ op: 'upsert', key: recordKey('deck', 'anki-course/L1') }],
    });
    expect(store.commits).toHaveLength(0);

    // Real write by human names (case-insensitive) with idempotency_key.
    const args = { subject: '  course ', deck: 'lecture l1', read: true, idempotency_key: 'read-key-123456' };
    const real = await call(store, 'set_lecture_read', args);
    expect(real.out).toMatchObject({ dryRun: false, deckId: 'anki-course/L1', read: true, changed: true, writes: 1, commits: 1 });
    expect(appView(store).data!.subjects[0].lectures[0].read).toBe(true);
    expect(appView(store).data!.subjects[0].lectures[1].read).toBeUndefined();

    // Replay with the same idempotency_key returns stored result without writing.
    const replay = await call(store, 'set_lecture_read', args);
    expect(replay.out).toMatchObject({ replayed: true, deckId: 'anki-course/L1', read: true });
    expect(store.commits).toHaveLength(1);

    // Calling again without idempotency_key when already read is a natural no-op (0 writes).
    const noop = await call(store, 'set_lecture_read', { subject: 'anki-course', deck: 'anki-course/L1', read: true });
    expect(noop.out).toMatchObject({ changed: false, writes: 0, commits: 0 });
    expect(store.commits).toHaveLength(1);

    // Marking unread deletes `read` and syncs back cleanly.
    const unread = await call(store, 'set_lecture_read', { subject: 'Sem::Course', deck: 'L1', read: false });
    expect(unread.out).toMatchObject({ read: false, previousRead: true, changed: true, writes: 1, commits: 1 });
    expect(appView(store).data!.subjects[0].lectures[0].read).toBeUndefined();
  });

  it('enforces write scope and rejects demo, missing, or ambiguous targets', async () => {
    const store = new FakeStore();
    const lib = library();
    lib.subjects.push({ id: 'anki-course-2', name: 'Course', collectionLabel: 'Sem 2', total: 0, lectures: [{ id: 'L1', title: 'Lecture L1', cards: [] }] });
    seed(store, lib);

    expect((await call(store, 'set_lecture_read', { subject: 'anki-course', deck: 'L1', read: true }, ctx(store, [SCOPE_READ]))).error).toMatch(/flipwise:write/);
    expect((await call(store, 'set_lecture_read', { subject: 'analysis-1', deck: 'lecture-1', read: true })).error).toMatch(/demo/i);
    expect((await call(store, 'set_lecture_read', { subject: 'Course', deck: 'L1', read: true })).error).toMatch(/Ambiguous subject/);
    expect((await call(store, 'set_lecture_read', { subject: 'NoSuch', deck: 'L1', read: true })).error).toMatch(/Subject not found/);
    expect((await call(store, 'set_lecture_read', { subject: 'anki-course', deck: 'NoSuchDeck', read: true })).error).toMatch(/Deck not found/);
    expect(store.commits).toHaveLength(0);
  });
});

describe('engine', () => {
  it('chunks big operations into <=500-write commits', async () => {
    const store = new FakeStore();
    seed(store, library(300));
    const r = await call(store, 'delete_subject', { subjectId: 'anki-course', cascade: true });
    expect(r.out).toMatchObject({ writes: 603, commits: 2 });
    expect(store.commits.map((c) => c.length)).toEqual([500, 103]);
    expect(chunkWrites(Array.from({ length: 1001 }, () => ({ bytes: 1 }))).map((c) => c.length)).toEqual([MAX_BATCH_WRITES, 500, 1]);
    expect(chunkWrites([{ bytes: 5e6 }, { bytes: 4e6 }]).length).toBe(2);
  });
  it('retries on conflict and converges', async () => {
    const store = new FakeStore();
    seed(store, library());
    let fired = false;
    store.beforeCommit = () => {
      if (fired) return;
      fired = true;
      const key = `records/${recordKey('deck', 'anki-course/L1')}`;
      const cur = store.docs.get(key)!.data as Record<string, unknown>;
      store.put(key, { ...cur, u: NOW + 20 }); // bumps updateTime -> precondition fails
    };
    const r = await call(store, 'rename_deck', { deckId: 'anki-course/L1', title: 'After retry' });
    expect(r.out).toMatchObject({ attempts: 2, commits: 1 });
    expect((store.docs.get(`records/${recordKey('deck', 'anki-course/L1')}`)!.data as { u: number }).u).toBe(NOW + 21);
    expect(appView(store).data!.subjects[0].lectures[0].title).toBe('After retry');
  });
  it('normalizeFront ignores markup, case and spacing', () => {
    expect(normalizeFront('<b>What</b>  is&nbsp;X?<br>')).toBe(normalizeFront('what is x?'));
    expect(normalizeFront('Define a <b>basis</b>.')).toBe('define a basis.');
    expect(normalizeFront('<ul><li>a</li><li>b</li></ul>')).toBe('a b');
  });
});

it('previews, flags, suspends and unsuspends exact card ids using the write engine', async () => {
  const store = new FakeStore();
  seed(store, library());
  const cardIds = [card(1).stableId];
  const args = { cardIds, flag: 7, idempotency_key: 'flag-retry' };
  expect((await call(store, 'flag_cards', { ...args, dry_run: true })).error).toBeUndefined();
  expect(store.commits).toHaveLength(0);
  expect((await call(store, 'flag_cards', args)).error).toBeUndefined();
  const commits = store.commits.length;
  expect((await call(store, 'flag_cards', args)).error).toBeUndefined();
  expect(store.commits).toHaveLength(commits);
  expect((await call(store, 'suspend_cards', { cardIds })).error).toBeUndefined();
  expect(appView(store).data!.subjects[0].lectures[0].cards[0]).toMatchObject({ flag: 7, suspended: true });
  expect((await call(store, 'unsuspend_cards', { cardIds })).error).toBeUndefined();
  expect(appView(store).data!.subjects[0].lectures[0].cards[0]).toMatchObject({ flag: 7, suspended: false });
});
