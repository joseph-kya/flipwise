// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountController, AccountSnapshot } from '../sync/account';
import { card, deck } from '../sync/testkit';
import type { AppearanceSettings } from '../settings';
import { MCP_URL, ONBOARD_PHRASE } from './aiClients';
import { isAiConnected, isOnboardingComplete, markOnboardingComplete } from './flow';
import { HowItWorksPage } from './HowItWorksPage';
import type { LookSettings } from './LookStep';
import { Onboarding, type OnboardingProps } from './Onboarding';

vi.mock('../ai/connect', () => ({
  beginOpenRouter: vi.fn(async () => 'https://openrouter.ai/auth'),
  finishOpenRouter: vi.fn(async () => false),
  hasPendingOpenRouter: vi.fn(() => false),
}));

vi.mock('../ai/storage', () => ({
  getAiSettings: vi.fn(async () => ({ enabled: false })),
  getKey: vi.fn(async () => null),
  writeLocal: vi.fn(async () => undefined),
}));

/**
 * Stands in for the app: holds the look settings, mirrors a change onto <html> the way
 * applyAppearance does (so the stage reacts live), and records every patch.
 */
function useLook(patches: Partial<AppearanceSettings>[], initial: LookSettings = { gradientSurfaces: true, gradientPalette: 'ocean' }) {
  const [look, setLook] = useState<LookSettings>(initial);
  const onAppearance = (patch: Partial<AppearanceSettings>) => {
    patches.push(patch);
    const next = { ...look, ...patch };
    document.documentElement.dataset.gradient = next.gradientSurfaces ? 'on' : 'off';
    document.documentElement.dataset.gradientPalette = next.gradientPalette;
    setLook(next);
  };
  return { look, onAppearance };
}

function OnboardingHarness({ patches, ...props }: Omit<OnboardingProps, 'appearance' | 'onAppearance'> & { patches: Partial<AppearanceSettings>[] }) {
  const { look, onAppearance } = useLook(patches);
  return <Onboarding {...props} appearance={look} onAppearance={onAppearance} />;
}

function ReplayHarness({ patches, onDone }: { patches: Partial<AppearanceSettings>[]; onDone: () => void }) {
  const { look, onAppearance } = useLook(patches);
  return <HowItWorksPage appearance={look} onAppearance={onAppearance} onDone={onDone} />;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.scrollTo = () => undefined;

const snap = (over: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
  phase: 'signedOut',
  authSettled: true,
  authTimedOut: false,
  failures: 0,
  user: null,
  status: { kind: 'idle' },
  pending: 0,
  error: '',
  confirmSignOut: null,
  ...over,
});

const roots: ReturnType<typeof createRoot>[] = [];
function mount(props: Partial<OnboardingProps>) {
  const patches: Partial<AppearanceSettings>[] = [];
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  const finished: string[] = [];
  const render = (p: Partial<OnboardingProps>) =>
    act(() =>
      root.render(
        <OnboardingHarness
          patches={patches}
          account={null}
          online
          imported={null}
          onAddStarter={async () => undefined}
          renderImport={(onDone) => (
            <button type="button" onClick={onDone}>
              mock import done
            </button>
          )}
          renderAiImport={(onDone) => (
            <button type="button" onClick={onDone}>
              mock ai import done
            </button>
          )}
          renderAiGuide={() => <p>ai guide</p>}
          onFinish={() => finished.push('done')}
          {...props}
          {...p}
        />,
      ),
    );
  render({});
  const click = (name: RegExp) => {
    const b = Array.from(el.querySelectorAll('button')).find((x) => name.test(x.textContent ?? ''));
    if (!b) throw new Error(`no button ${name}`);
    act(() => b.click());
  };
  const back = () => {
    const b = el.querySelector('button[aria-label="Back"]') as HTMLButtonElement | null;
    if (!b) throw new Error('no Back button');
    act(() => b.click());
  };
  const choose = (label: string) => {
    const b = Array.from(el.querySelectorAll<HTMLButtonElement>('.ob-look-grid [role="radio"]')).find(
      (x) => x.textContent === label,
    );
    if (!b) throw new Error(`no look ${label}`);
    act(() => b.click());
  };
  return { el, click, back, render, finished, patches, choose };
}

beforeEach(() => {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => values.set(k, v),
      removeItem: (k: string) => values.delete(k),
    },
  });
});
afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = '';
  delete document.documentElement.dataset.gradient;
  delete document.documentElement.dataset.gradientMotion;
  delete document.documentElement.dataset.motion;
  delete document.documentElement.dataset.gradientPalette;
});

const account = (s: AccountSnapshot) => ({
  controller: {
    signIn: async () => undefined,
    preload: async () => null,
    syncNow: async () => undefined,
  } as unknown as AccountController,
  snapshot: s,
});

describe('onboarding screens', () => {
  it('walks look -> account -> connect -> power -> learn (3 panels + back) -> done -> onFinish', async () => {
    const o = mount({ account: account(snap()), online: true });
    const active = () => o.el.querySelector('.xp-panel.is-active')?.textContent ?? '';

    expect(o.el.textContent).toContain('Pick a look');
    o.click(/^Continue$/);

    expect(o.el.textContent).toContain('Sign in to start');
    expect(o.el.textContent).toContain('Sign in with Google');
    expect(o.el.textContent).toContain('Not now');
    o.click(/^Not now$/);

    expect(o.el.textContent).toContain('Let your AI set you up');
    expect(o.el.textContent).toContain('Other ways to add cards');
    expect(o.el.textContent).toContain('Copy a prompt instead');
    expect(o.el.textContent).toContain('I have an Anki deck (.apkg)');
    expect(o.el.textContent).toContain('AI & Robotics starter set');

    await act(async () => {
      o.click(/Skip for now/);
    });
    expect(o.el.textContent).toContain('Turn on AI in Flipwise');
    expect(o.el.textContent).toContain('Connect OpenRouter (free)');

    o.click(/^Continue$/);
    expect(active()).toContain('right before you’d forget');
    o.click(/^Next$/);
    expect(active()).toContain('Your rating sets the next gap');
    expect(active()).toContain('you’ll see it again in 7 weeks'); // real ts-fsrs number for Good

    // Back returns to explainer panel 1
    o.back();
    expect(active()).toContain('right before you’d forget');

    o.click(/^Next$/);
    o.click(/^Next$/);
    expect(active()).toContain('Your courses, lecture by lecture');

    o.click(/^Continue$/);
    expect(o.el.textContent).toContain('You’re set');
    o.click(/Start studying/);
    expect(o.finished).toEqual(['done']);
  });

  it('offers Continue offline when offline or unconfigured and advances to connect', () => {
    const offline = mount({ account: account(snap()), online: false });
    offline.click(/^Continue$/);
    expect(offline.el.textContent).toContain('Sign in to start');
    expect(offline.el.textContent).toContain('You’re offline');
    expect(offline.el.textContent).toContain('Continue offline');
    const googleBtn = Array.from(offline.el.querySelectorAll('button')).find((b) =>
      /Sign in with Google/.test(b.textContent ?? ''),
    );
    expect(googleBtn?.disabled).toBe(true);
    offline.click(/^Continue offline$/);
    expect(offline.el.textContent).toContain('Let your AI set you up');

    localStorage.removeItem('flipwise.onboarding-progress.v1');
    const unconfigured = mount({ account: null, online: true });
    unconfigured.click(/^Continue$/);
    expect(unconfigured.el.textContent).toContain('Sign-in isn’t set up');
    unconfigured.click(/^Continue offline$/);
    expect(unconfigured.el.textContent).toContain('Let your AI set you up');
  });

  it('connect shows Other ways to add cards: Copy a prompt instead -> AI import, and Anki import -> power', async () => {
    const o = mount({ account: null });
    o.click(/^Continue$/);
    o.click(/^Continue offline$/);
    expect(o.el.textContent).toContain('Other ways to add cards');

    o.click(/Copy a prompt instead/);
    expect(o.el.textContent).toContain('Copy a prompt into your AI');
    expect(o.el.textContent).toContain('mock ai import done');

    o.back();
    expect(o.el.textContent).toContain('Let your AI set you up');

    o.click(/I have an Anki deck/);
    expect(o.el.textContent).toContain('Bring your Anki decks');
    expect(o.el.textContent).toContain('mock import done');

    await act(async () => {
      o.click(/mock import done/);
    });
    expect(o.el.textContent).toContain('Turn on AI in Flipwise');
  });

  it('signed-in connect shows the MCP link copy field, ChatGPT/Claude picker, and live card arrivals', () => {
    const signedInSnap = snap({
      phase: 'signedIn',
      authSettled: true,
      user: { uid: 'u', name: 'J', email: '', photoURL: null },
      status: { kind: 'synced', at: 1 },
    });
    const o = mount({ account: account(signedInSnap), online: true, imported: null });

    // Signed-in user with no decks restores straight to connect
    expect(o.el.textContent).toContain('Let your AI set you up');

    // ChatGPT / Claude picker
    const picker = o.el.querySelector('[role="radiogroup"][aria-label="Your AI"]');
    expect(picker).not.toBeNull();
    const radios = Array.from(picker!.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios.map((r) => r.textContent)).toEqual(['ChatGPT', 'Claude']);
    expect(radios[0].getAttribute('aria-checked')).toBe('true');

    // MCP link and onboarding phrase copy fields
    const linkInput = o.el.querySelector<HTMLInputElement>('input[aria-label="Flipwise link"]');
    expect(linkInput?.value).toBe(MCP_URL);
    const phraseInput = o.el.querySelector<HTMLInputElement>('input[aria-label="Onboarding message"]');
    expect(phraseInput?.value).toBe(ONBOARD_PHRASE);
    expect(o.el.textContent).toContain('Waiting for your AI');
    expect(o.el.textContent).toContain('Skip for now');

    // Switch AI client in picker
    act(() => radios[1].click());
    expect(radios[1].getAttribute('aria-checked')).toBe('true');
    expect(o.el.textContent).toContain('Open Claude');
    expect(o.el.textContent).toContain('Add a plugin and paste the link');

    // Live cards arriving through the AI connection update the status, flip action to Continue, and mark connected
    expect(isAiConnected()).toBe(false);
    o.render({ account: account(signedInSnap), imported: deck([card(1), card(2)]) });
    expect(o.el.textContent).toContain('2 cards in 1 course');
    expect(o.el.textContent).toContain('Continue');
    expect(isAiConnected()).toBe(true);

    // Back from connect while signed in goes to Pick a look (and stays there), Continue returns straight to connect
    o.back();
    expect(o.el.textContent).toContain('Pick a look');
    o.click(/^Continue$/);
    expect(o.el.textContent).toContain('Let your AI set you up');
  });

  it('Skip on power and learn jumps ahead to the next stage', async () => {
    const o = mount({ account: null });
    o.click(/^Continue$/);
    o.click(/^Continue offline$/);
    await act(async () => {
      o.click(/Skip for now/);
    });
    expect(o.el.textContent).toContain('Turn on AI in Flipwise');
    o.click(/^Skip$/);
    expect(o.el.querySelector('.xp-panel.is-active')?.textContent).toContain('right before you’d forget');
    o.click(/^Skip$/);
    expect(o.el.textContent).toContain('You’re set');
  });

  it('a new device whose account already has decks skips to OpenRouter, then done', () => {
    const o = mount({ account: account(snap({ phase: 'loading', authSettled: false })), online: true });
    expect(o.el.textContent).toContain('Restoring your account');
    expect(o.el.textContent).not.toContain('Pick a look');

    o.render({
      account: account(
        snap({
          phase: 'signedIn',
          authSettled: true,
          user: { uid: 'u', name: 'J', email: '', photoURL: null },
          status: { kind: 'syncing' },
        }),
      ),
    });
    expect(o.el.textContent).toContain('Checking your decks');

    o.render({
      imported: deck([card(1), card(2)]),
      account: account(
        snap({
          phase: 'signedIn',
          authSettled: true,
          user: { uid: 'u', name: 'J', email: '', photoURL: null },
          status: { kind: 'synced', at: 1 },
        }),
      ),
    });
    expect(o.finished).toEqual([]);
    expect(o.el.textContent).toContain('Welcome back');
    expect(o.el.textContent).toContain('connect per device');
    const cont = Array.from(o.el.querySelectorAll('button')).find((b) => b.textContent === 'Continue')!;
    act(() => cont.click());
    expect(o.el.textContent).toContain('You’re set');
  });

  it('moves from look to account on auth timeout and exposes error + Not now', () => {
    const o = mount({ account: account(snap({ phase: 'loading', authSettled: false })), online: true });
    expect(o.el.textContent).toContain('Restoring your account');
    o.render({
      account: account(
        snap({
          phase: 'signedOut',
          authSettled: true,
          authTimedOut: true,
          error: 'Sign-in is taking longer than expected. Try again, or continue without an account.',
        }),
      ),
    });
    expect(o.el.textContent).toContain('Sign-in is taking longer than expected');
    expect(o.el.textContent).toContain('Not now');
    o.click(/Not now/);
    expect(o.el.textContent).toContain('Let your AI set you up');
  });

  it('replaying intro via HowItWorksPage does not reset onboarded flag', async () => {
    markOnboardingComplete();
    expect(isOnboardingComplete()).toBe(true);

    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    roots.push(root);
    let doneCount = 0;
    const patches: Partial<AppearanceSettings>[] = [];
    act(() => root.render(<ReplayHarness patches={patches} onDone={() => doneCount++} />));
    expect(el.textContent).toContain('Pick a look');
    act(() =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
        .find((b) => b.textContent === 'Rose')!
        .click(),
    );
    expect(patches).toEqual([{ gradientPalette: 'rose' }]);

    const clickBtn = async (re: RegExp) => {
      const b = Array.from(el.querySelectorAll('button')).find((x) => re.test(x.textContent ?? ''));
      if (!b) throw new Error(`no button ${re}`);
      await act(async () => b.click());
    };
    // look -> connect -> power -> learn (3 panels) -> Done
    await clickBtn(/^Next$/);
    await clickBtn(/^Next$/);
    await clickBtn(/^Next$/);
    await clickBtn(/^Next$/);
    await clickBtn(/^Next$/);
    await clickBtn(/^Done$/);

    expect(doneCount).toBe(1);
    expect(isOnboardingComplete()).toBe(true);
  });

  it('mounts one persistent full-screen gradient stage with zero .hero-surface cards across all steps and views', async () => {
    document.documentElement.dataset.gradient = 'on';
    document.documentElement.dataset.gradientMotion = 'animated';

    const o = mount({ account: account(snap()), online: true });
    const checkStage = (expectedMode: 'show' | 'work', initialAmbient: Element) => {
      const ambients = o.el.querySelectorAll('.onboarding .ambient');
      expect(ambients.length).toBe(1);
      expect(ambients[0]).toBe(initialAmbient);
      expect(o.el.querySelectorAll('.onboarding .hero-surface').length).toBe(0);
      expect(o.el.querySelector('.onboarding')?.getAttribute('data-stage')).toBe(expectedMode);
    };

    const firstAmbient = o.el.querySelector('.onboarding .ambient');
    expect(firstAmbient).not.toBeNull();
    expect(o.el.querySelector('.ob-stage')).not.toBeNull();
    expect(o.el.querySelector('.ob-scrim')).not.toBeNull();

    // look (show) -> account (show) -> connect (work) -> start/ai (work) -> connect -> start/anki (work) -> connect -> power (show) -> learn (show) -> done (show)
    checkStage('show', firstAmbient!);
    o.click(/^Continue$/);
    checkStage('show', firstAmbient!);
    o.click(/^Not now$/);
    checkStage('work', firstAmbient!);
    o.click(/Copy a prompt instead/);
    checkStage('work', firstAmbient!);
    o.back();
    checkStage('work', firstAmbient!);
    o.click(/I have an Anki deck/);
    checkStage('work', firstAmbient!);
    o.back();
    checkStage('work', firstAmbient!);
    await act(async () => {
      o.click(/Skip for now/);
    });
    checkStage('show', firstAmbient!);
    o.click(/^Continue$/);
    checkStage('show', firstAmbient!);
    o.click(/^Skip$/);
    checkStage('show', firstAmbient!);
  });

  it('omits .ob-stage and .ob-scrim when gradients are off, and uses the same stage on Replay intro', () => {
    document.documentElement.dataset.gradient = 'off';
    const o = mount({ account: null });
    expect(o.el.querySelector('.ob-stage')).toBeNull();
    expect(o.el.querySelector('.ob-scrim')).toBeNull();
    expect(o.el.querySelectorAll('.onboarding .ambient').length).toBe(0);
    expect(o.el.querySelectorAll('.onboarding .hero-surface').length).toBe(0);
    act(() => roots.splice(0).forEach((r) => r.unmount()));

    // Replay intro (#/intro) mounts the same full-screen stage when gradients are on
    document.documentElement.dataset.gradient = 'on';
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    roots.push(root);
    act(() => root.render(<ReplayHarness patches={[]} onDone={() => undefined} />));
    expect(el.querySelectorAll('.onboarding.ob-replay .ambient').length).toBe(1);
    expect(el.querySelectorAll('.onboarding .hero-surface').length).toBe(0);
    expect(el.querySelector('.ob-stage')).not.toBeNull();
  });

  it('asks how to study after Pick a look, then continues to sign-in; Back returns to the look', () => {
    const chosen: string[] = [];
    const o = mount({
      account: null,
      renderMode: (onDone) => (
        <button type="button" onClick={() => { chosen.push('game'); onDone(); }}>
          mock game mode
        </button>
      ),
    });
    expect(o.el.textContent).toContain('Pick a look');
    o.click(/^Continue$/);
    expect(o.el.textContent).toContain('mock game mode');
    expect((o.el.querySelector('.ob-progress') as HTMLElement).style.getPropertyValue('--ob-idx')).toBe('1');
    o.back();
    expect(o.el.textContent).toContain('Pick a look');
    o.click(/^Continue$/);
    o.click(/mock game mode/);
    expect(chosen).toEqual(['game']);
    expect(o.el.textContent).toContain('Sign in to start');
  });

  it('tracks direction-aware step choreography, shared progress pill, and motion=reduced/off modes', async () => {
    document.documentElement.dataset.gradient = 'on';
    document.documentElement.dataset.motion = 'full';

    const o = mount({ account: null });
    const progress = () => o.el.querySelector('.ob-progress') as HTMLElement | null;
    const stepEl = () => o.el.querySelector('.ob-step') as HTMLElement | null;

    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('0');
    expect(o.el.querySelector('.ob-progress-pill')).not.toBeNull();
    expect(stepEl()?.classList.contains('ob-step-forward')).toBe(true);

    // Advance forward: look -> account -> connect -> power -> learn
    o.click(/^Continue$/);
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('2');
    o.click(/^Continue offline$/);
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('3');
    expect(o.el.querySelectorAll('.ob-progress-seg.is-done').length).toBe(3);
    await act(async () => {
      o.click(/Skip for now/);
    });
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('4');
    o.click(/^Continue$/);
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('5');
    expect(stepEl()?.classList.contains('ob-step-forward')).toBe(true);
    expect(o.el.querySelectorAll('.ob-progress-seg.is-done').length).toBe(5);

    // Navigate back -> direction flips to back
    await act(async () => {
      o.back();
    });
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('4');
    expect(stepEl()?.classList.contains('ob-step-back')).toBe(true);

    // Move back into learn so persisted progress is on the explainer, then verify motion=reduced/off
    o.click(/^Continue$/);
    act(() => {
      document.documentElement.dataset.motion = 'reduced';
    });
    const r = mount({ account: null });
    expect(r.el.querySelector('.xp')?.getAttribute('data-motion-mode')).toBe('reduced');

    act(() => {
      document.documentElement.dataset.motion = 'off';
    });
    const off = mount({ account: null });
    expect(off.el.querySelector('.xp')?.getAttribute('data-motion-mode')).toBe('off');
  });
});

describe('Pick a look (step 1)', () => {
  const checked = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.ob-look-grid [aria-checked="true"]')).map((b) => b.textContent);

  it('is the very first step, offers every palette plus Plain, and starts on the current setting', () => {
    const o = mount({ account: null });
    expect(o.el.querySelector('h1')?.textContent).toBe('Pick a look');
    const labels = Array.from(o.el.querySelectorAll('.ob-look-grid [role="radio"]')).map((b) => b.textContent);
    expect(labels).toEqual(['Ocean', 'Dusk', 'Ember', 'Moss', 'Twilight', 'Glacier', 'Rose', 'Gold', 'Ink', 'Plain']);
    expect(checked(o.el)).toEqual(['Ocean']);
    expect((o.el.querySelector('.ob-progress') as HTMLElement).style.getPropertyValue('--ob-idx')).toBe('0');
    expect(o.el.querySelector('button[aria-label="Back"]')).toBeNull();
    // Each swatch button is a 44px+ target: the class carries min sizes in CSS; here, one tab stop.
    expect(o.el.querySelectorAll('.ob-look-grid [tabindex="0"]').length).toBe(1);
  });

  it('saves the palette on tap, exactly like Settings › Appearance › Palette', () => {
    const o = mount({ account: null });
    o.choose('Moss');
    expect(o.patches).toEqual([{ gradientPalette: 'moss' }]);
    expect(checked(o.el)).toEqual(['Moss']);
    expect(document.documentElement.dataset.gradientPalette).toBe('moss');
    o.choose('Moss'); // already chosen: no extra write
    expect(o.patches).toHaveLength(1);
    o.click(/^Continue$/);
    expect(o.el.textContent).toContain('Sign in to start');
    // Back from account returns to the picker with the choice kept.
    o.back();
    expect(checked(o.el)).toEqual(['Moss']);
  });

  it('Plain turns gradients off (plain stage, no swirl); a palette turns them back on', () => {
    document.documentElement.dataset.gradient = 'on';
    const o = mount({ account: null });
    expect(o.el.querySelector('.ob-stage .ambient')).not.toBeNull();

    o.choose('Plain');
    expect(o.patches.at(-1)).toEqual({ gradientSurfaces: false });
    expect(document.documentElement.dataset.gradient).toBe('off');
    expect(o.el.querySelector('.ob-stage')).toBeNull();
    expect(o.el.querySelector('.ob-scrim')).toBeNull();
    expect(checked(o.el)).toEqual(['Plain']);

    o.choose('Ember');
    expect(o.patches.at(-1)).toEqual({ gradientSurfaces: true, gradientMotion: 'animated', gradientPalette: 'ember' });
    expect(document.documentElement.dataset.gradient).toBe('on');
    expect(o.el.querySelector('.ob-stage .ambient')).not.toBeNull();
  });

  it('switches the stage live without remounting it (the swirl surface stays put)', () => {
    document.documentElement.dataset.gradient = 'on';
    document.documentElement.dataset.gradientPalette = 'ocean';
    const o = mount({ account: null });
    const stage = o.el.querySelector('.ob-stage .ambient');
    for (const label of ['Twilight', 'Glacier', 'Gold', 'Ink']) {
      o.choose(label);
      expect(o.el.querySelector('.ob-stage .ambient')).toBe(stage);
    }
    expect(document.documentElement.dataset.gradientPalette).toBe('ink');
  });

  it('arrow keys move through the choices and select as they go', () => {
    const o = mount({ account: null });
    const first = o.el.querySelector<HTMLButtonElement>('.ob-look-grid [aria-checked="true"]')!;
    act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(checked(o.el)).toEqual(['Dusk']);
    expect(document.activeElement?.textContent).toBe('Dusk');
    const dusk = document.activeElement as HTMLButtonElement;
    act(() => dusk.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    act(() => (document.activeElement as HTMLButtonElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(checked(o.el)).toEqual(['Plain']); // wraps
  });

  it('Replay intro opens on the picker and changes only the look, never onboarded or sign-in', () => {
    markOnboardingComplete();
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    roots.push(root);
    const patches: Partial<AppearanceSettings>[] = [];
    act(() => root.render(<ReplayHarness patches={patches} onDone={() => undefined} />));
    expect(el.querySelector('h1')?.textContent).toBe('Pick a look');
    expect((el.querySelector('.ob-progress') as HTMLElement).getAttribute('aria-valuemax')).toBe('6');
    act(() =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
        .find((b) => b.textContent === 'Plain')!
        .click(),
    );
    expect(patches).toEqual([{ gradientSurfaces: false }]);
    expect(isOnboardingComplete()).toBe(true);
    expect(localStorage.getItem('flipwise.onboarding-progress.v1')).toBeNull();
  });
});
