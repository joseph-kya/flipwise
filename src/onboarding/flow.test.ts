import { describe, expect, it } from 'vitest';
import {
  accountOutcome,
  AI_CONNECTED_KEY,
  canContinueOffline,
  defaultProgress,
  hasRealDecks,
  isAiConnected,
  isIntroStep,
  isOnboardingComplete,
  markAiConnected,
  markOnboardingComplete,
  onboardingGate,
  persistProgress,
  PROGRESS_KEY,
  restoreProgress,
  shouldShowOnboarding,
} from './flow';
import { card, deck } from '../sync/testkit';

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

describe('onboarding gating', () => {
  it('shows only without the completion flag and without real decks (unless mid-onboarding)', () => {
    expect(shouldShowOnboarding({ completed: false, realDecks: false })).toBe(true);
    expect(shouldShowOnboarding({ completed: true, realDecks: false })).toBe(false);
    expect(shouldShowOnboarding({ completed: false, realDecks: true })).toBe(false);
    expect(shouldShowOnboarding({ completed: false, realDecks: true, progress: 'look' })).toBe(false);
    expect(shouldShowOnboarding({ completed: false, realDecks: true, progress: 'connect' })).toBe(true);
    expect(shouldShowOnboarding({ completed: false, realDecks: true, progress: 'start' })).toBe(true);
    expect(shouldShowOnboarding({ completed: false, realDecks: true, progress: 'power' })).toBe(true);
    expect(shouldShowOnboarding({ completed: false, realDecks: true, progress: 'learn' })).toBe(true);
    expect(shouldShowOnboarding({ completed: false, realDecks: true, progress: 'done' })).toBe(true);
    expect(shouldShowOnboarding({ completed: true, realDecks: true, progress: 'connect' })).toBe(false);
  });

  it('treats only look as an intro step', () => {
    expect(isIntroStep('look')).toBe(true);
    for (const step of ['account', 'connect', 'start', 'power', 'learn', 'done', undefined] as const) {
      expect(isIntroStep(step)).toBe(false);
    }
  });

  it('counts imported, synced or starter cards as real decks, never demo or empty data', () => {
    expect(hasRealDecks(null)).toBe(false);
    expect(hasRealDecks({ ...deck([]), subjects: [] })).toBe(false);
    expect(hasRealDecks(deck([card(1)]))).toBe(true);
  });

  it('persists completion and AI-connected state', () => {
    const s = memory();
    expect(isOnboardingComplete(s)).toBe(false);
    markOnboardingComplete(s);
    expect(isOnboardingComplete(s)).toBe(true);
    expect(isOnboardingComplete(null)).toBe(false);

    expect(isAiConnected(s)).toBe(false);
    markAiConnected(s);
    expect(s.getItem(AI_CONNECTED_KEY)).toBe('1');
    expect(isAiConnected(s)).toBe(true);
    expect(isAiConnected(null)).toBe(false);
  });

  it('detects when signing in is unavailable (offline or unconfigured)', () => {
    expect(canContinueOffline({ configured: true, online: true })).toBe(false);
    expect(canContinueOffline({ configured: true, online: false })).toBe(true);
    expect(canContinueOffline({ configured: false, online: true })).toBe(true);
  });

  it('skips to done when a signed-in account already has decks; otherwise routes to connect once sync settles', () => {
    expect(accountOutcome(null, false)).toBe('signin');
    expect(accountOutcome({ phase: 'signedOut', status: { kind: 'idle' } }, false)).toBe('signin');
    expect(accountOutcome({ phase: 'signedIn', status: { kind: 'syncing' } }, false)).toBe('checking');
    expect(accountOutcome({ phase: 'signedIn', status: { kind: 'synced', at: 1 } }, false)).toBe('connect');
    expect(accountOutcome({ phase: 'signedIn', status: { kind: 'error', message: 'net' } }, false)).toBe('connect');
    expect(accountOutcome({ phase: 'signedIn', status: { kind: 'offline' } }, false)).toBe('connect');
    expect(accountOutcome({ phase: 'signedIn', status: { kind: 'syncing' } }, true)).toBe('done');
  });
});

describe('resumable account gate', () => {
  const signedIn = { phase: 'signedIn' as const, authSettled: true, status: { kind: 'synced' as const, at: 1 } };

  it('advances signed-in users from look (while restoring) and account to connect, preserving later steps', () => {
    expect(onboardingGate({ step: 'look', account: signedIn, realDecks: false, completed: false }))
      .toEqual({ loading: false, step: 'connect', finish: false });
    expect(onboardingGate({ step: 'look', account: signedIn, realDecks: false, completed: false, restoring: true }))
      .toEqual({ loading: false, step: 'connect', finish: false });
    // Once the user has navigated back to look (restoring: false), stay on look.
    expect(onboardingGate({ step: 'look', account: signedIn, realDecks: false, completed: false, restoring: false }))
      .toEqual({ loading: false, step: 'look', finish: false });
    expect(onboardingGate({ step: 'account', account: signedIn, realDecks: false, completed: false }))
      .toEqual({ loading: false, step: 'connect', finish: false });
    for (const step of ['connect', 'start', 'power', 'learn', 'done'] as const) {
      expect(onboardingGate({ step, account: signedIn, realDecks: false, completed: false }).step).toBe(step);
    }
  });

  it('sends a new device with existing cloud decks to the OpenRouter step; finishes when already completed', () => {
    const newDevice = { loading: false, step: 'power', finish: false };
    expect(onboardingGate({ step: 'account', account: signedIn, realDecks: true, completed: false })).toEqual(newDevice);
    expect(onboardingGate({ step: 'look', account: signedIn, realDecks: true, completed: false })).toEqual(newDevice);
    expect(onboardingGate({ step: 'look', account: signedIn, realDecks: true, completed: false, restoring: false }).step).toBe('look');
    expect(onboardingGate({ step: 'learn', account: signedIn, realDecks: false, completed: true }).finish).toBe(true);
  });

  it('shows loading before auth settles, while phase is loading, and while the first cloud check is pending', () => {
    expect(onboardingGate({ step: 'look', account: { ...signedIn, authSettled: false }, realDecks: false, completed: false }).loading).toBe(true);
    expect(onboardingGate({ step: 'look', account: { phase: 'loading', authSettled: true, status: { kind: 'idle' } }, realDecks: false, completed: false }).loading).toBe(true);
    expect(onboardingGate({ step: 'look', account: { ...signedIn, status: { kind: 'syncing' } }, realDecks: false, completed: false }).loading).toBe(true);
    expect(onboardingGate({ step: 'account', account: { ...signedIn, status: { kind: 'syncing' } }, realDecks: false, completed: false }).loading).toBe(true);
  });

  it('moves look to account on auth timeout without rewinding later steps', () => {
    const timedOut = { phase: 'signedOut' as const, authSettled: true, authTimedOut: true, status: { kind: 'idle' as const } };
    expect(onboardingGate({ step: 'look', account: timedOut, realDecks: false, completed: false }))
      .toEqual({ loading: false, step: 'account', finish: false });
    expect(onboardingGate({ step: 'look', account: null, realDecks: false, completed: false }).step).toBe('look');
    for (const step of ['connect', 'start', 'power', 'learn', 'done'] as const) {
      expect(onboardingGate({ step, account: timedOut, realDecks: false, completed: false }))
        .toEqual({ loading: false, step, finish: false });
    }
  });

  it('round-trips every progress field and migrates legacy step/view values', () => {
    expect(defaultProgress()).toEqual({ step: 'look', view: 'choose', panel: 0, choices: null });
    const s = memory();
    for (const choices of [null, [], ['robotics', 'analysis-1']]) {
      const progress = { step: 'learn' as const, view: 'starter' as const, panel: 2, choices };
      persistProgress(progress, s);
      expect(restoreProgress(s)).toEqual(progress);
    }

    // Legacy 'welcome' migrates to 'look'
    s.setItem(PROGRESS_KEY, JSON.stringify({ step: 'welcome', view: 'choose', panel: 1, choices: null }));
    expect(restoreProgress(s)).toEqual({ step: 'look', view: 'choose', panel: 1, choices: null });

    // Legacy step 'start' with view 'choose', 'own', or invalid migrates to 'connect'
    for (const legacyView of ['choose', 'own', 'invalid']) {
      s.setItem(PROGRESS_KEY, JSON.stringify({ step: 'start', view: legacyView, panel: 0, choices: null }));
      expect(restoreProgress(s)).toEqual({ step: 'connect', view: 'choose', panel: 0, choices: null });
    }

    // Valid side-branch views on 'start' stay on 'start'
    for (const view of ['starter', 'anki', 'ai', 'ai-advanced'] as const) {
      s.setItem(PROGRESS_KEY, JSON.stringify({ step: 'start', view, panel: 0, choices: null }));
      expect(restoreProgress(s)).toEqual({ step: 'start', view, panel: 0, choices: null });
    }

    markOnboardingComplete(s);
    expect(restoreProgress(s).step).toBe('look');
  });

  it('recovers safely from corrupt/unavailable storage and validates individual fields', () => {
    const s = memory();
    s.setItem(PROGRESS_KEY, '{');
    expect(restoreProgress(s)).toEqual(defaultProgress());
    s.setItem(PROGRESS_KEY, JSON.stringify({ step: 'unknown', view: 'ai', panel: 0, choices: null }));
    expect(restoreProgress(s)).toEqual(defaultProgress());
    s.setItem(PROGRESS_KEY, JSON.stringify({ step: 'learn', view: 'bad', panel: 99, choices: [7] }));
    expect(restoreProgress(s)).toEqual({ step: 'learn', view: 'choose', panel: 2, choices: null });
    expect(restoreProgress(null)).toEqual(defaultProgress());
  });
});
