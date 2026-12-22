import { useEffect, useId, useMemo, useState } from 'react';
import { plural } from '../plural';
import {
  dailyBackupFilename,
  formatBackupSize,
  type DailyBackupSummary,
} from '../safety/dailyBackup';
import type { PersistenceStatus } from '../sync/persist';
import {
  Button,
  ChevronRight,
  Group,
  NavRow,
  Row,
  SectionFooter,
  Select,
  Switch,
  type SelectOption,
} from '../ui';
import { SettingsSection } from '../settingsPages/settingsUi';
import { decodeBackup, downloadFile, encodeBackup, type LibraryBackup } from './backup';
import type { ImportedData } from './types';

const RESTORE_CONFIRM =
  'Replace this library, review history, and study settings with the backup? Deletions can sync to your other devices.';

export interface DailyBackupControls {
  list: () => Promise<DailyBackupSummary[]>;
  readPayload: (day: string) => Promise<string | null>;
  subscribe?: (listener: () => void) => () => void;
}

export function DataSettings({
  data,
  showDemo,
  onShowDemo,
  demoReviewCount = 0,
  onClearDemoHistory,
  backup,
  persistenceStatus,
}: {
  data: ImportedData;
  backup?: {
    read: () => Promise<LibraryBackup>;
    restore: (backup: LibraryBackup) => Promise<void>;
    daily?: DailyBackupControls;
  };
  persistenceStatus?: PersistenceStatus;
  showDemo: boolean;
  onShowDemo: (show: boolean) => void;
  demoReviewCount?: number;
  onClearDemoHistory?: () => void;
}) {
  const [subject, setSubject] = useState<string>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [dailyList, setDailyList] = useState<DailyBackupSummary[]>([]);
  const demoLabelId = useId();
  const daily = backup?.daily;

  useEffect(() => {
    if (!daily) {
      setDailyList([]);
      return;
    }
    let active = true;
    const refresh = () => {
      void daily.list().then((items) => {
        if (active) setDailyList(items);
      }).catch(() => undefined);
    };
    refresh();
    const stop = daily.subscribe?.(refresh);
    return () => {
      active = false;
      stop?.();
    };
  }, [daily]);

  const subjectOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: 'all', label: 'All subjects' },
      ...data.subjects.map((s) => ({
        value: s.id,
        label: s.name,
        subtitle: s.collectionLabel,
      })),
    ],
    [data.subjects],
  );

  // Keep selected value valid if subjects list changes
  const activeSubject =
    subject === 'all' || data.subjects.some((s) => s.id === subject)
      ? subject
      : 'all';

  const download = async () => {
    setBusy(true);
    setError('');
    try {
      const { exportPackage } = await import('./package');
      const scopedData: ImportedData =
        activeSubject === 'all'
          ? data
          : {
              ...data,
              subjects: data.subjects.filter((s) => s.id === activeSubject),
            };
      const bytes = exportPackage(scopedData, await (await import('./sql')).loadSQL());
      downloadFile(new Blob([new Uint8Array(bytes)]), 'Flipwise.apkg');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const backupAction = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const canExport = !busy && data.subjects.length > 0;

  return (
    <section aria-label="Data" className="settings-section">
      <div className="settings-group-stack settings-sections">
        <SettingsSection title="Import">
          <Group ariaLabel="Add cards">
            <NavRow
              href="#/add"
              title="Add cards"
              subtitle="Paste from your AI or import an Anki package"
            />
          </Group>
        </SettingsSection>

        <SettingsSection title="Export">
          <Group ariaLabel="Export" overflowVisible>
            <Row
              title="Subject"
              trailing={
                <Select
                  ariaLabel="Export subject"
                  options={subjectOptions}
                  value={activeSubject}
                  onChange={setSubject}
                  disabled={data.subjects.length === 0}
                />
              }
            />
            <Row
              title="Export Anki package (.apkg)"
              tone="accent"
              disabled={!canExport}
              onClick={() => void download()}
            />
          </Group>
        </SettingsSection>

        {backup && (
          <SettingsSection title="Backup">
            <Group ariaLabel="Backup">
              <Row title="Download full backup" disabled={busy} onClick={() => void backupAction(async () => {
                const text = encodeBackup(await backup.read());
                downloadFile(new Blob([text], { type: 'application/json' }), 'Flipwise.backup.json');
              })} />
              <Row stacked title="Restore from backup" trailing={
                <input className="backup-input" aria-label="Restore from backup" type="file" accept=".json,application/json" disabled={busy}
                  onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (!file) return;
                    void backupAction(async () => {
                      const parsed = decodeBackup(await file.text());
                      if (window.confirm(RESTORE_CONFIRM)) {
                        await backup.restore(parsed);
                      }
                    });
                  }}
                />
              } />
            </Group>
            {persistenceStatus === 'denied' && (
              <SectionFooter>
                This browser didn’t grant persistent storage and may clear site data (for example
                Safari after inactivity). Download a backup file to keep a copy off this device.
              </SectionFooter>
            )}
          </SettingsSection>
        )}

        {backup?.daily && (
          <SettingsSection title="Automatic daily backups">
            <Group ariaLabel="Automatic daily backups">
              {dailyList.length === 0 ? (
                <Row
                  title="No automatic backups yet"
                  subtitle="Saved once a day on this device (last 7 kept)."
                />
              ) : (
                dailyList.map((item) => (
                  <Row
                    stacked
                    key={item.day}
                    title={item.day}
                    subtitle={`${plural(item.cards, 'card')} · ${plural(item.reviews, 'review')} · ${formatBackupSize(item.bytes)}`}
                    trailing={
                      <div className="daily-backup-actions">
                        <Button
                          variant="plain"
                          disabled={busy}
                          ariaLabel={`Download backup from ${item.day}`}
                          onClick={() => void backupAction(async () => {
                            const payload = await backup.daily!.readPayload(item.day);
                            if (!payload) throw new Error('This daily backup is no longer available.');
                            downloadFile(
                              new Blob([payload], { type: 'application/json' }),
                              dailyBackupFilename(item.day),
                            );
                          })}
                        >
                          Download
                        </Button>
                        <Button
                          variant="plain"
                          disabled={busy}
                          ariaLabel={`Restore backup from ${item.day}`}
                          onClick={() => void backupAction(async () => {
                            const payload = await backup.daily!.readPayload(item.day);
                            if (!payload) throw new Error('This daily backup is no longer available.');
                            const parsed = decodeBackup(payload);
                            if (window.confirm(RESTORE_CONFIRM)) {
                              await backup.restore(parsed);
                            }
                          })}
                        >
                          Restore
                        </Button>
                      </div>
                    }
                  />
                ))
              )}
            </Group>
            <SectionFooter>
              Saved automatically at most once a day on this device (last 7 kept). Stored locally
              only — never synced to the cloud and never includes AI keys.
            </SectionFooter>
          </SettingsSection>
        )}

        <details className="disclosure">
          <summary className="disclosure-summary">
            <span>Advanced</span>
            <ChevronRight size={15} className="disclosure-chevron" />
          </summary>
          <Group ariaLabel="Demo data and coding agents">
            <Row
              title="Show demo decks"
              titleId={demoLabelId}
              trailing={
                <Switch
                  checked={showDemo}
                  onChange={onShowDemo}
                  labelledBy={demoLabelId}
                />
              }
            />

            {demoReviewCount > 0 && onClearDemoHistory ? (
              confirmClear ? (
                <Row
                  title={`Clear ${demoReviewCount.toLocaleString()} demo reviews?`}
                  subtitle="Your real review history is kept."
                  trailing={
                    <div className="row-confirm-actions">
                      <Button
                        variant="plain"
                        onClick={() => setConfirmClear(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={() => {
                          setConfirmClear(false);
                          onClearDemoHistory();
                        }}
                      >
                        Clear
                      </Button>
                    </div>
                  }
                />
              ) : (
                <Row
                  title="Clear demo history"
                  subtitle={`${demoReviewCount.toLocaleString()} demo reviews · real reviews kept`}
                  tone="destructive"
                  onClick={() => setConfirmClear(true)}
                />
              )
            ) : (
              <Row
                title="Clear demo history"
                value="Cleared"
              />
            )}

            <NavRow
              href="#/add/advanced"
              title="Make decks with coding agents"
              subtitle="Prompts and skill for Obsidian & notes"
            />
          </Group>
        </details>
      </div>

      {busy && (
        <SectionFooter>
          <span role="status">Working with your file…</span>
        </SectionFooter>
      )}
      {error && (
        <SectionFooter className="section-footer-error">
          <span role="alert">{error}</span>
        </SectionFooter>
      )}
    </section>
  );
}
