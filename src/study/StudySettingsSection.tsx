import { useEffect, useMemo, useState } from 'react';
import type { Subject } from '../demoSubjects';
import { plural } from '../plural';
import {
  DEFAULT_EASY_DAYS,
  WEEKDAYS,
  anyEasyDayConfigured,
  hasEasyDays,
  type AppearanceSettings,
  type EasyDayLevel,
} from '../settings';
import { PRESET_LABEL, parseDay, resolveCourse } from '../studyOptions';
import { Button, ChevronRight, Group, Row, Segmented, Slider, SubjectTile, Switch } from '../ui';
import { SettingsSection } from '../settingsPages/settingsUi';

const RETENTION_OPTIONS = [
  { value: '0.85', label: '85%' },
  { value: '0.9', label: '90%' },
  { value: '0.95', label: '95%' },
] as const;

const EASY_DAY_OPTIONS: ReadonlyArray<{ value: EasyDayLevel; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'reduced', label: 'Reduced' },
  { value: 'minimum', label: 'Minimum' },
];

const examShortDateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

export function StudySettingsSection({
  settings,
  subjects,
  unseenBySubject,
  today,
  onChangeSettings,
  onOpenCourse,
}: {
  settings: AppearanceSettings;
  subjects: readonly Subject[];
  unseenBySubject: ReadonlyMap<string, number>;
  today: Date;
  onChangeSettings: (patch: Partial<AppearanceSettings>) => void;
  /** Opens the Study options sheet: the one place to set a course's pace, exam date and limits. */
  onOpenCourse: (subjectId: string) => void;
}) {
  const [draftNew, setDraftNew] = useState(settings.newPerDay);
  const [draftReviews, setDraftReviews] = useState<number | null>(settings.reviewsPerDay);

  useEffect(() => { setDraftNew(settings.newPerDay); }, [settings.newPerDay]);
  useEffect(() => { setDraftReviews(settings.reviewsPerDay); }, [settings.reviewsPerDay]);

  const draftGlobal = useMemo(
    () => ({ newPerDay: draftNew, reviewsPerDay: draftReviews, pace: settings.pace }),
    [draftNew, draftReviews, settings.pace],
  );

  const resolvedCourses = useMemo(
    () =>
      subjects.map((s) => ({
        subject: s,
        resolved: resolveCourse(s, draftGlobal, unseenBySubject.get(s.id) ?? 0, today),
        lectureOverrides: s.lectures.filter((l) => l.study && (l.study.newPerDay !== undefined || l.study.reviewsPerDay !== undefined)).length,
      })),
    [subjects, draftGlobal, unseenBySubject, today],
  );

  const newSliderMax = Math.max(200, draftNew);
  const revSliderMax = Math.max(1000, draftReviews ?? 200);

  const courseSubtitle = (item: (typeof resolvedCourses)[number]) => {
    const parts: string[] = [];
    const { resolved, lectureOverrides } = item;
    if (resolved.preset === 'exam' && resolved.targetDate) {
      const d = parseDay(resolved.targetDate);
      parts.push(d ? `Exam ${examShortDateFmt.format(d)}` : 'Exam');
    } else if (resolved.preset !== 'custom') {
      parts.push(PRESET_LABEL[resolved.preset]);
    } else if (resolved.newPerDay.source === 'default') {
      parts.push('Default');
    } else {
      parts.push('Custom');
    }
    if (resolved.reviewsPerDay.source === 'course' && resolved.reviewsPerDay.value !== null) {
      parts.push(`${resolved.reviewsPerDay.value} max rev`);
    }
    if (lectureOverrides > 0) {
      parts.push(`${plural(lectureOverrides, 'lecture override')}`);
    }
    if (item.subject.requireLectureRead) {
      parts.push('Read gate');
    }
    parts.push(`${resolved.unseen.toLocaleString()} unseen`);
    return parts.join(' · ');
  };

  const easyDaysCustomized = anyEasyDayConfigured(settings.easyDays);
  const easyDaysAllEqual = easyDaysCustomized && !hasEasyDays(settings.easyDays);

  return (
    <div aria-label="Study" className="settings-sections">
      <SettingsSection title="Scheduling">
        <Group ariaLabel="Scheduling preferences">
          <Row
            title="Desired retention"
            subtitle="FSRS recall target used for scheduling & forecast"
            stacked
            trailing={
              <Segmented
                ariaLabel="Desired retention"
                value={String(settings.retention)}
                options={RETENTION_OPTIONS}
                onChange={(value) => onChangeSettings({ retention: Number(value) })}
              />
            }
          />
          <Row
            title="Load balancing"
            subtitle="Spread reviews evenly within each card’s fuzz window"
            trailing={
              <Switch
                ariaLabel="Load balancing"
                checked={settings.loadBalance}
                onChange={(loadBalance) => onChangeSettings({ loadBalance })}
              />
            }
          />
        </Group>
      </SettingsSection>

      <SettingsSection
        title="Easy days"
        footer={
          easyDaysAllEqual
            ? 'Every weekday is set to the same level, so review load won’t shift between days.'
            : 'Schedule fewer reviews on chosen weekdays. Applies to future reviews within each card’s fuzz window.'
        }
      >
        <Group ariaLabel="Easy days">
          {WEEKDAYS.map((day) => (
            <Row
              key={day.id}
              title={day.label}
              stacked
              className="easy-day-row"
              trailing={
                <Segmented
                  ariaLabel={`${day.label} review load`}
                  value={settings.easyDays[day.id]}
                  options={EASY_DAY_OPTIONS}
                  onChange={(level) =>
                    onChangeSettings({
                      easyDays: { ...settings.easyDays, [day.id]: level },
                    })
                  }
                />
              }
            />
          ))}
          {easyDaysCustomized && (
            <Row
              title="Reset easy days"
              subtitle="Set every weekday back to Normal"
              trailing={
                <Button
                  variant="plain"
                  className="btn-compact"
                  onClick={() => onChangeSettings({ easyDays: { ...DEFAULT_EASY_DAYS } })}
                >
                  Reset
                </Button>
              }
            />
          )}
        </Group>
      </SettingsSection>

      <SettingsSection title="Daily limits">
        <Group ariaLabel="Global daily limits">
          <div className="pace-block">
            <div className="pace-block-head">
              <div>
                <span className="row-title">New cards / day</span>
                <div className="row-sub">All courses combined</div>
              </div>
              <span className="pace-value tabular">{draftNew} / day</span>
            </div>
            <Slider
              ariaLabel="Combined new cards per day"
              value={draftNew}
              min={0}
              max={newSliderMax}
              step={1}
              valueText={`${draftNew} new cards per day across all courses`}
              onChange={setDraftNew}
              onCommit={(v) => onChangeSettings({ newPerDay: v, pace: 'custom' })}
            />
          </div>

          <div className="pace-block">
            <div className="pace-block-head">
              <div>
                <span className="row-title">Max reviews / day</span>
                <div className="row-sub">All courses combined</div>
              </div>
              <span className="pace-value tabular">
                {draftReviews === null ? 'No limit' : `${draftReviews} / day`}
              </span>
            </div>
            <div className="pace-switch-row">
              <span className="row-sub">Cap daily reviews</span>
              <Switch
                checked={draftReviews !== null}
                ariaLabel="Cap combined daily reviews"
                onChange={(on) => {
                  const next = on ? Math.min(1000, Math.max(100, draftNew * 5)) : null;
                  setDraftReviews(next);
                  onChangeSettings({ reviewsPerDay: next, pace: 'custom' });
                }}
              />
            </div>
            {draftReviews !== null && (
              <Slider
                ariaLabel="Combined max reviews per day"
                value={draftReviews}
                min={20}
                max={revSliderMax}
                step={10}
                valueText={`${draftReviews} max reviews per day`}
                onChange={setDraftReviews}
                onCommit={(v) => onChangeSettings({ reviewsPerDay: v, pace: 'custom' })}
              />
            )}
          </div>
        </Group>
      </SettingsSection>

      <SettingsSection
        title="Courses"
        footer="Tap a course to set its pace, exam date and limits."
      >
        <Group ariaLabel="Course study limits" inset="icons">
          {resolvedCourses.map((item) => (
            <Row
              key={item.subject.id}
              leading={<SubjectTile subjectId={item.subject.id} name={item.subject.name} size="sm" />}
              title={item.subject.name}
              subtitle={courseSubtitle(item)}
              value={`${item.resolved.newPerDay.value} / day`}
              trailing={<ChevronRight size={15} className="row-chevron" />}
              onClick={() => onOpenCourse(item.subject.id)}
            />
          ))}
        </Group>
      </SettingsSection>
    </div>
  );
}
