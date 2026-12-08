import { useEffect, useState } from 'react';
import { Button, Group, Row } from '../ui';
import { SettingsSection, SettingsStatus, type SettingsStatusTone } from '../settingsPages/settingsUi';
import { plural } from '../plural';
import type { AccountController, AccountSnapshot } from './account';
import type { SyncStatus } from './engine';

export function syncStatusLabel(status: SyncStatus, pending: number, now = Date.now()): string {
  switch (status.kind) {
    case 'syncing':
      return 'Syncing…';
    case 'offline':
      return pending > 0 ? `Offline · ${plural(pending, 'change')} waiting` : 'Offline, will sync';
    case 'error':
      return 'Couldn’t sync';
    case 'synced': {
      if (pending > 0) return `${plural(pending, 'change')} waiting`;
      const min = Math.floor((now - status.at) / 60_000);
      if (min < 1) return 'Synced just now';
      if (min < 60) return `Synced ${min} min ago`;
      return `Synced ${new Date(status.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    }
    default:
      return pending > 0 ? `${plural(pending, 'change')} waiting` : 'Not synced yet';
  }
}

function Avatar({ name, photoURL }: { name: string; photoURL: string | null }) {
  const [failed, setFailed] = useState(false);
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
  return photoURL && !failed ? (
    <img className="account-avatar" src={photoURL} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  ) : (
    <span className="account-avatar" aria-hidden="true">{initials}</span>
  );
}

function syncStatusTone(status: SyncStatus, pending: number): SettingsStatusTone {
  switch (status.kind) {
    case 'synced':
      return pending > 0 ? 'warn' : 'ok';
    case 'offline':
      return 'warn';
    case 'error':
      return 'error';
    default:
      return 'muted';
  }
}

export function AccountSection({ account, snapshot }: { account: AccountController; snapshot: AccountSnapshot }) {
  useEffect(() => { void account.preload?.(); }, [account]);
  const { phase, user, status, pending, error, confirmSignOut, mediaNotice } = snapshot;
  if (phase === 'unavailable') return null;

  const showMediaNotice = Boolean(mediaNotice && !mediaNotice.dismissed);

  return phase === 'signedIn' && user ? (
    <SettingsSection
      ariaLabel="Account"
      footer={
        mediaNotice
          ? 'Cards, review history and settings sync across your devices.'
          : 'Cards, media, review history and settings sync across your devices.'
      }
    >
      <Group ariaLabel="Account">
        <Row leading={<Avatar name={user.name} photoURL={user.photoURL} />} title={user.name} subtitle={user.email || undefined} />
        <Row
          title="Status"
          subtitle={status.kind === 'error' ? status.message : undefined}
          value={
            <SettingsStatus tone={syncStatusTone(status, pending)} role="status">
              {syncStatusLabel(status, pending)}
            </SettingsStatus>
          }
          trailing={status.kind === 'error' ? <Button variant="plain" onClick={() => void account.syncNow()}>Retry</Button> : undefined}
        />
        {showMediaNotice && mediaNotice && (
          <Row
            title="Media"
            subtitle={mediaNotice.message}
            trailing={
              <Button variant="plain" onClick={() => account.dismissMediaNotice?.()}>
                Dismiss
              </Button>
            }
          />
        )}
        <Row title="Sync now" tone="accent" disabled={status.kind === 'syncing'} onClick={() => void account.syncNow()} />
        {confirmSignOut ? (
          <Row
            title={`${plural(confirmSignOut, 'change')} not synced yet`}
            subtitle="They stay on this device and upload when you sign in again."
            trailing={
              <div className="row-confirm-actions">
                <Button variant="plain" onClick={() => account.cancelSignOut()}>Cancel</Button>
                <Button variant="destructive" onClick={() => void account.signOut(true)}>Sign out</Button>
              </div>
            }
          />
        ) : (
          <Row title="Sign out" tone="destructive" onClick={() => void account.signOut()} />
        )}
      </Group>
    </SettingsSection>
  ) : (
    <SettingsSection
      ariaLabel="Account"
      footer="Optional. Flipwise works fully offline without an account."
      error={error || undefined}
    >
      <Group ariaLabel="Account">
        <Row
          title={phase === 'loading' ? 'Loading…' : phase === 'signingIn' ? 'Signing in…' : 'Sign in with Google'}
          subtitle="Sync cards, history and settings across devices"
          tone="accent"
          disabled={phase === 'loading' || phase === 'signingIn'}
          onClick={() => void account.signIn()}
        />
      </Group>
    </SettingsSection>
  );
}
