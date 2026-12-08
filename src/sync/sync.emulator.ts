/**
 * Integration test against the local Firebase emulators (never the real project):
 *   npm run test:emulator
 * Exercises Auth, Firestore, and Storage emulators (`demo-flipwise`):
 * 1. Two app clients signed in as the same emulator user exchange offline reviews and edits
 *    through real Firestore; a different user and signed-out client are refused by firestore.rules.
 * 2. Full two-device `.apkg` media sync round trip (images + audio + content dedupe) through
 *    real Firestore + Storage emulators -> `.apkg` export on B -> backup/restore on C ->
 *    storage.rules isolation checks.
 */
import 'fake-indexeddb/auto';
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, initializeFirestore, type Firestore } from 'firebase/firestore/lite';
import { connectStorageEmulator, getStorage, ref, uploadBytes, type FirebaseStorage } from 'firebase/storage';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeBackup, encodeBackup } from '../anki/backup';
import { exportPackage, parsePackage } from '../anki/package';
import { allCards, type ImportedData } from '../anki/types';
import { replay } from '../scheduler';
import { bulkEdit } from '../search/bulkCards';
import { DEFAULT_EASY_DAYS, DEFAULT_SETTINGS } from '../settings';
import { firestoreAdapter } from './firestoreAdapter';
import { sha256Hex } from './media';
import { recordKey } from './merge';
import { firebaseStorageAdapter } from './storageAdapter';
import { card, cardIds, deck, frontOf, makeDevice, review } from './testkit';

const PROJECT = 'demo-flipwise';
const BUCKET = 'demo-flipwise.appspot.com';
const run = Date.now().toString(36);
const apps: FirebaseApp[] = [];
let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs({
    useOldExtensionFunctions: false,
    locateFile: () => `${process.cwd()}/node_modules/sql.js/dist/sql-wasm.wasm`,
  });
});

function client(name: string): { app: FirebaseApp; db: Firestore; storage: FirebaseStorage; auth: ReturnType<typeof getAuth> } {
  const app = initializeApp(
    { apiKey: 'demo-key', projectId: PROJECT, storageBucket: BUCKET, authDomain: '127.0.0.1', appId: 'demo-app' },
    `${name}-${run}`,
  );
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = initializeFirestore(app, { ignoreUndefinedProperties: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const storage = getStorage(app);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  return { app, db, storage, auth };
}

function makeMediaApkg(png: Uint8Array, mp3: Uint8Array): Uint8Array {
  const db = new SQL.Database();
  db.run(
    'CREATE TABLE col (decks text,models text); CREATE TABLE notes (id integer,guid text,mid integer,flds text,tags text); CREATE TABLE cards (id integer,nid integer,did integer,ord integer,due integer); CREATE TABLE revlog (id integer,cid integer,ease integer,time integer);',
  );
  db.run('INSERT INTO col VALUES (?,?)', [
    JSON.stringify({ 1: { name: 'Root::Media Course::Lec1' } }),
    JSON.stringify({
      1: {
        flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }],
        tmpls: [{ name: 'Forward', ord: 0 }],
      },
    }),
  ]);
  db.run('INSERT INTO notes VALUES (?,?,?,?,?)', [
    1,
    'media-guid-1',
    1,
    ['Identify <img src="diagram.png"> [sound:pronunciation.mp3]', 'Answer with <img src="diagram-copy.png">'].join('\x1f'),
    ' media ',
  ]);
  db.run('INSERT INTO cards VALUES (?,?,?,?,?)', [1, 1, 1, 0, 1]);
  const bytes = zipSync({
    'collection.anki2': db.export(),
    media: strToU8(JSON.stringify({ '0': 'diagram.png', '1': 'diagram-copy.png', '2': 'pronunciation.mp3' })),
    '0': png,
    '1': new Uint8Array(png), // duplicate content to exercise content-hash dedupe
    '2': mp3,
  });
  db.close();
  return bytes;
}

afterAll(async () => {
  for (const app of apps) await signOut(getAuth(app)).catch(() => undefined);
});

describe('Firebase emulator sync', () => {
  const email = `joseph-${run}@example.test`, password = 'emulator-only-secret';

  it('two clients with the same user exchange offline reviews and edits; another uid is refused', async () => {
    expect(process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').toContain('8080');
    const mac = client('mac'), phone = client('phone'), stranger = client('stranger');
    const { user } = await createUserWithEmailAndPassword(mac.auth, email, password);
    await signInWithEmailAndPassword(phone.auth, email, password);
    expect(phone.auth.currentUser?.uid).toBe(user.uid);
    const uid = user.uid;

    const macDev = await makeDevice('emu-mac', 10_000), phoneDev = await makeDevice('emu-phone', 10_000);
    // A guid with '.' and ':' checks that map keys survive Firestore field-path handling.
    const shared = review('anki-review:1:anki:g.1:0', 1, '2026-11-01T08:00:00.000Z', 'good', { source: 'anki' });
    await macDev.storage.importDecks(deck([card(1), card(2)]), [shared]);
    const m = await macDev.signIn(uid, firestoreAdapter(mac.db));
    const first = await m.engine.sync();
    expect(first.pushedWrites).toBeGreaterThan(0);

    const p = await phoneDev.signIn(uid, firestoreAdapter(phone.db));
    await p.engine.sync();
    expect(cardIds((await phoneDev.state()).data)).toEqual(['anki:g1:0', 'anki:g2:0']);

    // Both study offline (no sync), and both edit card 1; the phone's edit is later.
    await macDev.storage.append(review('mac-offline', 1, '2026-11-20T09:00:00.000Z', 'again'));
    await phoneDev.storage.append(review('phone-offline', 2, '2026-11-20T10:00:00.000Z', 'easy', { scheduledDays: 9 }));
    macDev.clock.now = 20_000;
    await macDev.storage.importDecks(deck([card(1, 'mac edit'), card(2)]), []);
    await macDev.setSettings({ loadBalance: true });
    phoneDev.clock.now = 30_000;
    const before = await phoneDev.state();
    const raw = '<pre><code>  a &lt; b\n    c</code></pre>  ';
    await phoneDev.storage.editCard('anki:g1:0', { front: raw });
    const after = await phoneDev.state();
    expect(after.events).toEqual(before.events);
    const previous = replay(before.events).get('anki:g1:0')!;
    expect(previous.due).toBeInstanceOf(Date);
    expect(replay(after.events).get('anki:g1:0')).toEqual(previous);
    await phoneDev.setSettings({ easyDays: { ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' } });

    for (let i = 0; i < 2; i++) { await m.engine.sync(); await p.engine.sync(); }
    const a = await macDev.state(), b = await phoneDev.state();
    expect(a.events.map((e) => e.id).sort()).toEqual(['anki-review:1:anki:g.1:0', 'mac-offline', 'phone-offline']);
    expect(a.events).toEqual(b.events);
    expect(frontOf(a.data, 1)).toBe(raw);
    expect(frontOf(b.data, 1)).toBe(raw);
    expect(allCards(b.data!)[0].fields.Front).toBe(raw);
    expect(a.events.find((e) => e.id === 'phone-offline')?.scheduledDays).toBe(9);
    expect(macDev.settings.loadBalance).toBe(true);
    expect(phoneDev.settings.loadBalance).toBe(true);
    expect(macDev.settings.easyDays).toEqual({ ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' });
    expect(phoneDev.settings.easyDays).toEqual({ ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' });
    expect([...replay(a.events)]).toEqual([...replay(b.events)]);
    expect(replay(a.events).get('anki:g2:0')?.scheduled_days).toBe(9);

    // Idempotent: another round writes nothing.
    const again = await m.engine.sync();
    expect(again.pushedWrites).toBe(0);

    macDev.clock.now = 40_000;
    await macDev.storage.importDecks(deck([{ ...card(1, 'phone edit'), suspended: true, flag: 5 }, card(2)]), []);
    await m.engine.sync();
    await p.engine.sync();
    expect((await phoneDev.state()).data?.subjects[0].lectures[0].cards[0]).toMatchObject({ suspended: true, flag: 5 });

    // Simulate an older client rebuilding the card without its unknown fields.
    phoneDev.clock.now = 50_000;
    await phoneDev.storage.importDecks(deck([card(1, 'legacy reimport'), card(2)]), []);
    await p.engine.sync();
    await m.engine.sync();
    await p.engine.sync();
    expect((await phoneDev.state()).data?.subjects[0].lectures[0].cards[0]).toMatchObject({
      front: 'legacy reimport', suspended: true, flag: 5,
    });

    let undoStatus!: (current: ImportedData) => ImportedData;
    await macDev.storage.importDecks(current => {
      const result = bulkEdit(current, ['anki:g2:0'], { kind: 'status', patch: { suspended: true, flag: 3 } });
      undoStatus = result.undo;
      return result.data;
    }, []);
    await m.engine.sync();
    await p.engine.sync();
    expect((await phoneDev.state()).data?.subjects[0].lectures[0].cards[1]).toMatchObject({ suspended: true, flag: 3 });
    await macDev.storage.importDecks(undoStatus, []);
    await m.engine.sync();
    await p.engine.sync();
    expect((await phoneDev.state()).data?.subjects[0].lectures[0].cards[1]).toMatchObject({ suspended: false, flag: 0 });

    const selected = ['anki:g1:0'];
    await macDev.storage.importDecks(current => bulkEdit(current, selected, { kind: 'tag', tag: 'coverage' }).data, []);
    await m.engine.sync();
    await p.engine.sync();
    expect((await phoneDev.state()).data?.subjects[0].lectures[0].cards[0]).toMatchObject({ tags: ['coverage'] });

    let undo!: (current: ImportedData) => ImportedData;
    await macDev.storage.importDecks(current => {
      const result = bulkEdit(current, selected, { kind: 'delete' });
      undo = result.undo;
      return result.data;
    }, []);
    await m.engine.sync();
    await p.engine.sync();
    expect(cardIds((await phoneDev.state()).data)).toEqual(['anki:g2:0']);
    const deleted = await getDoc(doc(mac.db, 'users', uid, 'records', 'card~anki%3Ag1%3A0'));
    expect(deleted.data()).toMatchObject({ del: true, d: null });

    await macDev.storage.importDecks(undo, []);
    await m.engine.sync();
    await p.engine.sync();
    const restored = await phoneDev.state();
    expect(cardIds(restored.data)).toEqual(['anki:g1:0', 'anki:g2:0']);
    expect(restored.data?.subjects[0].lectures[0].cards[0]).toMatchObject({ tags: ['coverage'], suspended: true, flag: 5 });
    expect(restored.events).toEqual(b.events);

    // Rules: a different signed-in user can neither read nor write this user's tree.
    await createUserWithEmailAndPassword(stranger.auth, `stranger-${run}@example.test`, password);
    const strangerCloud = firestoreAdapter(stranger.db);
    await expect(strangerCloud.pull(uid, 'records', 0)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(stranger.db, 'users', uid, 'records', 'settings~appearance'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(strangerCloud.commit(uid, [{ collection: 'reviews', id: '2026-11-20', merge: true, data: { e: { x: '{}' } } }])).rejects.toMatchObject({ code: 'permission-denied' });
    // ...while it can use its own tree.
    await expect(strangerCloud.pull(stranger.auth.currentUser!.uid, 'records', 0)).resolves.toEqual([]);

    // Signed out: refused too.
    await signOut(phone.auth);
    await expect(firestoreAdapter(phone.db).pull(uid, 'reviews', 0)).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('syncs .apkg images and audio across devices via Storage emulator, exports back to .apkg and backup, and enforces storage.rules', async () => {
    expect(process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? '127.0.0.1:9199').toContain('9199');
    const devA = client('media-a'), devB = client('media-b'), stranger = client('media-stranger');
    const mediaEmail = `media-${run}@example.test`;
    const { user } = await createUserWithEmailAndPassword(devA.auth, mediaEmail, password);
    await signInWithEmailAndPassword(devB.auth, mediaEmail, password);
    const uid = user.uid;

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 11, 22, 33, 44]);
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 55, 66, 77, 88]);
    const importedA = parsePackage(makeMediaApkg(png, mp3), SQL, 'media-roundtrip.apkg');

    const deviceA = await makeDevice('emu-media-a', 10_000);
    const deviceB = await makeDevice('emu-media-b', 10_000);
    await deviceA.storage.importDecks(importedA, importedA.revlog);

    const a = await deviceA.signIn(uid, firestoreAdapter(devA.db), firebaseStorageAdapter(devA.storage));
    const b = await deviceB.signIn(uid, firestoreAdapter(devB.db), firebaseStorageAdapter(devB.storage));

    const pushReport = await a.engine.sync();
    // 3 filenames, 2 unique hashes -> deduped to 2 real Storage uploads!
    expect(pushReport.media?.uploaded).toBe(2);
    expect(pushReport.media?.failed).toBe(0);

    // Firestore holds small manifest docs (never blobs) with card stableId refs.
    const manifestSnap = await getDoc(doc(devA.db, 'users', uid, 'records', recordKey('media', 'diagram.png')));
    expect(manifestSnap.exists()).toBe(true);
    expect(manifestSnap.data()?.d).toMatchObject({
      hash: sha256Hex(png),
      filename: 'diagram.png',
      size: png.byteLength,
      mime: 'image/png',
      refs: ['anki:media-guid-1:0'],
    });
    const audioManifestSnap = await getDoc(doc(devA.db, 'users', uid, 'records', recordKey('media', 'pronunciation.mp3')));
    expect(audioManifestSnap.exists()).toBe(true);
    expect(audioManifestSnap.data()?.d).toMatchObject({
      hash: sha256Hex(mp3),
      filename: 'pronunciation.mp3',
      size: mp3.byteLength,
      mime: 'audio/mpeg',
      refs: ['anki:media-guid-1:0'],
    });

    // Device B syncs and receives all 3 files with only 2 real Storage downloads.
    const pullReport = await b.engine.sync();
    expect(pullReport.media?.downloaded).toBe(2);
    expect(pullReport.media?.failed).toBe(0);
    const stateB = await deviceB.state();
    expect(stateB.data!.media['diagram.png']).toEqual(png);
    expect(stateB.data!.media['diagram-copy.png']).toEqual(png);
    expect(stateB.data!.media['pronunciation.mp3']).toEqual(mp3);

    // Export .apkg on Device B -> inspect raw zip manifest & blobs + re-parse -> images, audio, filenames, and card references all survive!
    const exportedApkg = exportPackage({ ...stateB.data!, revlog: stateB.events }, SQL);
    const exportedZip = unzipSync(exportedApkg);
    const exportedManifest = JSON.parse(strFromU8(exportedZip.media)) as Record<string, string>;
    expect(Object.values(exportedManifest)).toEqual(['diagram-copy.png', 'diagram.png', 'pronunciation.mp3']);
    for (const [idx, name] of Object.entries(exportedManifest)) {
      expect(exportedZip[idx]).toEqual(stateB.data!.media[name]);
    }
    const reimported = parsePackage(exportedApkg, SQL, 'exported-from-b.apkg');
    expect(reimported.media['diagram.png']).toEqual(png);
    expect(reimported.media['diagram-copy.png']).toEqual(png);
    expect(reimported.media['pronunciation.mp3']).toEqual(mp3);
    const [exportedCard] = allCards(reimported);
    expect(exportedCard.front).toBe('Identify <img src="diagram.png"> [sound:pronunciation.mp3]');
    expect(exportedCard.back).toBe('Answer with <img src="diagram-copy.png">');
    expect(exportedCard.fields.Front).toBe('Identify <img src="diagram.png"> [sound:pronunciation.mp3]');
    expect(exportedCard.fields.Back).toBe('Answer with <img src="diagram-copy.png">');

    // Full backup on Device B -> restore into empty Device C -> retains image and audio!
    const backupJson = encodeBackup({
      data: stateB.data,
      events: stateB.events,
      settings: DEFAULT_SETTINGS,
      showDemo: false,
      demoStudy: { courses: {}, lectures: {} },
      sources: [],
    });
    const deviceC = await makeDevice('emu-media-c', 20_000);
    await deviceC.storage.restoreBackup(decodeBackup(backupJson));
    const stateC = await deviceC.state();
    expect(stateC.data!.media['diagram.png']).toEqual(png);
    expect(stateC.data!.media['pronunciation.mp3']).toEqual(mp3);

    // Second sync is idempotent (0 writes, 0 uploads, 0 downloads).
    const againA = await a.engine.sync();
    const againB = await b.engine.sync();
    expect(againA.pushedWrites + againB.pushedWrites).toBe(0);
    expect(againA.media?.uploaded).toBe(0);
    expect(againB.media?.downloaded).toBe(0);

    // Storage rules: stranger and signed-out clients cannot read or write uid's media blobs.
    await createUserWithEmailAndPassword(stranger.auth, `media-stranger-${run}@example.test`, password);
    const strangerMedia = firebaseStorageAdapter(stranger.storage);
    await expect(strangerMedia.download(uid, sha256Hex(png))).rejects.toMatchObject({ code: 'storage/unauthorized' });
    await expect(strangerMedia.upload(uid, sha256Hex(png), png, 'image/png')).rejects.toMatchObject({ code: 'storage/unauthorized' });
    // Invalid (non-SHA256) path is refused even for the owner.
    await expect(uploadBytes(ref(devA.storage, `users/${uid}/media/not-a-hash`), png)).rejects.toMatchObject({ code: 'storage/unauthorized' });

    await signOut(devB.auth);
    await expect(firebaseStorageAdapter(devB.storage).download(uid, sha256Hex(png))).rejects.toMatchObject({ code: 'storage/unauthorized' });
  });

  it('syncs per-subject requireLectureRead and per-lecture read state across two emulator clients', async () => {
    const mac = client('read-mac'), phone = client('read-phone');
    const readEmail = `read-${run}@example.test`;
    const { user } = await createUserWithEmailAndPassword(mac.auth, readEmail, password);
    await signInWithEmailAndPassword(phone.auth, readEmail, password);
    const uid = user.uid;

    const macDev = await makeDevice('emu-read-mac', 10_000), phoneDev = await makeDevice('emu-read-phone', 10_000);
    await macDev.storage.importDecks(deck([card(1, 'q1', 'L1'), card(2, 'q2', 'L2')]), []);
    const m = await macDev.signIn(uid, firestoreAdapter(mac.db));
    const p = await phoneDev.signIn(uid, firestoreAdapter(phone.db));
    await m.engine.sync();
    await p.engine.sync();

    // Mac enables the subject gate and marks L1 read; Phone marks L2 read offline.
    macDev.clock.now = 20_000;
    const mBase = (await macDev.storage.readDecks())!;
    const mNext = structuredClone(mBase);
    mNext.subjects[0].requireLectureRead = true;
    mNext.subjects[0].lectures.find((l) => l.id === 'L1')!.read = true;
    await macDev.storage.importDecks(mNext, [], mBase);

    phoneDev.clock.now = 21_000;
    const pBase = (await phoneDev.storage.readDecks())!;
    const pNext = structuredClone(pBase);
    pNext.subjects[0].lectures.find((l) => l.id === 'L2')!.read = true;
    await phoneDev.storage.importDecks(pNext, [], pBase);

    for (let i = 0; i < 2; i++) { await m.engine.sync(); await p.engine.sync(); }
    for (const dev of [macDev, phoneDev]) {
      const s = (await dev.state()).data!.subjects[0];
      expect(s.requireLectureRead).toBe(true);
      expect(s.lectures.find((l) => l.id === 'L1')!.read).toBe(true);
      expect(s.lectures.find((l) => l.id === 'L2')!.read).toBe(true);
    }

    // Phone marks L1 unread later; converges on both devices.
    phoneDev.clock.now = 30_000;
    const pBase2 = (await phoneDev.storage.readDecks())!;
    const pNext2 = structuredClone(pBase2);
    delete pNext2.subjects[0].lectures.find((l) => l.id === 'L1')!.read;
    await phoneDev.storage.importDecks(pNext2, [], pBase2);

    for (let i = 0; i < 2; i++) { await p.engine.sync(); await m.engine.sync(); }
    for (const dev of [macDev, phoneDev]) {
      const s = (await dev.state()).data!.subjects[0];
      expect(s.lectures.find((l) => l.id === 'L1')!.read).toBeUndefined();
      expect(s.lectures.find((l) => l.id === 'L2')!.read).toBe(true);
    }
    expect((await m.engine.sync()).pushedWrites).toBe(0);
  });
});
