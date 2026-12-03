import type { AppearanceSettings } from '../settings';
import type { AccountSnapshot } from '../sync/account';
import { Group, NavRow, PageHeader } from '../ui';
import { APP_VERSION } from './AboutSettings';
import { THEME_OPTIONS } from './AppearanceSettings';

/** Settings home: one row per area, each with a one-line summary of where it stands. */
export function SettingsRoot({
  settings,
  account,
}: {
  settings: AppearanceSettings;
  /** Absent when sign-in isn't configured on this copy (the Account row is hidden). */
  account?: AccountSnapshot;
}) {
  const theme = THEME_OPTIONS.find((o) => o.value === settings.theme)?.label ?? 'Auto';
  return (
    <div className="section-stack settings-root">
      <PageHeader title="Settings" />
      <Group ariaLabel="Settings">
        {account && account.phase !== 'unavailable' && (
          <NavRow
            href="#/settings/account"
            title="Account"
            subtitle={account.phase === 'signedIn' && account.user ? `Signed in as ${account.user.name}` : 'Not signed in'}
          />
        )}
        <NavRow
          href="#/settings/appearance"
          title="Appearance"
          subtitle={`${theme} · Gradients ${settings.gradientSurfaces ? 'on' : 'off'}`}
        />
        <NavRow
          href="#/settings/study"
          title="Study"
          subtitle={`${Math.round(settings.retention * 100)}% retention · ${settings.newPerDay} new/day`}
        />
        <NavRow href="#/settings/ai" title="AI power-up" subtitle="Optional quizzes, feedback and chat" />
        <NavRow href="#/settings/data" title="Data" subtitle="Add cards · Export .apkg" />
        <NavRow href="#/settings/about" title="About" subtitle={`Version ${APP_VERSION}`} />
      </Group>
    </div>
  );
}
