import { useEffect, useState } from 'react';
import { getKey } from '../ai/storage';
import { isAiConnected, isOnboardingComplete } from '../onboarding/flow';
import { currentLook, LOOK_CHOICES } from '../onboarding/LookStep';
import type { AppearanceSettings } from '../settings';
import type { AccountSnapshot } from '../sync/account';
import { Button, Group, NavRow } from '../ui';
import { SettingsSection, SettingsStatus } from './settingsUi';

export interface SetupStatus {
  look: string;
  signedIn: boolean;
  aiConnected: boolean;
  openRouter: boolean;
  learned: boolean;
}

/** `hasLibrary`: the account already has real decks (e.g. set up on another device). */
export function useSetupStatus(settings: AppearanceSettings, account?: AccountSnapshot, hasLibrary = false): SetupStatus {
  const [openRouter, setOpenRouter] = useState(false);
  useEffect(() => {
    let live = true;
    void getKey('openrouter')
      .then((k) => live && setOpenRouter(Boolean(k)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const look = currentLook(settings);
  return {
    look: LOOK_CHOICES.find((c) => c.id === look)?.label ?? 'Plain',
    signedIn: account?.phase === 'signedIn',
    aiConnected: isAiConnected() || (account?.phase === 'signedIn' && hasLibrary),
    openRouter,
    learned: isOnboardingComplete() || hasLibrary,
  };
}

/** Done count for the Settings home summary (look always counts). */
export const setupDone = (s: SetupStatus) =>
  1 + Number(s.signedIn) + Number(s.aiConnected) + Number(s.openRouter) + Number(s.learned);
export const SETUP_TOTAL = 5;

const Done = () => <SettingsStatus tone="ok">Done</SettingsStatus>;
const Todo = () => <SettingsStatus>Not yet</SettingsStatus>;

/** Settings › Setup: every onboarding step, what's already done, and a way back into each one. */
export function SetupSettings({
  settings,
  account,
  hasLibrary = false,
}: {
  settings: AppearanceSettings;
  account?: AccountSnapshot;
  hasLibrary?: boolean;
}) {
  const s = useSetupStatus(settings, account, hasLibrary);
  const showAccount = account && account.phase !== 'unavailable';
  return (
    <>
      <SettingsSection
        title="Your setup"
        footer="Tap a step to open it again. Nothing you already set up is undone. Your account, cards and AI plugin carry over to every device; OpenRouter is connected per device."
      >
        <Group ariaLabel="Setup steps">
          <NavRow href="#/intro/look" title="Pick a look" subtitle={s.look} value={<Done />} />
          {showAccount && (
            <NavRow
              href="#/settings/account"
              title="Sign in"
              subtitle={s.signedIn && account?.user ? account.user.email || account.user.name : 'Sync between devices'}
              value={s.signedIn ? <Done /> : <Todo />}
            />
          )}
          <NavRow
            href="#/intro/connect"
            title="Connect your AI"
            subtitle="Flipwise plugin for ChatGPT or Claude · “Onboard me to Flipwise”"
            value={s.aiConnected ? <Done /> : <Todo />}
          />
          <NavRow
            href="#/intro/power"
            title="AI features in Flipwise"
            subtitle={s.openRouter ? 'OpenRouter connected on this device' : 'Free OpenRouter sign-in · connect on each device'}
            value={s.openRouter ? <Done /> : <Todo />}
          />
          <NavRow
            href="#/intro/learn"
            title="How Flipwise works"
            subtitle="Spaced repetition, ratings and daily caps"
            value={s.learned ? <Done /> : <Todo />}
          />
        </Group>
      </SettingsSection>

      <SettingsSection
        title="Other ways to add cards"
        footer="The connection above is the easiest. These work without it."
      >
        <Group ariaLabel="Other ways to add cards">
          <NavRow href="#/add/ai" title="Copy a prompt into your AI" subtitle="Paste it, then import the file it gives you" />
          <NavRow href="#/add" title="Import an Anki deck (.apkg)" subtitle="Keeps your decks and progress" />
          <NavRow href="#/add/advanced" title="Coding-agent skill" subtitle="For Obsidian vaults and note folders" />
        </Group>
      </SettingsSection>

      <div className="setup-replay">
        <Button variant="secondary" size="full" href="#/intro">
          Walk through every step again
        </Button>
      </div>
    </>
  );
}
