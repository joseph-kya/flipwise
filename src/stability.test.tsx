// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewEvent } from './reviewLog';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function seedMessyIndexedDB(events: ReviewEvent[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('flipwise', 3);
    req.onupgradeneeded = () => {
      for (const name of ['reviewLog', 'decks', 'sync']) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['reviewLog'], 'readwrite');
      tx.objectStore('reviewLog').put(events, 'events');
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Set local time to 03:40 AM (inside the 00:00-04:00 rollover window)
  vi.setSystemTime(new Date(2026, 11, 3, 3, 40, 0));
  const values = new Map<string, string>();
  const storageMock = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => { values.set(k, v); },
    removeItem: (k: string) => { values.delete(k); },
    clear: () => { values.clear(); },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storageMock });
  localStorage.setItem('flipwise.onboarded.v1', '1');
  localStorage.setItem('flipwise.demoCleared.v1', '1');
  window.scrollTo = vi.fn();
  if (typeof URL.revokeObjectURL !== 'function') {
    URL.revokeObjectURL = vi.fn();
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
  }
  // Stub fetch for notes index so Notes tab resolves cleanly under jsdom
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ courses: [] }),
    }),
  );
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('app tab stability under messy history at 03:40 AM', () => {
  it('renders every tab non-empty across 10 full cycles without blank screens or errors', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tEarly = new Date(2026, 11, 3, 2, 15, 0);
    const tFuture = new Date(2026, 11, 6, 15, 0, 0);
    const tPast1 = new Date(2026, 11, 1, 14, 0, 0);
    const tPast10 = new Date(2026, 10, 22, 10, 0, 0);
    const tSame = new Date(2026, 11, 2, 9, 12, 34, 567);

    await seedMessyIndexedDB([
      // Out of order (negative delta_t)
      { id: 's-ooo-1', cardId: 'analysis-1/lecture-1/0-0', subjectId: 'analysis-1', lessonId: 'lecture-1', rating: 'good', at: tPast1.toISOString(), durationMs: 5000, isNew: true, retention: 0.9, fuzz: false },
      { id: 's-ooo-2', cardId: 'analysis-1/lecture-1/0-0', subjectId: 'analysis-1', lessonId: 'lecture-1', rating: 'good', at: tPast10.toISOString(), durationMs: 5000, isNew: false, retention: 0.9, fuzz: false },
      // Same-ms duplicates
      { id: 's-dup-1', cardId: 'analysis-1/lecture-1/0-1', subjectId: 'analysis-1', lessonId: 'lecture-1', rating: 'good', at: tSame.toISOString(), durationMs: 4200, isNew: true, retention: 0.9, fuzz: false },
      { id: 's-dup-2', cardId: 'analysis-1/lecture-1/0-1', subjectId: 'analysis-1', lessonId: 'lecture-1', rating: 'good', at: tSame.toISOString(), durationMs: 4200, isNew: false, retention: 0.9, fuzz: false },
      // Learning card reviewed at 02:15 AM today
      { id: 's-am', cardId: 'analysis-1/lecture-1/0-2', subjectId: 'analysis-1', lessonId: 'lecture-1', rating: 'again', at: tEarly.toISOString(), durationMs: 8000, isNew: true, retention: 0.9, fuzz: false },
      // Future clock skew
      { id: 's-fut', cardId: 'physics-1/lecture-1/0-0', subjectId: 'physics-1', lessonId: 'lecture-1', rating: 'again', at: tFuture.toISOString(), durationMs: 6000, isNew: true, retention: 0.9, fuzz: false },
    ]);

    window.location.hash = '#/';
    const { App } = await import('./main');
    const { ErrorBoundary } = await import('./ErrorBoundary');

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <ErrorBoundary scope="app" variant="page">
          <App />
        </ErrorBoundary>,
      );
    });
    // Allow IndexedDB read + lazy chunks to settle
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    const tabs = ['#/', '#/subjects', '#/notes', '#/calendar', '#/insights', '#/settings'];

    for (let round = 0; round < 10; round++) {
      for (const tab of tabs) {
        await act(async () => {
          window.location.hash = tab;
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          await vi.advanceTimersByTimeAsync(30);
        });
        const main = container.querySelector('#main');
        expect(main, `round ${round} tab ${tab} missing #main`).toBeTruthy();
        expect(main!.textContent?.trim().length, `round ${round} tab ${tab} rendered empty`).toBeGreaterThan(0);
        expect(container.querySelector('.error-boundary-card'), `round ${round} tab ${tab} hit error boundary`).toBeNull();
      }
    }

    const unexpected = errSpy.mock.calls.filter((call) => {
      const text = call.map(String).join(' ');
      // Firebase Auth logs this in jsdom/CI; it is unrelated to scheduling.
      return !text.includes('INTERNAL ASSERTION FAILED: Expected a class definition');
    });
    expect(unexpected, `unexpected console.error calls: ${JSON.stringify(unexpected)}`).toEqual([]);
    const allErrors = errSpy.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(allErrors).not.toMatch(/delta_t|Invalid delta_t/i);
    expect(allErrors).not.toMatch(/scheduler/i);
  }, 20000);
});
