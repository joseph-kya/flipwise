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
  | 'practice'
  | 'study'
  | 'catchup'
  | 'boss'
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
  [/^#\/welcome\/?$/, () => '#/'],
  [/^#\/study\/?$/, () => '#/study/global/all'],
  [/^#\/calendar\/?$/, () => '#/progress'],
  [/^#\/insights\/?$/, () => '#/progress/stats'],
  [/^#\/insights\/([\w-]+)\/?$/, (m) => `#/progress/stats/${m[1]}`],
  [/^#\/settings\/(?!(?:account|appearance|study|data|about|ai|setup|game)\/?$).+$/, () => '#/settings'],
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
  '#/settings/setup': 'Setup',
  '#/settings/game': 'Game mode',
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
  let h = hash && hash !== '#' ? hash.trim() : '#/';
  if (!h || h === '#') return '#/';
  if (!h.startsWith('#')) h = `#/${h.replace(/^\/+/, '')}`;
  else if (!h.startsWith('#/')) h = `#/${h.slice(1)}`;
  // Preserve sub-fragment (#heading) for lecture notes, strip stray trailing slash elsewhere.
  if (!h.startsWith('#/notes/')) {
    const qIdx = h.indexOf('?');
    if (qIdx >= 0) h = h.slice(0, qIdx);
    const subHash = h.indexOf('#', 1);
    if (subHash >= 0) h = h.slice(0, subHash);
    if (h.length > 2 && h.endsWith('/')) h = h.replace(/\/+$/, '');
  }
  if (!h || h === '#') return '#/';
  for (const [re, to] of ALIASES) {
    const m = h.match(re);
    if (m) return to(m);
  }
  return h;
}

/** Split a canonicalized hash into path segments (stripping any sub-fragment on notes). */
export function splitRouteHash(hash: string): string[] {
  const canonical = canonicalize(hash);
  const withoutPrefix = canonical.replace(/^#\/?/, '');
  const pathOnly = withoutPrefix.split('#')[0].split('?')[0];
  return pathOnly.split('/');
}

export function resolve(hash: string): Route {
  const canonical = canonicalize(hash);
  const parts = splitRouteHash(canonical);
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
    case 'practice':
      return route('practice', null);
    case 'study':
      return route('study', null);
    case 'catchup':
      return route('catchup', null);
    case 'game':
      if (params[0] === 'boss' && params[1]) {
        return route('boss', null);
      }
      return route('notFound', null);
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
      return route('intro', 'settings', fromPrev(['#/settings', '#/settings/setup', '#/settings/about', '#/add'], '#/settings/setup'));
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

/** Decode a single hash segment without throwing on malformed percent-sequences. */
export function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Match a subject or lecture by a hash segment.
 * Imported Anki and starter-pack IDs already contain percent-encoding (e.g.
 * `anki-Semester%201%3A%3AAnalysis%201`). Callers that pass `encodeURIComponent(id)` into
 * `#/subjects/<id>` produce a double-encoded segment (`anki-Semester%25201...`), while browsers
 * or manual links may decode once. Check raw first, then single-decoded, then decoded-id equality.
 */
export function findByRouteParam<T extends { id: string }>(
  items: readonly T[] | undefined,
  rawParam: string | undefined,
): T | undefined {
  if (!items || !rawParam) return undefined;
  const exact = items.find((item) => item.id === rawParam);
  if (exact) return exact;
  const decoded = safeDecodeParam(rawParam);
  if (decoded !== rawParam) {
    const byDecoded = items.find((item) => item.id === decoded);
    if (byDecoded) return byDecoded;
  }
  return items.find((item) => safeDecodeParam(item.id) === decoded);
}
