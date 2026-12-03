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
  SparklesIcon,
  SubjectTile,
  Switch,
} from '../ui';
import { EXPLAINER_PANELS, Explainer } from './Explainer';
import {
  canContinueOffline,
  hasRealDecks,
  isIntroStep,
  onboardingGate,
  persistProgress,
  restoreProgress,
  type OnboardingStep,
  type StartView,
} from './flow';
import { LookStep, type LookSettings } from './LookStep';
import { OnboardingProgress, OnboardingStage } from './OnboardingStage';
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
  /** Step 1 reads and writes the same gradient settings as Settings › Appearance. */
  appearance: LookSettings;
  onAppearance: (patch: Partial<AppearanceSettings>) => void;
}

const TOTAL_SEGMENTS = 7; // look + 3 explainer panels + start + account + ready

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
}: OnboardingProps) {
  const [saved] = useState(restoreProgress);
  const [step, setStep] = useState<OnboardingStep>(saved.step);
  const [view, setView] = useState<StartView>(saved.view);
  const [panel, setPanel] = useState(saved.panel);
  const [choices, setChoices] = useState<string[] | null>(saved.choices);
  const [dir, setDir] = useState<'forward' | 'back'>('forward');

  useEffect(() => {
    persistProgress({ step, view, panel, choices });
  }, [step, view, panel, choices]);

  useEffect(() => {
    if (step === 'account' || step === 'start') {
      void account?.controller.preload();
    }
  }, [step, account?.controller]);

  const realDecks = hasRealDecks(imported);
  const headingRef = useRef<HTMLDivElement>(null);

  const go = (next: OnboardingStep, d: 'forward' | 'back' = 'forward') => {
    setDir(d);
    setStep(next);
    if (next === 'start' && d === 'forward') setView('choose');
    if (next === 'learn') setPanel(d === 'forward' ? 0 : EXPLAINER_PANELS - 1);
  };
  const toView = (v: StartView, d: 'forward' | 'back' = 'forward') => {
    setDir(d);
    setView(v);
  };

  const advanceAfterStart = () => {
    const configured = !!account;
    const signedIn = account?.snapshot.phase === 'signedIn';
    if (configured && !signedIn && !canContinueOffline({ configured, online })) {
      go('account');
    } else {
      go('done');
    }
  };

  const gate = onboardingGate({
    step,
    account: account?.snapshot ?? null,
    realDecks,
    completed: false,
  });

  useEffect(() => {
    if (gate.finish) onFinish();
    else if (!gate.loading && gate.step !== step) go(gate.step);
  }, [gate.finish, gate.loading, gate.step, step, onFinish]);

  // Move focus to the new step for keyboard and screen-reader users.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step, view]);

  const segIndex =
    step === 'look' ? 0 : step === 'learn' ? panel + 1 : step === 'start' ? 4 : step === 'account' ? 5 : 6;

  const canGoBack = !gate.loading && !gate.finish && step !== 'done' && step !== 'look';

  const back = () => {
    if (step === 'start' && view !== 'choose') {
      return toView(view === 'ai-advanced' ? 'ai' : 'choose', 'back');
    }
    if (step === 'learn' && panel > 0) {
      setDir('back');
      return setPanel(panel - 1);
    }
    if (step === 'learn') return go('look', 'back');
    if (step === 'start') return go('learn', 'back');
    if (step === 'account') return go('start', 'back');
  };

  const courseNames = useMemo(
    () => (imported?.subjects.map((s) => s.name) ?? []).slice(0, 3),
    [imported],
  );

  const stageMode: 'show' | 'work' =
    step === 'start' && (view === 'anki' || view === 'ai' || view === 'ai-advanced' || view === 'starter')
      ? 'work'
      : 'show';

  const key = step === 'learn' ? 'learn' : `${step}/${view}`;
  let body: ReactNode;
  let actions: ReactNode = null;

  if (gate.loading || gate.finish || gate.step !== step) {
    body = (
      <p className="ob-note on-stage" role="status">
        {account?.snapshot.phase === 'signedIn'
          ? 'Checking your decks…'
          : 'Restoring your account…'}
      </p>
    );
  } else if (step === 'look') {
    body = <LookStep settings={appearance} onChange={onAppearance} />;
    actions = (
      <Button variant="primary" size="full" onClick={() => go('learn')}>
        Continue
      </Button>
    );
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
            go('start');
          }
        }}
      >
        {panel < EXPLAINER_PANELS - 1 ? 'Next' : 'Continue'}
      </Button>
    );
  } else if (step === 'start') {
    if (view === 'choose' || view === 'own') {
      body = (
        <>
          <header className="ob-head on-stage">
            <h1 className="ob-title">Bring your lectures in</h1>
            <p className="ob-lead">
              Turn your slides into cards with the AI you already use, or bring an Anki deck. You can always add more from Subjects.
            </p>
          </header>

          <button
            type="button"
            className="ob-card ob-ai-hero"
            style={{ '--i': 0 } as CSSProperties}
            onClick={() => toView('ai')}
          >
            <span className="ob-ai-badge" aria-hidden="true">
              <SparklesIcon size={20} />
            </span>
            <span className="ai-entry-copy">
              <span className="ai-entry-title">Make cards from my slides with AI</span>
              <span className="ai-entry-sub">
                ChatGPT, Claude or Gemini · about 5 minutes per lecture
              </span>
            </span>
            <ChevronRight size={18} className="ai-entry-chevron" />
          </button>

          <Group ariaLabel="Other ways to start" className="ob-choices ob-enter-card" style={{ '--i': 1 } as CSSProperties}>
            <Row
              title="I have an Anki deck (.apkg)"
              subtitle="Import an Anki package or Flipwise .txt file"
              onClick={() => toView('anki')}
              trailing={<ChevronRight size={15} className="row-chevron" />}
            />
            <Row
              title="AI & Robotics starter set"
              subtitle="For AAU AI & Robotics students"
              onClick={() => toView('starter')}
              trailing={<ChevronRight size={15} className="row-chevron" />}
            />
          </Group>
        </>
      );
      actions = realDecks ? (
        <Button variant="primary" size="full" onClick={advanceAfterStart}>
          Continue
        </Button>
      ) : (
        <Button variant="plain" className="ob-link" onClick={advanceAfterStart}>
          Skip for now
        </Button>
      );
    } else if (view === 'starter') {
      body = (
        <StarterPicker
          choices={choices}
          onChoices={setChoices}
          onAdd={onAddStarter}
          onDone={advanceAfterStart}
        />
      );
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
          <div className="ob-embed">{renderImport(advanceAfterStart)}</div>
        </>
      );
      if (realDecks) {
        actions = (
          <Button variant="primary" size="full" onClick={advanceAfterStart}>
            Continue
          </Button>
        );
      }
    } else if (view === 'ai') {
      body = (
        <>
          <header className="ob-head on-stage">
            <h1 className="ob-title">Import with your AI</h1>
          </header>
          <div className="ob-embed">
            {renderAiImport
              ? renderAiImport(advanceAfterStart, () => toView('ai-advanced'))
              : renderAiGuide(() => toView('anki'))}
          </div>
        </>
      );
      if (realDecks) {
        actions = (
          <Button variant="primary" size="full" onClick={advanceAfterStart}>
            Continue
          </Button>
        );
      }
    } else {
      body = (
        <>
          <header className="ob-head on-stage">
            <h1 className="ob-title">Make decks with AI (coding agents)</h1>
          </header>
          <div className="ob-embed">{renderAiGuide(() => toView('anki'))}</div>
        </>
      );
      actions = (
        <Button variant="secondary" size="full" onClick={() => toView('anki')}>
          I have my .apkg
        </Button>
      );
    }
  } else if (step === 'account') {
    const configured = !!account;
    const snap = account?.snapshot;
    const offlineOk = canContinueOffline({ configured, online });
    body = (
      <>
        <header className="ob-head on-stage">
          <h1 className="ob-title">Keep your cards on every device</h1>
          <p className="ob-lead">
            Your cards, reviews and settings sync between your phone, tablet and computer. Flipwise still works offline; it catches up when you’re back.
          </p>
          {!configured && !(snap?.phase === 'signedIn' && snap.user) ? (
            <p className="ob-note">
              Sign-in isn’t set up on this copy of Flipwise. Everything stays on this device.
            </p>
          ) : !online && !(snap?.phase === 'signedIn' && snap.user) ? (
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
        {snap?.phase === 'signedIn' && snap.user ? (
          <Group ariaLabel="Account">
            <Row
              title={snap.user.name}
              subtitle={snap.user.email || undefined}
              value={<span role="status">Checking your decks…</span>}
            />
          </Group>
        ) : null}
      </>
    );
    actions = (
      <>
        {configured && snap?.phase !== 'signedIn' && (
          <Button
            variant="primary"
            size="full"
            disabled={!online || snap?.phase === 'loading' || snap?.phase === 'signingIn'}
            onClick={() => void account!.controller.signIn()}
          >
            {snap?.phase === 'signingIn'
              ? 'Signing in…'
              : snap?.error
                ? 'Try again'
                : 'Sign in with Google'}
          </Button>
        )}
        {snap?.phase !== 'signedIn' && (
          <Button variant="plain" className="ob-link" onClick={() => go('done')}>
            {offlineOk ? 'Continue offline' : 'Not now'}
          </Button>
        )}
      </>
    );
  } else {
    const subjects = imported?.subjects.filter((s) => s.lectures.some((l) => l.cards.length)) ?? [];
    const cards = subjects.reduce(
      (n, s) => n + s.lectures.reduce((m, l) => m + l.cards.length, 0),
      0,
    );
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
              : 'Add decks any time from Subjects › Add cards. Open Flipwise once a day: Today shows what’s due.'}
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
        {!gate.loading && !gate.finish && isIntroStep(step) ? (
          <button type="button" className="ob-skip" onClick={() => go('start')}>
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
