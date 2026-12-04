import { InstallRow } from '../pwa/InstallApp';
import { Group, Row } from '../ui';
import { SettingsSection } from './settingsUi';

/** From package.json at build time (vite `define`), so it moves with every release. */
export const APP_VERSION: string = __APP_VERSION__;

/** Settings › About: install, version and storage. Replaying steps lives in Settings › Setup. */
export function AboutSettings({ signedIn }: { signedIn: boolean }) {
  return (
    <SettingsSection title="App">
      <Group ariaLabel="App information">
        <InstallRow />
        <Row title="Version" value={APP_VERSION} />
        <Row title="Storage" value={signedIn ? 'On this device + synced' : 'Saved on this device'} />
      </Group>
    </SettingsSection>
  );
}
