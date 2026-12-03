// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CardContent } from './content';
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../notes/sourceLink', () => ({
  parseVaultSource: () => null,
  resolveCardSource: () => null,
  useNotesIndex: () => null,
  useOpenNote: () => null,
}));

async function render(back: string, math: boolean) {
  const host = document.createElement('div');
  const root = createRoot(host);
  const card = { id: 'c', front: 'Define $\\lim_{n\\to\\infty} a_n = L$', back };
  await act(async () => root.render(<CardContent card={card} side="back" math={math} />));
  const html = host.innerHTML;
  await act(async () => root.unmount());
  return html;
}

it('renders math in Markdown cards on practice screens', async () => {
  const html = await render('For every $\\varepsilon > 0$ there is $N$.', true);
  expect(html).toContain('katex');
  expect(html).not.toContain('$');
});

it('keeps the plain Markdown path elsewhere and for tables', async () => {
  expect(await render('Plain $x$', false)).not.toContain('katex');
  expect(await render('| a | b |\n|---|---|\n| $x$ | 2 |', true)).toContain('<table>');
});
