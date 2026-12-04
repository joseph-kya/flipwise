import { describe, expect, it } from 'vitest';
import {
  decodeReviewBuckets,
  fromFirestoreDocument,
  fromFirestoreValue,
  hashValue,
  materializeLibrary,
  parseRecordKey,
  readRecordDoc,
  recordKey,
} from '../src/core/decoder.js';
import type { CloudDoc } from '../src/core/types.js';

describe('record decoder & Firestore REST value decoder', () => {
  it('decodes Firestore REST values and documents accurately', () => {
    const doc = fromFirestoreDocument({
      name: 'projects/demo-flipwise/databases/(default)/documents/users/u1/records/subject~math-1',
      fields: {
        c: { stringValue: 'subject' },
        id: { stringValue: 'math-1' },
        u: { integerValue: '1700000000000' },
        dev: { stringValue: 'dev-a' },
        h: { stringValue: '0123456789abcdef' },
        srv: { timestampValue: '2026-11-01T12:00:00.000Z' },
        d: {
          mapValue: {
            fields: {
              id: { stringValue: 'math-1' },
              name: { stringValue: 'Analysis 1' },
              pos: { integerValue: '0' },
              tags: { arrayValue: { values: [{ stringValue: 'calc' }, { stringValue: 'core' }] } },
              active: { booleanValue: true },
              empty: { nullValue: null },
              score: { doubleValue: 0.9 },
            },
          },
        },
      },
    });

    expect(doc).not.toBeNull();
    expect(doc!.id).toBe('subject~math-1');
    expect(doc!.srv).toBe(Date.parse('2026-11-01T12:00:00.000Z'));
    expect(doc!.data.u).toBe(1700000000000);
    expect(doc!.data.srv).toBeUndefined();
    expect((doc!.data.d as Record<string, unknown>).tags).toEqual(['calc', 'core']);
    expect((doc!.data.d as Record<string, unknown>).active).toBe(true);
    expect((doc!.data.d as Record<string, unknown>).empty).toBeNull();
    expect((doc!.data.d as Record<string, unknown>).score).toBe(0.9);
    expect(fromFirestoreValue({ arrayValue: {} })).toEqual([]);
  });

  it('parses record keys and rejects malformed envelopes', () => {
    expect(parseRecordKey('card~anki%3Ag1%3A0')).toEqual({ c: 'card', id: 'anki:g1:0' });
    expect(parseRecordKey('bad~foo')).toBeNull();
    expect(parseRecordKey('no-tilde')).toBeNull();

    // Missing h or d on live record -> null
    expect(readRecordDoc({ id: 'card~c1', srv: 1, data: { c: 'card', id: 'c1', u: 10, dev: 'a' } })).toBeNull();
    // Mismatched collection -> null
    expect(
      readRecordDoc({
        id: 'card~c1',
        srv: 1,
        data: { c: 'deck', id: 'c1', u: 10, dev: 'a', h: 'abc', d: {} },
      }),
    ).toBeNull();
    // Valid tombstone
    const tomb = readRecordDoc({
      id: 'card~c1',
      srv: 1,
      data: { c: 'card', id: 'c1', u: 10, dev: 'a', h: '', del: true, d: null },
    });
    expect(tomb?.del).toBe(true);
    expect(tomb?.d).toBeNull();
  });

  it('materializes subjects, decks, and cards ordered by pos and skips tombstones & settings', () => {
    const docs: CloudDoc[] = [
      {
        id: recordKey('settings', 'appearance'),
        srv: 1,
        data: { c: 'settings', id: 'appearance', u: 10, dev: 'd', h: 'h0', d: { theme: 'dark' } },
      },
      {
        id: recordKey('subject', 's2'),
        srv: 1,
        data: { c: 'subject', id: 's2', u: 10, dev: 'd', h: 'h1', d: { id: 's2', name: 'Physics', pos: 1 } },
      },
      {
        id: recordKey('subject', 's1'),
        srv: 1,
        data: {
          c: 'subject',
          id: 's1',
          u: 10,
          dev: 'd',
          h: 'h2',
          d: { id: 's1', name: 'Analysis 1', collectionLabel: 'Semester 1', pos: 0 },
        },
      },
      {
        id: recordKey('deck', 's1/l2'),
        srv: 1,
        data: { c: 'deck', id: 's1/l2', u: 10, dev: 'd', h: 'h3', d: { id: 'l2', subjectId: 's1', title: 'Series', pos: 1 } },
      },
      {
        id: recordKey('deck', 's1/l1'),
        srv: 1,
        data: { c: 'deck', id: 's1/l1', u: 10, dev: 'd', h: 'h4', d: { id: 'l1', subjectId: 's1', title: 'Limits', pos: 0 } },
      },
      {
        id: recordKey('card', 'anki:c2:0'),
        srv: 1,
        data: {
          c: 'card',
          id: 'anki:c2:0',
          u: 15,
          dev: 'd',
          h: 'hc2',
          d: {
            id: 'anki:c2:0',
            stableId: 'anki:c2:0',
            subjectId: 's1',
            lessonId: 'l1',
            front: 'Second card',
            back: 'Answer 2',
            tags: ['limits'],
            fields: { Front: 'Second card', Back: 'Answer 2' },
            pos: 1,
          },
        },
      },
      {
        id: recordKey('card', 'anki:c1:0'),
        srv: 1,
        data: {
          c: 'card',
          id: 'anki:c1:0',
          u: 12,
          dev: 'd',
          h: 'hc1',
          d: {
            id: 'anki:c1:0',
            stableId: 'anki:c1:0',
            subjectId: 's1',
            lessonId: 'l1',
            front: 'First card',
            back: 'Answer 1',
            tags: ['core'],
            fields: { Front: 'First card', Back: 'Answer 1' },
            pos: 0,
          },
        },
      },
      {
        id: recordKey('card', 'anki:deleted:0'),
        srv: 1,
        data: { c: 'card', id: 'anki:deleted:0', u: 20, dev: 'd', h: '', del: true, d: null },
      },
      {
        id: 'corrupt-doc',
        srv: 1,
        data: { broken: true },
      },
    ];

    const lib = materializeLibrary(docs);
    expect(lib.skippedTombstones).toBe(1);
    expect(lib.skippedMalformed).toBe(1);
    expect(lib.subjects.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(lib.subjects[0].name).toBe('Analysis 1');
    expect(lib.subjects[0].collectionLabel).toBe('Semester 1');
    expect(lib.subjects[0].decks.map((d) => d.id)).toEqual(['l1', 'l2']);
    expect(lib.subjects[0].decks[0].cards.map((c) => c.cardId)).toEqual(['anki:c1:0', 'anki:c2:0']);
    expect(lib.subjects[0].total).toBe(2);
    expect(lib.cardsById.has('anki:deleted:0')).toBe(false);
    expect(lib.cardsById.get('anki:c1:0')?.hash).toBe('hc1');
  });

  it('produces deterministic 16-hex FNV-1a hashes independent of key order', () => {
    const h1 = hashValue({ b: 2, a: 1, nested: { y: true, x: 'ok' } });
    const h2 = hashValue({ nested: { x: 'ok', y: true }, a: 1, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{16}$/);
  });

  it('decodes review buckets, excludes tombstoned reviews, sorts chronologically, and sets isNew', () => {
    const docs: CloudDoc[] = [
      {
        id: '2026-11-02',
        srv: 2,
        data: {
          e: {
            r2: JSON.stringify({ c: 'anki:c1:0', s: 's1', l: 'l1', r: 'good', t: '2026-11-02T10:00:00.000Z', ms: 5000 }),
            rUndone: JSON.stringify({ c: 'anki:c1:0', s: 's1', l: 'l1', r: 'again', t: '2026-11-02T11:00:00.000Z', ms: 3000 }),
          },
          d: { rUndone: true },
        },
      },
      {
        id: '2026-11-01',
        srv: 1,
        data: {
          e: {
            r1: JSON.stringify({ c: 'anki:c1:0', s: 's1', l: 'l1', r: 'good', t: '2026-11-01T09:00:00.000Z', ms: 7000 }),
          },
        },
      },
    ];

    const log = decodeReviewBuckets(docs);
    expect(log.map((e) => e.id)).toEqual(['r1', 'r2']);
    expect(log[0].isNew).toBe(true);
    expect(log[1].isNew).toBe(false);
  });
});
