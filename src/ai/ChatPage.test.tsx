// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { ChatPage } from './ChatPage';
import { askCards } from './chat';
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../quiz/useAiReady', () => ({ useAiReady: () => true }));
vi.mock('../notes/sourceLink', () => ({
  fetchNotesIndex: async () => null,
  resolveCardSource: () => null,
}));
vi.mock('../search/documents', async () => ({
  ...(await vi.importActual<object>('../search/documents')),
  noteDocuments: async () => [],
}));
vi.mock('./chat', () => ({ askCards: vi.fn(), chatCardDraft: (q: string) => `draft:${q}` }));

const subjects = [
  {
    id: 'logic',
    name: 'Logic',
    total: 2,
    lectures: [
      { id: 'basics', title: 'Basics', cards: [{ id: '1', front: 'What is a conjunction?', back: 'Both true.' }] },
      { id: 'more', title: 'More', cards: [{ id: '2', front: 'Negation', back: 'Flip it.' }] },
    ],
  },
];
beforeEach(() => {
  sessionStorage.clear();
  Element.prototype.scrollIntoView = () => {};
});

it('shows the scope, asks with its cards only, and widens to all cards keeping the chat', async () => {
  vi.mocked(askCards).mockResolvedValue({
    text: 'Both statements hold [1].',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    used: 1,
    remaining: 499,
    sources: [{ id: 'logic/basics/1', href: '#/practice/card/logic%2Fbasics%2F1', title: 'What is a conjunction?', text: 'Both true.', kind: 'card' }],
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onDraft = vi.fn();
  await act(async () =>
    root.render(<ChatPage subjects={subjects} scope={{ kind: 'subject', subjectId: 'logic', lectureId: 'basics' }} onDraft={onDraft} />),
  );
  expect(host.querySelector('h1')?.textContent).toBe('Chat with your cards & notes');
  expect(host.querySelector('.chat-scope-label')?.textContent).toBe('Logic · Basics');
  const starter = Array.from(host.querySelectorAll<HTMLButtonElement>('.chat-starter')).find((b) => b.textContent === 'What is a conjunction?')!;
  await act(async () => starter.click());
  const [question, documents, history, options] = vi.mocked(askCards).mock.calls[0];
  expect(question).toBe('What is a conjunction?');
  expect(documents.map((d) => d.title)).toEqual(['What is a conjunction?']);
  expect(history).toEqual([]);
  expect(options).toMatchObject({ narrow: true });
  expect(host.querySelector('.chat-question')?.textContent).toBe('What is a conjunction?');
  const cite = host.querySelector<HTMLAnchorElement>('.chat-reply .chat-cite')!;
  expect(cite.textContent).toBe('1');
  expect(cite.getAttribute('href')).toBe('#/practice/card/logic%2Fbasics%2F1');
  expect(host.textContent).toContain('about 499 left today');
  // Kept for this tab so a cited card can be opened and the chat resumed.
  expect(JSON.parse(sessionStorage.getItem('flipwise.chat:#/practice/chat/logic/basics')!)).toHaveLength(1);

  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'All cards')!.click());
  expect(host.querySelector('.chat-scope-label')?.textContent).toBe('All cards and notes');
  expect(host.querySelectorAll('.chat-turn')).toHaveLength(1);

  const textarea = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'And negation?');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => host.querySelector('form')!.requestSubmit());
  const second = vi.mocked(askCards).mock.calls[1];
  expect(second[1]).toHaveLength(2);
  expect(second[2]).toEqual([{ question: 'What is a conjunction?', answer: 'Both statements hold [1].' }]);
  expect(second[3]).toMatchObject({ narrow: false });

  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Make a card')!.click());
  expect(onDraft).toHaveBeenCalledWith('draft:What is a conjunction?');
  await act(async () => root.unmount());
  host.remove();
});
