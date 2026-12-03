// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { Explainer } from './Explainer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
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

describe('Explainer panel 3 course names', () => {
  it('uses neutral example courses when the user has none', () => {
    expect(coursesPanel([])).toEqual(['Biology', 'Economics', 'Physics']);
  });

  it('uses the user’s own course names, filling gaps with the examples', () => {
    expect(coursesPanel(['Analysis 1', 'Mechanics'])).toEqual(['Analysis 1', 'Mechanics', 'Physics']);
  });
});
