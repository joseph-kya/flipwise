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
vi.mock('./chat', async () => ({
  ...(await vi.importActual<object>('./chat')),
  askCards: vi.fn(),
  chatCardDraft: (q: string) => `draft:${q}`,
}));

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

const source = {
  id: 'logic/basics/1',
  href: '#/practice/card/logic%2Fbasics%2F1',
  title: 'What is a conjunction?',
  text: 'Both true.',
  kind: 'card' as const,
};
async function mount(scope = { kind: 'subject' as const, subjectId: 'logic', lectureId: 'basics' }) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onDraft = vi.fn();
  await act(async () => root.render(<ChatPage subjects={subjects} scope={scope} onDraft={onDraft} />));
  const type = async (value: string) => {
    const textarea = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector('form')!.requestSubmit());
  };
  return { host, root, onDraft, type };
}

it('shows the scope, streams the answer with rendered math, and widens to all cards keeping the chat', async () => {
  let finish!: () => void;
  vi.mocked(askCards).mockImplementationOnce(async (_q, _docs, _history, { onText }) => {
    onText('Both statements');
    await new Promise<void>((resolve) => (finish = resolve));
    return { text: 'Both statements hold [1], so $p \\land q$ is true.', provider: 'gemini', model: 'gemini-3.8-flash', used: 1, remaining: 19, sources: [source] };
  });
  const { host, root, onDraft, type } = await mount();
  expect(host.querySelector('h1')?.textContent).toBe('Chat with your cards & notes');
  expect(host.querySelector('.chat-scope-label')?.textContent).toBe('Logic · Basics');
  const starter = Array.from(host.querySelectorAll<HTMLButtonElement>('.chat-starter')).find((b) => b.textContent === 'What is a conjunction?')!;
  await act(async () => starter.click());
  // Streaming: the first words are on screen before the reply finishes.
  expect(host.querySelector('.chat-reply')?.textContent).toBe('Both statements');
  await act(async () => finish());

  const [question, documents, history, options] = vi.mocked(askCards).mock.calls[0];
  expect(question).toBe('What is a conjunction?');
  expect(documents.map((d) => d.title)).toEqual(['What is a conjunction?']);
  expect(history).toEqual([]);
  expect(options.context).toMatchObject({ scope: 'Logic · Basics', topics: ['What is a conjunction?'] });
  expect(host.querySelector('.chat-question')?.textContent).toBe('What is a conjunction?');
  const cite = host.querySelector<HTMLAnchorElement>('.chat-reply .chat-cite')!;
  expect(cite.textContent).toBe('1');
  expect(cite.getAttribute('href')).toBe('#/practice/card/logic%2Fbasics%2F1');
  expect(host.querySelector('.chat-reply .katex')).not.toBeNull();
  expect(host.querySelector('.chat-reply')?.textContent).not.toContain('$');
  expect(host.querySelectorAll('.chat-sources li')).toHaveLength(1);
  expect(host.querySelector('.chat-model')?.textContent).toBe('gemini-3.8-flash');
  expect(JSON.parse(sessionStorage.getItem('flipwise.chat:#/practice/chat/logic/basics')!)).toHaveLength(1);

  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'All cards')!.click());
  expect(host.querySelector('.chat-scope-label')?.textContent).toBe('All cards and notes');
  expect(host.querySelectorAll('.chat-turn')).toHaveLength(1);

  vi.mocked(askCards).mockResolvedValueOnce({ text: 'It flips a statement.', provider: 'gemini', model: 'm', used: 2, sources: [] });
  await type('And negation?');
  const second = vi.mocked(askCards).mock.calls[1];
  expect(second[1]).toHaveLength(2);
  expect(second[2]).toEqual([{ question: 'What is a conjunction?', answer: 'Both statements hold [1], so $p \\land q$ is true.', sources: [source] }]);
  expect(second[3].context.topics).toBeUndefined();
  // No citations, no source chips.
  expect(host.querySelectorAll('.chat-turn')[1].querySelector('.chat-sources')).toBeNull();

  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Make a card')!.click());
  expect(onDraft).toHaveBeenCalledWith('draft:What is a conjunction?');
  await act(async () => root.unmount());
  host.remove();
});

it('shows a clear error in the conversation and retries in place', async () => {
  const { AiUnavailable } = await vi.importActual<typeof import('./providers')>('./providers');
  vi.mocked(askCards).mockRejectedValueOnce(new AiUnavailable(new Date(Date.now() + 60000), 'Temporarily rate limited'));
  const { host, root, type } = await mount({ kind: 'all' } as never);
  await type('What is a limit?');
  const alert = host.querySelector('.chat-error[role="alert"]')!;
  expect(alert.textContent).toContain('Temporarily rate limited');
  vi.mocked(askCards).mockResolvedValueOnce({ text: 'A limit is…', provider: 'gemini', model: 'm', used: 1, sources: [] });
  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Try again')!.click());
  expect(host.querySelectorAll('.chat-turn')).toHaveLength(1);
  expect(host.querySelector('.chat-reply')?.textContent).toBe('A limit is…');
  await act(async () => root.unmount());
  host.remove();
});

it('sends people to settings when AI is not set up', async () => {
  const { AiError } = await vi.importActual<typeof import('./providers')>('./providers');
  vi.mocked(askCards).mockRejectedValueOnce(new AiError('setup', 'AI is not set up yet.'));
  const { host, root, type } = await mount({ kind: 'all' } as never);
  await type('Hi');
  expect(host.querySelector('.chat-error')?.textContent).toContain('AI is not set up yet.');
  expect(host.querySelector('.chat-error a')?.getAttribute('href')).toBe('#/settings/ai');
  await act(async () => root.unmount());
  host.remove();
});
