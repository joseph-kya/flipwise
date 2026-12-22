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
import { SettingsPage, SettingsSection } from './settingsUi';

function GamepadGlyph() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <ellipse cx="6.2" cy="9.4" rx="2.1" ry="2.6" />
      <ellipse cx="10" cy="5.8" rx="2.1" ry="2.7" />
      <ellipse cx="14.6" cy="5.9" rx="2.1" ry="2.7" />
      <ellipse cx="18.3" cy="9.6" rx="2.1" ry="2.6" />
      <path d="M12.3 11.2c-3.4 0-6.4 3.6-6.4 6.3 0 1.9 1.4 2.9 3.1 2.9 1.4 0 2.1-.7 3.3-.7s1.9.7 3.3.7c1.7 0 3.1-1 3.1-2.9 0-2.7-3-6.3-6.4-6.3z" />
    </svg>
  );
}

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
      <SettingsSection title="Preferences">
        <Group as="div" className="group-settings">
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
            href="#/settings/game"
            leading={<RowIcon><GamepadGlyph /></RowIcon>}
            title="Game mode"
            subtitle="Study with a puppy and unlock accessories"
          />
          <NavRow
            href="#/settings/ai"
            leading={<RowIcon><SparklesIcon size={18} /></RowIcon>}
            title="AI power-up"
            subtitle="Optional quizzes, feedback and chat"
          />
        </Group>
      </SettingsSection>
      <SettingsSection title="Library & app">
        <Group as="div" className="group-settings">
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
          <NavRow
            href="#/settings/setup"
            leading={<RowIcon><ReplayIcon size={18} /></RowIcon>}
            title="Setup & onboarding"
            subtitle={done >= SETUP_TOTAL ? 'All steps done' : `${done} of ${SETUP_TOTAL} steps done`}
          />
        </Group>
      </SettingsSection>
    </SettingsPage>
  );
}
