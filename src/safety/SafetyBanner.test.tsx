// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SafetyBanner } from './SafetyBanner';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(element: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

describe('SafetyBanner', () => {
  it('renders nothing when storage is persisted and integrity is ok', () => {
    const el = mount(
      <SafetyBanner
        persistenceDenied={false}
        persistDismissed={false}
        onDismissPersist={vi.fn()}
        integrity={{ ok: true, hasCorruptRecords: false, issues: [], checkedCards: 10, checkedReviews: 20 }}
        integrityDismissed={false}
        onDismissIntegrity={vi.fn()}
      />,
    );
    expect(el.textContent).toBe('');
  });

  it('shows a dismissible warning when persistent storage is denied and points to backups', () => {
    const onDismissPersist = vi.fn();
    const el = mount(
      <SafetyBanner
        persistenceDenied
        persistDismissed={false}
        onDismissPersist={onDismissPersist}
        integrity={null}
        integrityDismissed={false}
        onDismissIntegrity={vi.fn()}
      />,
    );
    expect(el.textContent).toContain('Safari');
    expect(el.textContent).toContain('clear site data');
    const link = el.querySelector<HTMLAnchorElement>('a.safety-banner-link')!;
    expect(link.getAttribute('href')).toBe('#/settings/data');

    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Dismiss storage warning"]')!.click());
    expect(onDismissPersist).toHaveBeenCalledTimes(1);
  });

  it('shows a dismissible integrity warning with issue summaries and backup link', () => {
    const onDismissIntegrity = vi.fn();
    const el = mount(
      <SafetyBanner
        persistenceDenied={false}
        persistDismissed={false}
        onDismissPersist={vi.fn()}
        integrity={{
          ok: false,
          hasCorruptRecords: false,
          issues: [
            { kind: 'orphan-cards', count: 2, severity: 'missing', summary: '2 cards without a deck.' },
            { kind: 'orphan-reviews', count: 5, severity: 'missing', summary: '5 reviews reference 2 missing cards.' },
          ],
          checkedCards: 2,
          checkedReviews: 5,
        }}
        integrityDismissed={false}
        onDismissIntegrity={onDismissIntegrity}
      />,
    );
    const alert = el.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('2 cards without a deck.');
    expect(alert.textContent).toContain('5 reviews reference 2 missing cards.');
    expect(alert.textContent).toContain('Nothing was modified');
    expect(alert.querySelector<HTMLAnchorElement>('a.safety-banner-link')!.getAttribute('href')).toBe('#/settings/data');

    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Dismiss data integrity warning"]')!.click());
    expect(onDismissIntegrity).toHaveBeenCalledTimes(1);
  });
});
