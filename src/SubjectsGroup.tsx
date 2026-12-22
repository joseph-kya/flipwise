import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type MutableRefObject } from 'react';
import { stableCardId } from './anki/types';
import { PracticeEntries } from './ai/AskEntry';
import { useSubjects } from './contentCatalog';
import type { Lecture, Subject } from './demoSubjects';
import { Ambient } from './gradient/Ambient';
import { mastery } from './mastery';
import { plural } from './plural';
import type { ReviewEvent } from './reviewLog';
import {
  findScrollContainer,
  restoreScrollTop,
  restoreSubjectsFocus,
  type SubjectsReturnSnapshot,
} from './subjectsState';
import {
  Button,
  CheckIcon,
  ChevronDown,
  ChevronRight,
  SlidersIcon,
  SparklesIcon,
  SubjectTile,
} from './ui';

export const LessonRows = memo(function LessonRows({
  subject,
  log,
  onOpenLectureOptions,
  onToggleLectureRead,
  preloadStudy,
  onBeforeStudyNavigate,
}: {
  subject: Subject;
  log: readonly ReviewEvent[];
  onOpenLectureOptions?: (lectureId: string) => void;
  onToggleLectureRead?: (lectureId: string, read: boolean) => void;
  preloadStudy?: () => void;
  onBeforeStudyNavigate?: (info: {
    anchorHref: string;
    subjectId: string;
    element: HTMLElement;
  }) => void;
}) {
  const gateOn = Boolean(subject.requireLectureRead);
  const rows = useMemo(() => {
    const byLesson = new Map<string, ReviewEvent[]>();
    for (let i = 0; i < log.length; i++) {
      const e = log[i];
      if (e.subjectId !== subject.id) continue;
      let list = byLesson.get(e.lessonId);
      if (!list) { list = []; byLesson.set(e.lessonId, list); }
      list.push(e);
    }
    return subject.lectures.map((lecture: Lecture) => {
      const lessonEvents = byLesson.get(lecture.id) ?? [];
      const knowledge = mastery(
        lessonEvents,
        subject.id,
        lecture.id,
        lecture.cards.map((c) => stableCardId(subject.id, lecture.id, c)),
      );
      return {
        lecture,
        knowledge,
        level: knowledge.label.toLowerCase().replace(' ', '-'),
        isRead: Boolean(lecture.read),
        hasOverride: Boolean(
          lecture.study &&
            (lecture.study.newPerDay !== undefined || lecture.study.reviewsPerDay !== undefined),
        ),
      };
    });
  }, [subject, log]);

  return (
    <>
      {rows.map(({ lecture, knowledge, level, isRead, hasOverride }) => {
        const href = `#/study/${subject.id}/${lecture.id}`;
        const showReadToggle = gateOn && Boolean(onToggleLectureRead);
        const wrapItem = Boolean(onOpenLectureOptions) || showReadToggle;
        const link = (
          <a
            key={wrapItem ? undefined : lecture.id}
            className={`lesson-row${gateOn && !isRead ? ' is-unread' : ''}`}
            href={href}
            onPointerEnter={preloadStudy}
            onPointerDown={preloadStudy}
            onFocus={preloadStudy}
            onClick={(e) => {
              onBeforeStudyNavigate?.({
                anchorHref: href,
                subjectId: subject.id,
                element: e.currentTarget,
              });
            }}
          >
            <span
              className={`mastery-indicator mastery-${level}`}
              aria-hidden="true"
            />
            <span className="lesson-content">
              <span className="lesson-title">{lecture.title}</span>
              <span className="lesson-meta">
                {gateOn && !showReadToggle && (
                  <span className={`lesson-read-badge${isRead ? ' is-read' : ''}`}>
                    {isRead ? 'Read' : 'Unread'}
                  </span>
                )}
                {hasOverride && (
                  <span className="lesson-override-badge">
                    {lecture.study?.newPerDay !== undefined ? `${lecture.study.newPerDay}/d` : 'Custom'}
                  </span>
                )}
                <span>{knowledge.label}</span>
                <span>{plural(lecture.cards.length, 'card')}</span>
              </span>
            </span>
            <ChevronRight size={16} className="row-chevron" />
          </a>
        );

        if (!wrapItem) return link;
        return (
          <div key={lecture.id} className="lesson-item">
            {link}
            {showReadToggle && (
              <button
                type="button"
                className={`lesson-read-btn${isRead ? ' is-read' : ''}`}
                data-lecture-read={isRead ? 'true' : 'false'}
                aria-pressed={isRead}
                aria-label={isRead ? `Mark ${lecture.title} as unread` : `Mark ${lecture.title} as read`}
                title={isRead ? 'Marked as read — click to mark unread' : 'Unread — mark as read to unlock new cards'}
                onClick={() => onToggleLectureRead!(lecture.id, !isRead)}
              >
                {isRead ? (
                  <>
                    <CheckIcon size={13} />
                    <span>Read</span>
                  </>
                ) : (
                  <span>Mark read</span>
                )}
              </button>
            )}
            {onOpenLectureOptions && (
              <button
                type="button"
                className={`lesson-options-btn${hasOverride ? ' has-override' : ''}`}
                aria-label={`Study options for ${lecture.title}`}
                title="Lecture study options"
                onClick={() => onOpenLectureOptions(lecture.id)}
              >
                <SlidersIcon size={16} />
              </button>
            )}
          </div>
        );
      })}
    </>
  );
});

/** Only retain a closing list until the disclosure finishes. Never expose it to focus. */
function LessonPanel({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const transition = panel.current?.getAnimations?.().find(a =>
      'transitionProperty' in a && a.transitionProperty === 'grid-template-rows',
    );
    if (!transition) return setMounted(false);
    let current = true;
    const finish = () => { if (current) setMounted(false); };
    transition.finished.then(finish, finish);
    return () => { current = false; };
  }, [open, mounted]);

  return (
    <div ref={panel} id={id} className="accordion-shell" aria-hidden={!open} inert={!open}>
      <div className="accordion-inner">{(open || mounted) && children}</div>
    </div>
  );
}

export function SubjectGroup({
  log,
  openIds,
  onToggle,
  preloadStudy,
  onBeforeStudyNavigate,
  restoreSnapshotRef,
  onOpenAiImport,
  onOpenLectureOptions,
  onToggleLectureRead,
  only,
}: {
  log: readonly ReviewEvent[];
  openIds: ReadonlySet<string>;
  onToggle: (subjectId: string) => void;
  preloadStudy?: () => void;
  onBeforeStudyNavigate?: (info: {
    anchorHref: string;
    subjectId: string;
    element: HTMLElement;
  }) => void;
  restoreSnapshotRef?: MutableRefObject<SubjectsReturnSnapshot | null>;
  onOpenAiImport?: () => void;
  /** Subjects tab: each lesson row gets the options button, which holds Quick quiz / Test me / Ask for that lesson. */
  onOpenLectureOptions?: (subjectId: string, lectureId: string) => void;
  /** Toggle whether a lecture deck is marked read (used when the subject's reading gate is enabled). */
  onToggleLectureRead?: (subjectId: string, lectureId: string, read: boolean) => void;
  /** Today: show only these subjects, each with its due count (empty map: render nothing). */
  only?: ReadonlyMap<string, number>;
}) {
  const allSubjects = useSubjects();
  const subjects = useMemo(
    () => (only ? allSubjects.filter((s) => only.has(s.id)) : allSubjects),
    [allSubjects, only],
  );
  const groupRef = useRef<HTMLDivElement>(null);
  // Only subjects toggled explicitly by the user during this mount animate their chevron / opacity.
  // Restored expansions render open on the first commit with zero motion.
  const [userToggledIds, setUserToggledIds] = useState<Set<string>>(() => new Set());

  useLayoutEffect(() => {
    const snap = restoreSnapshotRef?.current;
    if (!snap || subjects.length === 0) return;
    restoreSnapshotRef.current = null;
    const container = findScrollContainer(groupRef.current);
    restoreScrollTop(container, snap.scrollTop);
    restoreSubjectsFocus(groupRef.current, snap);
  }, [subjects.length, restoreSnapshotRef]);

  const handleToggle = (id: string) => {
    preloadStudy?.();
    setUserToggledIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    onToggle(id);
  };

  if (allSubjects.length > 0 && subjects.length === 0) return null;

  if (subjects.length === 0) {
    return (
      <section className="group hero-surface empty-decks-hero" aria-label="No courses yet">
        <Ambient scrim={0.78} scrimPx={520} />
        <div className="empty-decks-body">
          <span className="empty-decks-badge" aria-hidden="true">
            <SparklesIcon size={20} />
          </span>
          <h3 className="empty-decks-title">Add your first deck</h3>
          <p className="empty-decks-sub">
            Turn your lecture slides into flashcards with ChatGPT, Claude or Gemini, or import an Anki package.
          </p>
          <div className="empty-decks-actions">
            {onOpenAiImport ? (
              <Button variant="primary" onClick={onOpenAiImport}>
                Import with your AI
              </Button>
            ) : (
              <Button variant="primary" href="#/add">
                Add cards
              </Button>
            )}
            <Button variant="secondary" href="#/add">
              Import .apkg
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div ref={groupRef} className="group group-divider group-icons">
      {subjects.map((s) => {
        const isOpen = openIds.has(s.id);
        const isUserToggled = userToggledIds.has(s.id);
        const panelId = `lessons-${s.id}`;
        return (
          <div
            key={s.id}
            className={`subject-details${isOpen ? ' is-open' : ''}${isUserToggled ? ' is-user-toggled' : ''}`}
          >
            <button
              type="button"
              className="group-row group-row-interactive subject-trigger"
              data-subject-id={s.id}
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => handleToggle(s.id)}
            >
              <SubjectTile subjectId={s.id} name={s.name} />
              <span className="row-main">
                <span className="row-title">{s.name}</span>
                <span className="row-sub">{s.collectionLabel && `${s.collectionLabel} · `}{plural(s.lectures.length, 'lesson')}</span>
              </span>
              <span className="row-value tabular">{only ? `${only.get(s.id) ?? 0} due` : plural(s.total, 'card')}</span>
              <ChevronDown size={16} className="row-chevron subject-chevron" />
            </button>
            <LessonPanel id={panelId} open={isOpen}>
              {!only && (
                <div className="subject-practice">
                  <div className="subject-practice-head">
                    <span className="subject-practice-kicker">Practice</span>
                    <a
                      className="subject-open-link"
                      href={`#/subjects/${encodeURIComponent(s.id)}`}
                    >
                      Open subject
                      <ChevronRight size={14} />
                    </a>
                  </div>
                  <PracticeEntries subjectId={s.id} />
                </div>
              )}
              <div className="lesson-list">
                <LessonRows
                  subject={s}
                  log={log}
                  preloadStudy={preloadStudy}
                  onBeforeStudyNavigate={onBeforeStudyNavigate}
                  onOpenLectureOptions={
                    onOpenLectureOptions ? (lectureId) => onOpenLectureOptions(s.id, lectureId) : undefined
                  }
                  onToggleLectureRead={
                    onToggleLectureRead ? (lectureId, read) => onToggleLectureRead(s.id, lectureId, read) : undefined
                  }
                />
              </div>
            </LessonPanel>
          </div>
        );
      })}
    </div>
  );
}
