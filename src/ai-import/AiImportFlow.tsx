import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  fixDoubleEscapedMath,
  parseCardText,
  type ExistingSubjectRef,
} from '../anki/cardText';
import { mergeImport, type ImportedData } from '../anki/types';
import { Ambient } from '../gradient/Ambient';
import { plural } from '../plural';
import type { ReviewEvent } from '../reviewLog';
import {
  Button,
  CheckIcon,
  ChevronRight,
  CopyIcon,
  Group,
  NavRow,
  Row,
  SectionFooter,
  SectionHeader,
  SparklesIcon,
  SubjectTile,
} from '../ui';
import { splitSections } from '../sources/source';
import { splitAiExport } from './aiExport';
import { ImportPreview } from './ImportPreview';
import { saveImportedNotes, type SavedNotes } from './saveNotes';
import { AI_IMPORT_PROMPT } from './prompt';

const DRAFT_KEY = 'flipwise.ai-import-draft.v1';

const AI_PROVIDERS = [
  { name: 'ChatGPT', href: 'https://chatgpt.com/' },
  { name: 'Claude', href: 'https://claude.ai/' },
  { name: 'Gemini', href: 'https://gemini.google.com/' },
] as const;

const EXPLAINER_STEPS = [
  {
    num: '1',
    title: 'Paste prompt & answer',
    detail: 'ChatGPT, Claude or Gemini asks about your courses',
  },
  {
    num: '2',
    title: 'Attach slide PDFs',
    detail: 'One lecture at a time; long decks split into parts',
  },
  {
    num: '3',
    title: 'Add the .md file here',
    detail: 'Cards to preview, plus clean notes of the slides',
  },
] as const;

function readDraft(): string {
  try {
    return sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeDraft(text: string): void {
  try {
    if (text) sessionStorage.setItem(DRAFT_KEY, text);
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // ignore storage errors
  }
}

export interface AiImportFlowProps {
  initialDraft?: string;
  existing: ImportedData | null;
  events: ReviewEvent[];
  /** `base`: the `existing` blob `data` was merged from, so storage can rebase onto newer data. */
  onCommit: (data: ImportedData, events: ReviewEvent[], base?: ImportedData | null) => Promise<void>;
  /** Called when the user finishes after a successful import (e.g. close sheet or advance onboarding). */
  onDone?: () => void;
  /** Label for the post-import primary button. */
  doneLabel?: string;
  /** Reports the current step so a host (e.g. a Sheet) can drop its own close button on 'done'. */
  onStepChange?: (step: 'compose' | 'preview' | 'done') => void;
  /** Optional callback to open the legacy coding-agent / Obsidian guide (used inside onboarding). */
  onOpenAdvanced?: () => void;
  /** Optional callback to switch to .apkg import (used inside the Subjects sheet). */
  onOpenApkg?: () => void;
  /** Render plain cards without <Ambient> (used when embedded on the full-screen onboarding stage). */
  plainHero?: boolean;
}

export function AiImportFlow({
  initialDraft,
  existing,
  events,
  onCommit,
  onDone,
  doneLabel = 'Go to subjects',
  onStepChange,
  onOpenAdvanced,
  onOpenApkg,
  plainHero = false,
}: AiImportFlowProps) {
  const [draft, setDraft] = useState<string>(() => initialDraft ?? readDraft());
  const [debouncedDraft, setDebouncedDraft] = useState<string>(draft);
  const [sourceName, setSourceName] = useState<string>('AI cards');
  const [applySubjectMerges, setApplySubjectMerges] = useState<boolean>(false);
  const [previewOverride, setPreviewOverride] = useState<ImportedData | null>(null);
  const [step, setStep] = useState<'compose' | 'preview' | 'done'>('compose');
  const onStepChangeRef = useRef(onStepChange);
  onStepChangeRef.current = onStepChange;
  useEffect(() => onStepChangeRef.current?.(step), [step]);
  const [importedData, setImportedData] = useState<ImportedData | null>(null);
  const [savedNotes, setSavedNotes] = useState<SavedNotes | null>(null);

  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [commitError, setCommitError] = useState('');
  const [fileError, setFileError] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualPromptRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    if (initialDraft === undefined) writeDraft(draft);
    const id = window.setTimeout(() => setDebouncedDraft(draft), 180);
    return () => window.clearTimeout(id);
  }, [draft, initialDraft]);

  useEffect(() => {
    if (copyFallback) {
      manualPromptRef.current?.focus();
      manualPromptRef.current?.select();
    }
  }, [copyFallback]);

  const existingSubjects: ExistingSubjectRef[] = useMemo(
    () =>
      (existing?.subjects ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        collectionLabel: s.collectionLabel,
      })),
    [existing],
  );

  const split = useMemo(() => splitAiExport(debouncedDraft), [debouncedDraft]);
  const parsed = useMemo(() => {
    if (!debouncedDraft.trim()) return null;
    return parseCardText(split.cards, {
      packageName: sourceName,
      existingSubjects,
      applySubjectMerges,
    });
  }, [debouncedDraft, split, sourceName, existingSubjects, applySubjectMerges]);
  const noteSlides = useMemo(() => (split.notes ? splitSections(split.notes).length : 0), [split]);

  const activePreview = previewOverride ?? parsed?.data ?? null;
  const merged = useMemo(
    () => (activePreview ? mergeImport(existing, activePreview, events) : null),
    [existing, activePreview, events],
  );

  const handleCopyPrompt = async () => {
    setCopyFallback(false);
    try {
      await navigator.clipboard.writeText(AI_IMPORT_PROMPT);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
      setCopyFallback(true);
    }
  };

  const handleTextFile = async (file?: File) => {
    if (!file) return;
    setFileError('');
    if (!/\.(txt|md|text)$/i.test(file.name) && file.type && !file.type.startsWith('text/')) {
      setFileError('Choose the .md file from your AI (or paste its text).');
      return;
    }
    try {
      const content = await file.text();
      setSourceName(file.name);
      setDraft(content);
      setDebouncedDraft(content);
      setPreviewOverride(null);
      const immediate = parseCardText(splitAiExport(content).cards, {
        packageName: file.name,
        existingSubjects,
        applySubjectMerges,
      });
      if (immediate.data) {
        setStep('preview');
      }
    } catch (e) {
      setFileError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  };

  const openPreview = (override?: ImportedData) => {
    setCommitError('');
    if (override) {
      setPreviewOverride(override);
      setStep('preview');
      return;
    }
    // Re-parse latest draft synchronously in case user clicked before debounce settled.
    const immediate = parseCardText(splitAiExport(draft).cards, {
      packageName: sourceName,
      existingSubjects,
      applySubjectMerges,
    });
    setDebouncedDraft(draft);
    if (immediate.data) {
      setPreviewOverride(null);
      setStep('preview');
    }
  };

  const handleConfirm = async () => {
    if (!merged || !activePreview || busy) return;
    setBusy(true);
    setCommitError('');
    try {
      await onCommit(merged.data, events, existing);
      setSavedNotes(await saveImportedNotes(draft, activePreview, sourceName).catch(() => null));
      setImportedData(activePreview);
      setDraft('');
      setDebouncedDraft('');
      setPreviewOverride(null);
      if (initialDraft === undefined) writeDraft('');
      setStep('done');
    } catch (e) {
      setCommitError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'done' && importedData) {
    const totalCards = importedData.subjects.reduce((sum, s) => sum + s.total, 0);
    return (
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
              <h2 className="import-done-title">Cards added</h2>
              <p className="import-done-sub tabular">
                {plural(totalCards, 'card')} · {plural(importedData.subjects.length, 'course')}
              </p>
              {savedNotes && (
                <p className="import-done-sub tabular">
                  {savedNotes.status === 'unchanged'
                    ? 'Notes already up to date'
                    : `Notes ${savedNotes.status === 'replaced' ? 'updated' : 'saved'} · ${plural(savedNotes.slides, 'slide')}`}
                </p>
              )}
            </div>
          </div>
        </Group>

        <section aria-label="Imported courses">
          <SectionHeader title="Added courses" />
          <Group inset="icons" ariaLabel="Imported courses">
            {importedData.subjects.map((s) => (
              <Row
                key={s.id}
                leading={<SubjectTile subjectId={s.id} name={s.name} />}
                title={s.name}
                subtitle={
                  s.collectionLabel
                    ? `${s.collectionLabel} · ${plural(s.lectures.length, 'lecture')}`
                    : plural(s.lectures.length, 'lecture')
                }
                value={plural(s.total, 'card')}
              />
            ))}
          </Group>
        </section>

        <div className="ai-done-actions">
          {onDone ? (
            <Button variant="primary" size="full" onClick={onDone}>
              {doneLabel}
            </Button>
          ) : (
            <Button variant="primary" size="full" href="#/subjects">
              {doneLabel}
            </Button>
          )}
          <Button
            variant="plain"
            size="full"
            onClick={() => {
              setImportedData(null);
              setStep('compose');
            }}
          >
            Import another lecture
          </Button>
        </div>
      </div>
    );
  }

  if (step === 'preview' && activePreview && merged) {
    return (
      <div className="section-stack">
        {commitError && (
          <p className="inline-notice inline-notice-error" role="alert">
            {commitError}
          </p>
        )}
        <ImportPreview
          preview={activePreview}
          existing={existing}
          report={merged.report}
          busy={busy}
          onConfirm={() => void handleConfirm()}
          onBack={() => {
            setPreviewOverride(null);
            setStep('compose');
          }}
        />
      </div>
    );
  }

  const hasDraft = draft.trim().length > 0;
  const liveReady = Boolean(parsed?.data);
  const shownErrors = parsed?.errors.slice(0, 6) ?? [];
  const hiddenErrorCount = Math.max(0, (parsed?.errors.length ?? 0) - shownErrors.length);

  return (
    <div className="section-stack ai-import-flow">
      {/* Hero box with animated 3-step explainer */}
      <section
        className={plainHero ? 'ob-card ai-import-hero' : 'group hero-surface ai-import-hero'}
        aria-label="How AI import works"
      >
        {!plainHero && <Ambient scrim={0.82} scrimPx={800} />}
        <div className="ai-hero-head">
          <span className="ai-hero-badge" aria-hidden="true">
            <SparklesIcon size={18} />
          </span>
          <div className="ai-hero-copy">
            <h3 className="ai-hero-title">Make cards from your slides</h3>
            <p className="ai-hero-sub">
              Your AI asks a few quick questions, then turns each lecture PDF into one .md file: clean cards plus notes of the slides.
            </p>
          </div>
        </div>

        <ol className="ai-steps-strip" aria-label="Three steps">
          {EXPLAINER_STEPS.map((s, idx) => (
            <li
              key={s.num}
              className="ai-step-card"
              style={{ '--step-i': idx } as CSSProperties}
            >
              <span className="ai-step-pill" aria-hidden="true">{s.num}</span>
              <div className="ai-step-text">
                <span className="ai-step-title">{s.title}</span>
                <span className="ai-step-detail">{s.detail}</span>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Step 1: Copy master prompt */}
      <section aria-label="Step 1: Copy prompt" className="ai-section">
        <SectionHeader title="1 · Copy the prompt" />
        <Group divider={false} padded className="ai-copy-card">
          <Button
            variant="primary"
            size="full"
            className={`ai-copy-btn${copied ? ' is-copied' : ''}`}
            onClick={() => void handleCopyPrompt()}
          >
            <span className="ai-copy-label" key={copied ? 'copied' : 'copy'}>
              {copied ? <CheckIcon size={17} /> : <CopyIcon size={16} />}
              <span>{copied ? 'Copied' : 'Copy prompt'}</span>
            </span>
          </Button>
          <span className="sr-only" role="status">
            {copied ? 'Prompt copied to clipboard.' : ''}
          </span>

          <div className="ai-provider-row" aria-label="Open an AI chat">
            <span className="ai-provider-label">Open in:</span>
            <div className="ai-provider-links">
              {AI_PROVIDERS.map((p) => (
                <a
                  key={p.name}
                  className="ai-provider-chip"
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {p.name}
                  <ChevronRight size={13} aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>

          {copyFallback && (
            <div className="ai-manual-wrap">
              <p className="inline-notice" role="status">
                Clipboard access was blocked. Select and copy the prompt below.
              </p>
              <textarea
                ref={manualPromptRef}
                className="ai-manual-textarea"
                aria-label="Prompt to copy manually"
                readOnly
                value={AI_IMPORT_PROMPT}
              />
            </div>
          )}

          <details className="ai-prompt-disclosure">
            <summary className="ai-disclosure-summary">
              <span>What does the prompt say?</span>
              <ChevronRight size={15} className="ai-disclosure-chevron" />
            </summary>
            <pre className="ai-prompt-preview">{AI_IMPORT_PROMPT}</pre>
          </details>
        </Group>
        <SectionFooter>
          Big lecture? The AI splits it into ~25-card parts. Say “next” for each part — you can paste multiple parts together below.
        </SectionFooter>
      </section>

      {/* Step 2: Paste result or upload .txt */}
      <section aria-label="Step 2: Paste cards" className="ai-section">
        <SectionHeader
          title="2 · Add the file or paste it"
          action={
            hasDraft ? (
              <Button
                variant="plain"
                className="btn-compact"
                onClick={() => {
                  setDraft('');
                  setDebouncedDraft('');
                  setSourceName('AI cards');
                  setFileError('');
                  setPreviewOverride(null);
                }}
              >
                Clear
              </Button>
            ) : undefined
          }
        />

        <div
          className={`group ai-paste-box${dragActive ? ' is-drag-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleTextFile(e.dataTransfer.files[0]);
          }}
        >
          <textarea
            className="ai-paste-textarea"
            aria-label="Paste the AI's file"
            spellCheck={false}
            placeholder={'FLIPWISE CARDS v1\n\n# Deck: Spring 2027::Cell Biology::L03 Mitochondria\n\nQ: What is the main function of mitochondria?\nA: They produce most of the cell\'s ATP.\n\nEND FLIPWISE CARDS'}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setFileError('');
              setPreviewOverride(null);
            }}
          />

          <div className="ai-paste-toolbar">
            <input
              ref={fileInputRef}
              hidden
              type="file"
              aria-label="Upload the AI's .md file"
              accept=".md,.txt,text/markdown,text/plain"
              onChange={(e) => {
                void handleTextFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              className="btn-compact ai-upload-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              Choose .md file
            </Button>
            <span className="ai-paste-hint">or paste from your AI</span>
          </div>
        </div>

        {fileError && (
          <p className="inline-notice inline-notice-error" role="alert">
            {fileError}
          </p>
        )}

        {/* Live parse feedback */}
        {parsed && (
          <div className="ai-validation" aria-live="polite">
            {liveReady && parsed.data && (
              <div className="ai-status-pill ai-status-ok" role="status">
                <CheckIcon size={15} />
                <span className="tabular">
                  Found {plural(parsed.cardCount, 'card')} across {plural(parsed.deckCount, 'lecture')}
                  {noteSlides > 0 && ` · notes for ${plural(noteSlides, 'slide')}`}
                </span>
              </div>
            )}

            {noteSlides > 0 && (
              <p className="ai-warn-note">
                {liveReady
                  ? 'Notes are kept on this device only and are not synced.'
                  : 'Notes need the card block too, so Flipwise knows which course they belong to.'}
              </p>
            )}

            {parsed.hasDoubleEscapedMath && (
              <div className="ai-fix-banner" role="note">
                <span>Math looks double-escaped (e.g. <code>\\frac</code>).</span>
                <Button
                  variant="secondary"
                  className="btn-compact"
                  onClick={() => {
                    const fixed = fixDoubleEscapedMath(draft);
                    setDraft(fixed);
                    setDebouncedDraft(fixed);
                  }}
                >
                  Fix automatically
                </Button>
              </div>
            )}

            {parsed.subjectMatches.length > 0 && !applySubjectMerges && (
              <div className="ai-fix-banner" role="note">
                <span>
                  “{parsed.subjectMatches[0].incomingCourse}” matches your course “{parsed.subjectMatches[0].existingName}”.
                </span>
                <Button
                  variant="secondary"
                  className="btn-compact"
                  onClick={() => setApplySubjectMerges(true)}
                >
                  Merge into {parsed.subjectMatches[0].existingName}
                </Button>
              </div>
            )}

            {shownErrors.length > 0 && (
              <div className="ai-error-box" role="alert">
                <ul className="ai-error-list">
                  {shownErrors.map((err, i) => (
                    <li key={`${err.line ?? 0}:${err.code}:${i}`}>{err.message}</li>
                  ))}
                </ul>
                {hiddenErrorCount > 0 && (
                  <p className="ai-error-more">…and {plural(hiddenErrorCount, 'more issue')}.</p>
                )}
              </div>
            )}

            {parsed.truncated && parsed.recoverableData && parsed.recoverableCount > 0 && (
              <Button
                variant="secondary"
                size="full"
                onClick={() => openPreview(parsed.recoverableData!)}
              >
                Import the {plural(parsed.recoverableCount, 'complete card')}
              </Button>
            )}

            {parsed.warnings.length > 0 && !parsed.errors.length && (
              <p className="ai-warn-note">
                {parsed.warnings[0].message}
              </p>
            )}
          </div>
        )}

        <Button
          variant="primary"
          size="full"
          disabled={!liveReady}
          onClick={() => openPreview()}
        >
          Preview cards
        </Button>
      </section>

      {/* Secondary / Advanced routes (additive: keeps Anki .apkg and Obsidian skill accessible) */}
      <details className="ai-advanced-disclosure">
        <summary className="ai-disclosure-summary">
          <span>Other ways to import (Anki .apkg &amp; coding agents)</span>
          <ChevronRight size={15} className="ai-disclosure-chevron" />
        </summary>
        <div className="ai-advanced-body">
          <Group ariaLabel="Other import options">
            {onOpenApkg ? (
              <Row
                title="Import Anki package (.apkg)"
                subtitle="Bring an existing Anki deck with scheduling history"
                onClick={onOpenApkg}
                trailing={<ChevronRight size={15} className="row-chevron" />}
              />
            ) : (
              <NavRow
                href="#/add"
                title="Import Anki package (.apkg)"
                subtitle="Bring an existing Anki deck with scheduling history"
              />
            )}
            {onOpenAdvanced ? (
              <Row
                title="Coding agents & Obsidian skill"
                subtitle="Portable Python deck-maker skill for vaults"
                onClick={onOpenAdvanced}
                trailing={<ChevronRight size={15} className="row-chevron" />}
              />
            ) : (
              <NavRow
                href="#/add/advanced"
                title="Coding agents & Obsidian skill"
                subtitle="Portable Python deck-maker skill for vaults"
              />
            )}
          </Group>
        </div>
      </details>
    </div>
  );
}
