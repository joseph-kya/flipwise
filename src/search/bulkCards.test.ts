import { expect, it } from 'vitest';
import { allCards } from '../anki/types';
import { card, deck, SUBJECT } from '../sync/testkit';
import { bulkEdit, type BulkAction } from './bulkCards';

const first = card(1);
const base = deck([first, { ...card(2), guid: first.guid }, card(3, 'destination', 'L2')]);
const ids = [first.stableId];

const actions: BulkAction[] = [
  { kind: 'status', patch: { suspended: true } },
  { kind: 'status', patch: { flag: 3 } },
  { kind: 'tag', tag: 'coverage' },
  { kind: 'move', subjectId: SUBJECT, lectureId: 'L2' },
  { kind: 'delete' },
];

it.each(actions)('can undo $kind without reverting unrelated edits', action => {
  const { data, undo } = bulkEdit(structuredClone(base), ids, action);
  allCards(data).find(card => card.id === 'anki:g3:0')!.front = 'concurrent edit';
  const restored = undo(data);
  const expected = action.kind === 'status'
    ? { ...first, ...(action.patch.flag !== undefined ? { flag: 0 } : { suspended: false }) }
    : first;
  expect(allCards(restored).slice(0, 2)).toEqual([expected, allCards(base)[1]]);
  expect(allCards(restored)[2].front).toBe('concurrent edit');
});

it('adds and removes tags on both siblings and matches the tag spelling case insensitively', () => {
  const added = bulkEdit(base, ids, { kind: 'tag', tag: 'Coverage' }).data;
  expect(allCards(added).map(card => card.tags)).toEqual([['Coverage'], ['Coverage'], []]);
  const removed = bulkEdit(added, ids, { kind: 'untag', tag: 'coverage' });
  expect(allCards(removed.data).map(card => card.tags)).toEqual([[], [], []]);
  expect(removed.undo(removed.data)).toEqual(added);
});

it('moves to the original Anki deck path, preserves the card ID and refuses undo after a conflicting edit', () => {
  const { data, undo } = bulkEdit(base, ids, { kind: 'move', subjectId: SUBJECT, lectureId: 'L2' });
  const moved = data.subjects[0].lectures[1].cards[1];
  expect(moved).toMatchObject({ stableId: first.stableId, deckPath: 'Course::L2' });
  const updated = bulkEdit(data, ids, { kind: 'status', patch: { suspended: true } }).data;
  expect(() => undo(updated)).toThrow('changed');
});
