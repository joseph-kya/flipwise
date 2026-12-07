// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Subject } from '../demoSubjects';
import { DEFAULT_SETTINGS } from '../settings';
import type { StudyLimits } from '../studyOptions';
import { StudyOptionsSheet } from './StudyOptionsSheet';
import { StudySettingsSection } from './StudySettingsSection';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function render(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

const today = new Date(2026, 10, 23, 12);

const makeSubject = (study?: StudyLimits, lecStudy?: StudyLimits): Subject => ({
  id: 'robotics',
  name: 'Robotics',
  total: 904,
  ...(study ? { study } : {}),
  lectures: [
    {
      id: 'l1',
      title: 'Kinematics',
      cards: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, front: 'Q', back: 'A' })),
      ...(lecStudy ? { study: lecStudy } : {}),
    },
    {
      id: 'l2',
      title: 'Dynamics',
      cards: Array.from({ length: 864 }, (_, i) => ({ id: `d${i}`, front: 'Q', back: 'A' })),
    },
  ],
});

describe('StudyOptionsSheet & StudySettingsSection', () => {
  it('applies presets, switches to Exam mode with calendar and resets to inherited', () => {
    function Harness() {
      const [study, setStudy] = useState<StudyLimits | undefined>(undefined);
      return (
        <StudyOptionsSheet
          open
          onClose={() => undefined}
          subject={makeSubject(study)}
          global={DEFAULT_SETTINGS}
          retention={0.9}
          states={new Map()}
          logSignature="0:"
          secPerAnswer={8}
          today={today}
          onSaveCourse={(_id, next) => setStudy(next)}
          onSaveLecture={() => undefined}
        />
      );
    }

    render(<Harness />);
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('Inherited · Course default');
    expect(dialog.textContent).toContain('11 / day');
    expect(dialog.textContent).toContain('You’ll have seen all 904 Robotics cards by');

    // Click Aggressive preset
    const aggBtn = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Aggressive')!;
    act(() => aggBtn.click());
    expect(dialog.textContent).toContain('40 / day');
    expect(dialog.textContent).toContain('500 / day');

    // Click Exam date preset -> opens calendar and solves
    const examBtn = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Exam date')!;
    act(() => examBtn.click());
    expect(dialog.querySelector('.ui-datepicker')).toBeTruthy();
    expect(dialog.textContent).toContain('From exam date');

    // Reset all to inherited
    const resetAll = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Reset all to inherited')!;
    act(() => resetAll.click());
    expect(dialog.textContent).toContain('Inherited · Course default');
    expect(dialog.textContent).toContain('11 / day');
  });

  it('supports lecture-level overrides inheriting from course and resetting', () => {
    function Harness() {
      const [lecStudy, setLecStudy] = useState<StudyLimits | undefined>({ newPerDay: 4 });
      const subj = makeSubject({ preset: 'medium', newPerDay: 20, reviewsPerDay: 200 }, lecStudy);
      return (
        <StudyOptionsSheet
          open
          onClose={() => undefined}
          subject={subj}
          lecture={subj.lectures[0]}
          global={DEFAULT_SETTINGS}
          retention={0.9}
          states={new Map()}
          logSignature="0:"
          secPerAnswer={8}
          today={today}
          onSaveCourse={() => undefined}
          onSaveLecture={(_s, _l, next) => setLecStudy(next)}
        />
      );
    }

    render(<Harness />);
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Kinematics');
    expect(dialog.textContent).toContain('Set for this lecture');
    expect(dialog.textContent).toContain('4 / day');

    const resetBtn = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Reset to inherited')!;
    act(() => resetBtn.click());
    expect(dialog.textContent).toContain('Inherited · Set for this course');
    expect(dialog.textContent).toContain('20 / day');
  });

  it('Settings > Study: retention, limits, course rows', () => {
    const onOpenCourse = vi.fn();
    const subj = makeSubject();
    const host = render(
      <StudySettingsSection
        settings={DEFAULT_SETTINGS}
        subjects={[subj]}
        unseenBySubject={new Map([['robotics', 904]])}
        today={today}
        onChangeSettings={() => undefined}
        onOpenCourse={onOpenCourse}
      />,
    );

    expect(host.textContent).toContain('Desired retention');
    expect(host.textContent).toContain('New cards / day');
    expect(host.textContent).toContain('Robotics');
    expect(host.textContent).toContain('Tap a course to set its pace, exam date and limits.');
    // The Study options sheet is the only pace/exam editor (and the only forecast).
    expect(host.textContent).not.toContain('Pace preset');
    expect(host.textContent).not.toContain('Forecast');

    const courseRow = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Robotics'))!;
    act(() => courseRow.click());
    expect(onOpenCourse).toHaveBeenCalledWith('robotics');
  });

  it('renders Settings and StudyOptionsSheet cleanly between 00:00 and 04:00 with learning and messy history', async () => {
    const { replay } = await import('../scheduler');
    const at0340 = new Date(2026, 11, 3, 3, 40, 0);
    const at0215 = new Date(2026, 11, 3, 2, 15, 0);
    const future = new Date(2026, 11, 6, 15, 0, 0);
    const past = new Date(2026, 10, 20, 10, 0, 0);
    const subj = makeSubject();
    const messyStates = replay([
      { id: '1', cardId: 'robotics/l1/c0', subjectId: 'robotics', lessonId: 'l1', rating: 'again', at: at0215.toISOString(), durationMs: 4000, isNew: true, retention: 0.9, fuzz: false },
      { id: '2', cardId: 'robotics/l1/c1', subjectId: 'robotics', lessonId: 'l1', rating: 'good', at: future.toISOString(), durationMs: 4000, isNew: true, retention: 0.9, fuzz: false },
      { id: '3', cardId: 'robotics/l1/c1', subjectId: 'robotics', lessonId: 'l1', rating: 'good', at: past.toISOString(), durationMs: 4000, isNew: false, retention: 0.9, fuzz: false },
    ]);

    const host = render(
      <>
        <StudySettingsSection
          settings={DEFAULT_SETTINGS}
          subjects={[subj]}
          unseenBySubject={new Map([['robotics', 902]])}
          today={at0340}
          onChangeSettings={() => undefined}
          onOpenCourse={() => undefined}
        />
        <StudyOptionsSheet
          open
          onClose={() => undefined}
          subject={subj}
          global={DEFAULT_SETTINGS}
          retention={0.9}
          states={messyStates}
          logSignature="3:3"
          secPerAnswer={8}
          today={at0340}
          onSaveCourse={() => undefined}
          onSaveLecture={() => undefined}
        />
      </>,
    );

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).toBeTruthy();
    // The forecast now comes only from the sheet.
    expect(dialog.textContent).toContain('Forecast');
    expect(dialog.textContent).toContain('Study options');
  });

  it('toggles per-subject lecture read gate and per-lecture read status in StudyOptionsSheet', () => {
    const onSaveCourseReadGate = vi.fn();
    const onToggleLectureRead = vi.fn();
    const subj: Subject = { ...makeSubject(), requireLectureRead: false };

    render(
      <StudyOptionsSheet
        open
        onClose={() => undefined}
        subject={subj}
        global={DEFAULT_SETTINGS}
        retention={0.9}
        states={new Map()}
        logSignature="0:"
        secPerAnswer={8}
        today={today}
        onSaveCourse={() => undefined}
        onSaveLecture={() => undefined}
        onSaveCourseReadGate={onSaveCourseReadGate}
      />,
    );
    const gateSwitch = document.body.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Hold new cards until lecture is read"]')!;
    expect(gateSwitch).toBeTruthy();
    expect(gateSwitch.getAttribute('aria-checked')).toBe('false');
    act(() => gateSwitch.click());
    expect(onSaveCourseReadGate).toHaveBeenCalledWith('robotics', true);

    act(() => {
      root!.render(
        <StudyOptionsSheet
          open
          onClose={() => undefined}
          subject={{ ...subj, requireLectureRead: true }}
          lecture={subj.lectures[0]}
          global={DEFAULT_SETTINGS}
          retention={0.9}
          states={new Map()}
          logSignature="0:"
          secPerAnswer={8}
          today={today}
          onSaveCourse={() => undefined}
          onSaveLecture={() => undefined}
          onToggleLectureRead={onToggleLectureRead}
        />,
      );
    });
    const readSwitch = document.body.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Mark Kinematics as read"]')!;
    expect(readSwitch).toBeTruthy();
    expect(readSwitch.getAttribute('aria-checked')).toBe('false');
    act(() => readSwitch.click());
    expect(onToggleLectureRead).toHaveBeenCalledWith('robotics', 'l1', true);
  });
});
