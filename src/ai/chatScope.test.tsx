// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NotesIndex } from '../notes/types';
import type { SearchDocument } from '../search/keyword';
import { AskAboutPage, PracticeEntries, sectionText } from './AskEntry';
import {
  chatHref,
  parseChatRoute,
  readPageContext,
  scopeDocuments,
  scopeLabel,
  starterQuestions,
} from './chatScope';
import { setKey, writeLocal } from './storage';
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const subjects = [
  {
    id: 'analysis',
    name: 'Analysis 1',
    total: 3,
    lectures: [
      {
        id: 'l3',
        title: 'Sequences',
        cards: [
          { id: 'a', front: 'What is a Cauchy sequence?', back: 'Terms get arbitrarily close.', source: 'obsidian://open?vault=Vault&file=University%2FRobotics%20and%20AI%2FSemester%201%2FAnalysis%201%2Fslides%2FSequences' },
          { id: 'b', front: 'Monotone convergence', back: 'Bounded monotone sequences converge.' },
        ],
      },
      { id: 'l4', title: 'Series', cards: [{ id: 'c', front: 'Geometric series', back: 'Sum of q^n.' }] },
    ],
  },
  { id: 'physics', name: 'Physics', total: 1, lectures: [{ id: 'p1', title: 'Motion', cards: [{ id: 'd', front: 'Velocity', back: 'Rate of change of position.' }] }] },
];
const index = {
  version: 1,
  courses: [
    {
      slug: 'analysis-1',
      name: 'Analysis 1',
      lectureCount: 2,
      totalWordCount: 0,
      totalReadingMinutes: 0,
      lectures: [
        { slug: 'sequences', courseSlug: 'analysis-1', fileName: 'Sequences.md', number: '3', title: 'Sequences', excerpt: '', wordCount: 0, readingMinutes: 0, headings: [] },
        { slug: 'series', courseSlug: 'analysis-1', fileName: 'Series.md', number: '4', title: 'Series', excerpt: '', wordCount: 0, readingMinutes: 0, headings: [] },
      ],
    },
  ],
} as unknown as NotesIndex;
const note = (slug: string, title: string): SearchDocument => ({
  id: `note:analysis-1/${slug}`,
  href: `#/notes/analysis-1/${slug}`,
  title,
  text: `${title} notes`,
  kind: 'note',
});
const notes = [note('sequences', 'Sequences'), note('series', 'Series')];

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

it('round-trips chat routes for all, course, lecture and notes page scopes', () => {
  for (const scope of [
    { kind: 'all' },
    { kind: 'subject', subjectId: 'analysis' },
    { kind: 'subject', subjectId: 'a b', lectureId: 'l/3' },
    { kind: 'note', courseSlug: 'analysis-1', noteSlug: 'sequences' },
  ] as const) {
    const parts = chatHref(scope).replace('#/practice/chat', '').split('/').slice(1);
    expect(parseChatRoute(parts)).toEqual(scope);
  }
});

it('scopes documents and labels a lecture as "Course · Lecture"', () => {
  const lecture = { kind: 'subject', subjectId: 'analysis', lectureId: 'l3' } as const;
  expect(scopeLabel(lecture, subjects, index)).toBe('Analysis 1 · Sequences');
  const docs = scopeDocuments(lecture, subjects, notes, index);
  expect(docs.map((d) => d.title)).toEqual([
    'What is a Cauchy sequence?',
    'Monotone convergence',
    'Sequences',
  ]);
  const course = scopeDocuments({ kind: 'subject', subjectId: 'analysis' }, subjects, notes, index);
  expect(course.filter((d) => d.kind === 'note').map((d) => d.title)).toEqual(['Sequences', 'Series']);
  expect(course.some((d) => d.title === 'Velocity')).toBe(false);
  const page = { kind: 'note', courseSlug: 'analysis-1', noteSlug: 'sequences' } as const;
  expect(scopeLabel(page, subjects, index)).toBe('Analysis 1 · Sequences');
  expect(scopeDocuments(page, subjects, notes, index).map((d) => d.title)).toEqual([
    'Sequences',
    'What is a Cauchy sequence?',
  ]);
  expect(scopeDocuments({ kind: 'all' }, subjects, notes, index)).toHaveLength(6);
});

it('derives starter questions from the cards in scope', () => {
  const scope = { kind: 'subject', subjectId: 'analysis', lectureId: 'l3' } as const;
  const starters = starterQuestions(scope, subjects, scopeDocuments(scope, subjects, notes, index));
  expect(starters).toEqual([
    'What is a Cauchy sequence?',
    'Explain Monotone convergence with an example',
    'What are the main ideas in Sequences?',
  ]);
});

async function render(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
  return { host, done: async () => { await act(async () => root.unmount()); host.remove(); } };
}

it('shows a soft locked Ask that links to setup while the power-up is off', async () => {
  await writeLocal('settings', { enabled: false, provider: 'gemini', models: {} });
  const { host, done } = await render(<PracticeEntries subjectId="analysis" lectureId="l3" />);
  const links = Array.from(host.querySelectorAll('a')).map((a) => a.getAttribute('href'));
  expect(links).toEqual(['#/practice/quiz/analysis/l3', '#/practice/test/analysis/l3', '#/settings/ai']);
  expect(host.querySelector('.is-locked')?.textContent).toContain('Set up AI');
  await done();
});

it('links Ask to the scoped chat and hands the current section to it', async () => {
  await writeLocal('settings', { enabled: true, provider: 'gemini', models: {} });
  await setKey('gemini', 'fake-test-key');
  const entries = await render(<PracticeEntries subjectId="analysis" lectureId="l3" />);
  expect(entries.host.querySelectorAll('a')[2].getAttribute('href')).toBe('#/practice/chat/analysis/l3');
  await entries.done();

  const article = document.createElement('div');
  article.innerHTML =
    '<h2 id="limits">Limits</h2><p>A limit is approached.</p><h3 id="sub">Sub</h3><p>Detail.</p><h2 id="next">Next</h2><p>Other.</p>';
  expect(sectionText(article, 'limits')).toEqual({ heading: 'Limits', text: 'A limit is approached. Sub Detail.' });
  const ref = { current: article };
  const page = await render(
    <AskAboutPage courseSlug="analysis-1" noteSlug="sequences" title="Sequences" headingId="limits" articleRef={ref} />,
  );
  const link = page.host.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('#/practice/chat/@note/analysis-1/sequences');
  link.addEventListener('click', (event) => event.preventDefault());
  await act(async () => link.click());
  expect(readPageContext({ kind: 'note', courseSlug: 'analysis-1', noteSlug: 'sequences' })).toEqual({
    href: '#/notes/analysis-1/sequences',
    title: 'Sequences',
    heading: 'Limits',
    text: 'A limit is approached. Sub Detail.',
  });
  // Another page's chat never picks up this section.
  expect(readPageContext({ kind: 'note', courseSlug: 'analysis-1', noteSlug: 'series' })).toBeNull();
  await page.done();
});
