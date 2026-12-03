import { useId, useMemo, useState } from 'react';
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
import type { ImportedData } from './types';

export function DataSettings({
  data,
  showDemo,
  onShowDemo,
  demoReviewCount = 0,
  onClearDemoHistory,
}: {
  data: ImportedData;
  showDemo: boolean;
  onShowDemo: (show: boolean) => void;
  demoReviewCount?: number;
  onClearDemoHistory?: () => void;
}) {
  const [subject, setSubject] = useState<string>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const demoLabelId = useId();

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
      const filename = 'Flipwise.apkg';

      const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
          <span role="status">Preparing export…</span>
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
