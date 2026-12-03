// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AiTestRound } from './AiTestRound';
import { generate } from '../ai/providers';
vi.mock('../ai/providers', () => ({ generate: vi.fn() }));
vi.mock('../anki/content', () => ({
  CardContent: ({
    card,
    side,
  }: {
    card: Record<string, string>;
    side: string;
  }) => <div>{card[side]}</div>,
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('grades a batch once and records only the rating the student chooses', async () => {
  const deck = ['1', '2'].map((id) => ({
    id,
    cardId: id,
    subjectId: 's',
    lessonId: 'l',
    queuePosition: 0,
    front: 'Prompt ' + id,
    back: 'Answer ' + id,
  }));
  vi.mocked(generate).mockResolvedValue({
    text: JSON.stringify([
      { cardId: '1', rating: 'good', feedback: 'Correct concept.' },
    ]),
    provider: 'gemini',
    model: 'test',
    used: 1,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const rate = vi.fn().mockResolvedValue(undefined);
  const click = async (label: string) => {
    const button = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === label,
    )!;
    await act(async () => button.click());
  };
  const type = async (value: string) => {
    const field = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    await act(async () =>
      root.render(
        <AiTestRound deck={deck} media={{}} onRate={rate} onExit={() => {}} />,
      ),
    );
    await type('First answer');
    await click('Next card');
    expect(generate).not.toHaveBeenCalled();
    await type('Second answer');
    await click('Check answers');
    expect(generate).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('Suggested rating: good');
    expect(rate).not.toHaveBeenCalled();
    await click('Hard');
    expect(rate).toHaveBeenCalledWith(deck[0], 'hard', expect.any(Number));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
