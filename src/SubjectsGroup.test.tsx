// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentContext } from './contentCatalog';
import type { Subject } from './demoSubjects';
import type { ReviewEvent } from './reviewLogCore';
import { LessonRows, SubjectGroup } from './SubjectsGroup';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const subject = (id: string, name: string): Subject => ({
  id,
  name,
  total: 2,
  lectures: [{ id: 'l1', title: 'L1', cards: [{ id: 'a', front: 'f', back: 'b' }, { id: 'b', front: 'f', back: 'b' }] }],
});
const SUBJECTS = [subject('analysis-1', 'Analysis 1'), subject('physics-1', 'Physics 1'), subject('robotics', 'Robotics')];

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(subjects: Subject[], only?: ReadonlyMap<string, number>) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <ContentContext.Provider value={subjects}>
        <SubjectGroup log={[]} openIds={new Set()} onToggle={() => undefined} only={only} />
      </ContentContext.Provider>,
    ),
  );
  return host;
}

describe('SubjectGroup on Today (only due courses)', () => {
  it('lists only courses with cards due, each with its due count', () => {
    const page = render(SUBJECTS, new Map([['physics-1', 7], ['robotics', 1]]));
    const rows = Array.from(page.querySelectorAll('.subject-trigger')).map((r) => [
      r.querySelector('.row-title')!.textContent,
      r.querySelector('.row-value')!.textContent,
    ]);
    expect(rows).toEqual([['Physics 1', '7 due'], ['Robotics', '1 due']]);
  });

  it('renders nothing when no course has cards due', () => {
    expect(render(SUBJECTS, new Map()).innerHTML).toBe('');
  });

  it('still shows the add-your-first-deck hero when there are no courses', () => {
    expect(render([], new Map()).textContent).toContain('Add your first deck');
  });

  it('Subjects (no filter) lists every course with its card count', () => {
    expect(render(SUBJECTS).querySelectorAll('.subject-trigger')).toHaveLength(3);
    expect(host!.textContent).toContain('2 cards');
  });
});

describe('LessonRows lecture read toggle', () => {
  it('hides read toggle when requireLectureRead is off, and shows read/unread state + toggle when on', () => {
    const offSubj: Subject = {
      id: 's1',
      name: 'Analysis 1',
      total: 2,
      lectures: [
        { id: 'l1', title: 'Limits', cards: [{ id: 'a', front: 'f', back: 'b' }] },
        { id: 'l2', title: 'Series', cards: [{ id: 'b', front: 'f', back: 'b' }], read: true },
      ],
    };
    const onToggle = vi.fn();

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(<LessonRows subject={offSubj} log={[]} onToggleLectureRead={onToggle} />);
    });
    expect(host.querySelectorAll('.lesson-read-btn')).toHaveLength(0);

    const onSubj: Subject = { ...offSubj, requireLectureRead: true };
    act(() => {
      root!.render(<LessonRows subject={onSubj} log={[]} onToggleLectureRead={onToggle} />);
    });
    const btns = Array.from(host.querySelectorAll<HTMLButtonElement>('.lesson-read-btn'));
    expect(btns).toHaveLength(2);
    expect(btns[0].textContent).toContain('Mark read');
    expect(btns[0].getAttribute('aria-pressed')).toBe('false');
    expect(btns[1].textContent).toContain('Read');
    expect(btns[1].getAttribute('aria-pressed')).toBe('true');

    act(() => btns[0].click());
    expect(onToggle).toHaveBeenCalledWith('l1', true);
    act(() => btns[1].click());
    expect(onToggle).toHaveBeenCalledWith('l2', false);
  });
});

describe('Deck level badges (Game mode only)', () => {
  const bioSubject: Subject = {
    id: 'bio',
    name: 'Biology',
    total: 2,
    lectures: [
      { id: 'l1', title: 'Cells', cards: [{ id: 'a', front: 'f', back: 'b' }] },
      { id: 'l2', title: 'Genetics', cards: [{ id: 'b', front: 'f', back: 'b' }] },
    ],
  };
  const solidLog: ReviewEvent[] = [
    { id: '1', cardId: 'bio/l1/a', subjectId: 'bio', lessonId: 'l1', rating: 'good', at: '2026-03-01T10:00:00Z', durationMs: 1000, isNew: true, fuzz: false },
    { id: '2', cardId: 'bio/l1/a', subjectId: 'bio', lessonId: 'l1', rating: 'good', at: '2026-03-01T10:15:00Z', durationMs: 1000, isNew: false, fuzz: false },
  ];

  it('renders no level badges in Focus (classic) mode', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <ContentContext.Provider value={[bioSubject]}>
          <SubjectGroup log={solidLog} openIds={new Set(['bio'])} onToggle={() => undefined} />
        </ContentContext.Provider>,
      );
    });
    expect(host.querySelectorAll('.deck-level-badge')).toHaveLength(0);
  });

  it('renders subtle Lv badges on started subject and lesson rows in Game mode only', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <ContentContext.Provider value={[bioSubject]}>
          <SubjectGroup
            log={solidLog}
            openIds={new Set(['bio'])}
            onToggle={() => undefined}
            showLevels
            clearedBossScopes={new Set(['bio/l1'])}
          />
        </ContentContext.Provider>,
      );
    });
    const subjectBadge = host.querySelector('.subject-trigger .deck-level-badge');
    const lessonBadges = Array.from(host.querySelectorAll('.lesson-row .deck-level-badge'));
    // Subject has 1 of 2 cards solid (50%) -> Lv 3.
    expect(subjectBadge?.textContent).toBe('Lv 3');
    // Lecture 1 is 100% solid + boss cleared -> Lv 5; Lecture 2 is unstarted -> no badge.
    expect(lessonBadges).toHaveLength(1);
    expect(lessonBadges[0].textContent).toBe('Lv 5');
  });
});
