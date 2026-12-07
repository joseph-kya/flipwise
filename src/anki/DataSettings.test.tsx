// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../settings';
import { encodeBackup, type LibraryBackup } from './backup';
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
  vi.restoreAllMocks();
});

const data: ImportedData = { subjects: [], media: {}, packageName: 'Flipwise', notes: 0, revlog: [], warnings: [] };

const sampleBackup: LibraryBackup = {
  data: {
    subjects: [
      {
        id: 's1',
        name: 'Analysis 1',
        total: 1,
        lectures: [{ id: 'l1', title: 'Limits', cards: [{ id: 'c1', front: 'Q', back: 'A' }] }],
      },
    ],
    media: {},
    packageName: 'Course.apkg',
    notes: 1,
    revlog: [],
    warnings: [],
  },
  events: [
    {
      id: 'r1',
      cardId: 's1/l1/c1',
      subjectId: 's1',
      lessonId: 'l1',
      rating: 'good',
      at: '2026-12-06T12:00:00.000Z',
      durationMs: 2000,
      isNew: true,
    },
  ],
  settings: DEFAULT_SETTINGS,
  showDemo: false,
  demoStudy: { courses: {}, lectures: {} },
  sources: [],
};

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

  it('lists automatic daily backups with download and restore actions, plus persistence warning when denied', async () => {
    const payload = encodeBackup(sampleBackup);
    const restore = vi.fn(async () => undefined);
    const readPayload = vi.fn(async (day: string) => (day === '2026-12-07' ? payload : null));
    const list = vi.fn(async () => [
      { day: '2026-12-07', createdAt: '2026-12-07T09:00:00.000Z', cards: 1, reviews: 1, bytes: payload.length },
    ]);

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <DataSettings
          data={data}
          showDemo
          onShowDemo={() => undefined}
          persistenceStatus="denied"
          backup={{
            read: async () => sampleBackup,
            restore,
            daily: { list, readPayload },
          }}
        />,
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('Automatic daily backups');
    expect(host.textContent).toContain('2026-12-07');
    expect(host.textContent).toContain('1 card · 1 review');
    expect(host.textContent).toContain('never synced to the cloud and never includes AI keys');
    expect(host.textContent).toContain('didn’t grant persistent storage');

    // Download daily backup
    const createUrl = vi.fn(() => 'blob:daily-backup');
    const revokeUrl = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    await act(async () => {
      host!.querySelector<HTMLButtonElement>('[aria-label="Download backup from 2026-12-07"]')!.click();
      await Promise.resolve();
    });
    expect(readPayload).toHaveBeenCalledWith('2026-12-07');
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Restore daily backup (confirmed)
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('[aria-label="Restore backup from 2026-12-07"]')!.click();
      await Promise.resolve();
    });
    expect(restore).toHaveBeenCalledWith(sampleBackup);
  });
});
