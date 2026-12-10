// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comboToneHz, isSoundOn, playComboSound, playPuppySound, setSoundOn, useSoundOn } from './sound';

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
    expect(() => playComboSound(3, 3)).not.toThrow();
  });

  it('scales combo frequencies monotonically up to the cap', () => {
    const pitches = [2, 3, 4, 5, 6, 7, 8, 9, 10, 20].map(comboToneHz);
    for (let i = 1; i < pitches.length; i++) {
      expect(pitches[i]).toBeGreaterThanOrEqual(pitches[i - 1]);
    }
    expect(pitches[0]).toBeLessThan(pitches[7]);
    expect(pitches[8]).toBe(pitches[9]);
  });

  it('respects mute toggle, activation gate, and plays ascending combo cues + milestone chords', () => {
    const playedFreqs: number[][] = [];
    let currentCueFreqs: number[] = [];
    let clock = 1;

    class FakeAudioContext {
      state: AudioContextState = 'running';
      get currentTime() { return clock; }
      destination = {};
      createGain() {
        return {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn().mockReturnThis(),
        };
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: {
            setValueAtTime: vi.fn((hz: number) => { currentCueFreqs.push(hz); }),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn().mockReturnThis(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume = vi.fn(async () => undefined);
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } });

    // Below 2x never plays.
    playComboSound(1, null);
    expect(currentCueFreqs).toEqual([]);

    // Muted plays nothing.
    setSoundOn(false);
    playComboSound(3, 3);
    expect(currentCueFreqs).toEqual([]);
    setSoundOn(true);

    // 2x regular step: single soft note.
    clock += 1;
    playComboSound(2, null);
    playedFreqs.push([...currentCueFreqs]);
    currentCueFreqs = [];

    // 3x milestone: 2-note ascending chime.
    clock += 1;
    playComboSound(3, 3);
    playedFreqs.push([...currentCueFreqs]);
    currentCueFreqs = [];

    // 4x regular step: higher single note than 2x.
    clock += 1;
    playComboSound(4, null);
    playedFreqs.push([...currentCueFreqs]);
    currentCueFreqs = [];

    // 10x milestone: 3-note ascending triad.
    clock += 1;
    playComboSound(10, 10);
    playedFreqs.push([...currentCueFreqs]);
    currentCueFreqs = [];

    // 20x milestone: 4-note ascending arpeggio.
    clock += 1;
    playComboSound(20, 20);
    playedFreqs.push([...currentCueFreqs]);

    expect(playedFreqs[0]).toHaveLength(1);
    expect(playedFreqs[1]).toHaveLength(2);
    expect(playedFreqs[1][1]).toBeGreaterThan(playedFreqs[1][0]);
    expect(playedFreqs[2]).toHaveLength(1);
    expect(playedFreqs[2][0]).toBeGreaterThan(playedFreqs[0][0]);
    expect(playedFreqs[3]).toHaveLength(3);
    expect(playedFreqs[4]).toHaveLength(4);
  });
});
