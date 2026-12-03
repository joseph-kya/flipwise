import { useEffect, useRef, useState } from 'react';
import { Button, Group, Switch } from '../ui';
import type { Subject } from '../demoSubjects';
import { cardDocuments, noteDocuments } from '../search/documents';
import {
  buildSearchIndex,
  clearSearchIndex,
  embeddingModel,
  searchIndexProgress,
} from './embeddings';
import { usage } from './providers';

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

  return (
    <section className="power-up-provider" aria-label="Embeddings">
      <h2>Search by meaning</h2>
      <Group>
        <div className="practice-content">
          <div className="embedding-toggle">
            <strong>Embeddings</strong>
            <Switch
              checked={enabled}
              onChange={(on) => {
                if (!on) request.current?.abort();
                void onChange(on);
              }}
              ariaLabel="Embeddings"
            />
          </div>
          <p className="row-sub">
            Flipwise sends card and note text to Google to build the search
            index. Search queries and duplicate checks also go to Google.
            Vectors are stored on this device.
          </p>
          {enabled && (
            <>
              {!available && (
                <p>Turn on AI power-up and connect Gemini to use embeddings.</p>
              )}
              <label>
                Search index · {progress.done} of {progress.total} items
                <progress value={progress.done} max={progress.total || 1} />
              </label>
              <p className="row-sub">
                {count} embedding requests here today (local estimate).
              </p>
              <div className="practice-actions">
                {busy ? (
                  <Button onClick={() => request.current?.abort()}>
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
                  variant="plain"
                  disabled={busy || !progress.done}
                  onClick={() =>
                    void clearSearchIndex().then(
                      () => {
                        setProgress((current) => ({ ...current, done: 0 }));
                        setNotice('Local search index cleared.');
                      },
                      () => setNotice('Could not clear the search index.'),
                    )
                  }
                >
                  Clear index
                </Button>
              </div>
              {notice && <p role="status">{notice}</p>}
            </>
          )}
        </div>
      </Group>
    </section>
  );
}
