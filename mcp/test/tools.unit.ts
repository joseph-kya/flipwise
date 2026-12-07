import { describe, expect, it, vi } from 'vitest';
import { recordKey } from '../src/core/decoder.js';
import { FirestoreRestClient, FirestoreRestError } from '../src/core/firestoreClient.js';
import {
  executeReadTool,
  MAX_OUTPUT_CHARS,
  okJson,
  READ_ONLY_ANNOTATIONS,
  READ_TOOL_NAMES,
  READ_TOOLS,
} from '../src/core/tools.js';
import type { CloudDoc, FlipwiseDataSource } from '../src/core/types.js';

function makeMemoryDataSource(records: CloudDoc[], reviews: CloudDoc[] = []): FlipwiseDataSource {
  return {
    async fetchRecords() {
      return records;
    },
    async fetchReviews() {
      return reviews;
    },
  };
}

const sampleRecords: CloudDoc[] = [
  { id: recordKey('subject', 's1'), srv: 1, data: { c: 'subject', id: 's1', u: 10, dev: 'd', h: 'hs1', d: { id: 's1', name: 'Analysis 1', pos: 0 } } },
  { id: recordKey('deck', 's1/l1'), srv: 1, data: { c: 'deck', id: 's1/l1', u: 10, dev: 'd', h: 'hd1', d: { id: 'l1', subjectId: 's1', title: 'Limits', pos: 0 } } },
  {
    id: recordKey('card', 'anki:c1:0'),
    srv: 1,
    data: {
      c: 'card',
      id: 'anki:c1:0',
      u: 10,
      dev: 'd',
      h: 'hc1',
      d: {
        id: 'anki:c1:0',
        stableId: 'anki:c1:0',
        guid: 'c1',
        subjectId: 's1',
        lessonId: 'l1',
        front: 'What is the limit of 1/n?',
        back: '0 as n tends to infinity.',
        tags: ['limits'],
        source: 'Slide 3',
        fields: { Front: 'What is the limit of 1/n?', Back: '0 as n tends to infinity.' },
        pos: 0,
      },
    },
  },
];

describe('MCP tool schemas, annotations & handlers', () => {
  it('registers strictly the 5 read-only tools with required annotations and zero write tools', () => {
    expect(READ_TOOL_NAMES).toEqual(['list_subjects', 'search', 'get_card', 'get_note', 'due_stats']);
    expect(READ_TOOLS).toHaveLength(5);

    for (const tool of READ_TOOLS) {
      expect(tool.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(tool.annotations).toBe(READ_ONLY_ANNOTATIONS);
    }

    // Ensure no write tools exist in registry
    for (const forbidden of ['add_cards', 'update_card', 'delete_card']) {
      expect(READ_TOOL_NAMES).not.toContain(forbidden);
    }
  });

  it('enforces strict input validation and returns helpful MCP tool errors', async () => {
    const ctx = { dataSource: makeMemoryDataSource(sampleRecords) };

    const badLimit = await executeReadTool('search', { query: 'limit', limit: 25 }, ctx);
    expect(badLimit.isError).toBe(true);
    expect(badLimit.content[0].text).toContain('Invalid input');

    const unknownField = await executeReadTool('list_subjects', { unknownKey: true }, ctx);
    expect(unknownField.isError).toBe(true);
    expect(unknownField.content[0].text).toContain('Invalid input');

    const emptyQuery = await executeReadTool('search', { query: '   ' }, ctx);
    expect(emptyQuery.isError).toBe(true);

    const badDate = await executeReadTool('due_stats', { asOf: 'not-a-date' }, ctx);
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('asOf');
  });

  it('handles list_subjects, search, get_card, get_note, and due_stats cleanly', async () => {
    const ctx = {
      dataSource: makeMemoryDataSource(sampleRecords, [
        {
          id: '2026-11-19',
          srv: 1,
          data: {
            e: {
              r1: JSON.stringify({
                c: 'anki:c1:0',
                s: 's1',
                l: 'l1',
                r: 'again',
                t: '2026-11-19T10:00:00.000Z',
                ms: 4000,
              }),
            },
          },
        },
      ]),
      now: () => new Date('2026-11-20T10:00:00.000Z'),
    };

    const subjectsRes = await executeReadTool('list_subjects', {}, ctx);
    expect(subjectsRes.isError).toBeUndefined();
    const subjectsJson = JSON.parse(subjectsRes.content[0].text);
    expect(subjectsJson.totalSubjects).toBe(1);
    expect(subjectsJson.totalCards).toBe(1);
    expect(subjectsJson.subjects[0].decks[0].title).toBe('Limits');
    expect(subjectsJson.subjects[0].requireLectureRead).toBeUndefined();
    expect(subjectsJson.subjects[0].decks[0].read).toBeUndefined();

    // When requireLectureRead is enabled, list_subjects exposes it along with each deck's read status.
    const gatedRecords: CloudDoc[] = [
      { id: recordKey('subject', 's1'), srv: 1, data: { c: 'subject', id: 's1', u: 11, dev: 'd', h: 'hs1g', d: { id: 's1', name: 'Analysis 1', requireLectureRead: true, pos: 0 } } },
      { id: recordKey('deck', 's1/l1'), srv: 1, data: { c: 'deck', id: 's1/l1', u: 11, dev: 'd', h: 'hd1g', d: { id: 'l1', subjectId: 's1', title: 'Limits', read: true, pos: 0 } } },
      { id: recordKey('deck', 's1/l2'), srv: 1, data: { c: 'deck', id: 's1/l2', u: 11, dev: 'd', h: 'hd2g', d: { id: 'l2', subjectId: 's1', title: 'Series', pos: 1 } } },
    ];
    const gatedRes = await executeReadTool('list_subjects', {}, { dataSource: makeMemoryDataSource(gatedRecords) });
    const gatedJson = JSON.parse(gatedRes.content[0].text);
    expect(gatedJson.subjects[0].requireLectureRead).toBe(true);
    expect(gatedJson.subjects[0].decks.map((d: { lessonId: string; read?: boolean }) => [d.lessonId, d.read])).toEqual([
      ['l1', true],
      ['l2', false],
    ]);

    const searchRes = await executeReadTool('search', { query: 'infinity' }, ctx);
    expect(searchRes.isError).toBeUndefined();
    const searchJson = JSON.parse(searchRes.content[0].text);
    expect(searchJson.returned).toBe(1);
    expect(searchJson.hits[0].cardId).toBe('anki:c1:0');

    for (const [query, expected] of [['is:due -is:new', 1], ['is:new OR is:review', 0]] as const) {
      const result = await executeReadTool('search', { query }, ctx);
      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0].text).returned).toBe(expected);
    }

    const cardRes = await executeReadTool(
      'get_card',
      { cardId: 'anki:c1:0', includeReviewSummary: true },
      ctx,
    );
    expect(cardRes.isError).toBeUndefined();
    const cardJson = JSON.parse(cardRes.content[0].text);
    expect(cardJson.hash).toBe('hc1');
    expect(cardJson.source).toBe('Slide 3');
    expect(cardJson.reviewSummary.state).toBe('learning');

    const missingCard = await executeReadTool('get_card', { cardId: 'does-not-exist' }, ctx);
    expect(missingCard.isError).toBe(true);
    expect(missingCard.content[0].text).toContain('Card not found');

    // get_note never fails, even with no arguments or arbitrary noteId/query
    const noteRes = await executeReadTool('get_note', { noteId: 'lecture-1', query: 'limits' }, ctx);
    expect(noteRes.isError).toBeUndefined();
    const noteJson = JSON.parse(noteRes.content[0].text);
    expect(noteJson.available).toBe(false);
    expect(noteJson.message).toMatch(/Lecture notes are not synced yet/i);

    const dueRes = await executeReadTool('due_stats', { subjectId: 's1' }, ctx);
    expect(dueRes.isError).toBeUndefined();
    const dueJson = JSON.parse(dueRes.content[0].text);
    expect(dueJson.totals.dueToday).toBe(1);

    const missingSubjectDue = await executeReadTool('due_stats', { subjectId: 'missing' }, ctx);
    expect(missingSubjectDue.isError).toBe(true);
    expect(missingSubjectDue.content[0].text).toContain('Subject not found');
  });

  it('caps oversized output payloads safely', () => {
    const huge = { payload: 'x'.repeat(MAX_OUTPUT_CHARS + 5000) };
    const res = okJson(huge);
    expect(res.content[0].text.length).toBeLessThanOrEqual(MAX_OUTPUT_CHARS + 500);
    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.truncated).toBe(true);
  });

  it('FirestoreRestClient paginates via nextPageToken and maps 403 errors cleanly', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/p/databases/(default)/documents/users/u1/records/subject~s1',
                fields: { c: { stringValue: 'subject' }, id: { stringValue: 's1' }, u: { integerValue: '1' }, dev: { stringValue: 'd' }, h: { stringValue: 'h' }, d: { mapValue: { fields: { name: { stringValue: 'S1' } } } } },
              },
            ],
            nextPageToken: 'page-2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/p/databases/(default)/documents/users/u1/records/subject~s2',
                fields: { c: { stringValue: 'subject' }, id: { stringValue: 's2' }, u: { integerValue: '2' }, dev: { stringValue: 'd' }, h: { stringValue: 'h2' }, d: { mapValue: { fields: { name: { stringValue: 'S2' } } } } },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const client = new FirestoreRestClient({
      projectId: 'p',
      getToken: async () => ({ idToken: 'tok-123', uid: 'u1' }),
      fetchImpl: mockFetch,
      pageSize: 1,
    });

    const docs = await client.fetchRecords();
    expect(docs.map((d) => d.id)).toEqual(['subject~s1', 'subject~s2']);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[0][0])).toContain('pageSize=1');
    expect(String(mockFetch.mock.calls[1][0])).toContain('pageToken=page-2');
    expect((mockFetch.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe('Bearer tok-123');

    const forbiddenFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 403, message: 'Missing permissions', status: 'PERMISSION_DENIED' } }), {
        status: 403,
      }),
    );
    const client2 = new FirestoreRestClient({
      projectId: 'p',
      getToken: async () => ({ idToken: 'tok-bad', uid: 'u1' }),
      fetchImpl: forbiddenFetch,
    });
    await expect(client2.fetchRecords()).rejects.toBeInstanceOf(FirestoreRestError);
  });
});
