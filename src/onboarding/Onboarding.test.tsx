// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountController, AccountSnapshot } from '../sync/account';
import { card, deck } from '../sync/testkit';
import type { AppearanceSettings } from '../settings';
import { isOnboardingComplete, markOnboardingComplete } from './flow';
import { HowItWorksPage } from './HowItWorksPage';
import type { LookSettings } from './LookStep';
import { Onboarding, type OnboardingProps } from './Onboarding';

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
  const choose = (label: string) => {
    const b = Array.from(el.querySelectorAll<HTMLButtonElement>('.ob-look-grid [role="radio"]')).find(
      (x) => x.textContent === label,
    );
    if (!b) throw new Error(`no look ${label}`);
    act(() => b.click());
  };
  return { el, click, render, finished, patches, choose };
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
  } as unknown as AccountController,
  snapshot: s,
});

describe('onboarding screens', () => {
  it('walks all 3 animated explainer panels, supports back, then reaches Bring your lectures in', () => {
    const o = mount({ account: null });
    const active = () => o.el.querySelector('.xp-panel.is-active')?.textContent ?? '';

    expect(o.el.textContent).toContain('Pick a look');
    o.click(/^Continue$/);
    expect(active()).toContain('right before you’d forget');
    o.click(/^Next$/);
    expect(active()).toContain('Your rating sets the next gap');
    expect(active()).toContain('you’ll see it again in 7 weeks'); // real ts-fsrs number for Good

    // Back returns to step 1
    act(() => (o.el.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
    expect(active()).toContain('right before you’d forget');

    o.click(/^Next$/);
    o.click(/^Next$/);
    expect(active()).toContain('Your courses, lecture by lecture');

    o.click(/^Continue$/);
    expect(o.el.textContent).toContain('Bring your lectures in');
    expect(o.el.textContent).toContain('Make cards from my slides with AI');
    expect(o.el.textContent).toContain('I have an Anki deck');
    expect(o.el.textContent).toContain('AI & Robotics starter set');
  });

  it('Skip jumps straight from explainer to Bring your lectures in', () => {
    const o = mount({ account: null });
    o.click(/^Skip$/);
    expect(o.el.textContent).toContain('Bring your lectures in');
  });

  it('offers optional sign-in with Not now when Firebase is configured and online, and skips sign-in when offline/unconfigured', () => {
    const o = mount({ account: account(snap()), online: true });
    o.click(/^Skip$/);
    o.click(/Skip for now/);
    expect(o.el.textContent).toContain('Keep your cards on every device');
    expect(o.el.textContent).toContain('Sign in with Google');
    expect(o.el.textContent).toContain('Not now');
    o.click(/Not now/);
    expect(o.el.textContent).toContain('You’re set');
    o.click(/Start studying/);
    expect(o.finished).toEqual(['done']);

    // Unconfigured / offline skips step 5 straight to Ready
    localStorage.removeItem('flipwise.onboarding-progress.v1');
    const offline = mount({ account: account(snap()), online: false });
    offline.click(/^Skip$/);
    offline.click(/Skip for now/);
    expect(offline.el.textContent).toContain('You’re set');
  });

  it('opens embedded AI import and Anki import from step 4', () => {
    const o = mount({ account: null });
    o.click(/^Skip$/);
    o.click(/Make cards from my slides with AI/);
    expect(o.el.textContent).toContain('mock ai import done');

    act(() => (o.el.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
    o.click(/I have an Anki deck/);
    expect(o.el.textContent).toContain('mock import done');
    o.click(/mock import done/);
    expect(o.el.textContent).toContain('You’re set');
  });

  it('a signed-in account whose cloud already has decks skips straight to done', () => {
    const o = mount({ account: account(snap({ phase: 'loading', authSettled: false })), online: true });
    expect(o.el.textContent).toContain('Restoring your account');
    expect(o.el.textContent).not.toContain('right before you’d forget');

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
    expect(o.finished).toEqual(['done']);
  });

  it('moves from learn to account on auth timeout and exposes error + Not now', () => {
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
    expect(o.el.textContent).toContain('You’re set');
  });

  it('replaying intro via HowItWorksPage does not reset onboarded flag', () => {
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

    const clickBtn = (re: RegExp) => {
      const b = Array.from(el.querySelectorAll('button')).find((x) => re.test(x.textContent ?? ''));
      if (!b) throw new Error(`no button ${re}`);
      act(() => b.click());
    };
    clickBtn(/^Next$/);
    clickBtn(/^Next$/);
    clickBtn(/^Next$/);
    clickBtn(/^Done$/);

    expect(doneCount).toBe(1);
    expect(isOnboardingComplete()).toBe(true);
  });

  it('mounts one persistent full-screen gradient stage with zero .hero-surface cards across all steps and views', () => {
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

    // Pick a look -> learn panels 0 -> 1 -> 2
    checkStage('show', firstAmbient!);
    o.click(/^Continue$/);
    checkStage('show', firstAmbient!);
    o.click(/^Next$/);
    checkStage('show', firstAmbient!);
    o.click(/^Next$/);
    checkStage('show', firstAmbient!);

    // Start (choose) -> AI (work) -> Back -> Anki (work) -> Back -> Account (show) -> Done (show)
    o.click(/^Continue$/);
    checkStage('show', firstAmbient!);
    o.click(/Make cards from my slides with AI/);
    checkStage('work', firstAmbient!);
    act(() => (o.el.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
    checkStage('show', firstAmbient!);
    o.click(/I have an Anki deck/);
    checkStage('work', firstAmbient!);
    act(() => (o.el.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
    checkStage('show', firstAmbient!);
    o.click(/Skip for now/);
    checkStage('show', firstAmbient!);
    o.click(/Not now/);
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

  it('tracks direction-aware step choreography, shared progress pill, and motion=reduced/off modes', () => {
    document.documentElement.dataset.gradient = 'on';
    document.documentElement.dataset.motion = 'full';

    const o = mount({ account: null });
    const progress = () => o.el.querySelector('.ob-progress') as HTMLElement | null;
    const stepEl = () => o.el.querySelector('.ob-step') as HTMLElement | null;

    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('0');
    expect(o.el.querySelector('.ob-progress-pill')).not.toBeNull();
    expect(stepEl()?.classList.contains('ob-step-forward')).toBe(true);

    // Advance forward to start/choose
    o.click(/^Skip$/);
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('4');
    expect(stepEl()?.classList.contains('ob-step-forward')).toBe(true);
    expect(o.el.querySelector('.ob-ai-hero')).not.toBeNull();
    expect(o.el.querySelectorAll('.ob-progress-seg.is-done').length).toBe(4);

    // Navigate back -> direction flips to back
    act(() => (o.el.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
    expect(progress()?.style.getPropertyValue('--ob-idx')).toBe('3');
    expect(stepEl()?.classList.contains('ob-step-back')).toBe(true);

    // Motion = reduced and off render cleanly without throwing
    act(() => {
      document.documentElement.dataset.motion = 'reduced';
    });
    const r = mount({ account: null }); // resumes the saved step above (an explainer panel)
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
    expect(o.el.textContent).toContain('right before you’d forget');
    // Back from the first explainer panel returns to the picker with the choice kept.
    act(() => (o.el.querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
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
    expect((el.querySelector('.ob-progress') as HTMLElement).getAttribute('aria-valuemax')).toBe('4');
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
