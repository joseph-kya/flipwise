// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { animateButtonSpring, springSamples } from './motion';
import { Select, Sheet, Switch, formatSubjectDisplay } from './ui';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function render(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

describe('shared UI controls (Switch, Select, formatSubjectDisplay)', () => {
  it('Switch exposes role="switch", aria-checked, and toggles via click', () => {
    function Harness() {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onChange={setOn} ariaLabel="Show demo decks" />;
    }

    const host = render(<Harness />);
    const sw = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw).toBeTruthy();
    expect(sw.getAttribute('aria-checked')).toBe('false');

    act(() => {
      sw.click();
    });
    expect(sw.getAttribute('aria-checked')).toBe('true');

    act(() => {
      sw.click();
    });
    expect(sw.getAttribute('aria-checked')).toBe('false');
  });

  it('Select opens listbox with keyboard navigation, checkmark, and Escape close', () => {
    const options = [
      { value: 'all', label: 'All subjects' },
      { value: 'analysis-1', label: 'Analysis 1', subtitle: 'Semester 1' },
      { value: 'physics-1', label: 'Physics 1' },
    ] as const;

    function Harness() {
      const [val, setVal] = useState<'all' | 'analysis-1' | 'physics-1'>('all');
      return (
        <Select
          ariaLabel="Subject"
          options={options}
          value={val}
          onChange={setVal}
        />
      );
    }

    const host = render(<Harness />);
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(trigger).toBeTruthy();
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-label')).toBe('Subject: All subjects');
    expect(trigger.textContent).toContain('All subjects');

    // Open with ArrowDown
    act(() => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const listbox = host.querySelector<HTMLElement>('[role="listbox"]')!;
    expect(listbox).toBeTruthy();
    const opts = host.querySelectorAll<HTMLButtonElement>('[role="option"]');
    expect(opts.length).toBe(3);
    expect(opts[0].getAttribute('aria-selected')).toBe('true');

    // Select second option
    act(() => {
      opts[1].click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-label')).toBe('Subject: Analysis 1');
    expect(trigger.textContent).toContain('Analysis 1');

    // Reopen and close with Escape
    act(() => {
      trigger.click();
    });
    expect(host.querySelector('[role="listbox"]')).toBeTruthy();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('[role="listbox"]')).toBeNull();
  });

  it('decodes encoded Anki subject IDs into subject name and semester subtitle', () => {
    const decoded = formatSubjectDisplay('anki-Sample%20Semester%3A%3AAnalysis%201', []);
    expect(decoded).toEqual({
      name: 'Analysis 1',
      subtitle: 'Sample Semester',
      known: false,
    });
  });

  it('Sheet retains portal through 200ms exit in full mode, cancels exit on reopen, traps focus, locks body scroll, and unmounts immediately in off mode', () => {
    vi.useFakeTimers();
    try {
      document.documentElement.dataset.motion = 'full';
      const onExited = vi.fn();
      let setOpenRef!: (next: boolean) => void;

      function Harness() {
        const [open, setOpen] = useState(false);
        setOpenRef = setOpen;
        return (
          <div>
            <button type="button" data-testid="trigger" onClick={() => setOpen(true)}>
              Open sheet
            </button>
            <Sheet open={open} title="Study options" onClose={() => setOpen(false)} onExited={onExited}>
              <button type="button" data-testid="inner-action">Inner</button>
            </Sheet>
          </div>
        );
      }

      const host = render(<Harness />);
      const trigger = host.querySelector<HTMLButtonElement>('[data-testid="trigger"]')!;
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      // Open sheet
      act(() => {
        trigger.click();
      });
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog).toBeTruthy();
      expect(document.body.style.overflow).toBe('hidden');

      // Tab trap wraps from Done (last) back to Inner (first)
      const innerBtn = dialog.querySelector<HTMLButtonElement>('[data-testid="inner-action"]')!;
      const doneBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === 'Done',
      )!;
      expect(document.activeElement).toBe(doneBtn);
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(innerBtn);

      // Close sheet -> stays mounted with .is-exiting during 200ms exit
      act(() => {
        setOpenRef(false);
      });
      expect(document.body.querySelector('[role="dialog"]')?.classList.contains('is-exiting')).toBe(true);
      expect(document.body.style.overflow).toBe('');
      expect(document.activeElement).toBe(trigger);
      expect(onExited).not.toHaveBeenCalled();

      // Reopen mid-exit -> cancels pending unmount
      act(() => {
        vi.advanceTimersByTime(100);
        setOpenRef(true);
      });
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
      expect(document.body.querySelector('[role="dialog"]')?.classList.contains('is-exiting')).toBe(false);
      expect(onExited).not.toHaveBeenCalled();

      // Close again and let full 200ms finish -> unmounts cleanly
      act(() => {
        setOpenRef(false);
      });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(1);

      // In off mode, closing unmounts immediately without waiting for timer
      document.documentElement.dataset.motion = 'off';
      act(() => {
        setOpenRef(true);
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
      act(() => {
        setOpenRef(false);
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(onExited).toHaveBeenCalledTimes(2);
    } finally {
      delete document.documentElement.dataset.motion;
      vi.useRealTimers();
    }
  });

  it('Sheet omits its default Done footer when footer={false}', () => {
    document.documentElement.dataset.motion = 'off';
    render(
      <>
        <Sheet open title="With" onClose={() => {}}><p>A</p></Sheet>
        <Sheet open title="Without" footer={false} onClose={() => {}}><p>B</p></Sheet>
      </>,
    );
    const dialogs = Array.from(document.body.querySelectorAll('[role="dialog"]'));
    const dones = (d: Element) => Array.from(d.querySelectorAll('button')).filter((b) => b.textContent === 'Done');
    expect(dones(dialogs[0])).toHaveLength(1);
    expect(dones(dialogs[1])).toHaveLength(0);
  });

  it('Sheet drag-to-dismiss dismisses past 30% height and cancels cleanly on pointercancel without React state per move', () => {
    const prevWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    document.documentElement.dataset.motion = 'off';
    const onClose = vi.fn();

    try {
      render(
        <Sheet open title="Options" onClose={onClose}>
          <p>Body</p>
        </Sheet>,
      );

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      Object.defineProperty(dialog, 'offsetHeight', { configurable: true, value: 400 });
      const dragZone = dialog.querySelector<HTMLElement>('.ui-sheet-drag-zone')!;

      // Pointer cancel after dragging should NOT dismiss and resets transform
      act(() => {
        dragZone.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientY: 100, bubbles: true }));
        dragZone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientY: 260, bubbles: true }));
      });
      expect(dialog.style.transform).toContain('160px');
      act(() => {
        dragZone.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, clientY: 260, bubbles: true }));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog.style.transform).toBe('');

      // Drag past 30% of 400px (120px) and release -> dismisses
      act(() => {
        dragZone.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, clientY: 100, bubbles: true }));
        dragZone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, clientY: 250, bubbles: true }));
        dragZone.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, clientY: 250, bubbles: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
      delete document.documentElement.dataset.motion;
    }
  });

  it('motion helpers settle without bounce or 1.04 overshoot', () => {
    const { samples, duration } = springSamples(100, 0, { stiffness: 1300, damping: 72, mass: 1 });
    expect(duration).toBeGreaterThanOrEqual(240);
    expect(duration).toBeLessThanOrEqual(300);
    // Critically damped: never overshoots past 0 into negative bounce
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(-0.5);

    const el = document.createElement('button');
    const calls: Keyframe[][] = [];
    el.animate = vi.fn((frames: Keyframe[]) => {
      calls.push(frames);
      return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation;
    }) as unknown as typeof el.animate;

    animateButtonSpring(el, 'full');
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0])).not.toContain('1.04');
    expect(JSON.stringify(calls[0])).toContain('0.97');
  });
});
