import { useEffect, useState } from 'react';
import type { Subject } from '../demoSubjects';
import { cardDocuments } from '../search/documents';
import { findDuplicates, type DuplicateMatch } from './embeddings';
import '../quiz/practice.css';

/**
 * Non-blocking "you already have this" note for an import or a new card. Silent unless search by
 * meaning is on and the existing deck is indexed; any failure (offline, quota) stays silent too.
 */
export function DuplicateWarning({
  incoming,
  existing,
}: {
  incoming: readonly Subject[];
  existing: readonly Subject[];
}) {
  const [matches, setMatches] = useState<DuplicateMatch[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    setMatches([]);
    if (existing.length)
      void findDuplicates(
        cardDocuments(incoming),
        cardDocuments(existing),
        controller.signal,
      )
        .then((result) => {
          if (!controller.signal.aborted) setMatches(result);
        })
        .catch(() => undefined);
    return () => controller.abort();
  }, [incoming, existing]);
  if (!matches.length) return null;
  const shown = matches.slice(0, 3);
  return (
    <aside className="duplicate-warning" role="status">
      <strong className="duplicate-title">
        {matches.length === 1
          ? 'This card may already be in your deck'
          : `${matches.length} cards may already be in your deck`}
      </strong>
      {shown.map((match) => (
        <div className="duplicate-pair" key={match.candidate.id}>
          <p>
            <span className="duplicate-label">New</span>
            {match.candidate.title}
          </p>
          <p>
            <span className="duplicate-label">You have</span>
            <strong>{match.document.title}</strong>
            <span className="duplicate-score tabular">
              {Math.min(100, Math.round(match.score * 100))}% similar
            </span>
          </p>
        </div>
      ))}
      <p className="row-sub">
        You can still import. Edit or remove the new card if it repeats one you have.
      </p>
    </aside>
  );
}
