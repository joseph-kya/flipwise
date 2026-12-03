// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { makeAiQuiz, validateQuiz } from './aiQuiz';
import { generate } from '../ai/providers';
vi.mock('../ai/providers', async () => ({
  ...(await vi.importActual<object>('../ai/providers')),
  generate: vi.fn(),
}));

const deck = [{ cardId: '1', front: 'Capital of Austria?', back: '<b>Vienna</b>' }];
const valid = { sourceCardId: '1', stem: 'Which city is the capital?', distractors: ['Graz', 'Linz', 'Salzburg'] };

it('places the card answer itself and keeps only distinct, grounded distractors', () => {
  const [question] = validateQuiz([valid], deck, () => 0.99);
  expect(question.options).toEqual(['Graz', 'Linz', 'Salzburg', 'Vienna']);
  expect(question.correctIndex).toBe(3);
  expect(question.card).toBe(deck[0]);
});

it('drops foreign, malformed and answer-leaking questions', () => {
  expect(
    validateQuiz(
      [
        null,
        { ...valid, sourceCardId: '2' },
        { ...valid, stem: ' ' },
        { ...valid, distractors: ['vienna', 'Vienna', ' '] },
        { ...valid, distractors: 'Graz' },
      ],
      deck,
    ),
  ).toEqual([]);
  // A leaked right answer is removed; two real distractors are still enough.
  const [question] = validateQuiz([{ ...valid, distractors: ['Vienna', 'Graz', 'Linz'] }, valid], deck, () => 0);
  expect(question.options).toEqual(['Vienna', 'Graz', 'Linz']);
});

it('requests one round and accepts JSON wrapped in a code fence', async () => {
  vi.mocked(generate).mockResolvedValue({
    text: '```json\n' + JSON.stringify([valid]) + '\n```',
    provider: 'openrouter',
    model: 'test',
    used: 1,
  });
  expect(await makeAiQuiz(deck)).toHaveLength(1);
  expect(generate).toHaveBeenCalledOnce();
});
