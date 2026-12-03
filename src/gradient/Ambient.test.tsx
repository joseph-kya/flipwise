// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const handle = { setAnimate: vi.fn(), refreshLook: vi.fn(), destroy: vi.fn() };
const mountMesh = vi.fn(() => handle);
vi.mock('./meshRenderer', () => ({ mountMesh }));

const { Ambient } = await import('./Ambient');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
  for (const k of ['gradient', 'gradientMotion', 'gradientPalette']) delete document.documentElement.dataset[k];
  vi.clearAllMocks();
});

const flush = async () => {
  await act(async () => {
    vi.advanceTimersByTime(300); // idle-mount fallback timer
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('<Ambient> live palette switch', () => {
  it('re-reads colours on the same mesh instead of remounting; off unmounts it', async () => {
    vi.useFakeTimers();
    const ds = document.documentElement.dataset;
    ds.gradient = 'on';
    ds.gradientMotion = 'animated';
    ds.gradientPalette = 'ocean';
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    act(() => root.render(<div><Ambient /></div>));
    await flush();
    expect(mountMesh).toHaveBeenCalledTimes(1);

    for (const p of ['moss', 'rose']) {
      await act(async () => {
        ds.gradientPalette = p;
        await Promise.resolve(); // MutationObserver
      });
    }
    expect(handle.refreshLook).toHaveBeenCalledTimes(2);
    expect(mountMesh).toHaveBeenCalledTimes(1);
    expect(handle.destroy).not.toHaveBeenCalled();

    await act(async () => {
      ds.gradient = 'off';
      await Promise.resolve();
    });
    expect(handle.destroy).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.ambient')).not.toBeNull(); // the div stays; CSS hides it when off
    act(() => root.unmount());
    vi.useRealTimers();
  });
});

describe('<Ambient variant="full">', () => {
  it('mounts the full-screen layout (even field and scrim); cards keep the left text zone', async () => {
    vi.useFakeTimers();
    document.documentElement.dataset.gradient = 'on';
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    act(() =>
      root.render(
        <div>
          <Ambient variant="full" scrim={0.75} />
          <Ambient scrim={0.7} scrimPx={360} />
        </div>,
      ),
    );
    await flush();
    const calls = mountMesh.mock.calls as unknown as [HTMLElement, { full: boolean; scrimPx: number }][];
    expect(calls).toHaveLength(2);
    const full = calls.find(([host]) => host.dataset.variant === 'full');
    const card = calls.find(([host]) => host.dataset.variant === 'card');
    expect(full?.[1].full).toBe(true);
    expect(card?.[1]).toMatchObject({ full: false, scrimPx: 360 });
    act(() => root.unmount());
    vi.useRealTimers();
  });
});
