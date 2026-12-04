import { plural } from '../plural';
import { splitSections, sourceHref } from '../sources/source';
import { useSources } from '../sources/store';
import { Group, NavRow, SectionFooter, SectionHeader } from '../ui';

/** The subject page's notes list: imported sources for this subject. Hidden when there are none. */
export function SubjectNotes({ subjectId }: { subjectId: string }) {
  const sources = useSources(subjectId);
  if (!sources.length) return null;
  return (
    <section aria-label="Notes">
      <SectionHeader title="Notes" />
      <Group>
        {sources.map((source) => (
          <NavRow
            key={source.id}
            href={sourceHref(source)}
            title={source.title}
            subtitle={plural(splitSections(source.markdown).length, 'slide')}
          />
        ))}
      </Group>
      <SectionFooter>Saved on this device only.</SectionFooter>
    </section>
  );
}
