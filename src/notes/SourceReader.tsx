import { useEffect, useMemo } from 'react';
import { RichInline, RichText } from '../ai/RichText';
import { plural } from '../plural';
import { splitSections } from '../sources/source';
import { useSources } from '../sources/store';
import { Group, PageHeader } from '../ui';

/** Imported notes (from "Import with your AI"), one section per slide, rendered like AI text. */
export function SourceReader({ sourceId, headingId }: { sourceId: string; headingId?: string }) {
  const sources = useSources();
  const source = sources.find((item) => item.id === sourceId);
  const sections = useMemo(() => (source ? splitSections(source.markdown) : []), [source]);
  useEffect(() => {
    if (headingId) document.getElementById(headingId)?.scrollIntoView({ block: 'start' });
  }, [headingId, sections]);
  const back = source ? `#/subjects/${encodeURIComponent(source.subjectId)}` : '#/subjects';
  if (!source)
    return (
      <div className="section-stack notes-shell">
        <PageHeader backHref="#/subjects" backLabel="Subjects" title="Notes not found" />
      </div>
    );
  return (
    <div className="section-stack notes-shell source-reader">
      <PageHeader backHref={back} backLabel="Back" title={source.title} subtitle={plural(sections.length, 'slide')} />
      <Group divider={false} padded>
        {sections.map((section) => (
          <section key={section.anchor} id={section.anchor} className="source-section" aria-label={section.heading || source.title}>
            {section.heading && (
              <h2 className="source-heading">
                <RichInline text={section.heading} />
              </h2>
            )}
            <RichText text={section.body} />
          </section>
        ))}
      </Group>
    </div>
  );
}
