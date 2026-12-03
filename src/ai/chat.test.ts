import { expect, it, vi } from 'vitest';
import { askCards, chatCardDraft } from './chat';
import { generate } from './providers';
import { parseCardText } from '../anki/cardText';
vi.mock('./providers', () => ({ generate: vi.fn() }));

it('sends only retrieved study material and retains citation targets', async () => {
  const match = {
    id: '1',
    href: '#/practice/card/1',
    title: 'Conjunction',
    text: 'Both propositions are true.',
    kind: 'card' as const,
  };
  const unrelated = {
    id: '2',
    href: '#/practice/card/2',
    title: 'Matrix',
    text: 'Rows and columns',
    kind: 'card' as const,
  };
  vi.mocked(generate).mockResolvedValue({
    text: 'Both are true [1].',
    provider: 'gemini',
    model: 'test',
    used: 1,
  });
  const reply = await askCards('How does a conjunction work?', [
    match,
    unrelated,
  ]);
  expect(reply?.sources).toEqual([match]);
  expect(vi.mocked(generate).mock.calls[0][1]).not.toContain(unrelated.text);
  await expect(askCards('What is gravity?', [match])).resolves.toBeNull();
  expect(generate).toHaveBeenCalledOnce();
});

it('creates an editable single-card draft for the existing import flow', () => {
  const parsed = parseCardText(
    chatCardDraft(
      'What is conjunction?',
      'Both are true [1].\n',
      'Study::Logic::Chat drafts',
    ),
  );
  expect(parsed.errors).toEqual([]);
  expect(parsed.data?.subjects[0].lectures[0].cards[0].back).toContain(
    'Both are true.',
  );
});
