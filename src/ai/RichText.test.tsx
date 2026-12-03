// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { RichText } from './RichText';
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const restore: (() => void)[] = [];
function layout(scrollWidth: number, clientWidth: number) {
  for (const [name, value] of [['scrollWidth', scrollWidth], ['clientWidth', clientWidth]] as const) {
    const before = Object.getOwnPropertyDescriptor(Element.prototype, name)!;
    Object.defineProperty(Element.prototype, name, { configurable: true, get: () => value });
    restore.push(() => Object.defineProperty(Element.prototype, name, before));
  }
}
afterEach(() => restore.splice(0).forEach((undo) => undo()));

async function render(text: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<RichText text={text} />));
  return { host, done: async () => { await act(async () => root.unmount()); host.remove(); } };
}

it('marks a too-wide display formula at rest with a right fade, and a left fade once scrolled', async () => {
  layout(767, 287);
  const { host, done } = await render('Taylor:\n\n$$\\sum_{k=0}^{\\infty} \\frac{f^{(k)}(a)}{k!}(x-a)^k$$');
  const box = host.querySelector<HTMLElement>('.rt-math-scroll')!;
  expect(box.dataset.moreRight).toBe('true');
  expect(box.dataset.moreLeft).toBeUndefined();
  expect(box.tabIndex).toBe(0);
  // Too wide to shrink to fit: it keeps the smallest scale and scrolls.
  expect(box.style.fontSize).toBe('0.85em');
  await act(async () => {
    box.scrollLeft = 120;
    box.dispatchEvent(new Event('scroll'));
  });
  expect(box.dataset.moreLeft).toBe('true');
  await done();
});

it('shrinks a formula that is only a little too wide so it shows whole', async () => {
  layout(300, 287);
  const { host, done } = await render('$$\\forall \\varepsilon > 0\\ \\exists N:\\ |a_n - L| < \\varepsilon$$');
  const box = host.querySelector<HTMLElement>('.rt-math-scroll')!;
  expect(parseFloat(box.style.fontSize)).toBeGreaterThan(0.94);
  expect(parseFloat(box.style.fontSize)).toBeLessThan(0.96);
  await done();
});

it('leaves a formula that fits alone', async () => {
  layout(200, 287);
  const { host, done } = await render('$$x^2$$');
  const box = host.querySelector<HTMLElement>('.rt-math-scroll')!;
  expect(box.dataset.moreRight).toBeUndefined();
  expect(box.style.fontSize).toBe('');
  await done();
});
