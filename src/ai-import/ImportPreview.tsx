import { DuplicateWarning } from '../ai/DuplicateWarning';
import { useMemo } from 'react';
import { CardContent } from '../anki/content';
import { allCards, type ImportReport, type ImportedCard, type ImportedData } from '../anki/types';
import { plural } from '../plural';
import { Button, ChevronDown, Group, SectionFooter, SectionHeader, SubjectTile } from '../ui';

export function ImportPreview({
  preview,
  existing,
  report,
  busy = false,
  onConfirm,
  onBack,
  backLabel = 'Edit text',
  extra,
}: {
  preview: ImportedData;
  existing?: ImportedData | null;
  report: ImportReport;
  busy?: boolean;
  onConfirm: () => void;
  onBack?: () => void;
  backLabel?: string;
  /** Optional extra controls rendered above Confirm (e.g. Anki review history toggle). */
  extra?: React.ReactNode;
}) {
  const totalCards = useMemo(
    () => preview.subjects.reduce((sum, s) => sum + s.total, 0),
    [preview.subjects],
  );
  const totalLectures = useMemo(
    () => preview.subjects.reduce((sum, s) => sum + s.lectures.length, 0),
    [preview.subjects],
  );

  // First 3 cards sorted by queuePosition so math/formatting errors are visible before import.
  const samples: ImportedCard[] = useMemo(() => {
    const cards = allCards(preview);
    return [...cards]
      .sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))
      .slice(0, 3);
  }, [preview]);

  const summaryParts = [
    report.new > 0 ? `${plural(report.new, 'new card')}` : null,
    report.updated > 0 ? `${report.updated} updated` : null,
    report.unchanged > 0 ? `${report.unchanged} unchanged` : null,
  ].filter(Boolean);

  return (
    <div className="section-stack ai-preview-stack">
      <section aria-label="Import summary">
        <SectionHeader
          title={preview.packageName}
          action={
            onBack ? (
              <Button variant="plain" className="btn-compact" onClick={onBack}>
                {backLabel}
              </Button>
            ) : undefined
          }
        />
        <Group divider={false} padded>
          <p className="import-summary-headline tabular">
            <strong>{summaryParts.length > 0 ? summaryParts.join(' · ') : plural(totalCards, 'card')}</strong>
          </p>
          <p className="import-summary-sub tabular">
            {plural(preview.subjects.length, 'course')} · {plural(totalLectures, 'lecture')} · {plural(totalCards, 'card')} total
          </p>
        </Group>
        {report.missing > 0 && (
          <SectionFooter>
            {report.missing} existing {report.missing === 1 ? 'card' : 'cards'} not in this import will stay untouched.
          </SectionFooter>
        )}
      </section>

      {existing && <DuplicateWarning incoming={preview.subjects} existing={existing.subjects} />}

      <section aria-label="Courses in import">
        <SectionHeader title="Decks" />
        <Group inset="icons" ariaLabel="Courses in import">
          {preview.subjects.map((s) => (
            <details key={s.id} className="import-course" open={preview.subjects.length <= 3}>
              <summary className="group-row group-row-interactive">
                <SubjectTile subjectId={s.id} name={s.name} />
                <span className="row-main">
                  <span className="row-title">{s.name}</span>
                  <span className="row-sub">
                    {s.collectionLabel ? `${s.collectionLabel} · ` : ''}
                    {plural(s.lectures.length, 'lecture')}
                  </span>
                </span>
                <span className="row-value tabular">{plural(s.total, 'card')}</span>
                <ChevronDown size={16} className="row-chevron import-course-chevron" />
              </summary>
              <ul className="import-lectures">
                {s.lectures.map((l) => (
                  <li className="group-row" key={l.id}>
                    <span className="row-main">
                      <span className="lesson-title">{l.title}</span>
                    </span>
                    <span className="row-value tabular">{l.cards.length}</span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </Group>
      </section>

      {samples.length > 0 && (
        <section aria-label="Sample cards">
          <SectionHeader title={`Sample cards (${samples.length} of ${totalCards})`} />
          <div className="ai-sample-list">
            {samples.map((c, idx) => (
              <div key={c.stableId || idx} className="group ai-sample-card">
                <div className="ai-sample-meta">
                  <span className="ai-sample-deck">{c.deckPath.split('::').slice(1).join(' › ') || c.deckPath}</span>
                  {c.tags.length > 0 && (
                    <span className="ai-sample-tags">{c.tags.slice(0, 3).join(' · ')}</span>
                  )}
                </div>
                <div className="ai-sample-side">
                  <span className="ai-sample-label">Q</span>
                  <div className="ai-sample-body">
                    <CardContent card={c} side="front" />
                  </div>
                </div>
                <div className="ai-sample-divider" aria-hidden="true" />
                <div className="ai-sample-side">
                  <span className="ai-sample-label">A</span>
                  <div className="ai-sample-body">
                    <CardContent card={c} side="back" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {preview.warnings.length > 0 && (
        <section aria-label="Import notes">
          <SectionHeader title="Notes" />
          <Group ariaLabel="Import warnings">
            {preview.warnings.map((w, i) => (
              <div key={`${i}:${w}`} className="group-row" role="note">
                <span className="row-sub">{w}</span>
              </div>
            ))}
          </Group>
        </section>
      )}

      {extra}

      <Button variant="primary" size="full" disabled={busy} onClick={onConfirm}>
        {busy ? 'Importing…' : `Confirm import (${plural(totalCards, 'card')})`}
      </Button>
    </div>
  );
}
