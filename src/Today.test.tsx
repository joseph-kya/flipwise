// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { aggregateByDay } from './calendar/dailyStats';
import { Today } from './Today';

const subjects = [
  { id: 'a/b', name: 'Algebra', total: 40, lectures: [] },
  { id: 'c', name: 'Chemistry', total: 12, lectures: [] },
];

function renderToday(ids: string[], times: string[] = []) {
  const queue = ids.map((subjectId, queuePosition) => ({
    subjectId, queuePosition, cardId: String(queuePosition), lessonId: 'lesson',
  }));
  const days = aggregateByDay(times.map((at, i) => ({
    at, id: String(i), cardId: String(i), subjectId: 'c', lessonId: 'lesson',
    rating: 'good' as const, isNew: false, durationMs: 60_000,
  })), 'UTC');
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <Today subjects={subjects} queue={queue} days={days} today="2026-01-03">
      <h1>Today</h1>
    </Today>,
  );
  return root;
}

describe('Today', () => {
  it('counts queued cards per subject and links to the encoded subject route', () => {
    const root = renderToday(['a/b', 'a/b']);
    expect(root.querySelector('a[href="#/subjects/a%2Fb"]')?.textContent).toContain('2 cards');
    expect(root.textContent).not.toContain('Chemistry');
  });

  it('shows library totals when caught up', () => {
    const root = renderToday([]);
    expect(root.textContent).not.toContain('Due by subject');
    expect(root.textContent).toContain('40 cards');
    expect(root.textContent).toContain('12 cards');
  });

  it('shows seven study days across the year boundary using the Progress rollover', () => {
    const root = renderToday([], [
      '2025-12-28T03:59:00Z', '2025-12-28T04:00:00Z',
      '2026-01-04T03:59:00Z', '2026-01-04T04:00:00Z',
    ]);
    const times = root.querySelectorAll('time');
    expect(times.length).toBe(7);
    expect(times[0].dateTime).toBe('2025-12-28');
    expect(root.querySelector('[aria-current="date"] time')?.getAttribute('datetime')).toBe('2026-01-03');
    expect(root.querySelector('.activity-summary')?.textContent).toContain('2 cards');
  });
});
