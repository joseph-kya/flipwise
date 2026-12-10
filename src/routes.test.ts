import { describe, expect, it } from 'vitest';
import { ALIASES, canonicalize, findByRouteParam, resolve } from './routes';

describe('routes', () => {
  it('maps every alias to its canonical hash, once and idempotently', () => {
    expect(canonicalize('#/settings/setup')).toBe('#/settings/setup');
    expect(canonicalize('#/intro/connect')).toBe('#/intro/connect');
    expect(canonicalize('#/how-it-works')).toBe('#/intro');
    expect(canonicalize('#/import')).toBe('#/add');
    expect(canonicalize('#/import/')).toBe('#/add');
    expect(canonicalize('#/ai-guide')).toBe('#/add/advanced');
    expect(canonicalize('#/welcome')).toBe('#/');
    expect(canonicalize('#/study')).toBe('#/study/global/all');
    expect(canonicalize('#/study/')).toBe('#/study/global/all');
    expect(canonicalize('#subjects')).toBe('#/subjects');
    expect(canonicalize('#/subjects/')).toBe('#/subjects');
    expect(canonicalize('#/settings/appearance/')).toBe('#/settings/appearance');
    expect(canonicalize('#/subjects?tab=1')).toBe('#/subjects');
    expect(canonicalize('#/settings/nope')).toBe('#/settings');
    expect(canonicalize('#/calendar')).toBe('#/progress');
    expect(canonicalize('#/insights')).toBe('#/progress/stats');
    expect(canonicalize('#/insights/retention')).toBe('#/progress/stats/retention');
    expect(canonicalize('#/settings/study/extra')).toBe('#/settings');
    for (const area of ['account', 'appearance', 'study', 'data', 'about']) {
      expect(canonicalize(`#/settings/${area}`)).toBe(`#/settings/${area}`);
    }
    for (const hash of ['#/', '#/subjects', '#/intro', '#/settings', '#/study/global/all', '#/notes/a/b#h']) {
      expect(canonicalize(hash)).toBe(hash);
      expect(canonicalize(canonicalize(hash))).toBe(canonicalize(hash));
    }
    // No alias points at another alias.
    for (const [, to] of ALIASES) {
      const target = to(['', 'x'] as unknown as RegExpMatchArray);
      expect(canonicalize(target)).toBe(target);
    }
  });

  it('treats an empty hash as Today', () => {
    expect(canonicalize('')).toBe('#/');
    expect(resolve('').screen).toBe('today');
    expect(resolve('#').screen).toBe('today');
  });

  it('resolves screens, tabs and tab roots', () => {
    expect(resolve('#/')).toMatchObject({ screen: 'today', tab: 'today', isTabRoot: true });
    expect(resolve('#/subjects')).toMatchObject({ screen: 'subjects', tab: 'subjects', isTabRoot: true });
    expect(resolve('#/subjects/analysis-1')).toMatchObject({ screen: 'subject', tab: 'subjects', isTabRoot: false, params: ['analysis-1'] });
    expect(resolve('#/study/global/all')).toMatchObject({ screen: 'study', tab: null, params: ['global', 'all'] });
    expect(resolve('#/catchup/global/all')).toMatchObject({ screen: 'catchup', tab: null });
    expect(resolve('#/notes')).toMatchObject({ screen: 'notes', tab: 'notes', isTabRoot: true });
    expect(resolve('#/notes/analysis-1/l01')).toMatchObject({ screen: 'notes', isTabRoot: false });
    expect(resolve('#/settings')).toMatchObject({ screen: 'settings', tab: 'settings', isTabRoot: true });
    expect(resolve('#/settings/appearance')).toMatchObject({ screen: 'settings', tab: 'settings', isTabRoot: false, params: ['appearance'] });
    expect(resolve('#/intro')).toMatchObject({ screen: 'intro', tab: 'settings' });
    expect(resolve('#/add')).toMatchObject({ screen: 'add', tab: 'subjects' });
    expect(resolve('#/add/ai')).toMatchObject({ screen: 'add', tab: 'subjects', params: ['ai'] });
    expect(resolve('#/import')).toMatchObject({ screen: 'add', canonical: '#/add' });
    expect(resolve('#/ai-guide')).toMatchObject({ screen: 'addAdvanced', canonical: '#/add/advanced' });
    expect(resolve('#/progress')).toMatchObject({ screen: 'progress', tab: 'progress', isTabRoot: true });
    expect(resolve('#/progress/stats')).toMatchObject({ screen: 'stats', tab: 'progress', isTabRoot: false });
    expect(resolve('#/progress/stats').parent(null)).toEqual({ href: '#/progress', label: 'Progress' });
    expect(resolve('#/progress/stats/retention').parent(null)).toEqual({ href: '#/progress/stats', label: 'More stats' });
    expect(resolve('#/progress/nope').screen).toBe('notFound');
    expect(resolve('#/foo').screen).toBe('notFound');
  });

  it('gives each screen its back link, including the ones that depend on where we came from', () => {
    expect(resolve('#/').parent(null)).toBeNull();
    expect(resolve('#/subjects/x').parent(null)).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add').parent('#/settings/data')).toEqual({ href: '#/settings/data', label: 'Data' });
    expect(resolve('#/add').parent('#/settings')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/settings/study').parent(null)).toEqual({ href: '#/settings', label: 'Settings' });
    expect(resolve('#/settings').parent(null)).toBeNull();
    expect(resolve('#/intro').parent('#/add')).toEqual({ href: '#/add', label: 'Add cards' });
    expect(resolve('#/intro').parent(null)).toEqual({ href: '#/settings/setup', label: 'Setup' });
    expect(resolve('#/add').parent('#/subjects')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add').parent('#/notes')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add').parent(null)).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add/advanced').parent('#/settings')).toEqual({ href: '#/add', label: 'Add cards' });
    expect(resolve('#/intro').parent('#/settings')).toEqual({ href: '#/settings', label: 'Settings' });
    expect(resolve('#/practice/quiz/analysis-1/all')).toMatchObject({ screen: 'practice', tab: null });
    expect(resolve('#/game/boss/analysis-1/all')).toMatchObject({
      screen: 'boss',
      tab: null,
      isTabRoot: false,
      params: ['boss', 'analysis-1', 'all'],
    });
    expect(resolve('#/game/boss/analysis-1/l01')).toMatchObject({
      screen: 'boss',
      tab: null,
      params: ['boss', 'analysis-1', 'l01'],
    });
    expect(resolve('#/game/boss/analysis-1')).toMatchObject({
      screen: 'boss',
      tab: null,
      params: ['boss', 'analysis-1'],
    });
    expect(resolve('#/game/boss')).toMatchObject({ screen: 'notFound', tab: null });
    expect(resolve('#/game/other')).toMatchObject({ screen: 'notFound', tab: null });
  });

  it('matches raw, percent-encoded, and double-encoded subject and lecture route params', () => {
    const subjects = [
      { id: 'analysis-1', name: 'Analysis 1' },
      { id: 'anki-Semester%201%3A%3AAnalysis%201', name: 'Analysis 1 (Imported)' },
    ];
    expect(findByRouteParam(subjects, 'analysis-1')?.id).toBe('analysis-1');
    expect(findByRouteParam(subjects, 'anki-Semester%201%3A%3AAnalysis%201')?.id).toBe(
      'anki-Semester%201%3A%3AAnalysis%201',
    );
    // PracticePage / ChatPage encodeURIComponent(subjectId) on already-encoded Anki IDs
    expect(
      findByRouteParam(subjects, encodeURIComponent('anki-Semester%201%3A%3AAnalysis%201'))?.id,
    ).toBe('anki-Semester%201%3A%3AAnalysis%201');
    // Decoded segment in browser address bar
    expect(findByRouteParam(subjects, 'anki-Semester 1::Analysis 1')?.id).toBe(
      'anki-Semester%201%3A%3AAnalysis%201',
    );
    // Malformed percent sequence never throws
    expect(findByRouteParam(subjects, '%E0%A4%A')).toBeUndefined();
  });
});
