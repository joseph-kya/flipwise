import { useEffect, useRef, useState } from 'react';
import type { Subject } from '../demoSubjects';
import { cardDocuments, noteDocuments } from '../search/documents';
import { SettingsSection } from '../settingsPages/settingsUi';
import { Button, Group, Row, Switch } from '../ui';
import {
  buildSearchIndex,
  clearSearchIndex,
  embeddingModel,
  searchIndexProgress,
} from './embeddings';
import { estimatedRemaining, usage } from './providers';

export function EmbeddingSettings({
  subjects,
  enabled,
  available,
  onChange,
}: {
  subjects: readonly Subject[];
  enabled: boolean;
  available: boolean;
  onChange: (enabled: boolean) => Promise<void>;
}) {
  const request = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void (async () => {
      const entries = [...cardDocuments(subjects), ...(await noteDocuments())];
      const latest = await searchIndexProgress(entries);
      if (active && !request.current) setProgress(latest);
      const current = await usage('gemini', embeddingModel);
      if (active && !request.current) setCount(current.count);
    })().catch(() => {
      if (active) setNotice('Could not read the search index.');
    });
    return () => {
      active = false;
      request.current?.abort();
    };
  }, [enabled, subjects]);

  async function index() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setNotice('');
    try {
      const entries = [...cardDocuments(subjects), ...(await noteDocuments())];
      await buildSearchIndex(
        entries,
        (done, total) => setProgress({ done, total }),
        controller.signal,
      );
      setNotice('Search index is up to date.');
    } catch (error) {
      setNotice(
        controller.signal.aborted
          ? 'Indexing paused. Resume whenever you’re ready.'
          : error instanceof Error && error.name === 'AiUnavailable'
            ? error.message
            : 'Indexing paused. Check your Gemini connection and try again.',
      );
    } finally {
      request.current = null;
      setBusy(false);
      void usage('gemini', embeddingModel).then(
        (current) => setCount(current.count),
        () => {},
      );
    }
  }

  const pct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <SettingsSection
      title="Search by meaning"
      footer="Finds cards by meaning, warns about duplicates when you add or import, and helps chat find relevant cards. Building the index sends card and note text to Google once; each search sends your query. On free keys Google may use this text to improve products. The index stays on this device."
    >
      <Group ariaLabel="Embeddings">
        <Row
          title="Embeddings"
          subtitle="Semantic search, duplicate warnings and chat lookup"
          trailing={
            <Switch
              checked={enabled}
              onChange={(on) => {
                if (!on) request.current?.abort();
                void onChange(on);
              }}
              ariaLabel="Embeddings"
            />
          }
        />
        {enabled && !available && (
          <Row
            title="Setup required"
            subtitle="Turn on AI power-up and connect Gemini to use embeddings."
          />
        )}
        {enabled && (
          <div className="settings-card-body">
            <div className="settings-progress-head">
              <span className="row-title">Search index</span>
              <span className="row-value tabular">
                {progress.done} of {progress.total}
              </span>
            </div>
            <div
              className="settings-progress-track"
              role="progressbar"
              aria-label="Search index progress"
              aria-valuenow={progress.done}
              aria-valuemin={0}
              aria-valuemax={progress.total || 1}
            >
              <span
                className="settings-progress-fill"
                style={{ transform: `scaleX(${pct / 100})` }}
              />
            </div>
            <p className="row-sub settings-status-note">
              {count} embedding requests today · about{' '}
              {estimatedRemaining('gemini', embeddingModel, count)} left (local
              estimate; Google’s real limit may differ).
            </p>
            <div className="settings-inline-actions">
              {busy ? (
                <Button
                  variant="secondary"
                  onClick={() => request.current?.abort()}
                >
                  Pause indexing
                </Button>
              ) : (
                <Button
                  variant="primary"
                  disabled={!available}
                  onClick={() => void index()}
                >
                  {progress.done === 0
                    ? 'Build search index'
                    : progress.done < progress.total
                      ? 'Resume indexing'
                      : 'Update search index'}
                </Button>
              )}
              <Button
                variant="destructive"
                disabled={busy || !progress.done}
                onClick={() =>
                  void clearSearchIndex().then(
                    () => {
                      setProgress((current) => ({ ...current, done: 0 }));
                      setNotice(
                        'Search index deleted from this device. Text already sent to Google is outside Flipwise’s control.',
                      );
                    },
                    () => setNotice('Could not clear the search index.'),
                  )
                }
              >
                Delete index
              </Button>
            </div>
            {notice && (
              <p role="status" className="row-sub settings-status-note">
                {notice}
              </p>
            )}
          </div>
        )}
      </Group>
    </SettingsSection>
  );
}
