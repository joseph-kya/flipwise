import { useMemo, useState } from 'react';
import type { ImportedData } from '../anki/types';
import { useSubjects } from '../contentCatalog';
import type { AppearanceSettings } from '../settings';
import type { AccountController, AccountSnapshot } from '../sync/account';
import { Button, ChevronLeft, Group, IconButton, NavRow, SectionHeader } from '../ui';
import { ConnectStep } from './ConnectStep';
import { EXPLAINER_PANELS, Explainer } from './Explainer';
import { LookStep, type LookSettings } from './LookStep';
import { OnboardingProgress, OnboardingStage } from './OnboardingStage';
import { PowerStep } from './PowerStep';

/** The steps Settings › Setup can replay, in order. The explainer counts as three pages. */
export const REPLAY_STEPS = ['look', 'connect', 'power', 'learn'] as const;
export type ReplayStep = (typeof REPLAY_STEPS)[number];

type Page = { step: ReplayStep; panel: number };
const PAGES: readonly Page[] = [
  { step: 'look', panel: 0 },
  { step: 'connect', panel: 0 },
  { step: 'power', panel: 0 },
  ...Array.from({ length: EXPLAINER_PANELS }, (_, panel) => ({ step: 'learn' as const, panel })),
];

/**
 * Settings › Setup (#/intro, #/intro/<step>): replay any onboarding step on the same full-screen
 * gradient stage. `#/intro/<step>` opens that one step; plain `#/intro` walks through all of them.
 * flipwise.onboarded.v1 is untouched; only the settings each step owns change.
 */
export function HowItWorksPage({
  appearance,
  onAppearance,
  onDone,
  startAt,
  account,
  imported = null,
  online = true,
}: {
  appearance: LookSettings;
  onAppearance: (patch: Partial<AppearanceSettings>) => void;
  onDone?: () => void;
  startAt?: string;
  account?: { controller: AccountController; snapshot: AccountSnapshot } | null;
  imported?: ImportedData | null;
  online?: boolean;
}) {
  const only = REPLAY_STEPS.find((s) => s === startAt);
  const pages = only ? PAGES.filter((p) => p.step === only) : PAGES;
  const [index, setIndex] = useState(0);
  const subjects = useSubjects();
  const courseNames = useMemo(() => subjects.map((s) => s.name).slice(0, 3), [subjects]);
  const page = pages[Math.min(index, pages.length - 1)];
  const last = index >= pages.length - 1;

  const finish = () => {
    if (onDone) onDone();
    else location.hash = '#/settings/setup';
  };
  const back = () => (index > 0 ? setIndex(index - 1) : finish());

  const signedIn = account?.snapshot.phase === 'signedIn';
  let body;
  if (page.step === 'look') body = <LookStep settings={appearance} onChange={onAppearance} />;
  else if (page.step === 'connect')
    body = (
      <ConnectStep
        signedIn={signedIn}
        canSignIn={!!account && online}
        signingIn={account?.snapshot.phase === 'signingIn'}
        onSignIn={() => void account?.controller.signIn()}
        imported={imported}
        onRefresh={signedIn ? () => void account?.controller.syncNow() : undefined}
        other={
          <>
            <SectionHeader title="Other ways to add cards" />
            <Group ariaLabel="Other ways to add cards" className="ob-choices">
              <NavRow href="#/add/ai" title="Copy a prompt instead" subtitle="Paste it into any AI, then import its file" />
              <NavRow href="#/add" title="Import an Anki deck (.apkg)" subtitle="Keeps your decks and progress" />
            </Group>
          </>
        }
      />
    );
  else if (page.step === 'power') body = <PowerStep returnHash={`#/intro/power`} />;
  else
    body = (
      <Explainer
        index={page.panel}
        onIndex={(i) => setIndex(pages.findIndex((p) => p.step === 'learn' && p.panel === i))}
        courseNames={courseNames}
      />
    );

  return (
    <OnboardingStage
      stageIndex={index}
      stageMode={page.step === 'connect' ? 'work' : 'show'}
      className="ob-replay"
    >
      <div className="ob-top">
        <IconButton ariaLabel={index > 0 ? 'Back' : 'Back to Settings'} className="ob-back" onClick={back}>
          <ChevronLeft size={22} />
        </IconButton>
        {pages.length > 1 ? (
          <OnboardingProgress index={index} total={pages.length} ariaLabel="Setup progress" />
        ) : (
          <span />
        )}
        <button type="button" className="ob-skip" onClick={finish}>
          Close
        </button>
      </div>
      <main id="main" className="ob-body">
        <div key={page.step === 'learn' ? 'learn' : page.step} className="ob-step">
          {body}
        </div>
      </main>
      <div className="ob-actions">
        <div className="ob-actions-inner">
          <Button variant="primary" size="full" onClick={() => (last ? finish() : setIndex(index + 1))}>
            {last ? 'Done' : 'Next'}
          </Button>
        </div>
      </div>
    </OnboardingStage>
  );
}
