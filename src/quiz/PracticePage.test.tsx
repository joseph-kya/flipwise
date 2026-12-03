// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PracticePage } from './PracticePage';
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../anki/content', () => ({
  CardContent: ({ card, side }: any) => <div>{card[side]}</div>,
}));
vi.mock('../search/documents', () => ({
  plainText: (value: string) => value,
  cardDocuments: () => [
    { id: '1', href: '#/card', title: 'First', text: 'Answer', kind: 'card' },
  ],
  noteDocuments: async () => [
    {
      id: 'note:1',
      href: '#/notes/subject/lecture',
      title: 'Lecture notes',
      text: 'First principle',
      kind: 'note',
    },
  ],
}));
const subjects = [
  {
    id: 's',
    name: 'Subject',
    total: 2,
    lectures: [
      {
        id: 'l',
        title: 'Lecture',
        cards: [
          { id: '1', front: 'First', back: 'Answer' },
          { id: '2', front: 'Second', back: 'Other' },
        ],
      },
    ],
  },
];
async function mount(mode: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const append = vi.fn().mockResolvedValue([]);
  await act(async () =>
    root.render(
      <PracticePage
        subjects={subjects}
        mode={mode}
        log={[]}
        retention={0.9}
        onAppend={append}
      />,
    ),
  );
  return { host, root, append };
}
async function click(host: HTMLElement, label: string) {
  await act(async () => {
    Array.from(host.querySelectorAll('button,a'))
      .find((e) => e.textContent?.includes(label))!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}
it('quiz reveals a miss and offers study without scheduling', async () => {
  const { host, root, append } = await mount('quiz');
  await click(host, 'Other');
  expect(host.textContent).toContain('Not quite');
  const wrong = host.querySelector('.practice-wrong')!;
  // Not colour alone: the tapped wrong option gets a cross icon and the word "Incorrect".
  expect(wrong.getAttribute('aria-pressed')).toBe('true');
  expect(wrong.querySelector('.option-key svg')).not.toBeNull();
  expect(wrong.textContent).toContain('Incorrect');
  expect(host.querySelector('.practice-correct .option-key svg')).not.toBeNull();
  expect(host.querySelectorAll('.practice-option:disabled')).toHaveLength(2);
  expect(host.querySelector('.practice-wrong')?.textContent).toContain('Other');
  expect(host.querySelector('.practice-correct')?.textContent).toContain(
    'Answer',
  );
  expect(host.textContent).toContain('Study this card');
  expect(append).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  host.remove();
});
it('test me reveals before normal rating event is appended', async () => {
  const { host, root, append } = await mount('test');
  expect(host.querySelector('textarea')).not.toBeNull();
  await click(host, 'Reveal answer');
  await click(host, 'Good');
  expect(append).toHaveBeenCalledWith(
    expect.objectContaining({
      cardId: 's/l/1',
      rating: 'good',
      subjectId: 's',
      lessonId: 'l',
    }),
  );
  expect(host.textContent).toContain('Second');
  await act(async () => root.unmount());
  host.remove();
});
it('links matched cards and notes using keyword search without a key', async () => {
  const { host, root } = await mount('search');
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'first');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const resultLinks = Array.from(host.querySelectorAll('.group-row[href]')).map(
    (link) => link.getAttribute('href'),
  );
  expect(resultLinks).toEqual(['#/card', '#/notes/subject/lecture']);
  await act(async () => root.unmount());
  host.remove();
});

it('marks a correct tap without marking another choice incorrect', async () => {
  const { host, root, append } = await mount('quiz');
  await click(host, 'Answer');
  expect(
    host.querySelector('.practice-correct[aria-pressed="true"]'),
  ).not.toBeNull();
  expect(host.querySelector('.practice-wrong')).toBeNull();
  expect(append).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  host.remove();
});

it('counts the score and offers another round at the end of a quiz', async () => {
  const { host, root } = await mount('quiz');
  await click(host, 'Answer');
  await click(host, 'Next question');
  await click(host, 'Answer');
  await click(host, 'See result');
  expect(host.textContent).toContain('Round complete');
  expect(host.textContent).toMatch(/You got [12] of 2 right/);
  await click(host, 'Quiz again');
  expect(host.textContent).toContain('Question 1 of 2');
  await act(async () => root.unmount());
  host.remove();
});

it('softly points to the power-up without blocking the no-key quiz', async () => {
  const { host, root } = await mount('quiz');
  const hint = host.querySelector<HTMLAnchorElement>('.practice-locked');
  expect(hint?.getAttribute('href')).toBe('#/settings/ai');
  expect(host.querySelectorAll('.practice-option')).toHaveLength(2);
  await act(async () => root.unmount());
  host.remove();
});
