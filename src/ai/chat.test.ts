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

it('pins the asked-about page first and falls back to a narrow scope', async () => {
  vi.mocked(generate).mockClear();
  vi.mocked(generate).mockResolvedValue({
    text: 'From the page [1].',
    provider: 'gemini',
    model: 'test',
    used: 1,
  });
  const page = {
    id: 'page',
    href: '#/notes/logic/basics',
    title: 'Boolean operators',
    text: 'AND is true when both inputs are true.',
    kind: 'note' as const,
  };
  const card = {
    id: 'c',
    href: '#/practice/card/c',
    title: 'Negation',
    text: 'Flips the truth value.',
    kind: 'card' as const,
  };
  const pinned = await askCards('Explain this simply', [card], [], { pinned: page });
  expect(pinned?.sources[0]).toBe(page);
  const narrow = await askCards('Summarise it', [card], [], { narrow: true });
  expect(narrow?.sources).toEqual([card]);
  await expect(askCards('Summarise it', [card])).resolves.toBeNull();
});
