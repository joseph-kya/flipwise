import type { ReactNode } from 'react';
import type { AppearanceSettings } from '../settings';
import type { AccountSnapshot } from '../sync/account';
import {
  Group,
  InfoIcon,
  LayersIcon,
  NavRow,
  PaletteIcon,
  ReplayIcon,
  SlidersIcon,
  SparklesIcon,
  UserIcon,
} from '../ui';
import { APP_VERSION } from './AboutSettings';
import { SETUP_TOTAL, setupDone, useSetupStatus } from './SetupSettings';
import { THEME_OPTIONS } from './AppearanceSettings';
import { SettingsPage } from './settingsUi';

function RowIcon({ children }: { children: ReactNode }) {
  return (
    <span className="settings-row-icon" aria-hidden="true">
      {children}
    </span>
  );
}

/** Settings home: one row per area with a minimal leading icon and one-line summary, plus Setup. */
export function SettingsRoot({
  settings,
  account,
  hasLibrary = false,
}: {
  settings: AppearanceSettings;
  hasLibrary?: boolean;
  /** Absent when sign-in isn't configured on this copy (the Account row is hidden). */
  account?: AccountSnapshot;
}) {
  const theme = THEME_OPTIONS.find((o) => o.value === settings.theme)?.label ?? 'Auto';
  const done = setupDone(useSetupStatus(settings, account, hasLibrary));
  return (
    <SettingsPage title="Settings" className="settings-root">
      <Group ariaLabel="Settings" className="group-settings">
        {account && account.phase !== 'unavailable' && (
          <NavRow
            href="#/settings/account"
            leading={<RowIcon><UserIcon size={18} /></RowIcon>}
            title="Account"
            subtitle={account.phase === 'signedIn' && account.user ? `Signed in as ${account.user.name}` : 'Not signed in'}
          />
        )}
        <NavRow
          href="#/settings/appearance"
          leading={<RowIcon><PaletteIcon size={18} /></RowIcon>}
          title="Appearance"
          subtitle={`${theme} · Gradients ${settings.gradientSurfaces ? 'on' : 'off'}`}
        />
        <NavRow
          href="#/settings/study"
          leading={<RowIcon><SlidersIcon size={18} /></RowIcon>}
          title="Study"
          subtitle={`${Math.round(settings.retention * 100)}% retention · ${settings.newPerDay} new/day`}
        />
        <NavRow
          href="#/settings/ai"
          leading={<RowIcon><SparklesIcon size={18} /></RowIcon>}
          title="AI power-up"
          subtitle="Optional quizzes, feedback and chat"
        />
        <NavRow
          href="#/settings/data"
          leading={<RowIcon><LayersIcon size={18} /></RowIcon>}
          title="Data"
          subtitle="Add cards · Export .apkg"
        />
        <NavRow
          href="#/settings/about"
          leading={<RowIcon><InfoIcon size={18} /></RowIcon>}
          title="About"
          subtitle={`Version ${APP_VERSION}`}
        />
      </Group>

      <Group ariaLabel="Onboarding" className="group-settings">
        <NavRow
          href="#/settings/setup"
          leading={<RowIcon><ReplayIcon size={18} /></RowIcon>}
          title="Setup & onboarding"
          subtitle={done >= SETUP_TOTAL ? 'All steps done' : `${done} of ${SETUP_TOTAL} steps done`}
        />
      </Group>
    </SettingsPage>
  );
}
