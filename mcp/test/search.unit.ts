import { describe, expect, it } from 'vitest';
import { materializeLibrary, recordKey } from '../src/core/decoder.js';
import { MAX_SNIPPET_CHARS, searchLibrary, stripHtml } from '../src/core/search.js';
import type { CloudDoc } from '../src/core/types.js';

function makeFixtureLibrary() {
  const longBody =
    'This is an intentionally very long explanation about eigenvalues and eigenvectors in linear algebra. ' +
    'An eigenvector of a linear transformation is a nonzero vector that changes at most by a scalar factor when that linear transformation is applied to it. ' +
    'The corresponding eigenvalue, often denoted by lambda, is the scaling factor applied to that vector in finite-dimensional spaces.';

  const docs: CloudDoc[] = [
    { id: recordKey('subject', 'math'), srv: 1, data: { c: 'subject', id: 'math', u: 1, dev: 'd', h: 'h', d: { id: 'math', name: 'Linear Algebra', pos: 0 } } },
    { id: recordKey('subject', 'phys'), srv: 1, data: { c: 'subject', id: 'phys', u: 1, dev: 'd', h: 'h', d: { id: 'phys', name: 'Physics', pos: 1 } } },
    { id: recordKey('deck', 'math/l1'), srv: 1, data: { c: 'deck', id: 'math/l1', u: 1, dev: 'd', h: 'h', d: { id: 'l1', subjectId: 'math', title: 'Spectral Theory', pos: 0 } } },
    { id: recordKey('deck', 'phys/l1'), srv: 1, data: { c: 'deck', id: 'phys/l1', u: 1, dev: 'd', h: 'h', d: { id: 'l1', subjectId: 'phys', title: 'Mechanics', pos: 0 } } },
    {
      id: recordKey('card', 'c-eigen'),
      srv: 1,
      data: {
        c: 'card',
        id: 'c-eigen',
        u: 1,
        dev: 'd',
        h: 'h1',
        d: {
          id: 'c-eigen',
          subjectId: 'math',
          lessonId: 'l1',
          front: '<b>What is an eigenvalue?</b>',
          back: longBody,
          tags: ['spectral', 'exam'],
          source: 'Lecture 4, slide 12',
          pos: 0,
        },
      },
    },
    {
      id: recordKey('card', 'c-det'),
      srv: 1,
      data: {
        c: 'card',
        id: 'c-det',
        u: 1,
        dev: 'd',
        h: 'h2',
        d: {
          id: 'c-det',
          subjectId: 'math',
          lessonId: 'l1',
          front: 'How is the determinant related to the characteristic polynomial?',
          back: 'The determinant equals the product of all eigenvalues.',
          tags: ['matrix'],
          pos: 1,
        },
      },
    },
    {
      id: recordKey('card', 'c-newton'),
      srv: 1,
      data: {
        c: 'card',
        id: 'c-newton',
        u: 1,
        dev: 'd',
        h: 'h3',
        d: {
          id: 'c-newton',
          subjectId: 'phys',
          lessonId: 'l1',
          front: 'State Newton second law',
          back: 'F = ma (force equals mass times acceleration)',
          tags: ['exam', 'newton'],
          pos: 0,
        },
      },
    },
  ];
  return materializeLibrary(docs);
}

describe('keyword search', () => {
  it('strips HTML cleanly and ranks front/tag matches above back-only matches', () => {
    expect(stripHtml('<p>Hello <b>world</b><br>A &amp; B</p>')).toBe('Hello world A & B');

    const lib = makeFixtureLibrary();
    const res = searchLibrary(lib, { query: 'eigenvalue' });
    expect(res.totalMatches).toBe(2);
    expect(res.hits[0].cardId).toBe('c-eigen');
    expect(res.hits[0].snippet.length).toBeLessThanOrEqual(MAX_SNIPPET_CHARS);
    expect(res.hits[0].snippet).not.toContain('<b>');
  });

  it('filters by subjectId, tag, and caps limit at 20', () => {
    const lib = makeFixtureLibrary();
    const physOnly = searchLibrary(lib, { query: 'exam', subjectId: 'phys' });
    expect(physOnly.hits.map((h) => h.cardId)).toEqual(['c-newton']);

    const tagFiltered = searchLibrary(lib, { query: 'eigenvalue', tag: 'matrix' });
    expect(tagFiltered.hits.map((h) => h.cardId)).toEqual(['c-det']);

    const limited = searchLibrary(lib, { query: 'eigenvalue', limit: 1 });
    expect(limited.returned).toBe(1);
    expect(limited.totalMatches).toBe(2);
  });

  it('caps long snippets at 240 characters around the matched term', () => {
    const lib = makeFixtureLibrary();
    const res = searchLibrary(lib, { query: 'lambda' });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0].snippet.length).toBeLessThanOrEqual(MAX_SNIPPET_CHARS);
    expect(res.hits[0].snippet.toLowerCase()).toContain('lambda');
  });
});

it('matches both requested structured queries after decoding synced cards', () => {
  const lib = makeFixtureLibrary();
  const active = lib.cardsById.get('c-eigen')!;
  const suspended = lib.cardsById.get('c-det')!;
  Object.assign(active, { deckPath: 'Semester 1::Analysis 1::Week 1', tags: ['coverage', 'Superseded-26W'] });
  Object.assign(suspended, { deckPath: active.deckPath, tags: ['coverage'], suspended: true });
  for (const query of ['deck:"Semester 1::Analysis 1" tag:coverage is:new -is:suspended', 'tag:superseded-26W']) {
    expect(searchLibrary(lib, { query }).hits.map(hit => hit.cardId)).toEqual(['c-eigen']);
  }
});

it('matches tag branches and explicit prefixes in structured search', () => {
  const lib = makeFixtureLibrary();
  lib.cardsById.get('c-eigen')!.tags = ['x'];
  lib.cardsById.get('c-det')!.tags = ['X::Y::Z'];
  lib.cardsById.get('c-newton')!.tags = ['xy', 'x_y', 'x::yellow'];
  const ids = (query: string) => searchLibrary(lib, { query }).hits.map(hit => hit.cardId).sort();

  expect(ids('tag:x')).toEqual(['c-det', 'c-eigen', 'c-newton']);
  expect(ids('tag:x::y')).toEqual(['c-det']);
  expect(ids('-tag:x::y')).toEqual(['c-eigen', 'c-newton']);
  expect(ids('-tag:x')).toEqual([]);
  lib.cardsById.get('c-newton')!.tags.pop();
  expect(ids('tag:x')).toEqual(['c-det', 'c-eigen']);
  expect(ids('-tag:x')).toEqual(['c-newton']);
  expect(ids('tag:x*')).toEqual(['c-det', 'c-eigen', 'c-newton']);
});
