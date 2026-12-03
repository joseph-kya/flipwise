/**
 * The app's routes in one table: which screen a hash shows, which tab it belongs to, where its back
 * link goes, and the old hashes that still resolve (aliases). Pure: no React, no DOM.
 *
 * main.tsx canonicalizes every incoming hash once (replaceState, so Back skips the alias), then
 * resolves the canonical hash to a Route.
 */

export type Tab = 'today' | 'subjects' | 'notes' | 'progress' | 'settings' | null;

export type Screen =
  | 'today'
  | 'subjects'
  | 'subject'
  | 'study'
  | 'catchup'
  | 'notes'
  | 'progress'
  | 'stats'
  | 'intro'
  | 'add'
  | 'addAdvanced'
  | 'settings'
  | 'notFound';

export interface BackLink {
  href: string;
  label: string;
}

export interface Route {
  screen: Screen;
  /** Path segments after the screen's own segment. */
  params: string[];
  tab: Tab;
  /** Back link, given the canonical hash we came from (null: the screen has none or manages its own). */
  parent: (prev: string | null) => BackLink | null;
  /** A tab's top-level screen (gets the tab cross-fade). */
  isTabRoot: boolean;
  canonical: string;
}

/** Old or retired hashes → their canonical hash. Applied once; targets are never aliases themselves. */
export const ALIASES: ReadonlyArray<readonly [RegExp, (m: RegExpMatchArray) => string]> = [
  [/^#\/import\/?$/, () => '#/add'],
  [/^#\/ai-guide\/?$/, () => '#/add/advanced'],
  [/^#\/how-it-works\/?$/, () => '#/intro'],
  [/^#\/calendar\/?$/, () => '#/progress'],
  [/^#\/insights\/?$/, () => '#/progress/stats'],
  [/^#\/insights\/([\w-]+)\/?$/, (m) => `#/progress/stats/${m[1]}`],
  [/^#\/settings\/(?!(?:account|appearance|study|data|about|ai)$).+$/, () => '#/settings'],
];

const LABELS: Record<string, string> = {
  '#/': 'Today',
  '#/subjects': 'Subjects',
  '#/settings': 'Settings',
  '#/add': 'Add cards',
  '#/progress': 'Progress',
  '#/progress/stats': 'More stats',
  '#/settings/data': 'Data',
  '#/settings/ai': 'AI power-up',
  '#/settings/about': 'About',
};

const label = (href: string) => LABELS[href] ?? 'Back';

/** The screen we came from if it is one of `parents`, else `fallback`. */
function fromPrev(parents: readonly string[], fallback: string) {
  return (prev: string | null): BackLink => {
    const href = prev && parents.includes(prev) ? prev : fallback;
    return { href, label: label(href) };
  };
}

const fixed = (href: string, text = label(href)) => (): BackLink => ({ href, label: text });
const none = () => null;

export function canonicalize(hash: string): string {
  const h = hash && hash !== '#' ? hash : '#/';
  for (const [re, to] of ALIASES) {
    const m = h.match(re);
    if (m) return to(m);
  }
  return h;
}

export function resolve(hash: string): Route {
  const canonical = canonicalize(hash);
  const parts = canonical.replace(/^#\/?/, '').split('/');
  const [head, ...params] = parts;
  const root = params.length === 0 || (params.length === 1 && params[0] === '');
  const route = (screen: Screen, tab: Tab, parent: Route['parent'] = none, isTabRoot = false): Route => ({
    screen,
    params,
    tab,
    parent,
    isTabRoot,
    canonical,
  });

  switch (head) {
    case '':
      return route('today', 'today', none, true);
    case 'subjects':
      return root
        ? route('subjects', 'subjects', none, true)
        : route('subject', 'subjects', fixed('#/subjects'));
    case 'study':
      return route('study', null);
    case 'catchup':
      return route('catchup', null);
    case 'notes':
      return route('notes', 'notes', none, root);
    case 'progress':
      if (root) return route('progress', 'progress', none, true);
      // #/progress/stats (all charts) and #/progress/stats/<chart> (one chart).
      if (params[0] === 'stats') {
        return route('stats', 'progress', fixed(params[1] ? '#/progress/stats' : '#/progress'));
      }
      return route('notFound', null);
    case 'intro':
      return route('intro', 'settings', fromPrev(['#/settings/about', '#/add'], '#/settings/about'));
    case 'add':
      // #/add/ai is #/add with the "Import with your AI" sheet opened on arrival.
      if (params[0] === 'advanced') return route('addAdvanced', 'subjects', fixed('#/add'));
      return route('add', 'subjects', fromPrev(['#/subjects', '#/settings/data'], '#/subjects'));
    case 'settings':
      return root ? route('settings', 'settings', none, true) : route('settings', 'settings', fixed('#/settings'));
    default:
      return route('notFound', null);
  }
}
