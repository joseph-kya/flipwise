// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSoundOn, playPuppySound, setSoundOn, useSoundOn } from './sound';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const key = 'flipwise.game.sound.v1';

beforeEach(() => {
  const contents = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((name: string) => contents.get(name) ?? null),
    setItem: vi.fn((name: string, value: string) => { contents.set(name, value); }),
  });
  setSoundOn(true);
  contents.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'userActivation');
});

describe('puppy sound', () => {
  it('defaults to on and persists changes in localStorage', () => {
    expect(isSoundOn()).toBe(true);
    setSoundOn(false);
    expect(isSoundOn()).toBe(false);
    expect(localStorage.getItem(key)).toBe('false');
    setSoundOn(true);
    expect(localStorage.getItem(key)).toBe('true');
  });

  it('retains the setting for the session when localStorage is blocked', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('Unavailable'); });
    expect(() => setSoundOn(false)).not.toThrow();
    expect(isSoundOn()).toBe(false);
    setSoundOn(true);
    expect(isSoundOn()).toBe(true);
  });

  it('keeps hook instances synchronized with each other and changes from another tab', () => {
    function Toggle() {
      const [on, setOn] = useSoundOn();
      return <button onClick={() => setOn(!on)}>{on ? 'On' : 'Off'}</button>;
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<><Toggle/><Toggle/></>));
      act(() => host.querySelector('button')!.click());
      expect(host.textContent).toBe('OffOff');
      act(() => {
        localStorage.setItem(key, 'true');
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'true' }));
      });
      expect(host.textContent).toBe('OnOn');
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('does not open audio before activation or when muted, even with an active gesture', () => {
    const audio = vi.fn();
    vi.stubGlobal('AudioContext', audio);
    document.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    playPuppySound('happy-bark');
    expect(audio).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } });
    setSoundOn(false);
    playPuppySound('yip');
    expect(audio).not.toHaveBeenCalled();
  });

  it('safely does nothing with an active gesture on browsers without Web Audio', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } });
    expect(() => playPuppySound('splash')).not.toThrow();
  });
});
