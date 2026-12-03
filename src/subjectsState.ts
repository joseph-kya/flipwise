export const OPEN_SUBJECTS_STORAGE_KEY = 'flipwise.subjects.openIds.v1';

export interface SubjectsReturnSnapshot {
  scrollTop: number;
  anchorHref?: string;
  subjectId?: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function getSessionStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof globalThis === 'undefined' || !('sessionStorage' in globalThis)) return null;
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

export function loadOpenSubjectIds(storage?: StorageLike | null): Set<string> {
  const store = getSessionStorage(storage);
  if (!store) return new Set();
  try {
    const raw = store.getItem(OPEN_SUBJECTS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
  } catch {
    return new Set();
  }
}

export function saveOpenSubjectIds(
  ids: ReadonlySet<string>,
  storage?: StorageLike | null,
): void {
  const store = getSessionStorage(storage);
  if (!store) return;
  try {
    store.setItem(OPEN_SUBJECTS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Ignore private-mode or quota errors.
  }
}

export function pruneOpenSubjectIds(
  ids: ReadonlySet<string>,
  validIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set<string>();
  for (const id of ids) {
    if (validIds.has(id)) next.add(id);
  }
  return next;
}

export function isSubjectsIndexHash(hash: string): boolean {
  const normalized = hash || '#/';
  return normalized === '#/subjects' || normalized === '#/subjects/';
}

export function shouldKeepSubjectsSnapshot(nextHash: string): boolean {
  const normalized = nextHash || '#/';
  return (
    isSubjectsIndexHash(normalized) ||
    normalized.startsWith('#/study/') ||
    normalized.startsWith('#/subjects/') ||
    normalized.startsWith('#/catchup/')
  );
}

/**
 * Finds the nearest scrollable ancestor for `from`, falling back to the document scrolling element.
 * Handles custom scroll containers as well as standard window/document scrolling.
 */
export function findScrollContainer(from?: Element | null): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let node: Element | null = from ?? null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
      const overflowY = style?.overflowY ?? '';
      if (
        (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
        node.scrollHeight > node.clientHeight + 1
      ) {
        return node;
      }
    }
    node = node.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function isDocumentScroller(el: HTMLElement | null): boolean {
  if (!el || typeof document === 'undefined') return true;
  return el === document.scrollingElement || el === document.documentElement || el === document.body;
}

export function readScrollTop(container: HTMLElement | null): number {
  if (!container) return typeof window !== 'undefined' ? window.scrollY || 0 : 0;
  if (isDocumentScroller(container)) {
    const winY = typeof window !== 'undefined' ? window.scrollY || 0 : 0;
    return Math.max(container.scrollTop || 0, winY);
  }
  return container.scrollTop || 0;
}

/**
 * Instantly restores scrollTop on the actual scroll container, clamped to valid bounds.
 */
export function restoreScrollTop(container: HTMLElement | null, targetY: number): number {
  const safeTarget = Number.isFinite(targetY) ? Math.max(0, targetY) : 0;
  if (!container) {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, safeTarget);
    }
    return safeTarget;
  }
  const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
  const clamped = Math.min(safeTarget, maxScroll);
  container.scrollTop = clamped;
  if (isDocumentScroller(container) && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo(0, clamped);
  }
  return clamped;
}

export function restoreSubjectsFocus(
  root: ParentNode | null,
  snapshot: SubjectsReturnSnapshot,
): boolean {
  if (!root) return false;
  let target: HTMLElement | null = null;
  if (snapshot.anchorHref) {
    const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('a.lesson-row'));
    for (const link of links) {
      if (link.getAttribute('href') === snapshot.anchorHref) {
        target = link;
        break;
      }
    }
  }
  if (!target && snapshot.subjectId) {
    const triggers = Array.from(root.querySelectorAll<HTMLButtonElement>('button.subject-trigger'));
    for (const btn of triggers) {
      if (btn.dataset.subjectId === snapshot.subjectId) {
        target = btn;
        break;
      }
    }
  }
  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
    return true;
  }
  return false;
}
