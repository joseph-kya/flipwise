import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';
import { decodeBackup, encodeBackup } from '../anki/backup';
import { mediaType } from '../anki/mediaType';
import { exportPackage, parsePackage } from '../anki/package';
import { allCards } from '../anki/types';
import { openReviewStorage } from '../reviewStorage';
import { DEFAULT_SETTINGS } from '../settings';
import { MemoryCloud } from './memoryCloud';
import {
  buildMediaManifest,
  classifyMediaError,
  collectMediaRefs,
  extractMediaNames,
  MEDIA_PERMANENT_REPROBE_MS,
  MEDIA_QUOTA_BASE_MS,
  MEDIA_QUOTA_MAX_MS,
  MEDIA_RETRY_BASE_MS,
  MEDIA_RETRY_MAX_MS,
  mediaBackoffDelayMs,
  sha256Hex,
  type MediaCloudAdapter,
} from './media';
import { OfflineError, SyncEngine } from './engine';
import {
  LEGACY_U,
  mergePulled,
  parseRecordKey,
  pendingCount,
  recordKey,
  type CloudDoc,
} from './merge';
import { card, cardIds, deck, frontOf, makeDevice, review } from './testkit';

const A = 'uid-alice';
const B = 'uid-bob';

async function settle(...engines: { sync(): Promise<unknown> }[]) {
  for (let i = 0; i < 3; i++) for (const e of engines) await e.sync();
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 9, 8, 7, 6]);
const WAV_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 10, 20, 30, 40]);

describe('media domain: SHA-256, MIME types, and references', () => {
  it('computes FIPS 180-4 SHA-256 matching Node crypto across empty, short, and multi-block inputs', () => {
    const big = new Uint8Array(131_077);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
    for (const input of [new Uint8Array(0), new TextEncoder().encode('abc'), PNG_BYTES, big]) {
      const expected = createHash('sha256').update(input).digest('hex');
      expect(sha256Hex(input)).toBe(expected);
      // Cached second call returns identical digest.
      expect(sha256Hex(input)).toBe(expected);
    }
  });

  it('maps image and audio extensions to MIME types', () => {
    expect(mediaType('diagram.PNG')).toBe('image/png');
    expect(mediaType('photo.webp')).toBe('image/webp');
    expect(mediaType('clip.mp3')).toBe('audio/mpeg');
    expect(mediaType('voice.wav')).toBe('audio/wav');
    expect(mediaType('sample.ogg')).toBe('audio/ogg');
    expect(mediaType('speech.m4a')).toBe('audio/mp4');
    expect(mediaType('track.opus')).toBe('audio/opus');
    expect(mediaType('unknown.bin')).toBe('application/octet-stream');
  });

  it('extracts image and audio references from cards and ignores external URLs', () => {
    expect(
      extractMediaNames(
        '<img src="diagram.png"><img src=\'my%20pic.jpg\'><img src="cats&amp;dogs.png"><img src="https://example.com/a.png">[sound:word.mp3][sound:clip%201.ogg]',
      ).sort(),
    ).toEqual(['cats&dogs.png', 'clip 1.ogg', 'diagram.png', 'my pic.jpg', 'word.mp3']);

    const c1 = card(1, 'Look <img src="diagram.png"> [sound:word.mp3]');
    const c2 = card(2, 'Reuse <img src="diagram.png">');
    const refs = collectMediaRefs(deck([c1, c2]).subjects);
    expect(refs.get('diagram.png')).toEqual(['anki:g1:0', 'anki:g2:0']);
    expect(refs.get('word.mp3')).toEqual(['anki:g1:0']);
  });
});

describe('media sync cycles (IndexedDB + in-memory Firestore & Storage)', () => {
  it('syncs images and audio across two devices, deduplicates blobs by content hash, and is idempotent', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('media-mac', 10_000);
    const phone = await makeDevice('media-phone', 10_000);

    const c1 = card(1, 'Diagram <img src="diagram.png"> [sound:clip.mp3]');
    const c2 = card(2, 'Duplicate <img src="diagram-copy.png">');
    await mac.storage.importDecks(
      deck([c1, c2], {
        'diagram.png': PNG_BYTES,
        'diagram-copy.png': new Uint8Array(PNG_BYTES), // identical content!
        'clip.mp3': MP3_BYTES,
      }),
      [],
    );

    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const p = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));

    await m.engine.sync();
    // Dedupe: 3 filenames share 2 unique SHA-256 hashes -> only 2 blob uploads!
    expect(cloud.mediaUploads).toBe(2);
    expect(cloud.listBlobs(A)).toHaveLength(2);

    // Firestore stores lightweight manifests only (never raw blobs).
    const mediaDocs = cloud.list(A, 'records').filter((d) => d.id.startsWith('media~'));
    expect(mediaDocs).toHaveLength(3);
    for (const d of mediaDocs) {
      expect(JSON.stringify(d.data).length).toBeLessThan(1024);
      expect(d.data.d).toMatchObject({
        hash: expect.stringMatching(/^[a-f0-9]{64}$/),
        filename: expect.any(String),
        size: expect.any(Number),
        mime: expect.any(String),
        refs: expect.any(Array),
      });
    }
    const diagramDoc = mediaDocs.find((d) => d.id === recordKey('media', 'diagram.png'))!;
    expect(diagramDoc.data.d).toEqual(buildMediaManifest('diagram.png', PNG_BYTES, ['anki:g1:0']));
    const clipDoc = mediaDocs.find((d) => d.id === recordKey('media', 'clip.mp3'))!;
    expect(clipDoc.data.d).toEqual(buildMediaManifest('clip.mp3', MP3_BYTES, ['anki:g1:0']));

    // Phone syncs: downloads only 2 unique blobs and writes all 3 filenames!
    await p.engine.sync();
    expect(cloud.mediaDownloads).toBe(2);
    const phoneData = (await phone.state()).data!;
    expect(phoneData.media['diagram.png']).toEqual(PNG_BYTES);
    expect(phoneData.media['diagram-copy.png']).toEqual(PNG_BYTES);
    expect(phoneData.media['clip.mp3']).toEqual(MP3_BYTES);

    // Re-sync is completely idempotent: 0 writes, 0 uploads, 0 downloads.
    const uploadsBefore = cloud.mediaUploads;
    const downloadsBefore = cloud.mediaDownloads;
    const r1 = await m.engine.sync();
    const r2 = await p.engine.sync();
    expect(r1.pushedWrites + r2.pushedWrites).toBe(0);
    expect(cloud.mediaUploads).toBe(uploadsBefore);
    expect(cloud.mediaDownloads).toBe(downloadsBefore);

    // Importing another filename with already-uploaded bytes on phone requires 0 blob uploads,
    // and mac fulfills it via local hash copy with 0 blob downloads!
    phone.clock.now = 20_000;
    const prevPhone = (await phone.storage.readDecks())!;
    await phone.storage.importDecks(
      { ...prevPhone, media: { ...prevPhone.media, 'diagram-alias.png': new Uint8Array(PNG_BYTES) } },
      [],
      prevPhone,
    );
    await p.engine.sync();
    expect(cloud.mediaUploads).toBe(uploadsBefore); // exists() hit -> 0 uploads!
    const macReport = await m.engine.sync();
    expect(cloud.mediaDownloads).toBe(downloadsBefore); // local copy -> 0 downloads!
    expect(macReport.media?.copiedLocally).toBe(1);
    expect((await mac.state()).data!.media['diagram-alias.png']).toEqual(PNG_BYTES);
  });

  it('never deletes or tombstones remote media on a device that has not downloaded it', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('nodel-mac', 10_000);
    const phone = await makeDevice('nodel-phone', 10_000);

    await mac.storage.importDecks(
      deck([card(1, '<img src="diagram.png">'), card(2)], { 'diagram.png': PNG_BYTES, 'clip.mp3': MP3_BYTES }),
      [],
    );
    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const p = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await m.engine.sync();

    // Phone pulls manifests, but every blob download fails (offline/flaky Storage).
    cloud.failOnMediaDownload = 1;
    await p.engine.sync();
    // Simulate second blob also failing by having phone sync with failing media adapter.
    const phoneStateMid = await phone.state();
    expect(phoneStateMid.meta.media?.['diagram.png']?.hash).toBe(sha256Hex(PNG_BYTES));
    expect(phoneStateMid.meta.media?.['clip.mp3']?.hash).toBe(sha256Hex(MP3_BYTES));

    // Even if phone has NO local bytes yet (e.g. a third device whose downloads all failed)
    // and edits a card + imports a new deck with its own media, remote media MUST NOT be deleted!
    const tablet = await makeDevice('nodel-tablet', 15_000);
    const failingMedia = {
      ...cloud.mediaAs(A),
      download: async () => { throw Object.assign(new Error('storage offline'), { code: 'unavailable' }); },
    };
    const t = await tablet.signIn(A, cloud.as(A), failingMedia);
    const tFirst = await t.engine.sync();
    expect(tFirst.media?.failed).toBe(2);
    expect((await tablet.state()).data?.media).toEqual({});
    expect(Object.keys((await tablet.state()).meta.media ?? {}).sort()).toEqual(['clip.mp3', 'diagram.png']);

    // Tablet edits card 1 and adds a new file WITHOUT having downloaded diagram.png or clip.mp3!
    tablet.clock.now = 25_000;
    const tabletBase = (await tablet.storage.readDecks())!;
    await tablet.storage.importDecks(
      deck([card(1, 'Edited on tablet <img src="diagram.png">'), card(2)], { 'voice.wav': WAV_BYTES }),
      [],
      tabletBase,
    );
    await t.engine.sync();

    // Neither diagram.png nor clip.mp3 was tombstoned in Firestore!
    for (const name of ['diagram.png', 'clip.mp3']) {
      const doc = cloud.list(A, 'records').find((d) => d.id === recordKey('media', name))!;
      expect(doc.data.del).toBeUndefined();
      expect(doc.data.d).toBeTruthy();
    }

    // When tablet regains healthy Storage access and retries, it downloads both missing files,
    // and mac receives tablet's new voice.wav + card edit!
    const tHealthy = await tablet.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await settle(tHealthy.engine, m.engine);
    const finalTablet = (await tablet.state()).data!;
    const finalMac = (await mac.state()).data!;
    expect(finalTablet.media['diagram.png']).toEqual(PNG_BYTES);
    expect(finalTablet.media['clip.mp3']).toEqual(MP3_BYTES);
    expect(finalTablet.media['voice.wav']).toEqual(WAV_BYTES);
    expect(finalMac.media['voice.wav']).toEqual(WAV_BYTES);
    expect(frontOf(finalMac, 1)).toBe('Edited on tablet <img src="diagram.png">');
  });

  it('preserves background-downloaded media when a stale tab writes a deck update', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('rebase-mac', 10_000);
    const phone = await makeDevice('rebase-phone', 10_000);
    await mac.storage.importDecks(deck([card(1)], { 'diagram.png': PNG_BYTES }), []);
    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await m.engine.sync();

    // Phone syncs metadata first with downloads blocked, then opens a stale tab snapshot.
    const blockedMedia = {
      ...cloud.mediaAs(A),
      download: async () => { throw new Error('offline'); },
    };
    const pBlocked = await phone.signIn(A, cloud.as(A), blockedMedia);
    await pBlocked.engine.sync();
    const staleTab = await phone.openTab();
    const staleCopy = (await staleTab.readDecks())!;
    expect(staleCopy.media).toEqual({});

    // Background media sync succeeds and writes diagram.png into IndexedDB.
    const pHealthy = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await pHealthy.engine.syncMedia();
    expect((await phone.storage.readDecks())!.media['diagram.png']).toEqual(PNG_BYTES);

    // Stale tab now saves a study-option / deck change derived from staleCopy (which had media: {}).
    const updated = {
      ...staleCopy,
      subjects: staleCopy.subjects.map((s) => ({ ...s, dailyNew: 9 })),
    };
    await staleTab.importDecks(updated, [], staleCopy);
    expect((await phone.storage.readDecks())!.media['diagram.png']).toEqual(PNG_BYTES);
  });

  it('propagates explicit user media deletions via tombstones and resolves delete vs re-import by LWW', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('del-mac', 10_000);
    const phone = await makeDevice('del-phone', 10_000);

    await mac.storage.importDecks(deck([card(1)], { 'diagram.png': PNG_BYTES, 'clip.mp3': MP3_BYTES }), []);
    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const p = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await settle(m.engine, p.engine);
    expect((await phone.state()).data!.media['diagram.png']).toEqual(PNG_BYTES);

    // Explicit delete on mac removes diagram.png on both devices, keeping clip.mp3 intact.
    mac.clock.now = 20_000;
    await mac.storage.deleteMedia(['diagram.png']);
    await settle(m.engine, p.engine);
    expect((await mac.state()).data!.media['diagram.png']).toBeUndefined();
    expect((await phone.state()).data!.media['diagram.png']).toBeUndefined();
    expect((await phone.state()).data!.media['clip.mp3']).toEqual(MP3_BYTES);

    // Newer re-import on phone resurrects diagram.png on both devices.
    phone.clock.now = 30_000;
    const base = (await phone.storage.readDecks())!;
    await phone.storage.importDecks({ ...base, media: { ...base.media, 'diagram.png': PNG_BYTES } }, [], base);
    await settle(p.engine, m.engine);
    expect((await mac.state()).data!.media['diagram.png']).toEqual(PNG_BYTES);
    expect((await phone.state()).data!.media['diagram.png']).toEqual(PNG_BYTES);
  });

  it('recovers from upload failure, download failure, and corrupted bytes without losing media', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('retry-mac', 10_000);
    const phone = await makeDevice('retry-phone', 10_000);

    await mac.storage.importDecks(
      deck([card(1)], { 'diagram.png': PNG_BYTES, 'clip.mp3': MP3_BYTES }),
      [review('r1', 1, '2026-11-01T08:00:00.000Z')],
    );
    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const p = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));

    // Upload #2 fails transiently: cards, review, and blob #1 STILL sync; blob #2 stays dirty!
    cloud.failOnMediaUpload = 2;
    const first = await m.engine.sync();
    expect(first.media?.uploaded).toBe(1);
    expect(first.media?.failed).toBe(1);
    expect(cloud.list(A, 'records').filter((d) => d.id.startsWith('media~'))).toHaveLength(1);
    expect(cloud.list(A, 'reviews')).toHaveLength(1);
    expect(pendingCount((await mac.state()).meta)).toBe(1); // the failed manifest stays queued

    // Immediate retry before backoff window elapses is skipped (does not hammer Storage).
    cloud.failOnMediaUpload = null;
    const skipped = await m.engine.sync();
    expect(skipped.media?.skipped).toBe(true);
    expect(skipped.media?.uploaded).toBe(0);

    // Retry after backoff uploads ONLY the remaining blob (2 total successful uploads, never re-uploading #1).
    mac.clock.now += MEDIA_RETRY_BASE_MS;
    const retry = await m.engine.sync();
    expect(retry.media?.uploaded).toBe(1);
    expect(retry.media?.failed).toBe(0);
    expect(retry.media?.state).toEqual({ kind: 'ok' });
    expect(pendingCount((await mac.state()).meta)).toBe(0);
    expect(cloud.list(A, 'records').filter((d) => d.id.startsWith('media~'))).toHaveLength(2);

    // On phone, first download is corrupted (SHA-256 mismatch): rejected, never stored corrupt!
    cloud.corruptNextMediaDownload = true;
    const pFirst = await p.engine.sync();
    expect(pFirst.media?.failed).toBe(1);
    expect(pFirst.media?.downloaded).toBe(1);
    const storedAfterCorrupt = (await phone.state()).data!.media;
    expect(Object.keys(storedAfterCorrupt)).toHaveLength(1);
    for (const [name, bytes] of Object.entries(storedAfterCorrupt)) {
      expect(sha256Hex(bytes)).toBe((await phone.state()).meta.media![name].hash);
    }

    // Next retry downloads the remaining valid blob; both files match byte-for-byte.
    const pRetry = await p.engine.syncMedia();
    expect(pRetry.downloaded).toBe(1);
    expect(pRetry.failed).toBe(0);
    const finalPhone = (await phone.state()).data!.media;
    expect(finalPhone['diagram.png']).toEqual(PNG_BYTES);
    expect(finalPhone['clip.mp3']).toEqual(MP3_BYTES);
  });

  it('stays compatible with older clients that ignore media~ records', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('compat-mac', 10_000);
    await mac.storage.importDecks(
      deck([card(1, 'v1 <img src="diagram.png">'), card(2)], { 'diagram.png': PNG_BYTES }),
      [],
    );
    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await m.engine.sync();

    // Simulate an older client whose parseRecordKey rejects 'media': it pulls the exact same
    // Firestore records collection, skips unknown collections, edits card 1, and pushes back.
    const allPulled: CloudDoc[] = await cloud.as(A).pull(A, 'records', 0);
    expect(allPulled.some((d) => d.id.startsWith('media~'))).toBe(true);
    const legacyParse = (key: string) => {
      const p = parseRecordKey(key);
      return p && p.c !== 'media' ? p : null;
    };
    const oldClientPulled = allPulled.filter((d) => legacyParse(d.id) !== null);
    const oldDevice = await makeDevice('compat-old', 20_000);
    const oldSnap = await oldDevice.local.load();
    const merged = mergePulled(oldSnap, { records: oldClientPulled, reviews: [] }, { full: true, isSyncable: () => true });
    expect(cardIds(merged.state.data)).toEqual(['anki:g1:0', 'anki:g2:0']);

    // Older client edits card 1 and pushes ONLY card~ (never touches media~ docs).
    const cardDoc = allPulled.find((d) => d.id === recordKey('card', 'anki:g1:0'))!;
    await cloud.as(A).commit(A, [{
      collection: 'records',
      id: cardDoc.id,
      merge: false,
      data: {
        ...cardDoc.data,
        u: 25_000,
        dev: 'old-client',
        h: 'old-edit-hash',
        d: { ...(cardDoc.data.d as object), front: 'v2 from old client <img src="diagram.png">' },
      },
    }]);

    // New clients sync and get the older client's card edit WITH media completely intact.
    const phone = await makeDevice('compat-new', 10_000);
    const p = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await m.engine.sync();
    await p.engine.sync();
    expect(frontOf((await mac.state()).data, 1)).toBe('v2 from old client <img src="diagram.png">');
    expect(frontOf((await phone.state()).data, 1)).toBe('v2 from old client <img src="diagram.png">');
    expect((await phone.state()).data!.media['diagram.png']).toEqual(PNG_BYTES);
  });

  it('isolates media blobs and manifests across account switches and storage rules', async () => {
    const cloud = new MemoryCloud();
    const dev = await makeDevice('switch-media', 10_000);
    await dev.storage.importDecks(deck([card(1)], { 'alice.png': PNG_BYTES }), []);
    const alice = await dev.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await alice.engine.sync();
    expect(cloud.listBlobs(A)).toHaveLength(1);

    // Bob signs in on the same device: sees empty library, uploads none of Alice's media,
    // and cannot access Alice's storage tree.
    const bob = await dev.signIn(B, cloud.as(B), cloud.mediaAs(B));
    expect(bob.prep).toBe('switched');
    expect((await dev.state()).data).toBeNull();
    await bob.engine.sync();
    expect(cloud.listBlobs(B)).toHaveLength(0);
    await expect(cloud.mediaAs(B).download(A, sha256Hex(PNG_BYTES))).rejects.toMatchObject({ code: 'storage/unauthorized' });

    // Alice signs back in: her media and manifests return intact.
    const aliceBack = await dev.signIn(A, cloud.as(A), cloud.mediaAs(A));
    expect(aliceBack.prep).toBe('switched');
    expect((await dev.state()).data!.media['alice.png']).toEqual(PNG_BYTES);
  });

  it('includes synced images and audio in PR #1 full backup and restore', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('bak-mac', 10_000);
    const phone = await makeDevice('bak-phone', 10_000);
    const fresh = await makeDevice('bak-restore', 10_000);

    await mac.storage.importDecks(
      deck([card(1, '<img src="diagram.png"> [sound:clip.mp3]')], { 'diagram.png': PNG_BYTES, 'clip.mp3': MP3_BYTES }),
      [review('rev-1', 1, '2026-11-01T08:00:00.000Z')],
    );
    const m = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const p = await phone.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await m.engine.sync();
    await p.engine.sync();

    const phoneSnap = await phone.state();
    const json = encodeBackup({
      data: phoneSnap.data,
      events: phoneSnap.events,
      settings: DEFAULT_SETTINGS,
      showDemo: false,
      demoStudy: { courses: {}, lectures: {} },
      sources: [],
    });
    const decoded = decodeBackup(json);
    await fresh.storage.restoreBackup(decoded);

    const restored = await fresh.state();
    expect(restored.data!.media['diagram.png']).toEqual(PNG_BYTES);
    expect(restored.data!.media['clip.mp3']).toEqual(MP3_BYTES);
    expect(restored.meta.media?.['diagram.png']?.hash).toBe(sha256Hex(PNG_BYTES));
    expect(restored.meta.media?.['clip.mp3']?.hash).toBe(sha256Hex(MP3_BYTES));
  });

  it('migrates pre-existing local media on a previously signed-in device on startup', async () => {
    const dbName = `flipwise-media-migrate-${Date.now()}`;
    const first = await openReviewStorage({ name: dbName });
    await first.storage.importDecks(deck([card(1)], { 'legacy.png': PNG_BYTES }), []);
    await first.storage.sync!.prepareAccount(A);
    // Strip media records from meta to simulate a database created before Feature 9 existed.
    const snap = await first.storage.sync!.load();
    const preFeatureMeta = { ...snap.meta, records: { ...snap.meta.records } };
    delete preFeatureMeta.media;
    delete preFeatureMeta.records[recordKey('media', 'legacy.png')];
    await first.storage.sync!.commit(A, snap.meta.rev, { ...snap, meta: preFeatureMeta }, { data: false, events: false, settings: false });

    // Reopen storage: startup migration registers legacy.png at LEGACY_U with dirty: true.
    const reopened = await openReviewStorage({ name: dbName });
    const after = await reopened.storage.sync!.load();
    const rec = after.meta.records[recordKey('media', 'legacy.png')];
    expect(rec).toMatchObject({ u: LEGACY_U, dirty: true });
    expect(after.meta.media?.['legacy.png']?.hash).toBe(sha256Hex(PNG_BYTES));
  });

  it('round-trips .apkg images and audio across sync and exports intact from a second device', async () => {
    const SQL = await initSqlJs({
      useOldExtensionFunctions: false,
      locateFile: () => `${process.cwd()}/node_modules/sql.js/dist/sql-wasm.wasm`,
    });
    const db = new SQL.Database();
    db.run(
      'CREATE TABLE col (decks text,models text); CREATE TABLE notes (id integer,guid text,mid integer,flds text,tags text); CREATE TABLE cards (id integer,nid integer,did integer,ord integer,due integer); CREATE TABLE revlog (id integer,cid integer,ease integer,time integer);',
    );
    db.run('INSERT INTO col VALUES (?,?)', [
      JSON.stringify({ 1: { name: 'Semester 1::Physics::Lec1' } }),
      JSON.stringify({
        1: {
          flds: [
            { name: 'Front', ord: 0 },
            { name: 'Back', ord: 1 },
            { name: 'Source', ord: 2 },
            { name: 'Audio', ord: 3 },
          ],
          tmpls: [{ name: 'Forward', ord: 0 }],
        },
      }),
    ]);
    const frontHtml = 'Wave <img src="diagram.png"> [sound:clip.mp3]';
    const backHtml = 'Standing wave <img src="cats&amp;dogs.png">';
    const extraAudio = '[sound:voice clip.wav]';
    db.run('INSERT INTO notes VALUES (?,?,?,?,?)', [
      1,
      'apkg-sync-guid-1',
      1,
      [frontHtml, backHtml, '', extraAudio].join('\x1f'),
      ' physics ',
    ]);
    db.run('INSERT INTO cards VALUES (?,?,?,?,?)', [1, 1, 1, 0, 1]);
    const sourceApkg = zipSync({
      'collection.anki2': db.export(),
      media: strToU8(JSON.stringify({ '0': 'diagram.png', '1': 'cats&dogs.png', '2': 'clip.mp3', '3': 'voice clip.wav' })),
      '0': PNG_BYTES,
      '1': new Uint8Array(PNG_BYTES),
      '2': MP3_BYTES,
      '3': WAV_BYTES,
    });
    db.close();

    const cloud = new MemoryCloud();
    const devA = await makeDevice('apkg-a', 10_000);
    const devB = await makeDevice('apkg-b', 10_000);

    const imported = parsePackage(sourceApkg, SQL, 'physics.apkg');
    await devA.storage.importDecks(imported, imported.revlog);

    const a = await devA.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const b = await devB.signIn(A, cloud.as(A), cloud.mediaAs(A));
    await a.engine.sync();
    // 4 filenames, 3 unique content hashes (diagram.png + cats&dogs.png share PNG_BYTES)
    expect(cloud.mediaUploads).toBe(3);

    await b.engine.sync();
    expect(cloud.mediaDownloads).toBe(3);

    // Export .apkg on Device B (which received everything purely via sync)
    const stateB = await devB.state();
    const exportedB = exportPackage({ ...stateB.data!, revlog: stateB.events }, SQL);
    const zipB = unzipSync(exportedB);
    const manifestB = JSON.parse(strFromU8(zipB.media)) as Record<string, string>;
    expect(Object.values(manifestB)).toEqual(['cats&dogs.png', 'clip.mp3', 'diagram.png', 'voice clip.wav']);

    const reimported = parsePackage(exportedB, SQL, 'from-device-b.apkg');
    expect(reimported.media['diagram.png']).toEqual(PNG_BYTES);
    expect(reimported.media['cats&dogs.png']).toEqual(PNG_BYTES);
    expect(reimported.media['clip.mp3']).toEqual(MP3_BYTES);
    expect(reimported.media['voice clip.wav']).toEqual(WAV_BYTES);
    const [roundCard] = allCards(reimported);
    expect(roundCard.front).toBe(frontHtml);
    expect(roundCard.back).toBe(backHtml);
    expect(roundCard.extra.Audio).toBe(extraAudio);
  });
});

describe('graceful degradation without Cloud Storage', () => {
  it('classifies Cloud Storage error classes and computes capped exponential backoff', () => {
    expect(classifyMediaError(Object.assign(new Error('denied'), { code: 'storage/unauthorized' }))).toEqual({
      reason: 'unauthorized', permanent: true, abortBatch: true,
    });
    expect(classifyMediaError(Object.assign(new Error('unauth'), { code: 'storage/unauthenticated' }))).toEqual({
      reason: 'unauthorized', permanent: true, abortBatch: true,
    });
    expect(classifyMediaError(Object.assign(new Error('no bucket'), { code: 'storage/bucket-not-found' }))).toEqual({
      reason: 'bucket-not-found', permanent: true, abortBatch: true,
    });
    expect(classifyMediaError(Object.assign(new Error('no default'), { code: 'storage/no-default-bucket' }))).toEqual({
      reason: 'bucket-not-found', permanent: true, abortBatch: true,
    });
    // Spark-plan HTTP 404 on upload or missing-bucket serverResponse on exists/download -> permanent bucket-not-found.
    expect(classifyMediaError(Object.assign(new Error('404'), { code: 'storage/unknown', status: 404 }), 'upload')).toEqual({
      reason: 'bucket-not-found', permanent: true, abortBatch: true,
    });
    expect(
      classifyMediaError(
        Object.assign(new Error('not found'), { code: 'storage/object-not-found', serverResponse: 'Bucket flipwise.firebasestorage.app does not exist' }),
        'exists',
      ),
    ).toEqual({
      reason: 'bucket-not-found', permanent: true, abortBatch: true,
    });
    expect(classifyMediaError(Object.assign(new Error('quota'), { code: 'storage/quota-exceeded' }))).toEqual({
      reason: 'quota', permanent: false, abortBatch: true,
    });
    expect(classifyMediaError(Object.assign(new Error('offline'), { code: 'unavailable' }))).toEqual({
      reason: 'network', permanent: false, abortBatch: true,
    });
    expect(classifyMediaError(new OfflineError('Timed out'))).toEqual({
      reason: 'network', permanent: false, abortBatch: true,
    });

    // Exponential backoff with cap for network & quota.
    expect(mediaBackoffDelayMs('network', 1)).toBe(MEDIA_RETRY_BASE_MS);
    expect(mediaBackoffDelayMs('network', 2)).toBe(MEDIA_RETRY_BASE_MS * 2);
    expect(mediaBackoffDelayMs('network', 3)).toBe(MEDIA_RETRY_BASE_MS * 4);
    expect(mediaBackoffDelayMs('network', 20)).toBe(MEDIA_RETRY_MAX_MS);

    expect(mediaBackoffDelayMs('quota', 1)).toBe(MEDIA_QUOTA_BASE_MS);
    expect(mediaBackoffDelayMs('quota', 2)).toBe(MEDIA_QUOTA_BASE_MS * 2);
    expect(mediaBackoffDelayMs('quota', 10)).toBe(MEDIA_QUOTA_MAX_MS);
  });

  const makeSixMediaDeck = () => {
    const media: Record<string, Uint8Array> = {};
    for (let i = 0; i < 6; i++) {
      media[`img-${i}.png`] = new Uint8Array([0x89, 0x50, 0x4e, 0x47, i + 1, i + 10, i + 20]);
    }
    media['clip.mp3'] = MP3_BYTES;
    return deck(
      [card(1, 'Q1 <img src="img-0.png"> [sound:clip.mp3]'), card(2, 'Q2 <img src="img-1.png">')],
      media,
    );
  };

  const makeFailingAdapter = (errorFactory: () => Error, counter: { calls: number }): MediaCloudAdapter => ({
    exists: async () => { counter.calls++; throw errorFactory(); },
    upload: async () => { counter.calls++; throw errorFactory(); },
    download: async () => { counter.calls++; throw errorFactory(); },
  });

  it('degrades quietly across unauthorized, bucket-not-found, quota, network, and unconfigured storage while keeping cards, reviews, local media, and .apkg/backup exports intact', async () => {
    const SQL = await initSqlJs({
      useOldExtensionFunctions: false,
      locateFile: () => `${process.cwd()}/node_modules/sql.js/dist/sql-wasm.wasm`,
    });

    type Case = {
      name: string;
      errorFactory: (() => Error) | null;
      expectedKind: 'unconfigured' | 'disabled' | 'backoff';
      expectedReason?: 'unauthorized' | 'bucket-not-found' | 'quota' | 'network';
      permanent: boolean;
    };

    const cases: Case[] = [
      {
        name: 'no bucket configured',
        errorFactory: null,
        expectedKind: 'unconfigured',
        permanent: true,
      },
      {
        name: 'storage/unauthorized',
        errorFactory: () => Object.assign(new Error('Permission denied'), { code: 'storage/unauthorized' }),
        expectedKind: 'disabled',
        expectedReason: 'unauthorized',
        permanent: true,
      },
      {
        name: 'storage/unauthenticated',
        errorFactory: () => Object.assign(new Error('Not authenticated'), { code: 'storage/unauthenticated' }),
        expectedKind: 'disabled',
        expectedReason: 'unauthorized',
        permanent: true,
      },
      {
        name: 'storage/bucket-not-found',
        errorFactory: () => Object.assign(new Error('Bucket does not exist'), { code: 'storage/bucket-not-found' }),
        expectedKind: 'disabled',
        expectedReason: 'bucket-not-found',
        permanent: true,
      },
      {
        name: 'storage/quota-exceeded',
        errorFactory: () => Object.assign(new Error('Quota exceeded'), { code: 'storage/quota-exceeded' }),
        expectedKind: 'backoff',
        expectedReason: 'quota',
        permanent: false,
      },
      {
        name: 'network unavailable',
        errorFactory: () => Object.assign(new Error('Network lost'), { code: 'unavailable' }),
        expectedKind: 'backoff',
        expectedReason: 'network',
        permanent: false,
      },
    ];

    for (const c of cases) {
      const cloud = new MemoryCloud();
      const mac = await makeDevice(`degrade-mac-${c.name}`, 100_000);
      const phone = await makeDevice(`degrade-phone-${c.name}`, 100_000);
      const sourceDeck = makeSixMediaDeck();
      await mac.storage.importDecks(sourceDeck, [review('rev-1', 1, '2026-11-01T08:00:00.000Z')]);
      await mac.setSettings({ theme: 'dark' });

      const counter = { calls: 0 };
      const adapter = c.errorFactory ? makeFailingAdapter(c.errorFactory, counter) : undefined;
      const m = await mac.signIn(A, cloud.as(A), adapter);
      const p = await phone.signIn(A, cloud.as(A), undefined);

      // 1. Card, deck, review, and settings sync completes cleanly without throwing or error status.
      await m.engine.sync();
      expect(m.engine.status.kind).toBe('synced');
      expect(m.engine.mediaState.kind).toBe(c.expectedKind);
      if (c.expectedReason && m.engine.mediaState.kind !== 'ok' && m.engine.mediaState.kind !== 'unconfigured') {
        expect(m.engine.mediaState.reason).toBe(c.expectedReason);
      }

      // 2. Cards, reviews, and settings reach the second device cleanly.
      await p.engine.sync();
      expect(cardIds((await phone.state()).data)).toEqual(['anki:g1:0', 'anki:g2:0']);
      expect((await phone.state()).events).toHaveLength(1);
      expect(phone.settings.theme).toBe('dark');

      // 3. No media~ manifest was published pointing at a missing blob.
      const mediaDocs = cloud.list(A, 'records').filter((d) => d.id.startsWith('media~'));
      expect(mediaDocs).toHaveLength(0);
      expect(cloud.listBlobs(A)).toHaveLength(0);

      // 4. Local media stays intact in IndexedDB AND exports into .apkg and full backups.
      const macState = await mac.state();
      expect(Object.keys(macState.data!.media).sort()).toEqual(Object.keys(sourceDeck.media).sort());
      expect(macState.data!.media['clip.mp3']).toEqual(MP3_BYTES);
      expect(macState.data!.media['img-0.png']).toEqual(sourceDeck.media['img-0.png']);

      const exported = exportPackage({ ...macState.data!, revlog: macState.events }, SQL);
      const reimported = parsePackage(exported, SQL, 'degraded-export.apkg');
      expect(reimported.media['clip.mp3']).toEqual(MP3_BYTES);
      expect(reimported.media['img-0.png']).toEqual(sourceDeck.media['img-0.png']);

      const backupJson = encodeBackup({
        data: macState.data,
        events: macState.events,
        settings: mac.settings,
        showDemo: false,
        demoStudy: { courses: {}, lectures: {} },
        sources: [],
      });
      const decodedBackup = decodeBackup(backupJson);
      expect(decodedBackup.data?.media['clip.mp3']).toEqual(MP3_BYTES);
      expect(decodedBackup.data?.media['img-0.png']).toEqual(sourceDeck.media['img-0.png']);

      // 5. Batch-abort + backoff / stop-retrying behaviour (no hammering).
      const callsAfterFirst = counter.calls;
      if (!c.errorFactory) {
        expect(callsAfterFirst).toBe(0);
      } else {
        // 7 unique blobs queued, concurrency 3: batch abort stops blobs 4..7 from even starting.
        expect(callsAfterFirst).toBeGreaterThanOrEqual(1);
        expect(callsAfterFirst).toBeLessThanOrEqual(3);
      }

      // Immediate follow-up syncs (e.g. after new reviews) sync reviews without calling Storage.
      await mac.storage.append(review('rev-2', 2, '2026-11-02T08:00:00.000Z'));
      mac.clock.now += 1_000;
      await m.engine.sync();
      expect(counter.calls).toBe(callsAfterFirst);
      expect(cloud.list(A, 'reviews')).toHaveLength(2);

      if (c.permanent && c.errorFactory) {
        // Permanent errors stay quiet across hours within the same session.
        mac.clock.now += MEDIA_PERMANENT_REPROBE_MS - 10_000;
        await m.engine.sync();
        expect(counter.calls).toBe(callsAfterFirst);

        // Once the long re-probe interval passes (or on next app start), it re-probes once.
        mac.clock.now += 10_000;
        await m.engine.sync();
        expect(counter.calls).toBeGreaterThan(callsAfterFirst);
      } else if (!c.permanent && c.expectedReason) {
        // Retryable errors back off exponentially up to their cap.
        const base = c.expectedReason === 'quota' ? MEDIA_QUOTA_BASE_MS : MEDIA_RETRY_BASE_MS;
        mac.clock.now += base - 1_500; // still before first nextRetryAt (100_000 + base)
        await m.engine.sync();
        expect(counter.calls).toBe(callsAfterFirst);

        mac.clock.now += 1_500; // reaches attempt #1 nextRetryAt -> retries once, enters attempt #2 (2x base)
        await m.engine.sync();
        const callsAfterRetry1 = counter.calls;
        expect(callsAfterRetry1).toBeGreaterThan(callsAfterFirst);
        expect(m.engine.mediaState).toMatchObject({ kind: 'backoff', reason: c.expectedReason, attempts: 2 });

        // Still skipped at +base (since attempt #2 waits 2 * base).
        mac.clock.now += base;
        await m.engine.sync();
        expect(counter.calls).toBe(callsAfterRetry1);
      }
    }
  });

  it('never blocks or rejects card/review sync when backgroundMedia hangs or fails, and recovers cleanly once Storage becomes available', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('bg-nonblock', 50_000);
    await mac.storage.importDecks(
      deck([card(1, '<img src="diagram.png">')], { 'diagram.png': PNG_BYTES }),
      [review('rev-bg', 1, '2026-11-01T08:00:00.000Z')],
    );
    await mac.local.prepareAccount(A);

    let releaseHang!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((r) => { markStarted = r; });
    const hangingMedia: MediaCloudAdapter = {
      exists: () => new Promise<boolean>((_, reject) => {
        markStarted();
        releaseHang = () => reject(Object.assign(new Error('bucket missing'), { code: 'storage/bucket-not-found' }));
      }),
      upload: async () => { throw new Error('unused'); },
      download: async () => { throw new Error('unused'); },
    };

    const reports: Array<{ state: unknown }> = [];
    const engine = new SyncEngine({
      local: mac.local,
      cloud: cloud.as(A),
      media: hangingMedia,
      backgroundMedia: true,
      uid: A,
      isSyncable: () => true,
      now: () => mac.clock.now,
      timeoutMs: 0,
      onMediaStatus: (r) => reports.push({ state: r.state }),
    });

    // sync() resolves immediately while Storage is still hanging!
    await engine.sync();
    expect(engine.status.kind).toBe('synced');
    expect(cloud.list(A, 'records').filter((d) => d.id.startsWith('card~'))).toHaveLength(1);
    expect(cloud.list(A, 'reviews')).toHaveLength(1);
    expect(reports).toHaveLength(0);

    // Wait for the background media worker to hit exists(), then reject it.
    await started;
    releaseHang();
    await new Promise((r) => setTimeout(r, 10));
    expect(engine.status.kind).toBe('synced');
    expect(engine.mediaState.kind).toBe('disabled');
    expect(reports).toHaveLength(1);

    // Next app start (fresh SyncEngine) with Storage now enabled uploads the previously queued blob cleanly!
    const nextStart = await mac.signIn(A, cloud.as(A), cloud.mediaAs(A));
    const recovered = await nextStart.engine.sync();
    expect(recovered.media?.uploaded).toBe(1);
    expect(recovered.media?.state).toEqual({ kind: 'ok' });
    expect(cloud.list(A, 'records').filter((d) => d.id.startsWith('media~'))).toHaveLength(1);
  });
});
