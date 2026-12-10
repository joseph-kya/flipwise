import type { ReactNode, RefObject } from 'react';
import { useAiReady } from '../quiz/useAiReady';
import { chatHref, setPageContext } from './chatScope';
import '../quiz/practice.css';

/**
 * Small entry points into practice and chat, dropped into shared screens with one line each
 * (subject page, lecture options sheet, notes reader) so those files barely change.
 */
const svg = (path: ReactNode, size = 20) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {path}
  </svg>
);
export const ChatIcon = ({ size = 20 }: { size?: number }) =>
  svg(<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z" />, size);
export const LockIcon = ({ size = 14 }: { size?: number }) =>
  svg(<><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" /></>, size);
const QuizIcon = () =>
  svg(<><rect x="4" y="4" width="16" height="16" rx="4" /><path d="m8.5 12.2 2.4 2.4 4.6-5" /></>);
const PenIcon = () =>
  svg(<><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>);
const BossIcon = () =>
  svg(
    <>
      <path d="M12 3 19 6.5v5.2c0 4.6-3 8.1-7 9.8-4-1.7-7-5.2-7-9.8V6.5Z" />
      <path d="m12 8.2 1.3 2.7 3 .4-2.2 2 .5 3-2.6-1.4-2.6 1.4.5-3-2.2-2 3-.4Z" />
    </>,
  );

function Entry({
  href,
  icon,
  label,
  note,
  locked,
  boss,
  onNavigate,
  onPreload,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  note?: string;
  locked?: boolean;
  boss?: boolean;
  onNavigate?: () => void;
  onPreload?: () => void;
}) {
  return (
    <a
      className={`practice-entry${locked ? ' is-locked' : ''}${boss ? ' is-boss' : ''}`}
      href={href}
      onClick={onNavigate}
      onPointerEnter={onPreload}
      onPointerDown={onPreload}
      onFocus={onPreload}
      aria-label={locked ? `${label}: needs the AI power-up. Set it up` : undefined}
    >
      <span className="practice-entry-icon">{icon}</span>
      <span className="practice-entry-text">
        <span className="practice-entry-label">{label}</span>
        {note && (
          <span className="practice-entry-note">
            {locked && <LockIcon size={11} />}
            {note}
          </span>
        )}
      </span>
    </a>
  );
}

/** Quick quiz · Test me · Ask (+ Boss round in Game mode), for a course or one lecture. */
export function PracticeEntries({
  subjectId,
  lectureId,
  bossHref,
  bossCleared,
  onPreloadBoss,
  onNavigate,
}: {
  subjectId: string;
  lectureId?: string;
  bossHref?: string;
  bossCleared?: boolean;
  onPreloadBoss?: () => void;
  onNavigate?: () => void;
}) {
  const ready = useAiReady();
  const scope = `${encodeURIComponent(subjectId)}/${encodeURIComponent(lectureId ?? 'all')}`;
  return (
    <nav className={`practice-entries${bossHref ? ' has-boss' : ''}`} aria-label="Practise">
      <Entry href={`#/practice/quiz/${scope}`} icon={<QuizIcon />} label="Quick quiz" onNavigate={onNavigate} />
      <Entry href={`#/practice/test/${scope}`} icon={<PenIcon />} label="Test me" onNavigate={onNavigate} />
      <Entry
        href={ready ? chatHref({ kind: 'subject', subjectId, lectureId }) : '#/settings/ai'}
        icon={<ChatIcon />}
        label="Ask"
        note={ready ? undefined : 'Set up AI'}
        locked={!ready}
        onNavigate={onNavigate}
      />
      {bossHref && (
        <Entry
          href={bossHref}
          icon={<BossIcon />}
          label="Boss round"
          note={bossCleared ? 'Cleared · Practice' : 'Practice only'}
          boss
          onNavigate={onNavigate}
          onPreload={onPreloadBoss}
        />
      )}
    </nav>
  );
}

/** Text of the section the reader is in: from its heading to the next heading of the same or higher level. */
export function sectionText(article: HTMLElement | null, headingId?: string) {
  if (!article) return { heading: '', text: '' };
  const heading = headingId ? article.querySelector<HTMLElement>(`#${CSS.escape(headingId)}`) : null;
  if (!heading) return { heading: '', text: (article.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 4000) };
  const level = Number(heading.tagName.slice(1)) || 6;
  const parts: string[] = [];
  for (let node = heading.nextElementSibling; node; node = node.nextElementSibling) {
    const match = /^H([1-6])$/.exec(node.tagName);
    if (match && Number(match[1]) <= level) break;
    parts.push(node.textContent ?? '');
  }
  return {
    heading: (heading.textContent ?? '').replace(/#$/, '').trim(),
    text: parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 4000),
  };
}

/** Notes reader bar button: hands the current section to a chat scoped to this page. */
export function AskAboutPage({
  courseSlug,
  noteSlug,
  title,
  headingId,
  articleRef,
}: {
  courseSlug: string;
  noteSlug: string;
  title: string;
  headingId?: string;
  articleRef: RefObject<HTMLElement | null>;
}) {
  const ready = useAiReady();
  return (
    <a
      className={`notes-ask${ready ? '' : ' is-locked'}`}
      href={ready ? chatHref({ kind: 'note', courseSlug, noteSlug }) : '#/settings/ai'}
      aria-label={ready ? undefined : 'Ask about this page: needs the AI power-up. Set it up'}
      onClick={() => {
        if (!ready) return;
        const section = sectionText(articleRef.current, headingId);
        setPageContext({
          href: `#/notes/${courseSlug}/${noteSlug}`,
          title,
          heading: section.heading || title,
          text: section.text,
        });
      }}
    >
      {ready ? <ChatIcon size={16} /> : <LockIcon size={14} />}
      <span>Ask about this page</span>
    </a>
  );
}
