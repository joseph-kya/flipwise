import { useEffect, useMemo, useState } from 'react';
import type { Card } from 'ts-fsrs';
import { InlineCardText } from '../anki/content';
import { CalendarPage } from '../calendar/CalendarPage';
import {
  aggregateByDay,
  formatDuration,
  monthSummary,
  parseDateKey,
  streak,
  toStudyDateKey,
} from '../calendar/dailyStats';
import type { Subject } from '../demoSubjects';
import { Ambient } from '../gradient/Ambient';
import { weakSpots } from '../insights/aggregate';
import { plural } from '../plural';
import type { ReviewEvent } from '../reviewLog';
import type { AppearanceSettings, EffectiveMotion } from '../settings';
import { daysBetween, parseDay, resolveCourse } from '../studyOptions';
import { Group, NavRow, PageHeader, Row, SectionHeader, SubjectTile } from '../ui';

const monthNameFmt = new Intl.DateTimeFormat('en-GB', { month: 'long' });

export interface ExamTrack {
  subjectId: string;
  name: string;
  daysLeft: number;
  behind: number;
}

/**
 * "On track?" for every course with an exam date, by arithmetic only (no forecast): at the
 * course's resolved new-cards pace, does every unseen card get seen before the exam?
 */
export function examTracks(
  subjects: readonly Subject[],
  settings: Pick<AppearanceSettings, 'newPerDay' | 'reviewsPerDay' | 'pace'>,
  unseenBySubject: ReadonlyMap<string, number>,
  today: Date,
): ExamTrack[] {
  const rows: ExamTrack[] = [];
  for (const s of subjects) {
    const target = s.study?.targetDate ? parseDay(s.study.targetDate) : null;
    if (!target) continue;
    const unseen = unseenBySubject.get(s.id) ?? 0;
    const daysLeft = daysBetween(today, target);
    const perDay = resolveCourse(s, settings, unseen, today).newPerDay.value ?? 0;
    rows.push({ subjectId: s.id, name: s.name, daysLeft, behind: Math.max(0, unseen - perDay * Math.max(0, daysLeft)) });
  }
  return rows.sort((a, b) => a.daysLeft - b.daysLeft);
}

function examLine(t: ExamTrack): { when: string; status: string } {
  const when = t.daysLeft < 0 ? 'exam passed' : t.daysLeft === 0 ? 'exam today' : `exam in ${plural(t.daysLeft, 'day')}`;
  return { when, status: t.behind > 0 ? `${plural(t.behind, 'card')} behind` : 'on track' };
}

export function ProgressPage({
  log,
  subjects,
  settings,
  states,
  unseenBySubject,
  today,
  motion,
  onOpenStudySheet,
}: {
  log: readonly ReviewEvent[];
  subjects: readonly Subject[];
  settings: AppearanceSettings;
  states: ReadonlyMap<string, Card>;
  unseenBySubject: ReadonlyMap<string, number>;
  today: Date;
  motion: EffectiveMotion;
  onOpenStudySheet: (subjectId: string) => void;
}) {
  const tracks = useMemo(
    () => examTracks(subjects, settings, unseenBySubject, today),
    [subjects, settings, unseenBySubject, today],
  );
  const byDay = useMemo(() => aggregateByDay(log), [log]);
  const todayKey = toStudyDateKey(today);
  const streakStats = useMemo(() => streak(byDay, todayKey), [byDay, todayKey]);
  const { year, monthIndex } = parseDateKey(todayKey);
  const month = useMemo(() => monthSummary(byDay, year, monthIndex), [byDay, year, monthIndex]);

  // Weak spots aren't needed for the first frame: compute them after it (as Insights does).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const weak = useMemo(
    () => (ready ? weakSpots(log, subjects, states, today) : null),
    [ready, log, subjects, states, today],
  );

  return (
    <div className="section-stack progress-stack">
      <PageHeader title="Progress" />

      <section aria-label="On track" className="settings-group-stack">
        <Group divider={false} className="hero-surface progress-hero">
          <Ambient scrim={0.78} scrimPx={520} />
          <div className="progress-hero-body">
            {tracks.length > 0 && <h2 className="progress-hero-title">Exam progress</h2>}
            {tracks.length > 0 ? (
              <ul className="progress-tracks">
                {tracks.map((t) => {
                  const line = examLine(t);
                  return (
                    <li key={t.subjectId} className="exam-track">
                      <span className="progress-track-name">{t.name}</span>
                      <span className="progress-track-sub tabular">
                        {line.when} · <span className={t.behind > 0 ? 'progress-behind' : undefined}>{line.status}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="progress-stats">
                <div className="progress-stat">
                  <span className="progress-stat-label">Streak</span>
                  <strong className="progress-stat-value tabular">{plural(streakStats.current, 'day')}</strong>
                  <span className="progress-stat-sub tabular">
                    {streakStats.longest > 0 ? `Best ${streakStats.longest}d` : 'No streak yet'}
                  </span>
                </div>
                <div className="progress-stat">
                  <span className="progress-stat-label">{monthNameFmt.format(new Date(year, monthIndex, 1, 12))}</span>
                  <strong className="progress-stat-value tabular">{formatDuration(month.durationMs)}</strong>
                  <span className="progress-stat-sub tabular">
                    {plural(month.cardsStudied, 'card')} · {month.activeDays}d
                  </span>
                </div>
              </div>
            )}
          </div>
        </Group>
        {tracks.length === 0 && subjects.length > 0 && (
          <Group ariaLabel="Exam date">
            <Row
              title="Set an exam date"
              subtitle="See whether each course is on track"
              tone="accent"
              onClick={() => onOpenStudySheet(subjects[0].id)}
            />
          </Group>
        )}
      </section>

      <section aria-label="Weak spots">
        <SectionHeader title="Weak spots" />
        {weak === null ? (
          <Group ariaLabel="Weak spots" className="progress-weak-pending">
            <Row title="Looking for weak spots…" />
          </Group>
        ) : weak.lessons.length === 0 && weak.leeches.length === 0 ? (
          <Group ariaLabel="Weak spots">
            <Row title="No weak spots" subtitle="Lessons under 85% in the last 30 days and leeches show up here." />
          </Group>
        ) : (
          <Group ariaLabel="Weak spots" inset="icons">
            {weak.lessons.map((l) => (
              <NavRow
                key={`${l.subjectId}/${l.lessonId}`}
                href={`#/study/${l.subjectId}/${l.lessonId}`}
                leading={<SubjectTile subjectId={l.subjectId} name={l.subjectName} size="sm" />}
                title={l.title}
                subtitle={`${l.subjectName} · ${plural(l.reviews, 'review')}`}
                value={<span className="tabular">{l.accuracy}%</span>}
              />
            ))}
            {weak.leeches.map((c) => (
              <NavRow
                key={c.cardId}
                href={`#/study/${c.subjectId}/${c.lessonId}`}
                leading={<SubjectTile subjectId={c.subjectId} name={c.subjectName} size="sm" />}
                title={<span className="progress-leech-front"><InlineCardText text={c.front} /></span>}
                subtitle={`Leech · ${c.lessonTitle}`}
                value={<span className="tabular">{plural(c.lapses, 'lapse')}</span>}
              />
            ))}
          </Group>
        )}
      </section>

      <section aria-label="Activity">
        <SectionHeader title="Activity" />
        <CalendarPage events={log} motion={motion} today={today} byDay={byDay} />
      </section>

      <Group ariaLabel="More stats">
        <NavRow href="#/progress/stats" title="More stats" subtitle="Retention, forecast, reviews and 9 more charts" />
      </Group>
    </div>
  );
}
