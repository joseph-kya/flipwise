import { useEffect, useState } from 'react';
import type { Subject } from '../demoSubjects';
import { cardDocuments } from '../search/documents';
import { findDuplicate } from './embeddings';

export function DuplicateWarning({
  incoming,
  existing,
}: {
  incoming: readonly Subject[];
  existing: readonly Subject[];
}) {
  const [match, setMatch] =
    useState<Awaited<ReturnType<typeof findDuplicate>>>();
  useEffect(() => {
    const controller = new AbortController();
    setMatch(undefined);
    if (existing.length)
      void findDuplicate(
        cardDocuments(incoming),
        cardDocuments(existing),
        controller.signal,
      )
        .then((result) => {
          if (!controller.signal.aborted) setMatch(result);
        })
        .catch(() => undefined);
    return () => controller.abort();
  }, [incoming, existing]);
  if (!match) return null;
  return (
    <aside className="duplicate-warning" role="status">
      <strong>
        Possible duplicate · {Math.min(100, Math.round(match.score * 100))}%
        similar
      </strong>
      <p>{match.candidate.title}</p>
      <p>
        Existing card: <strong>{match.document.title}</strong>
      </p>
      <p className="row-sub">{match.document.text.slice(0, 160)}</p>
      <p className="row-sub">You can edit your draft or continue importing.</p>
    </aside>
  );
}
