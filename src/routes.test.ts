import { describe, expect, it } from 'vitest';
import { ALIASES, canonicalize, resolve } from './routes';

describe('routes', () => {
  it('maps every alias to its canonical hash, once and idempotently', () => {
    expect(canonicalize('#/how-it-works')).toBe('#/intro');
    expect(canonicalize('#/import')).toBe('#/add');
    expect(canonicalize('#/import/')).toBe('#/add');
    expect(canonicalize('#/ai-guide')).toBe('#/add/advanced');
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
    expect(resolve('#/intro').parent(null)).toEqual({ href: '#/settings/about', label: 'About' });
    expect(resolve('#/add').parent('#/subjects')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add').parent('#/notes')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add').parent(null)).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/add/advanced').parent('#/settings')).toEqual({ href: '#/add', label: 'Add cards' });
  });
});
