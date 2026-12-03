// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { makeAiQuiz, validateQuiz } from './aiQuiz';
import { generate } from '../ai/providers';
vi.mock('../ai/providers', () => ({ generate: vi.fn() }));

const deck = [
  { cardId: '1', front: 'Capital of Austria?', back: '<b>Vienna</b>' },
];
const valid = {
  sourceCardId: '1',
  stem: 'Which city is the capital?',
  options: ['Graz', 'Vienna'],
  correctIndex: 1,
};

it('drops foreign, ambiguous, malformed and ungrounded questions', () => {
  expect(
    validateQuiz(
      [
        null,
        { ...valid, sourceCardId: '2' },
        { ...valid, options: ['vienna', 'Vienna'] },
        { ...valid, options: [' ', 'Vienna'] },
        { ...valid, correctIndex: 0 },
        valid,
        valid,
      ],
      deck,
    ),
  ).toEqual([
    {
      card: deck[0],
      stem: valid.stem,
      options: valid.options,
      correctIndex: 1,
    },
  ]);
});

it('requests one structured round and validates the reply', async () => {
  vi.mocked(generate).mockResolvedValue({
    text: JSON.stringify([valid]),
    provider: 'gemini',
    model: 'test',
    used: 1,
  });
  expect(await makeAiQuiz(deck)).toHaveLength(1);
  expect(generate).toHaveBeenCalledOnce();
});
