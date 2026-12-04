import { useState } from 'react';
import { plural } from '../plural';
import { InstallRow } from '../pwa/InstallApp';
import type { AccountController, AccountSnapshot } from '../sync/account';
import { Button, Group, Row, Sheet } from '../ui';
import { clearDeviceData } from './resetDevice';
import { SettingsSection } from './settingsUi';

/** From package.json at build time (vite `define`), so it moves with every release. */
export const APP_VERSION: string = __APP_VERSION__;

/** Settings › About: install, version and storage. Replaying steps lives in Settings › Setup. */
export function AboutSettings({ account }: { account?: { controller: AccountController; snapshot: AccountSnapshot } }) {
  const [confirm, setConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState('');
  const pending = account?.snapshot.pending ?? 0;
  const waitingForAuth = account?.snapshot.phase === 'signingIn' || account?.snapshot.authSettled === false;

  const reset = async () => {
    if (resetting || waitingForAuth) return;
    setResetting(true);
    setError('');
    try {
      await account?.controller.signOut(true);
    } catch {
      setError('Couldn’t sign out. Please try again before resetting.');
      setResetting(false);
      return;
    }
    try {
      await clearDeviceData();
      history.replaceState(null, '', '#/');
      location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t reset this device. Please try again.');
      setResetting(false);
    }
  };

  return (
    <>
      <SettingsSection title="App">
        <Group ariaLabel="App information">
          <InstallRow />
          <Row title="Version" value={APP_VERSION} />
          <Row title="Storage" value={account?.snapshot.phase === 'signedIn' ? 'On this device + synced' : 'Saved on this device'} />
          <Row
            title="Reset this device"
            subtitle="Clear local Flipwise data and start setup again"
            tone="destructive"
            onClick={() => { setError(''); setConfirm(true); }}
          />
        </Group>
      </SettingsSection>
      <Sheet
        band={false}
        open={confirm}
        title="Reset this device?"
        onClose={() => { if (!resetting) setConfirm(false); }}
        closeLabel="Cancel"
        closeDisabled={resetting}
      >
        <div className="device-reset-copy">
          <p>Flipwise will sign you out and clear data saved on this device, including unsynced cards and reviews, your puppy, AI keys, and settings.</p>
          {pending > 0 && <p className="device-reset-warning">{plural(pending, 'unsynced change')} will be lost.</p>}
          <p>Data already synced to your account stays in the cloud. Flipwise will reopen at the start of setup.</p>
          {error && <p className="device-reset-warning" role="alert">{error}</p>}
        </div>
        <Button className="btn-reset-device" variant="destructive" size="full" disabled={resetting || waitingForAuth} onClick={() => void reset()}>
          {resetting ? 'Resetting…' : 'Reset this device'}
        </Button>
      </Sheet>
    </>
  );
}
