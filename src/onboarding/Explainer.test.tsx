// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Explainer } from './Explainer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  delete document.documentElement.dataset.motion;
  vi.useRealTimers();
});

function coursesPanel(courseNames?: readonly string[]) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Explainer index={2} onIndex={() => undefined} courseNames={courseNames} />));
  const panel = host.querySelector('.xp-courses')!;
  expect(panel).toBeTruthy();
  return Array.from(panel.querySelectorAll('.xp-course-name')).map((n) => n.textContent);
}

describe('Explainer panel 1 forgetting curve', () => {
  it('renders a complete 5-review curve with no stray glyph and marks settled after animation', () => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<Explainer index={0} onIndex={() => undefined} />));

    const wrap = host.querySelector('.xp-curve-wrap')!;
    expect(wrap).toBeTruthy();
    expect(wrap.getAttribute('data-settled')).toBe('false');
    expect(wrap.querySelectorAll('.xp-decay').length).toBe(5);
    expect(wrap.querySelectorAll('.xp-rise').length).toBe(5);
    expect(wrap.querySelectorAll('.xp-catch').length).toBe(5);
    expect(wrap.querySelectorAll('.xp-gap').length).toBe(5);
    expect(wrap.querySelector('.xp-tail')).toBeTruthy();
    expect(wrap.querySelector('.xp-glyph')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(wrap.getAttribute('data-settled')).toBe('true');
  });

  it('marks settled immediately when motion is reduced or off', () => {
    document.documentElement.dataset.motion = 'reduced';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<Explainer index={0} onIndex={() => undefined} />));
    expect(host.querySelector('.xp-curve-wrap')?.getAttribute('data-settled')).toBe('true');
  });
});

describe('Explainer panel 3 course names', () => {
  it('uses neutral example courses when the user has none', () => {
    expect(coursesPanel([])).toEqual(['Biology', 'Economics', 'Physics']);
  });

  it('uses the user’s own course names, filling gaps with the examples', () => {
    expect(coursesPanel(['Analysis 1', 'Mechanics'])).toEqual(['Analysis 1', 'Mechanics', 'Physics']);
  });
});
