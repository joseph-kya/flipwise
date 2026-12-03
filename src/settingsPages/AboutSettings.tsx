import { InstallRow } from '../pwa/InstallApp';
import { Group, NavRow, Row } from '../ui';
import { SettingsSection } from './settingsUi';

export const APP_VERSION = '0.1.0';

/** Settings › About: install, replay the intro, then version and storage last. */
export function AboutSettings({ signedIn }: { signedIn: boolean }) {
  return (
    <SettingsSection title="App">
      <Group ariaLabel="App information">
        <InstallRow />
        <NavRow href="#/intro" title="Replay intro" subtitle="Spaced repetition, ratings and courses" />
        <Row title="Version" value={APP_VERSION} />
        <Row title="Storage" value={signedIn ? 'On this device + synced' : 'Saved on this device'} />
      </Group>
    </SettingsSection>
  );
}
