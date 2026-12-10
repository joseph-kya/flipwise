import { useSyncExternalStore } from 'react';

export type PuppySound = 'yip' | 'happy-bark' | 'giggle' | 'munch' | 'gulp' | 'splash' | 'sparkle' | 'whimper' | 'snore';

const storageKey = 'flipwise.game.sound.v1';
const listeners = new Set<() => void>();
let sessionPreference: boolean | undefined;
let hasGesture = false;
let context: AudioContext | undefined;
let output: GainNode | undefined;
let noiseBuffer: AudioBuffer | undefined;
let lastCue = -Infinity;
let pendingCue = 0;

export function isSoundOn(): boolean {
  if (sessionPreference !== undefined) return sessionPreference;
  try {
    const value = window.localStorage.getItem(storageKey);
    if (value === 'true' || value === 'false') return value === 'true';
  } catch {
    // Sound settings still work for this session when storage is unavailable.
  }
  return true;
}

function notifySoundChange() {
  pendingCue++;
  if (output) output.gain.value = isSoundOn() ? .32 : 0;
  listeners.forEach((notify) => notify());
}

export function setSoundOn(on: boolean): void {
  try {
    window.localStorage.setItem(storageKey, String(on));
    sessionPreference = undefined;
  } catch {
    sessionPreference = on;
  }
  notifySoundChange();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useSoundOn(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, isSoundOn, () => true), setSoundOn];
}

function initAudio() {
  if (context) return context;
  const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) return;
  const audio = new Audio();
  const master = audio.createGain();
  master.gain.value = .32;
  master.connect(audio.destination);
  output = master;
  context = audio;
  return audio;
}

function unlockSound(event: Event) {
  if (!event.isTrusted) return;
  // Touch and pen activate audio on release. Mouse drags can start a sound on press.
  if (event.type === 'pointerdown' && (event as PointerEvent).pointerType !== 'mouse') return;
  if (event.type === 'keydown') {
    const key = event as KeyboardEvent;
    if (key.key === 'Escape' || key.metaKey || key.ctrlKey || key.altKey || key.repeat) return;
  }
  hasGesture = true;
  if (!isSoundOn()) return;
  try {
    const audio = initAudio();
    if (audio?.state === 'suspended') void audio.resume().catch(() => {});
  } catch {
    // Audio is optional on devices with partial or unavailable Web Audio support.
  }
}

if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'click']) {
    window.addEventListener(type, unlockSound, { capture: true, passive: true });
  }
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey || event.key === null) {
      sessionPreference = undefined;
      notifySoundChange();
    }
  });
}

function envelope(audio: AudioContext, start: number, duration: number, level: number, attack: number) {
  const gain = audio.createGain();
  gain.gain.setValueAtTime(.0001, start);
  gain.gain.exponentialRampToValueAtTime(level, start + attack);
  gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
  gain.connect(output!);
  return gain;
}

function tone(
  audio: AudioContext, start: number, duration: number, pitch: [number, number, number],
  level: number, formant = 0, type: OscillatorType = 'triangle',
) {
  const oscillator = audio.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(pitch[0], start);
  oscillator.frequency.exponentialRampToValueAtTime(pitch[1], start + duration * .29);
  oscillator.frequency.exponentialRampToValueAtTime(pitch[2], start + duration);
  const gain = envelope(audio, start, duration, level, .014);
  if (formant) {
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = formant;
    filter.Q.value = .72;
    oscillator.connect(filter).connect(gain);
  } else {
    oscillator.connect(gain);
  }
  oscillator.start(start);
  oscillator.stop(start + duration);
}

function noise(audio: AudioContext, start: number, duration: number, from: number, to: number, level: number) {
  if (!noiseBuffer) {
    noiseBuffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * .36), audio.sampleRate);
    const samples = noiseBuffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  }
  const source = audio.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = audio.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = .75;
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + duration);
  source.connect(filter).connect(envelope(audio, start, duration, level, .012));
  source.start(start);
  source.stop(start + duration);
}

function synthesize(audio: AudioContext, sound: PuppySound) {
  const t = audio.currentTime + .008;
  if (t - lastCue < .065) return;
  lastCue = t;
  switch (sound) {
    case 'yip':
      tone(audio, t, .19, [480, 860, 570], .22, 1260);
      break;
    case 'happy-bark':
      tone(audio, t, .14, [310, 620, 340], .24, 960);
      tone(audio, t + .115, .19, [425, 790, 445], .21, 1360);
      break;
    case 'giggle':
      tone(audio, t, .13, [480, 655, 470], .17, 1070);
      tone(audio, t + .083, .13, [525, 735, 510], .13, 1180);
      tone(audio, t + .171, .18, [510, 640, 380], .13, 1010);
      break;
    case 'munch':
      noise(audio, t, .095, 2600, 670, .16);
      noise(audio, t + .088, .09, 1900, 540, .115);
      noise(audio, t + .185, .105, 2350, 590, .1);
      break;
    case 'gulp':
      tone(audio, t, .22, [172, 350, 92], .16, 455, 'sine');
      tone(audio, t + .04, .13, [365, 530, 150], .075, 600, 'sine');
      break;
    case 'splash':
      noise(audio, t, .29, 2500, 570, .14);
      tone(audio, t + .075, .14, [760, 1130, 940], .11, 0, 'sine');
      tone(audio, t + .18, .16, [550, 940, 825], .09, 0, 'sine');
      break;
    case 'sparkle':
      tone(audio, t, .21, [784, 784, 784], .105, 0, 'sine');
      tone(audio, t + .055, .23, [1047, 1047, 1047], .09, 0, 'sine');
      tone(audio, t + .113, .29, [1568, 1568, 1568], .073, 0, 'sine');
      break;
    case 'whimper':
      tone(audio, t, .35, [400, 595, 350], .14, 760, 'sine');
      tone(audio, t + .15, .24, [510, 620, 390], .08, 1130, 'sine');
      break;
    case 'snore':
      noise(audio, t, .31, 395, 180, .085);
      tone(audio, t + .045, .34, [102, 143, 82], .12, 335);
      break;
  }
}

// C5 pentatonic ladder up to E6 — stays warm and musical, never piercing.
const COMBO_SCALE_HZ = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51] as const;

/** Base frequency (Hz) for an in-session combo step (count >= 2), ascending up to E6. */
export function comboToneHz(count: number): number {
  const index = Math.min(COMBO_SCALE_HZ.length - 1, Math.max(0, Math.floor(count) - 2));
  return COMBO_SCALE_HZ[index];
}

function synthesizeCombo(audio: AudioContext, count: number, milestone: number | null) {
  const t = audio.currentTime + .008;
  if (t - lastCue < .065) return;
  lastCue = t;
  const base = comboToneHz(count);
  if (milestone === 20) {
    tone(audio, t, .15, [784, 784, 784], .085, 0, 'sine');
    tone(audio, t + .048, .17, [1047, 1047, 1047], .09, 0, 'sine');
    tone(audio, t + .096, .19, [1319, 1319, 1319], .095, 0, 'sine');
    tone(audio, t + .144, .26, [1568, 1568, 1568], .08, 0, 'sine');
    return;
  }
  if (milestone === 10) {
    tone(audio, t, .15, [784, 784, 784], .085, 0, 'sine');
    tone(audio, t + .05, .17, [1047, 1047, 1047], .09, 0, 'sine');
    tone(audio, t + .1, .23, [1319, 1319, 1319], .08, 0, 'sine');
    return;
  }
  if (milestone === 5) {
    tone(audio, t, .14, [784, 784, 784], .085, 0, 'sine');
    tone(audio, t + .052, .2, [1047, 1047, 1047], .085, 0, 'sine');
    return;
  }
  if (milestone === 3) {
    tone(audio, t, .14, [587, 587, 587], .08, 0, 'sine');
    tone(audio, t + .055, .19, [880, 880, 880], .08, 0, 'sine');
    return;
  }
  tone(audio, t, .1, [base, base, base], .06, 0, 'sine');
}

function playCue(render: (audio: AudioContext) => void): void {
  if (typeof window === 'undefined' || !isSoundOn() || (!hasGesture && !navigator.userActivation?.isActive)) return;
  try {
    const audio = initAudio();
    if (!audio) return;
    if (audio.state === 'running') {
      render(audio);
    } else {
      const cue = ++pendingCue;
      void audio.resume().then(() => {
        if (cue === pendingCue && isSoundOn() && audio.state === 'running') render(audio);
      }).catch(() => {});
    }
  } catch {
    // An audio failure should never interrupt a reaction.
  }
}

export function playPuppySound(sound: PuppySound): void {
  playCue((audio) => synthesize(audio, sound));
}

/** Play an ascending Web Audio cue for an in-session combo step (count >= 2). Respects sound toggle. */
export function playComboSound(count: number, milestone: number | null = null): void {
  if (count < 2) return;
  playCue((audio) => synthesizeCombo(audio, count, milestone));
}
