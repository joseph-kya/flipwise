import { expect, it } from 'vitest';
import { keywordSearch, type SearchDocument } from './keyword';
const docs: SearchDocument[] = [
  { id: 'body', href: '#/note', title: 'Notes', text: 'Linear algebra', kind: 'note' },
  { id: 'title', href: '#/card', title: 'Linear algebra', text: 'Vectors', kind: 'card' },
];
it('ranks titles ahead of note text and preserves links', () => {
  expect(keywordSearch(docs, 'LINEAR').map(result => result.document.href)).toEqual(['#/card', '#/note']);
});
it('requires all words and handles empty queries', () => {
  expect(keywordSearch(docs, 'linear missing')).toEqual([]);
  expect(keywordSearch(docs, '   ')).toEqual([]);
});
it('matches tags and respects result limits', () => {
  expect(keywordSearch([{ ...docs[0], tags: ['exam'] }], 'exam', 1)).toHaveLength(1);
  expect(keywordSearch(docs, 'linear', 0)).toEqual([]);
});
