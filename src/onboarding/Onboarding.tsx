import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ImportedData } from '../anki/types';
import type { AppearanceSettings } from '../settings';
import { plural } from '../plural';
import { InstallButton } from '../pwa/InstallApp';
import type { AccountController, AccountSnapshot } from '../sync/account';
import {
  Button,
  CheckIcon,
  ChevronLeft,
  ChevronRight,
  Group,
  IconButton,
  Row,
  SectionFooter,
  SectionHeader,
  SubjectTile,
  Switch,
} from '../ui';
import { ConnectStep, libraryStats } from './ConnectStep';
import { EXPLAINER_PANELS, Explainer } from './Explainer';
import {
  canContinueOffline,
  hasRealDecks,
  markAiConnected,
  onboardingGate,
  persistProgress,
  restoreProgress,
  type OnboardingStep,
  type StartView,
} from './flow';
import { LookStep, type LookSettings } from './LookStep';
import { OnboardingProgress, OnboardingStage } from './OnboardingStage';
import { PowerStep } from './PowerStep';
import { loadStarterPack, type StarterPack } from './starterPack';

export interface OnboardingProps {
  account: { controller: AccountController; snapshot: AccountSnapshot } | null;
  online: boolean;
  imported: ImportedData | null;
  onAddStarter: (pack: StarterPack, subjectIds: string[]) => Promise<void>;
  renderImport: (onDone: () => void) => ReactNode;
  renderAiImport?: (onDone: () => void, onAdvanced: () => void) => ReactNode;
  renderAiGuide: (onImport: () => void) => ReactNode;
  onFinish: () => void;
  /** Focus vs Game mode picker (lazy); calls onDone once a choice is applied. */
  renderMode?: (onDone: () => void) => ReactNode;
  /** Step 1 reads and writes the same gradient settings as Settings › Appearance. */
  appearance: LookSettings;
  onAppearance: (patch: Partial<AppearanceSettings>) => void;
}

const TOTAL_SEGMENTS = 9; // look, mode, account, connect, power, 3 explainer panels, ready

function useOnline() {
  const [online, setOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine !== false,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}
export { useOnline };

export function Onboarding({
  account,
  online,
  imported,
  onAddStarter,
  renderImport,
  renderAiImport,
  renderAiGuide,
  onFinish,
  appearance,
  onAppearance,
  renderMode,
}: OnboardingProps) {
  const [saved] = useState(restoreProgress);
  const [step, setStep] = useState<OnboardingStep>(saved.step);
  const [view, setView] = useState<StartView>(saved.view);
  const [panel, setPanel] = useState(saved.panel);
  const [choices, setChoices] = useState<string[] | null>(saved.choices);
  const [dir, setDir] = useState<'forward' | 'back'>('forward');
  /** True until the user first navigates: a restored signed-in session may skip Pick a look. */
  const [restoring, setRestoring] = useState(true);

  useEffect(() => {
    persistProgress({ step, view, panel, choices });
  }, [step, view, panel, choices]);

  useEffect(() => {
    if (step === 'account' || step === 'connect' || step === 'start') {
      void account?.controller.preload();
    }
  }, [step, account?.controller]);

  const realDecks = hasRealDecks(imported);
  const headingRef = useRef<HTMLDivElement>(null);

  // Cards that arrive while the connect step is open came through the AI connection.
  const arrivedOnConnect = useRef(false);
  const cardCount = useMemo(() => libraryStats(imported).cards, [imported]);
  const cardsAtConnect = useRef<number | null>(null);
  useEffect(() => {
    if (step !== 'connect') return;
    if (cardsAtConnect.current === null) cardsAtConnect.current = cardCount;
    else if (cardCount > cardsAtConnect.current && !arrivedOnConnect.current) {
      arrivedOnConnect.current = true;
      markAiConnected();
    }
  }, [step, cardCount]);

  const go = (next: OnboardingStep, d: 'forward' | 'back' = 'forward') => {
    setRestoring(false);
    setDir(d);
    setStep(next);
    if (next === 'learn') setPanel(d === 'forward' ? 0 : EXPLAINER_PANELS - 1);
  };
  const toOther = (v: StartView) => {
    setRestoring(false);
    setDir('forward');
    setView(v);
    setStep('start');
  };

  const configured = !!account;
  const signedIn = account?.snapshot.phase === 'signedIn';
  const canSignIn = configured && online;

  const gate = onboardingGate({
    step,
    account: account?.snapshot ?? null,
    realDecks,
    completed: false,
    restoring,
  });

  /** Signed in on a new device whose account already had decks: power, then done. */
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (gate.finish) onFinish();
    else if (!gate.loading && gate.step !== step) {
      if (gate.step === 'power') setReturning(true);
      setDir('forward');
      setStep(gate.step);
    }
  }, [gate.finish, gate.loading, gate.step, step, onFinish]);

  // Move focus to the new step for keyboard and screen-reader users.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step, view]);

  const segIndex =
    step === 'look'
      ? 0
      : step === 'mode'
        ? 1
        : step === 'account'
          ? 2
          : step === 'connect' || step === 'start'
            ? 3
            : step === 'power'
              ? 4
              : step === 'learn'
                ? 5 + panel
                : 8;

  const canGoBack = !gate.loading && !gate.finish && step !== 'done' && step !== 'look';

  const back = () => {
    if (step === 'start') {
      if (view === 'ai-advanced') {
        setDir('back');
        return setView('ai');
      }
      return go('connect', 'back');
    }
    if (step === 'learn' && panel > 0) {
      setDir('back');
      return setPanel(panel - 1);
    }
    if (step === 'learn') return go('power', 'back');
    if (step === 'power') return go(returning ? 'look' : 'connect', 'back');
    if (step === 'connect') return go(signedIn ? (renderMode ? 'mode' : 'look') : 'account', 'back');
    if (step === 'account') return go(renderMode ? 'mode' : 'look', 'back');
    if (step === 'mode') return go('look', 'back');
  };

  const courseNames = useMemo(
    () => (imported?.subjects.map((s) => s.name) ?? []).slice(0, 3),
    [imported],
  );

  const stageMode: 'show' | 'work' = step === 'start' || step === 'connect' ? 'work' : 'show';

  const key = step === 'learn' ? 'learn' : `${step}/${view}`;
  let body: ReactNode;
  let actions: ReactNode = null;

  const continueButton = (label = 'Continue', next: OnboardingStep = 'power') => (
    <Button variant="primary" size="full" onClick={() => go(next)}>
      {label}
    </Button>
  );

  if (gate.loading || gate.finish || gate.step !== step) {
    body = (
      <p className="ob-note on-stage" role="status">
        {signedIn ? 'Checking your decks…' : 'Restoring your account…'}
      </p>
    );
  } else if (step === 'look') {
    body = <LookStep settings={appearance} onChange={onAppearance} />;
    actions = continueButton('Continue', renderMode ? 'mode' : signedIn ? 'connect' : 'account');
  } else if (step === 'mode' && renderMode) {
    body = renderMode(() => go(signedIn ? 'connect' : 'account'));
  } else if (step === 'account') {
    const snap = account?.snapshot;
    const offlineOk = canContinueOffline({ configured, online });
    body = (
      <>
        <header className="ob-head on-stage">
          <h1 className="ob-title">Sign in to start</h1>
          <p className="ob-lead">
            One Google sign-in keeps your cards on every device, and lets your AI set up your courses for you in the next step.
          </p>
          {!configured ? (
            <p className="ob-note">Sign-in isn’t set up on this copy of Flipwise. Everything stays on this device.</p>
          ) : !online ? (
            <p className="ob-note" role="status">
              You’re offline. Sign in later from Settings.
            </p>
          ) : null}
          {snap?.error && (
            <p className="ob-note ob-note-error" role="alert">
              {snap.error}
            </p>
          )}
        </header>
        <div className="ob-card ob-signin-visual" style={{ '--i': 0 } as CSSProperties} aria-hidden="true">
          <span className="ob-sync-device ob-sync-phone" />
          <span className="ob-sync-link" />
          <span className="ob-sync-hub">
            <span className="ob-sync-g">G</span>
          </span>
          <span className="ob-sync-link ob-sync-link-2" />
          <span className="ob-sync-device ob-sync-ai">AI</span>
        </div>
      </>
    );
    actions = (
      <>
        {configured && (
          <Button
            variant="primary"
            size="full"
            disabled={!online || snap?.phase === 'loading' || snap?.phase === 'signingIn'}
            onClick={() => void account!.controller.signIn()}
          >
            {snap?.phase === 'signingIn' ? 'Signing in…' : snap?.error ? 'Try again' : 'Sign in with Google'}
          </Button>
        )}
        <Button variant="plain" className="ob-link" onClick={() => go('connect')}>
          {offlineOk ? 'Continue offline' : 'Not now'}
        </Button>
      </>
    );
  } else if (step === 'connect') {
    body = (
      <ConnectStep
        signedIn={signedIn}
        canSignIn={canSignIn}
        signingIn={account?.snapshot.phase === 'signingIn'}
        onSignIn={() => void account?.controller.signIn()}
        imported={imported}
        onRefresh={signedIn ? () => void account?.controller.syncNow() : undefined}
        other={
          <>
            <SectionHeader title="Other ways to add cards" />
            <Group ariaLabel="Other ways to add cards" className="ob-choices">
              <Row
                title="Copy a prompt instead"
                subtitle="Paste it into any AI, then import the file it gives you"
                onClick={() => toOther('ai')}
                trailing={<ChevronRight size={15} className="row-chevron" />}
              />
              <Row
                title="I have an Anki deck (.apkg)"
                subtitle="Keeps your decks and progress"
                onClick={() => toOther('anki')}
                trailing={<ChevronRight size={15} className="row-chevron" />}
              />
              <Row
                title="AI & Robotics starter set"
                subtitle="For AAU AI & Robotics students"
                onClick={() => toOther('starter')}
                trailing={<ChevronRight size={15} className="row-chevron" />}
              />
            </Group>
          </>
        }
      />
    );
    actions = realDecks ? (
      continueButton()
    ) : (
      <Button variant="plain" className="ob-link" onClick={() => go('power')}>
        Skip for now
      </Button>
    );
  } else if (step === 'start') {
    const done = () => go('power');
    if (view === 'starter') {
      body = <StarterPicker choices={choices} onChoices={setChoices} onAdd={onAddStarter} onDone={done} />;
    } else if (view === 'anki') {
      body = (
        <>
          <header className="ob-head on-stage">
            <h1 className="ob-title">Bring your Anki decks</h1>
          </header>
          <Group ariaLabel="Export from Anki" className="ob-steps">
            <Row leading={<span className="ob-step-num">1</span>} title="In Anki, choose File › Export…" />
            <Row
              leading={<span className="ob-step-num">2</span>}
              title="Pick “Anki Deck Package (.apkg)”"
              subtitle="Tick “Include scheduling information” to keep your progress, and “Support older Anki versions”."
            />
            <Row
              leading={<span className="ob-step-num">3</span>}
              title="Choose the file below"
              subtitle="Flipwise keeps your decks, lectures and progress."
            />
          </Group>
          <div className="ob-embed">{renderImport(done)}</div>
        </>
      );
      if (realDecks) actions = continueButton();
    } else if (view === 'ai-advanced') {
      body = (
        <>
          <header className="ob-head on-stage">
            <h1 className="ob-title">Make decks with AI (coding agents)</h1>
          </header>
          <div className="ob-embed">{renderAiGuide(() => toOther('anki'))}</div>
        </>
      );
      actions = (
        <Button variant="secondary" size="full" onClick={() => toOther('anki')}>
          I have my .apkg
        </Button>
      );
    } else {
      body = (
        <>
          <header className="ob-head on-stage">
            <h1 className="ob-title">Copy a prompt into your AI</h1>
            <p className="ob-lead">The manual way: no connection needed, a little more copying.</p>
          </header>
          <div className="ob-embed">
            {renderAiImport
              ? renderAiImport(done, () => toOther('ai-advanced'))
              : renderAiGuide(() => toOther('anki'))}
          </div>
        </>
      );
      if (realDecks) actions = continueButton();
    }
  } else if (step === 'power') {
    body = <PowerStep returnHash="#/" newDevice={returning} />;
    actions = continueButton('Continue', returning ? 'done' : 'learn');
  } else if (step === 'learn') {
    body = (
      <Explainer
        index={panel}
        onIndex={(i) => {
          setDir(i > panel ? 'forward' : 'back');
          setPanel(i);
        }}
        courseNames={courseNames}
      />
    );
    actions = (
      <Button
        variant="primary"
        size="full"
        onClick={() => {
          if (panel < EXPLAINER_PANELS - 1) {
            setDir('forward');
            setPanel(panel + 1);
          } else {
            go('done');
          }
        }}
      >
        {panel < EXPLAINER_PANELS - 1 ? 'Next' : 'Continue'}
      </Button>
    );
  } else {
    const { subjects, cards } = libraryStats(imported);
    body = (
      <>
        <div className="ob-card ob-done-card">
          <span className="ob-done-badge ob-done-badge-anim" aria-hidden="true">
            <svg
              width={22}
              height={22}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path className="ob-done-check" pathLength={1} d="M5 13l4.5 4.5L19 7.5" />
            </svg>
          </span>
          <h1 className="ob-title ob-done-title">You’re set</h1>
          <p className="ob-lead ob-done-lead">
            {cards
              ? `${plural(cards, 'card')} across ${plural(subjects.length, 'course')}. Open Flipwise once a day: Today shows what’s due.`
              : 'Ask your AI to “Onboard me to Flipwise” any time, or add decks from Subjects. Open Flipwise once a day: Today shows what’s due.'}
          </p>
        </div>
        <div>
          <InstallButton />
        </div>
      </>
    );
    actions = (
      <Button variant="primary" size="full" onClick={onFinish}>
        Start studying
      </Button>
    );
  }

  const skipTo: OnboardingStep | null =
    gate.loading || gate.finish ? null : step === 'learn' ? 'done' : step === 'power' ? 'learn' : null;

  return (
    <OnboardingStage stageIndex={segIndex} stageMode={stageMode}>
      <div className="ob-top">
        {canGoBack ? (
          <IconButton ariaLabel="Back" className="ob-back" onClick={back}>
            <ChevronLeft size={22} />
          </IconButton>
        ) : (
          <span className="ob-back-spacer" aria-hidden="true" />
        )}
        <OnboardingProgress index={segIndex} total={TOTAL_SEGMENTS} />
        {skipTo ? (
          <button type="button" className="ob-skip" onClick={() => go(skipTo)}>
            Skip
          </button>
        ) : (
          <span className="ob-back-spacer" aria-hidden="true" />
        )}
      </div>
      <main className="ob-body">
        <div key={key} ref={headingRef} tabIndex={-1} className={`ob-step ob-step-${dir}`}>
          {body}
        </div>
      </main>
      {actions && (
        <div className="ob-actions">
          <div className="ob-actions-inner">{actions}</div>
        </div>
      )}
    </OnboardingStage>
  );
}

function StarterPicker({
  choices,
  onChoices,
  onAdd,
  onDone,
}: {
  choices: string[] | null;
  onChoices: (ids: string[]) => void;
  onAdd: (pack: StarterPack, ids: string[]) => Promise<void>;
  onDone: () => void;
}) {
  const [added, setAdded] = useState(false);
  const [pack, setPack] = useState<StarterPack | null>(null);
  const [error, setError] = useState('');
  const picked = useMemo(
    () =>
      new Set(
        (choices ?? pack?.subjects.map((s) => s.id) ?? []).filter((id) =>
          pack?.subjects.some((s) => s.id === id),
        ),
      ),
    [choices, pack],
  );
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const baseId = useId();

  useEffect(() => {
    let live = true;
    setError('');
    loadStarterPack().then(
      (p) => {
        if (!live) return;
        setPack(p);
      },
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  const total = useMemo(
    () => pack?.subjects.filter((s) => picked.has(s.id)).reduce((n, s) => n + s.total, 0) ?? 0,
    [pack, picked],
  );

  return (
    <>
      <header className="ob-head on-stage">
        <h1 className="ob-title">AI &amp; Robotics starter set</h1>
        <p className="ob-lead">
          Decks by Joseph, made from the lecturers’ slides. Pick the courses you’re taking.
        </p>
      </header>
      {error ? (
        <>
          <p className="ob-note ob-note-error on-stage" role="alert">
            {error}
          </p>
          <Button variant="secondary" onClick={() => setAttempt((a) => a + 1)}>
            Try again
          </Button>
        </>
      ) : !pack ? (
        <p className="ob-note on-stage" role="status">
          Loading the starter set…
        </p>
      ) : (
        <section aria-label="Courses">
          <SectionHeader title="Courses" />
          <Group ariaLabel="Courses">
            {pack.subjects.map((s, i) => (
              <Row
                key={s.id}
                className="ob-tick-in"
                style={{ '--i': i } as CSSProperties}
                titleId={`${baseId}-${i}`}
                leading={<SubjectTile subjectId={s.id} name={s.name} />}
                title={s.name}
                subtitle={`${plural(s.lectures.length, 'lecture')} · ${plural(s.total, 'card')} · ${s.dailyNew} new a day`}
                trailing={
                  added && picked.has(s.id) ? (
                    <span
                      className="ob-added"
                      style={{ '--i': [...picked].indexOf(s.id) } as CSSProperties}
                      aria-label="Added"
                    >
                      <CheckIcon size={22} />
                    </span>
                  ) : (
                    <Switch
                      disabled={added}
                      checked={picked.has(s.id)}
                      labelledBy={`${baseId}-${i}`}
                      onChange={(on) => {
                        const next = new Set(picked);
                        if (on) next.add(s.id);
                        else next.delete(s.id);
                        onChoices([...next]);
                      }}
                    />
                  )
                }
              />
            ))}
          </Group>
          <SectionFooter>
            New cards per day are capped per course, so the daily load stays manageable.
          </SectionFooter>
          <div className="ob-inline-actions">
            <Button
              variant="primary"
              size="full"
              disabled={busy || picked.size === 0}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  await onAdd(pack, [...picked]);
                  setAdded(true);
                  const motion = document.documentElement.dataset.motion;
                  setTimeout(
                    onDone,
                    motion === 'off' ? 0 : motion === 'reduced' ? 250 : 380 + picked.size * 90,
                  );
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                  setBusy(false);
                }
              }}
            >
              {added
                ? 'Added'
                : busy
                  ? 'Adding…'
                  : picked.size === pack.subjects.length
                    ? `Add all ${plural(total, 'card')}`
                    : `Add ${plural(picked.size, 'course')} · ${plural(total, 'card')}`}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
