import type { ReactNode } from 'react';
import { formatDuration, shiftDateKey, type DayStats } from './calendar/dailyStats';
import type { Subject } from './demoSubjects';
import { plural } from './plural';
import type { QueueCard } from './scheduler';
import { Button, ChevronRight, Group, NavRow, SectionHeader, SubjectTile } from './ui';

const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });

/** Use the same 04:00 boundary and daily totals as Progress, including across DST. */
function RecentActivity({ today, days }: { today: string; days: ReadonlyMap<string, DayStats> }) {
  const week = Array.from({ length: 7 }, (_, index) => {
    const key = shiftDateKey(today, index - 6);
    const day = days.get(key);
    return { key, count: day?.cardsStudied ?? 0, time: day?.durationMs ?? 0 };
  });
  const peak = Math.max(1, ...week.map(day => day.count));
  const total = week.reduce((sum, day) => sum + day.count, 0);
  const duration = week.reduce((sum, day) => sum + day.time, 0);

  return (
    <section>
      <SectionHeader title="Last 7 days" />
      <a className="group recent-activity" href="#/progress">
        <div className="activity-summary">
          <strong>{plural(total, 'card')}</strong>
          {duration > 0 && <span>{formatDuration(duration)}</span>}
          <ChevronRight className="row-chevron" />
        </div>
        <ol className="activity-bars">
          {week.map(({ key, count }) => (
            <li key={key} aria-current={key === today ? 'date' : undefined}>
              <span aria-hidden="true">{count}</span>
              <span className="activity-bar" style={{ height: count ? Math.max(4, 76 * count / peak) : 0 }} />
              <time dateTime={key}>{weekday.format(new Date(key + 'T12:00:00'))}</time>
              <span className="sr-only">{plural(count, 'card')}</span>
            </li>
          ))}
        </ol>
      </a>
    </section>
  );
}

export function Today({ children, subjects, queue, today, days }: {
  children: ReactNode;
  subjects: readonly Subject[];
  queue: readonly QueueCard[];
  today: string;
  days: ReadonlyMap<string, DayStats>;
}) {
  const due = new Map<string, number>();
  for (const card of queue) due.set(card.subjectId, (due.get(card.subjectId) ?? 0) + 1);

  return (
    <div className="section-stack dashboard">
      {children}
      {subjects.length > 0 && (
        <div className="today-details">
          <section>
            <SectionHeader
              title={due.size ? 'Due by subject' : 'Subjects'}
              action={<Button variant="plain" className="btn-compact" href="#/subjects">View all</Button>}
            />
            <Group as="div" inset="icons">
              {subjects.filter(s => !due.size || due.has(s.id)).map(s => (
                <NavRow
                  key={s.id}
                  href={`#/subjects/${encodeURIComponent(s.id)}`}
                  leading={<SubjectTile subjectId={s.id} name={s.name} />}
                  title={s.name}
                  value={plural(due.get(s.id) ?? s.total, 'card')}
                />
              ))}
            </Group>
          </section>
          <RecentActivity today={today} days={days} />
        </div>
      )}
    </div>
  );
}
