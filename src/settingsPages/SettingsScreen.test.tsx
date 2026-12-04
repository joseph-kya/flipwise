// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppearanceSettings } from '../settings';
import { SettingsScreen, type SettingsScreenProps } from '.';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(over: Partial<SettingsScreenProps> = {}) {
  const props: SettingsScreenProps = {
    settings: DEFAULT_SETTINGS,
    effectiveMotion: 'full',
    osReducedMotion: false,
    onChange: vi.fn(),
    data: { subjects: [], media: {}, packageName: 'Flipwise', notes: 0, revlog: [], warnings: [] },
    showDemo: true,
    onShowDemo: vi.fn(),
    demoReviewCount: 0,
    onClearDemoHistory: vi.fn(),
    unseenBySubject: new Map(),
    today: new Date(2026, 11, 3, 3, 40),
    onOpenCourseOptions: vi.fn(),
    ...over,
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<SettingsScreen {...props} />));
  return { host, props };
}

const rowTitles = (el: Element) => Array.from(el.querySelectorAll('.row-title')).map((n) => n.textContent);

describe('Settings', () => {
  it('home lists each area with an icon, one-line summary, and Setup (no Account row without sign-in)', () => {
    const { host } = render({ settings: { ...DEFAULT_SETTINGS, theme: 'dark', retention: 0.9, newPerDay: 40 } });
    expect(host.querySelector('.settings-root')).toBeTruthy();
    const rows = Array.from(host.querySelectorAll('a.group-row'));
    const links = rows.map((a) => [a.getAttribute('href'), a.querySelector('.row-sub')?.textContent]);
    expect(links).toEqual([
      ['#/settings/appearance', 'Dark · Gradients on'],
      ['#/settings/study', '90% retention · 40 new/day'],
      ['#/settings/game', 'Raise a puppy with the paws you earn'],
      ['#/settings/ai', 'Optional quizzes, feedback and chat'],
      ['#/settings/data', 'Add cards · Export .apkg'],
      ['#/settings/about', 'Version 0.2.0'],
      ['#/settings/setup', '1 of 5 steps done'],
    ]);
    for (const row of rows) {
      expect(row.querySelector('.settings-row-icon svg')).toBeTruthy();
    }
  });

  it('an unknown area falls back to the home list', () => {
    expect(render({ area: 'nope' }).host.querySelector('.settings-root')).toBeTruthy();
  });

  it('Appearance has five controls, Palette and Reduced gradient only while Gradients is on, and a back link to Settings', () => {
    const { host } = render({ area: 'appearance' });
    const back = host.querySelector('a.back-link')!;
    expect(back.getAttribute('href')).toBe('#/settings');
    expect(host.querySelector('h1')!.textContent).toBe('Appearance');
    expect(rowTitles(host)).toEqual(['Theme', 'Accent', 'Text size', 'Motion', 'Gradients', 'Palette', 'Reduced gradient']);
    for (const gone of ['Card style', 'Font', 'App background', 'Gradient motion', 'Intensity']) {
      expect(rowTitles(host)).not.toContain(gone);
    }
    act(() => root!.unmount());
    root = null;
    host.remove();
    const off = render({ area: 'appearance', settings: { ...DEFAULT_SETTINGS, gradientSurfaces: false } as AppearanceSettings });
    expect(rowTitles(off.host)).toEqual(['Theme', 'Accent', 'Text size', 'Motion', 'Gradients']);
  });

  it('turning Gradients back on also resets gradient motion to animated', () => {
    const { host, props } = render({ area: 'appearance', settings: { ...DEFAULT_SETTINGS, gradientSurfaces: false, gradientMotion: 'still' } });
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Gradients on cards and sheets"]')!.click());
    expect(props.onChange).toHaveBeenCalledWith({ gradientSurfaces: true, gradientMotion: 'animated' });
  });

  it('Study, Data, About and Setup sub-pages render under their own titles', () => {
    for (const [area, title, text] of [
      ['study', 'Study', 'Desired retention'],
      ['data', 'Data', 'Export Anki package (.apkg)'],
      ['about', 'About', 'Version'],
      ['setup', 'Setup', 'Connect your AI'],
    ] as const) {
      const { host } = render({ area });
      expect(host.querySelector('h1')!.textContent).toBe(title);
      expect(host.textContent).toContain(text);
      act(() => root!.unmount());
      root = null;
      host.remove();
    }
  });
});
