// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { PracticePage } from './PracticePage';
import { parseGrade } from './AiTestRound';
import { generate } from '../ai/providers';
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./useAiReady', () => ({ useAiReady: () => true }));
vi.mock('../ai/providers', async () => ({
  ...(await vi.importActual<object>('../ai/providers')),
  generate: vi.fn(),
}));
vi.mock('../anki/content', () => ({
  CardContent: ({ card, side }: any) => <div>{card[side]}</div>,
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
          { id: '1', front: 'Define an even function', back: '$f(-x) = f(x)$ for all $x$' },
          { id: '2', front: 'Second', back: 'Other' },
        ],
      },
    ],
  },
];
async function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const append = vi.fn().mockResolvedValue([]);
  await act(async () =>
    root.render(<PracticePage subjects={subjects} mode="test" log={[]} retention={0.9} onAppend={append} />),
  );
  const click = async (label: string) =>
    act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((e) => e.textContent?.includes(label))!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  const type = async (value: string) => {
    const field = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  return { host, root, append, click, type };
}
beforeEach(() => vi.mocked(generate).mockReset());

it('shows AI feedback on the answer before the student rates and moves on', async () => {
  vi.mocked(generate).mockResolvedValue({
    text: JSON.stringify({ verdict: 'partial', rating: 'hard', feedback: 'You have the symmetry, but say it holds for every $x$.' }),
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    used: 1,
  });
  const { host, root, append, click, type } = await mount();
  await type('symmetric about the y axis');
  await click('Check my answer');
  expect(generate).toHaveBeenCalledOnce();
  const request = vi.mocked(generate).mock.calls[0][1] as { messages: { text: string }[] };
  expect(JSON.parse(request.messages[0].text)).toMatchObject({ studentAnswer: 'symmetric about the y axis' });
  const feedback = host.querySelector('.ai-feedback')!;
  expect(feedback.textContent).toContain('Partly right');
  expect(feedback.textContent).toContain('Suggested rating: Hard');
  expect(feedback.querySelector('.katex')).not.toBeNull();
  // Still on the first card: nothing advanced or was saved yet.
  expect(host.textContent).toContain('Define an even function');
  expect(append).not.toHaveBeenCalled();
  await click('Hard');
  expect(append).toHaveBeenCalledWith(expect.objectContaining({ cardId: 's/l/1', rating: 'hard' }));
  expect(host.textContent).toContain('Second');
  expect(host.querySelector('.ai-feedback')).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it('shows a clear error instead of skipping when the AI call fails, and can retry', async () => {
  vi.mocked(generate).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const { host, root, append, click, type } = await mount();
  await type('symmetric');
  await click('Check my answer');
  const alert = host.querySelector('.ai-feedback.is-error[role="alert"]')!;
  expect(alert.textContent).toContain('Couldn’t check your answer');
  expect(host.textContent).toContain('Define an even function');
  expect(append).not.toHaveBeenCalled();
  vi.mocked(generate).mockResolvedValueOnce({
    text: '{"verdict":"correct","rating":"good","feedback":"Right."}',
    provider: 'gemini',
    model: 'm',
    used: 2,
  });
  await click('Try again');
  expect(host.querySelector('.ai-feedback')?.textContent).toContain('Correct');
  await act(async () => root.unmount());
  host.remove();
});

it('lets the student rate it themselves after a failure', async () => {
  vi.mocked(generate).mockRejectedValueOnce(new Error('boom'));
  const { host, root, click, type } = await mount();
  await type('symmetric');
  await click('Check my answer');
  await click('Rate it myself');
  expect(host.querySelector('.ai-feedback')).toBeNull();
  expect(host.textContent).toContain('Card answer');
  expect(host.querySelector('.rating-good')).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it('reads grades strictly but forgivingly', () => {
  expect(parseGrade('{"verdict":"wrong","feedback":"No.","rating":"bogus"}')).toEqual({ verdict: 'wrong', feedback: 'No.', rating: 'again' });
  expect(parseGrade('Sure! ```json\n{"verdict":"correct","feedback":"Yes.","rating":"easy"}\n```')?.rating).toBe('easy');
  expect(parseGrade('{"verdict":"maybe","feedback":"?"}')).toBeNull();
  expect(parseGrade('not json')).toBeNull();
});
