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
import { strToU8, zipSync } from 'fflate';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeBackup, encodeBackup } from '../anki/backup';
import { exportPackage, parsePackage } from '../anki/package';
import { replay } from '../scheduler';
import { DEFAULT_SETTINGS } from '../settings';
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
    await phoneDev.storage.append(review('phone-offline', 2, '2026-11-20T10:00:00.000Z', 'easy'));
    macDev.clock.now = 20_000;
    await macDev.storage.importDecks(deck([card(1, 'mac edit'), card(2)]), []);
    phoneDev.clock.now = 30_000;
    await phoneDev.storage.importDecks(deck([card(1, 'phone edit'), card(2)]), []);

    for (let i = 0; i < 2; i++) { await m.engine.sync(); await p.engine.sync(); }
    const a = await macDev.state(), b = await phoneDev.state();
    expect(a.events.map((e) => e.id).sort()).toEqual(['anki-review:1:anki:g.1:0', 'mac-offline', 'phone-offline']);
    expect(a.events).toEqual(b.events);
    expect(frontOf(a.data, 1)).toBe('phone edit');
    expect(frontOf(b.data, 1)).toBe('phone edit');
    expect([...replay(a.events)]).toEqual([...replay(b.events)]);

    // Idempotent: another round writes nothing.
    const again = await m.engine.sync();
    expect(again.pushedWrites).toBe(0);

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

    // Firestore holds small manifest docs (never blobs).
    const manifestSnap = await getDoc(doc(devA.db, 'users', uid, 'records', recordKey('media', 'diagram.png')));
    expect(manifestSnap.exists()).toBe(true);
    expect(manifestSnap.data()?.d).toMatchObject({
      hash: sha256Hex(png),
      filename: 'diagram.png',
      size: png.byteLength,
      mime: 'image/png',
    });

    // Device B syncs and receives all 3 files with only 2 real Storage downloads.
    const pullReport = await b.engine.sync();
    expect(pullReport.media?.downloaded).toBe(2);
    expect(pullReport.media?.failed).toBe(0);
    const stateB = await deviceB.state();
    expect(stateB.data!.media['diagram.png']).toEqual(png);
    expect(stateB.data!.media['diagram-copy.png']).toEqual(png);
    expect(stateB.data!.media['pronunciation.mp3']).toEqual(mp3);

    // Export .apkg on Device B -> re-parse -> contains both image and audio byte-for-byte!
    const exportedApkg = exportPackage({ ...stateB.data!, revlog: stateB.events }, SQL);
    const reimported = parsePackage(exportedApkg, SQL, 'exported-from-b.apkg');
    expect(reimported.media['diagram.png']).toEqual(png);
    expect(reimported.media['diagram-copy.png']).toEqual(png);
    expect(reimported.media['pronunciation.mp3']).toEqual(mp3);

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
});
