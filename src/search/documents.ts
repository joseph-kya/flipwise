import type { Subject } from '../demoSubjects';
import { stableCardId } from '../anki/types';
import { fetchNotesIndex, fetchNoteDocument } from '../notes/sourceLink';
import { sourceDocuments } from '../sources/source';
import { loadSources } from '../sources/store';
import type { SearchDocument } from './keyword';
export const plainText = (text: string) => {
  const template = document.createElement('template');
  template.innerHTML = text.replace(
    /<\/?(?:p|div|br|h[1-6]|li|tr|td)\b[^>]*>/gi,
    ' ',
  );
  return (template.content.textContent ?? '').replace(/\s+/g, ' ').trim();
};
export function cardDocuments(subjects: readonly Subject[]): SearchDocument[] {
  return subjects.flatMap((s) =>
    s.lectures.flatMap((l) =>
      l.cards.map((c) => ({
        id: stableCardId(s.id, l.id, c),
        href: `#/practice/card/${encodeURIComponent(stableCardId(s.id, l.id, c))}`,
        title: plainText(c.front),
        text: plainText(c.back),
        tags: 'tags' in c && Array.isArray(c.tags) ? c.tags : [],
        kind: 'card' as const,
      })),
    ),
  );
}
/** Bundled lecture notes plus imported sources, one document per slide heading. */
export async function noteDocuments(): Promise<SearchDocument[]> {
  const [bundled, imported] = await Promise.all([
    bundledNoteDocuments().catch(() => []),
    loadSources().then(sourceDocuments, () => []),
  ]);
  return [...bundled, ...imported];
}
async function bundledNoteDocuments(): Promise<SearchDocument[]> {
  const index = await fetchNotesIndex();
  const documents = await Promise.all(
    (index?.courses ?? []).flatMap((course) =>
      course.lectures.map(async (lecture) => {
        const note = await fetchNoteDocument(course.slug, lecture.slug);
        return {
          id: `note:${course.slug}/${lecture.slug}`,
          href: `#/notes/${course.slug}/${lecture.slug}`,
          title: lecture.title,
          text: note ? plainText(note.html) : lecture.excerpt,
          kind: 'note' as const,
        };
      }),
    ),
  );
  return documents;
}
