// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function mount(node: React.ReactElement) {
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
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('catches render errors, logs them, and recovers via Retry or Go home', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let shouldThrow = true;
    function Flaky() {
      if (shouldThrow) throw new Error('boom');
      return <div>Recovered screen</div>;
    }

    const onGoHome = vi.fn();
    const host = mount(
      <ErrorBoundary scope="route:settings" resetKey="settings" onGoHome={onGoHome}>
        <Flaky />
      </ErrorBoundary>,
    );

    expect(host.textContent).toContain('Something went wrong');
    expect(errSpy).toHaveBeenCalled();

    // Retry while still throwing stays in recovery UI
    const retryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Retry')!;
    shouldThrow = false;
    act(() => retryBtn.click());
    expect(host.textContent).toContain('Recovered screen');

    // Trigger again and click Go home
    shouldThrow = true;
    act(() => {
      root!.render(
        <ErrorBoundary scope="route:settings" resetKey="settings-2" onGoHome={onGoHome}>
          <Flaky />
        </ErrorBoundary>,
      );
    });
    expect(host.textContent).toContain('Something went wrong');
    const homeBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Go home')!;
    act(() => homeBtn.click());
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  it('auto-resets when resetKey changes (switching routes)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function RouteView({ route }: { route: string }) {
      if (route === 'broken') throw new Error('route failed');
      return <div>Healthy {route}</div>;
    }

    const host = mount(
      <ErrorBoundary scope="route:broken" resetKey="broken">
        <RouteView route="broken" />
      </ErrorBoundary>,
    );
    expect(host.textContent).toContain('Something went wrong');

    act(() => {
      root!.render(
        <ErrorBoundary scope="route:today" resetKey="today">
          <RouteView route="today" />
        </ErrorBoundary>,
      );
    });
    expect(host.textContent).toContain('Healthy today');
  });
});
