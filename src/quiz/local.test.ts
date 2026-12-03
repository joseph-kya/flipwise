import { describe, expect, it } from 'vitest';
import { distractors, makeQuestion, gradeQuestion } from './local';
const card = { id: 'a', front: 'Question', back: 'Answer', tags: ['math'] };
describe('offline quiz', () => {
  it('removes empty, normalized duplicate and correct answers', () => {
    expect(distractors(card, [card, { ...card, id: 'b', back: ' ANSWER ' }, { ...card, id: 'c', back: '' }, { ...card, id: 'd', back: 'Other' }, { ...card, id: 'e', back: ' other ' }])).toEqual(['Other']);
  });
  it('prioritizes shared tags then answer length', () => {
    expect(distractors(card, [{ ...card, id: 'b', back: 'Short', tags: [] }, { ...card, id: 'c', back: 'Long answer', tags: ['math'] }])).toEqual(['Long answer', 'Short']);
  });
  it('skips tiny decks', () => expect(makeQuestion(card, [card])).toBeNull());
  it('supports fewer options and grades without recording reviews', () => {
    const question = makeQuestion(card, [card, { ...card, id: 'b', back: 'Other' }], () => 0)!;
    expect(question.options).toEqual(['Answer', 'Other']);
    expect(gradeQuestion(question, 0)).toBe(true);
    expect(gradeQuestion(question, 1)).toBe(false);
    expect(gradeQuestion(question, -1)).toBe(false);
  });
});
