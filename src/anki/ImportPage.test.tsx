// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReviewEvent } from '../reviewLog';
import { parseCardText } from './cardText';
import type { ImportedData } from './types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const sample = readFileSync(resolve('docs/ai-import-sample.txt'), 'utf8');
const withRevlog = (): ImportedData => {
  const data = parseCardText(sample, { packageName: 'deck.apkg' }).data!;
  const cardId = data.subjects[0].lectures[0].cards[0].stableId ?? 'c1';
  const event = { id: 'r1', cardId, rating: 3, reviewedAt: '2026-11-01T10:00:00.000Z' } as unknown as ReviewEvent;
  return { ...data, revlog: [event] };
};
vi.mock('./parseInWorker', () => ({ parseInWorker: vi.fn(async () => withRevlog()) }));

const { ImportPage } = await import('./ImportPage');

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function choose(file: File) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<ImportPage existing={null} events={[]} onCommit={async () => undefined} />));
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await vi.waitFor(() => expect(host!.textContent).toContain('cards total'));
  return host;
}

describe('Import preview (Add cards)', () => {
  it('hides "Keep my Anki progress" when the file carries no review history', async () => {
    const page = await choose(new File([sample], 'cards.txt', { type: 'text/plain' }));
    expect(page.textContent).toContain('6 cards total');
    expect(page.textContent).not.toContain('Keep my Anki progress');
    expect(page.textContent).not.toMatch(/Revlog|Notes vs cards/);
  });

  it('offers "Keep my Anki progress" only when the package has review history', async () => {
    const page = await choose(new File([new Uint8Array([1, 2, 3])], 'deck.apkg'));
    expect(page.textContent).toContain('Keep my Anki progress');
    expect(page.textContent).toContain('Merge 1 review');
    expect(page.textContent).not.toMatch(/Revlog|Notes vs cards/);
  });
});
