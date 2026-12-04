import { sha256Hex } from '../anki/cardText';
import type { SearchDocument } from '../search/keyword';

/**
 * A study source: the clean markdown of a lecture's slides or notes, attached to one subject.
 * Imported with "Import with your AI" next to the cards made from it; read in the subject's notes
 * and searched by the tutor, Quick quiz and Test me, which cite it slide by slide.
 */
export interface Source {
  /** Stable for one subject + title, so a re-import replaces instead of duplicating. */
  id: string;
  subjectId: string;
  title: string;
  markdown: string;
  /** SHA-256 of the normalized markdown: same hash on re-import means nothing changed. */
  hash: string;
  updatedAt: number;
}

/** One heading's section: a slide or page, the unit the tutor retrieves and cites. */
export interface SourceSection {
  /** URL fragment, e.g. `slide-3`. */
  anchor: string;
  /** The heading as written, e.g. `Slide 3: Price elasticity`. */
  heading: string;
  /** Slide or page number when the heading names one. */
  number: number | null;
  body: string;
}

export const normalizeMarkdown = (markdown: string) =>
  markdown.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

const titleKey = (title: string) => title.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export const sourceId = (subjectId: string, title: string) =>
  `src-${sha256Hex(`${subjectId}::${titleKey(title)}`).slice(0, 16)}`;

export function makeSource(subjectId: string, title: string, markdown: string, now = Date.now()): Source {
  const clean = normalizeMarkdown(markdown);
  const name = title.trim().replace(/\s+/g, ' ') || 'Notes';
  return { id: sourceId(subjectId, name), subjectId, title: name, markdown: clean, hash: sha256Hex(clean), updatedAt: now };
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const NUMBERED = /\b(?:slide|page|folie|seite|p\.)\s*(\d+)|^(\d+)\b/i;

/**
 * Splits a source into sections, one per heading at the level the slides use: `##` when there
 * are any (a leading `#` is then the document title), otherwise `#`. Text before the first
 * heading becomes an untitled first section.
 */
export function splitSections(markdown: string): SourceSection[] {
  const lines = normalizeMarkdown(markdown).split('\n');
  let inFence = false;
  const headings = lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const match = !inFence && line.match(HEADING);
    return match ? match[1].length : 0;
  });
  const level = headings.some((h) => h === 2) ? 2 : 1;
  const sections: SourceSection[] = [];
  const used = new Set<string>();
  let current: { heading: string; body: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const body = current.body.join('\n').trim();
    if (current.heading || body) {
      const number = Number(current.heading.match(NUMBERED)?.slice(1).find(Boolean)) || null;
      let anchor = number ? `slide-${number}` : `s-${sections.length + 1}`;
      while (used.has(anchor)) anchor += '-b';
      used.add(anchor);
      sections.push({ anchor, heading: current.heading, number, body });
    }
  };
  lines.forEach((line, i) => {
    if (headings[i] === level) {
      flush();
      current = { heading: line.match(HEADING)![2], body: [] };
    } else if (level === 2 && headings[i] === 1 && !current) {
      // The document title: not a section of its own.
    } else {
      (current ??= { heading: '', body: [] }).body.push(line);
    }
  });
  flush();
  return sections;
}

/** The document title from a leading `# Title` above `##` slide headings, if there is one. */
export function markdownTitle(markdown: string): string | null {
  const lines = normalizeMarkdown(markdown).split('\n');
  const first = lines.find((line) => line.trim());
  const match = first?.match(HEADING);
  if (!match || match[1].length !== 1) return null;
  return lines.some((line) => /^##\s/.test(line)) ? match[2] : null;
}

export const sourceHref = (source: Pick<Source, 'id'>, anchor?: string) =>
  `#/notes/@source/${encodeURIComponent(source.id)}${anchor ? `#${anchor}` : ''}`;

/** One search document per section, titled "<source> · <slide heading>" so citations name the slide. */
export function sourceDocuments(sources: readonly Source[]): SearchDocument[] {
  return sources.flatMap((source) =>
    splitSections(source.markdown).map((section) => ({
      id: `source:${source.id}#${section.anchor}`,
      href: sourceHref(source, section.anchor),
      title: section.heading ? `${source.title} · ${section.heading}` : source.title,
      text: section.body,
      kind: 'note' as const,
      subjectId: source.subjectId,
    })),
  );
}
