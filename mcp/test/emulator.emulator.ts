/**
 * Firebase emulator integration test for flipwise-mcp (auth :9099, firestore :8080).
 * Run with: npm run test:emulator
 */
import { describe, expect, it } from 'vitest';
import { loadFirebaseConfig } from '../src/auth/config.js';
import {
  createRefreshingTokenProvider,
  signUpWithPassword,
} from '../src/auth/tokenRefresh.js';
import { hashValue, recordKey } from '../src/core/decoder.js';
import { FirestoreRestClient, FirestoreRestError } from '../src/core/firestoreClient.js';
import { executeReadTool } from '../src/core/tools.js';

function toFirestoreValue(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((v) => toFirestoreValue(v)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

async function seedDocument(
  baseUrl: string,
  projectId: string,
  uid: string,
  collection: 'records' | 'reviews',
  docId: string,
  idToken: string,
  data: Record<string, unknown>,
): Promise<void> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  const url = `${baseUrl}/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}/${collection}?documentId=${encodeURIComponent(docId)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    throw new Error(`Seed failed (${res.status}) for ${collection}/${docId}: ${await res.text()}`);
  }
}

describe('Firebase emulator integration (REST API + firestore.rules + core tools)', () => {
  const run = Date.now().toString(36);
  const config = loadFirebaseConfig({ FLIPWISE_FIREBASE_EMULATOR: '1' });

  it('seeds records and reviews, refreshes token, runs all read tools, and enforces firestore.rules', async () => {
    const userA = await signUpWithPassword({
      apiKey: config.apiKey,
      email: `mcp-user-${run}@example.test`,
      password: 'emulator-only-secret',
      identityToolkitBaseUrl: config.identityToolkitBaseUrl,
    });
    const userB = await signUpWithPassword({
      apiKey: config.apiKey,
      email: `mcp-stranger-${run}@example.test`,
      password: 'emulator-only-secret',
      identityToolkitBaseUrl: config.identityToolkitBaseUrl,
    });

    const uid = userA.uid;
    const subjData = { id: 'anki-Sem1%3A%3AAnalysis', name: 'Analysis 1', collectionLabel: 'Semester 1', dailyNew: 10, pos: 0 };
    const deckData = { id: 'lec-1', subjectId: subjData.id, title: 'Sequences & Limits', pos: 0 };
    const card1Data = {
      id: 'anki:g1:0',
      stableId: 'anki:g1:0',
      guid: 'g1',
      subjectId: subjData.id,
      lessonId: 'lec-1',
      front: 'State the Bolzano-Weierstrass theorem.',
      back: 'Every bounded sequence in R has a convergent subsequence.',
      tags: ['analysis', 'theorem'],
      source: 'Lecture 2, slide 8',
      fields: { Front: 'State the Bolzano-Weierstrass theorem.', Back: 'Every bounded sequence in R has a convergent subsequence.' },
      pos: 0,
    };
    const card2Data = {
      id: 'anki:g2:0',
      stableId: 'anki:g2:0',
      guid: 'g2',
      subjectId: subjData.id,
      lessonId: 'lec-1',
      front: 'What is a Cauchy sequence?',
      back: 'A sequence whose elements become arbitrarily close to each other as the sequence progresses.',
      tags: ['analysis'],
      fields: { Front: 'What is a Cauchy sequence?', Back: 'A sequence whose elements become arbitrarily close to each other as the sequence progresses.' },
      pos: 1,
    };

    const recordsToSeed: Array<[string, Record<string, unknown>]> = [
      [recordKey('subject', subjData.id), { c: 'subject', id: subjData.id, u: 100, dev: 'seed', h: hashValue(subjData), d: subjData }],
      [recordKey('deck', `${subjData.id}/lec-1`), { c: 'deck', id: `${subjData.id}/lec-1`, u: 100, dev: 'seed', h: hashValue(deckData), d: deckData }],
      [recordKey('card', 'anki:g1:0'), { c: 'card', id: 'anki:g1:0', u: 100, dev: 'seed', h: hashValue(card1Data), d: card1Data }],
      [recordKey('card', 'anki:g2:0'), { c: 'card', id: 'anki:g2:0', u: 100, dev: 'seed', h: hashValue(card2Data), d: card2Data }],
      [recordKey('card', 'anki:deleted:0'), { c: 'card', id: 'anki:deleted:0', u: 200, dev: 'seed', h: '', del: true, d: null }],
      [recordKey('settings', 'appearance'), { c: 'settings', id: 'appearance', u: 100, dev: 'seed', h: 'hset', d: { theme: 'dark' } }],
    ];

    for (const [docId, payload] of recordsToSeed) {
      await seedDocument(config.firestoreBaseUrl, config.projectId, uid, 'records', docId, userA.idToken, payload);
    }

    // Seed review buckets (card 1 reviewed long ago -> overdue; card 2 has a tombstoned review -> still unseen)
    await seedDocument(config.firestoreBaseUrl, config.projectId, uid, 'reviews', '2026-10-01', userA.idToken, {
      e: {
        'rev-1': JSON.stringify({
          c: 'anki:g1:0',
          s: subjData.id,
          l: 'lec-1',
          r: 'easy',
          t: '2026-10-01T09:00:00.000Z',
          ms: 4200,
          fz: false,
        }),
        'rev-undone': JSON.stringify({
          c: 'anki:g2:0',
          s: subjData.id,
          l: 'lec-1',
          r: 'good',
          t: '2026-10-01T09:05:00.000Z',
          ms: 5100,
          fz: false,
        }),
      },
      d: { 'rev-undone': true },
    });

    // Use real securetoken refresh against the Auth emulator, and force multi-page REST fetches (pageSize: 2)
    const tokenProvider = createRefreshingTokenProvider({
      apiKey: config.apiKey,
      refreshToken: userA.refreshToken,
      uid,
      secureTokenBaseUrl: config.secureTokenBaseUrl,
    });

    const dataSource = new FirestoreRestClient({
      projectId: config.projectId,
      getToken: tokenProvider,
      baseUrl: config.firestoreBaseUrl,
      pageSize: 2,
    });

    const ctx = { dataSource, now: () => new Date('2026-11-20T12:00:00.000Z') };

    // 1. list_subjects
    const subjectsRes = await executeReadTool('list_subjects', {}, ctx);
    expect(subjectsRes.isError).toBeUndefined();
    const subjects = JSON.parse(subjectsRes.content[0].text);
    expect(subjects.totalSubjects).toBe(1);
    expect(subjects.totalCards).toBe(2); // tombstoned card skipped
    expect(subjects.subjects[0].name).toBe('Analysis 1');
    expect(subjects.subjects[0].decks[0].title).toBe('Sequences & Limits');

    // 2. search
    const searchRes = await executeReadTool('search', { query: 'Bolzano' }, ctx);
    expect(searchRes.isError).toBeUndefined();
    const search = JSON.parse(searchRes.content[0].text);
    expect(search.returned).toBe(1);
    expect(search.hits[0].cardId).toBe('anki:g1:0');
    expect(search.hits[0].snippet).toContain('Bolzano-Weierstrass');

    // 3. get_card
    const cardRes = await executeReadTool('get_card', { cardId: 'anki:g1:0', includeReviewSummary: true }, ctx);
    expect(cardRes.isError).toBeUndefined();
    const card = JSON.parse(cardRes.content[0].text);
    expect(card.hash).toBe(hashValue(card1Data));
    expect(card.source).toBe('Lecture 2, slide 8');
    expect(card.reviewSummary.overdue).toBe(true);

    // Tombstoned card is invisible
    const deletedRes = await executeReadTool('get_card', { cardId: 'anki:deleted:0' }, ctx);
    expect(deletedRes.isError).toBe(true);

    // 4. get_note (never fails)
    const noteRes = await executeReadTool('get_note', { query: 'Bolzano' }, ctx);
    expect(noteRes.isError).toBeUndefined();
    const note = JSON.parse(noteRes.content[0].text);
    expect(note.available).toBe(false);
    expect(note.message).toMatch(/Lecture notes are not synced yet/i);

    // 5. due_stats
    const dueRes = await executeReadTool('due_stats', { asOf: '2026-11-20T12:00:00.000Z' }, ctx);
    expect(dueRes.isError).toBeUndefined();
    const due = JSON.parse(dueRes.content[0].text);
    expect(due.totals.totalCards).toBe(2);
    expect(due.totals.overdue).toBe(1);
    expect(due.totals.dueToday).toBe(1);
    expect(due.totals.unseenTotal).toBe(1); // rev-undone was tombstoned so card 2 is still unseen
    expect(due.totals.newAvailable).toBe(1);

    // 6. Security rules: userB cannot read userA's tree
    const strangerClient = new FirestoreRestClient({
      projectId: config.projectId,
      getToken: async () => ({ idToken: userB.idToken, uid }),
      baseUrl: config.firestoreBaseUrl,
    });
    await expect(strangerClient.fetchRecords()).rejects.toSatisfy(
      (err: unknown) => err instanceof FirestoreRestError && err.status === 403,
    );

    // Unauthenticated request also rejected by firestore.rules
    const unauthClient = new FirestoreRestClient({
      projectId: config.projectId,
      getToken: async () => ({ idToken: '', uid }),
      baseUrl: config.firestoreBaseUrl,
    });
    await expect(unauthClient.fetchRecords()).rejects.toBeInstanceOf(FirestoreRestError);
  });
});
