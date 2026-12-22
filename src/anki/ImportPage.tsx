import { useId, useMemo, useRef, useState } from 'react';
import { splitAiExport } from '../ai-import/aiExport';
import { ImportPreview } from '../ai-import/ImportPreview';
import { saveImportedNotes } from '../ai-import/saveNotes';
import { Ambient } from '../gradient/Ambient';
import { plural } from '../plural';
import type { ReviewEvent } from '../reviewLog';
import {
  Button,
  CheckIcon,
  ChevronRight,
  Group,
  NavRow,
  PageHeader,
  Row,
  SectionHeader,
  SparklesIcon,
  SubjectTile,
  Switch,
} from '../ui';
import { parseCardText } from './cardText';
import { parseInWorker } from './parseInWorker';
import { allCards, mergeImport, mergeReviews, type ImportedData } from './types';

export function ImportPage({
  existing,
  events,
  onCommit,
  onDone,
  onOpenAiImport,
  back,
  plainHero = false,
}: {
  existing: ImportedData | null;
  events: ReviewEvent[];
  /** `base`: the `existing` blob `data` was merged from, so storage can rebase onto newer data. */
  onCommit: (data: ImportedData, events: ReviewEvent[], base?: ImportedData | null) => Promise<void>;
  /** Embedded use (onboarding): replaces "Go to subjects" with a continue action. */
  onDone?: () => void;
  /** Opens the "Import with your AI" sheet from the Import page. */
  onOpenAiImport?: () => void;
  /** Routed use: where the back link goes (Subjects or Settings, whichever opened Import). */
  back?: { href: string; label: string };
  /** Render plain cards without <Ambient> (used when embedded on the full-screen onboarding stage). */
  plainHero?: boolean;
}) {
  const [preview, setPreview] = useState<ImportedData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [history, setHistory] = useState(false);
  const [filename, setFilename] = useState('');
  /** A two-part AI file: its notes are saved with the cards. */
  const [notesText, setNotesText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const historyLabelId = useId();

  const select = async (file?: File) => {
    if (!file || busy) return;
    setBusy(true);
    setFilename(file.name);
    setError('');
    setPreview(null);
    setNotesText('');
    setDone(false);
    try {
      if (/\.(txt|md|text)$/i.test(file.name)) {
        const text = await file.text();
        setNotesText(text);
        const res = parseCardText(splitAiExport(text).cards, {
          packageName: file.name,
          existingSubjects: existing?.subjects,
        });
        if (!res.data) {
          throw new Error(res.errors[0]?.message ?? 'Could not parse card text file.');
        }
        setPreview(res.data);
      } else if (/\.(apkg|colpkg)$/i.test(file.name)) {
        setPreview(
          await parseInWorker(new Uint8Array(await file.arrayBuffer()), file.name),
        );
      } else {
        throw new Error('Choose an .apkg, .colpkg or Flipwise .txt or .md file.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const merged = useMemo(
    () => (preview ? mergeImport(existing, preview, events, history) : null),
    [existing, preview, events, history],
  );

  const confirm = async () => {
    if (!merged || !preview || busy) return;
    setBusy(true);
    setError('');
    try {
      await onCommit(
        merged.data,
        history ? mergeReviews(events, preview.revlog) : events,
        existing,
      );
      if (notesText) await saveImportedNotes(notesText, preview, filename).catch(() => null);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const cards = preview?.subjects.reduce((sum, s) => sum + s.total, 0) ?? 0;

  return (
    <div className="section-stack import-page">
      <PageHeader
        backHref={back?.href}
        backLabel={back?.label}
        title="Add cards"
        subtitle="Make cards with your AI, or import an Anki package or Flipwise .txt file while keeping your progress."
      />

      {error && (
        <p className="inline-notice inline-notice-error" role="alert">
          {error}
        </p>
      )}
      {busy && (
        <p className="inline-notice" role="status">
          {preview ? 'Saving your collection…' : 'Reading file…'}
        </p>
      )}

      {done && preview ? (
        <div className="section-stack">
          <Group
            divider={false}
            ariaLabel="Import complete"
            className={plainHero ? 'import-done-hero' : 'hero-surface import-done-hero'}
          >
            {!plainHero && <Ambient scrim={0.7} scrimPx={340} />}
            <div className="import-done-body">
              <span className="import-done-badge" aria-hidden="true">
                <CheckIcon size={20} />
              </span>
              <div className="import-done-text">
                <h2 className="import-done-title">Import complete</h2>
                <p className="import-done-sub tabular">
                  {plural(cards, 'card')} · {plural(preview.subjects.length, 'course')} · {plural(preview.notes, 'note')}
                </p>
              </div>
            </div>
          </Group>

          <section aria-label="Imported courses">
            <SectionHeader title="Imported courses" />
            <Group inset="icons" ariaLabel="Imported courses">
              {preview.subjects.map((s) => (
                <Row
                  key={s.id}
                  leading={
                    <SubjectTile subjectId={s.id} name={s.name} />
                  }
                  title={s.name}
                  subtitle={
                    s.collectionLabel
                      ? `${s.collectionLabel} · ${plural(s.lectures.length, 'lecture')}`
                      : `${plural(s.lectures.length, 'lecture')}`
                  }
                  value={`${plural(s.total, 'card')}`}
                />
              ))}
            </Group>
          </section>

          {onDone ? (
            <Button variant="primary" size="full" onClick={onDone}>
              Continue
            </Button>
          ) : (
            <Button variant="primary" size="full" href="#/subjects">
              Go to subjects
            </Button>
          )}
        </div>
      ) : (
        <>
          {!preview && onOpenAiImport && (
            <button
              type="button"
              className="group hero-surface ai-entry-hero"
              onClick={onOpenAiImport}
            >
              <Ambient scrim={0.78} scrimPx={540} />
              <span className="ai-entry-badge" aria-hidden="true">
                <SparklesIcon size={20} />
              </span>
              <span className="ai-entry-copy">
                <span className="ai-entry-title">Import with your AI</span>
                <span className="ai-entry-sub">
                  ChatGPT, Claude or Gemini
                </span>
              </span>
              <ChevronRight size={18} className="ai-entry-chevron" />
            </button>
          )}

          <section
            className="group import-drop"
            aria-label="Choose package or text file"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void select(e.dataTransfer.files[0]);
            }}
          >
            <p className="import-drop-title">Drop an Anki package or card .txt file here</p>
            <input
              ref={input}
              hidden
              aria-label="Anki package or card text file"
              type="file"
              accept=".apkg,.colpkg,.txt,.md"
              disabled={busy}
              onChange={(e) => {
                void select(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              Choose file
            </Button>
            <p className="import-filename" role="status">
              {filename || '.apkg, .colpkg, .txt or .md'}
            </p>
          </section>

          {preview && merged && (
            <ImportPreview
              preview={preview}
              existing={existing}
              report={merged.report}
              busy={busy}
              onConfirm={() => void confirm()}
              onBack={() => {
                setPreview(null);
                setFilename('');
              }}
              backLabel="Choose another"
              extra={
                (preview.revlog.length > 0 || allCards(preview).some(c => c.ankiSchedule && c.ankiSchedule.type !== 0)) ? (
                  <Group ariaLabel="Review history option">
                    <Row
                      title="Keep my Anki progress"
                      titleId={historyLabelId}
                      subtitle={`Merge ${plural(preview.revlog.length, 'review')} while preserving local history`}
                      trailing={
                        <Switch
                          checked={history}
                          onChange={setHistory}
                          disabled={busy}
                          labelledBy={historyLabelId}
                        />
                      }
                    />
                  </Group>
                ) : undefined
              }
            />
          )}

          {!preview && (
            <section aria-label="Create decks">
              <SectionHeader title="Advanced" />
              <Group ariaLabel="Create decks with AI">
                <NavRow
                  href="#/add/advanced"
                  title="Make decks with AI (coding agents & Obsidian)"
                  subtitle="Portable Python skill for Obsidian vaults or lecture notes"
                />
              </Group>
            </section>
          )}
        </>
      )}
    </div>
  );
}
