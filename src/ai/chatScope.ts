import type { Subject } from '../demoSubjects';
import { stableCardId } from '../anki/types';
import { resolveCardSource } from '../notes/sourceLink';
import { slugify } from '../notes/slug';
import type { NotesIndex } from '../notes/types';
import { cardDocuments } from '../search/documents';
import type { SearchDocument } from '../search/keyword';

/**
 * What a chat is about. Routes:
 *   #/practice/chat                          all cards and notes
 *   #/practice/chat/<subject>[/<lecture>]    one course or one lecture
 *   #/practice/chat/@note/<course>/<note>    one notes page (from "Ask about this page")
 */
export type ChatScope =
  | { kind: 'all' }
  | { kind: 'subject'; subjectId: string; lectureId?: string }
  | { kind: 'note'; courseSlug: string; noteSlug: string };

export function parseChatRoute(parts: readonly string[]): ChatScope {
  const [first, second, third] = parts.map((part) => decodeURIComponent(part));
  if (first === '@note' && second && third)
    return { kind: 'note', courseSlug: second, noteSlug: third };
  if (first) return { kind: 'subject', subjectId: first, lectureId: second };
  return { kind: 'all' };
}

export function chatHref(scope: ChatScope): string {
  const part = encodeURIComponent;
  if (scope.kind === 'note')
    return `#/practice/chat/@note/${part(scope.courseSlug)}/${part(scope.noteSlug)}`;
  if (scope.kind === 'subject')
    return `#/practice/chat/${part(scope.subjectId)}${scope.lectureId ? `/${part(scope.lectureId)}` : ''}`;
  return '#/practice/chat';
}

/** "Analysis 1 · Sequences", "Physics · Lecture notes title", or "All cards and notes". */
export function scopeLabel(
  scope: ChatScope,
  subjects: readonly Subject[],
  index: NotesIndex | null,
): string {
  if (scope.kind === 'subject') {
    const subject = subjects.find((item) => item.id === scope.subjectId);
    const lecture = subject?.lectures.find((item) => item.id === scope.lectureId);
    if (!subject) return 'All cards and notes';
    return lecture ? `${subject.name} · ${lecture.title}` : subject.name;
  }
  if (scope.kind === 'note') {
    const course = index?.courses.find((item) => item.slug === scope.courseSlug);
    const note = course?.lectures.find((item) => item.slug === scope.noteSlug);
    return [course?.name, note?.title].filter(Boolean).join(' · ') || 'This page';
  }
  return 'All cards and notes';
}

const noteKey = (document: SearchDocument) => document.id.replace(/^note:/, '');
const sameTitle = (a: string, b: string) => slugify(a) === slugify(b);

/** Cards and notes inside the scope. Notes join a course or lecture through card sources or a matching name. */
export function scopeDocuments(
  scope: ChatScope,
  subjects: readonly Subject[],
  notes: readonly SearchDocument[],
  index: NotesIndex | null,
): SearchDocument[] {
  if (scope.kind === 'all') return [...cardDocuments(subjects), ...notes];
  const sourceOf = (subject: Subject, lectureId?: string) =>
    subject.lectures
      .filter((lecture) => !lectureId || lecture.id === lectureId)
      .flatMap((lecture) => lecture.cards.map((card) => ({ subject, lecture, card })));
  if (scope.kind === 'note') {
    const key = `${scope.courseSlug}/${scope.noteSlug}`;
    const ids = new Set(
      subjects.flatMap((subject) =>
        sourceOf(subject)
          .filter(({ card }) => {
            const resolved = resolveCardSource(card.source, index);
            return resolved?.kind === 'note' && `${resolved.courseSlug}/${resolved.noteSlug}` === key;
          })
          .map(({ lecture, card }) => stableCardId(subject.id, lecture.id, card)),
      ),
    );
    return [
      ...notes.filter((note) => noteKey(note) === key),
      ...cardDocuments(subjects).filter((card) => ids.has(card.id)),
    ];
  }
  const subject = subjects.find((item) => item.id === scope.subjectId);
  if (!subject) return [...cardDocuments(subjects), ...notes];
  const lecture = subject.lectures.find((item) => item.id === scope.lectureId);
  const scoped = { ...subject, lectures: lecture ? [lecture] : subject.lectures };
  const linked = new Set(
    sourceOf(scoped).flatMap(({ card }) => {
      const resolved = resolveCardSource(card.source, index);
      return resolved?.kind === 'note' ? [`${resolved.courseSlug}/${resolved.noteSlug}`] : [];
    }),
  );
  const course = index?.courses.find(
    (item) => item.slug === slugify(subject.name) || sameTitle(item.name, subject.name),
  );
  const named = notes.filter((note) => {
    if (!course || !noteKey(note).startsWith(`${course.slug}/`)) return false;
    return !lecture || sameTitle(note.title, lecture.title);
  });
  return [
    ...cardDocuments([scoped]),
    ...notes.filter((note) => linked.has(noteKey(note))),
    ...named.filter((note) => !linked.has(noteKey(note))),
  ];
}

/** Up to three tappable starters from the material in scope, never generic when cards exist. */
export function starterQuestions(
  scope: ChatScope,
  subjects: readonly Subject[],
  documents: readonly SearchDocument[],
  page?: PageContext | null,
): string[] {
  if (page)
    return [
      `Explain “${page.heading}” in simple words`,
      'What are the key ideas on this page?',
      'Which terms here should I know by heart?',
    ];
  const cards = documents.filter((document) => document.kind === 'card');
  const short = (text: string) => text.length >= 6 && text.length <= 70;
  const asked = cards.find((card) => card.title.endsWith('?') && short(card.title))?.title;
  const term = cards.find((card) => !card.title.endsWith('?') && short(card.title) && card.title.length <= 40)?.title;
  const subject =
    scope.kind === 'subject' ? subjects.find((item) => item.id === scope.subjectId) : undefined;
  const lecture = subject?.lectures.find((item) => item.id === (scope as { lectureId?: string }).lectureId);
  const topic = lecture?.title ?? subject?.name ?? subjects.find((item) => item.lectures.length)?.lectures[0]?.title;
  const out = [
    asked,
    term && `Explain ${term} with an example`,
    topic && `What are the main ideas in ${topic}?`,
  ].filter((item): item is string => Boolean(item));
  if (!out.length) return ['What are the main ideas in my notes?', 'What should I review first?'];
  return [...new Set(out)].slice(0, 3);
}

/** The notes section handed over by "Ask about this page"; read once by the chat. */
export interface PageContext {
  href: string;
  title: string;
  heading: string;
  text: string;
}
const pageKey = 'flipwise.chat.page';
export function setPageContext(context: PageContext) {
  try {
    sessionStorage.setItem(pageKey, JSON.stringify(context));
  } catch {
    /* private mode: chat still scopes to the page, just without the section */
  }
}
export function readPageContext(scope: ChatScope): PageContext | null {
  if (scope.kind !== 'note') return null;
  try {
    const context = JSON.parse(sessionStorage.getItem(pageKey) ?? 'null') as PageContext | null;
    return context?.href === `#/notes/${scope.courseSlug}/${scope.noteSlug}` ? context : null;
  } catch {
    return null;
  }
}

/** Conversation kept per scope for this tab, so opening a cited card and coming back keeps it. */
export function loadTurns<T>(scope: ChatScope): T[] {
  try {
    return JSON.parse(sessionStorage.getItem(`flipwise.chat:${chatHref(scope)}`) ?? '[]') as T[];
  } catch {
    return [];
  }
}
export function saveTurns<T>(scope: ChatScope, turns: readonly T[]) {
  try {
    sessionStorage.setItem(`flipwise.chat:${chatHref(scope)}`, JSON.stringify(turns.slice(-20)));
  } catch {
    /* storage full or blocked: the chat still works for this visit */
  }
}
