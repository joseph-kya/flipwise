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
  it('renders every route, alias and sheet across 10 full cycles without blank screens or errors', async () => {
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
    // Warm the lazy route & sheet chunks (module transform time is real time, not fake timers).
    await Promise.all([
      import('./ai-import/AiImportSheet'),
      import('./study/StudyOptionsSheet'),
      import('./anki/ImportPage'),
      import('./onboarding/HowItWorksPage'),
      import('./progress/ProgressPage'),
      import('./settingsPages'),
      import('./insights/InsightsRoute'),
      import('./AiGuidePage'),
      import('./notes/NotesApp'),
    ]);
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

    const routes = ['#/', '#/subjects', '#/notes', '#/progress', '#/progress/stats', '#/progress/stats/retention',
      '#/settings', '#/settings/account', '#/settings/appearance', '#/settings/study', '#/settings/data', '#/settings/about',
      '#/add', '#/intro', '#/subjects/analysis-1'];
    const aliases: Array<[string, string]> = [['#/calendar', '#/progress'], ['#/insights', '#/progress/stats'],
      ['#/insights/retention', '#/progress/stats/retention'], ['#/import', '#/add'], ['#/ai-guide', '#/add/advanced'],
      ['#/how-it-works', '#/intro'], ['#/settings/nope', '#/settings']];

    const go = async (hash: string) => {
      await act(async () => {
        window.location.hash = hash;
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await vi.advanceTimersByTimeAsync(30);
      });
    };
    const expectScreen = (label: string) => {
      const main = container!.querySelector('#main');
      expect(main, `${label} missing #main`).toBeTruthy();
      expect(main!.textContent?.trim().length, `${label} rendered empty`).toBeGreaterThan(0);
      expect(container!.querySelector('.error-boundary-card'), `${label} hit error boundary`).toBeNull();
    };
    const dialog = () => document.body.querySelector('[role="dialog"]');
    const clickButton = async (match: (b: HTMLElement) => boolean, label: string) => {
      const btn = Array.from(container!.querySelectorAll<HTMLElement>('button')).find(match);
      expect(btn, `${label}: button not found`).toBeTruthy();
      await act(async () => {
        btn!.click();
        await vi.advanceTimersByTimeAsync(60);
      });
    };
    const closeSheet = async (label: string) => {
      // The sheet's lazy chunk may still be resolving on first open.
      for (let i = 0; i < 50 && !dialog(); i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20);
        });
      }
      expect(dialog(), `${label}: sheet did not open`).toBeTruthy();
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await vi.advanceTimersByTimeAsync(700);
      });
      expect(dialog(), `${label}: sheet did not close`).toBeNull();
    };

    for (let round = 0; round < 10; round++) {
      for (const hash of routes) {
        await go(hash);
        expectScreen(`round ${round} ${hash}`);
        expect(window.location.hash, `round ${round} ${hash} was rewritten`).toBe(hash);
      }
      for (const [alias, target] of aliases) {
        await go(alias);
        expectScreen(`round ${round} alias ${alias}`);
        expect(window.location.hash, `round ${round} alias ${alias}`).toBe(target);
      }
    }

    for (let round = 0; round < 10; round++) {
      await go('#/subjects/analysis-1');
      await clickButton((b) => b.textContent?.trim() === 'Study options', 'subject Study options');
      await closeSheet(`round ${round} subject Study options`);

      await go('#/settings/study');
      await clickButton((b) => Boolean(b.textContent?.includes('Analysis 1')), 'Settings › Study course row');
      await closeSheet(`round ${round} Settings › Study course row`);

      await go('#/add');
      await clickButton((b) => Boolean(b.textContent?.includes('Import with your AI')), 'Add cards AI hero');
      await closeSheet(`round ${round} Add cards AI sheet`);
      expectScreen(`round ${round} after sheets`);
      await go('#/');
    }

    const unexpected = errSpy.mock.calls.filter((call) => {
      const text = call.map(String).join(' ');
      // Firebase Auth logs this in jsdom/CI; it is unrelated to scheduling.
      // jsdom has no canvas: the gradient renderer falls back to its static CSS mesh.
      if (text.includes("Not implemented: HTMLCanvasElement's getContext()")) return false;
      return !text.includes('INTERNAL ASSERTION FAILED: Expected a class definition');
    });
    expect(unexpected, `unexpected console.error calls: ${JSON.stringify(unexpected)}`).toEqual([]);
    const allErrors = errSpy.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(allErrors).not.toMatch(/delta_t|Invalid delta_t/i);
    expect(allErrors).not.toMatch(/scheduler/i);
  }, 60000);
});
