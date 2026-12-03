// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DataSettings } from './DataSettings';
import type { ImportedData } from './types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

const data: ImportedData = { subjects: [], media: {}, packageName: 'Flipwise', notes: 0, revlog: [], warnings: [] };

describe('Settings › Data', () => {
  it('exports .apkg only and keeps demo controls under a closed Advanced disclosure', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<DataSettings data={data} showDemo onShowDemo={() => undefined} demoReviewCount={3} onClearDemoHistory={() => undefined} />));
    expect(host.textContent).toContain('Export Anki package (.apkg)');
    expect(host.textContent).not.toContain('Flipwise JSON');
    const details = host.querySelector('details.disclosure')!;
    expect(details).toBeTruthy();
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.querySelector('summary')!.textContent).toBe('Advanced');
    for (const label of ['Show demo decks', 'Clear demo history', 'Make decks with coding agents']) {
      expect(details.textContent).toContain(label);
    }
    // The top level keeps only Add cards and export.
    const topLevel = Array.from(host.querySelectorAll('section > .settings-group-stack > *:not(details)')).map((n) => n.textContent).join(' ');
    expect(topLevel).toContain('Add cards');
    expect(topLevel).not.toContain('demo');
  });
});
