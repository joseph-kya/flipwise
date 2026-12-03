import { describe, expect, it } from 'vitest';
import { ALIASES, canonicalize, resolve } from './routes';

describe('routes', () => {
  it('maps every alias to its canonical hash, once and idempotently', () => {
    expect(canonicalize('#/how-it-works')).toBe('#/intro');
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
    expect(resolve('#/foo').screen).toBe('notFound');
  });

  it('gives each screen its back link, including the ones that depend on where we came from', () => {
    expect(resolve('#/').parent(null)).toBeNull();
    expect(resolve('#/subjects/x').parent(null)).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/import').parent('#/settings')).toEqual({ href: '#/settings', label: 'Settings' });
    expect(resolve('#/import').parent('#/subjects')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/import').parent('#/notes')).toEqual({ href: '#/subjects', label: 'Subjects' });
    expect(resolve('#/import').parent(null)).toEqual({ href: '#/subjects', label: 'Subjects' });
  });
});
