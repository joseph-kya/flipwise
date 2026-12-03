// @vitest-environment jsdom
import { act, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentContext } from './contentCatalog';
import type { Subject } from './demoSubjects';
import { SubjectGroup } from './SubjectsGroup';
import {
  OPEN_SUBJECTS_STORAGE_KEY,
  findScrollContainer,
  isSubjectsIndexHash,
  loadOpenSubjectIds,
  pruneOpenSubjectIds,
  readScrollTop,
  restoreScrollTop,
  saveOpenSubjectIds,
  shouldKeepSubjectsSnapshot,
  type SubjectsReturnSnapshot,
} from './subjectsState';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const SUBJECTS: Subject[] = [
  {
    id: 'analysis-1',
    name: 'Analysis 1',
    total: 2,
    lectures: [
      {
        id: 'lec-1',
        title: '1 Elements of Logic',
        cards: [{ id: 'c1', front: 'Q1', back: 'A1' }],
      },
      {
        id: 'lec-2',
        title: '2 Sets and Functions',
        cards: [{ id: 'c2', front: 'Q2', back: 'A2' }],
      },
    ],
  },
  {
    id: 'robotics',
    name: 'Robotics',
    total: 1,
    lectures: [
      {
        id: 'r-1',
        title: 'Kinematics',
        cards: [{ id: 'r1', front: 'QR', back: 'AR' }],
      },
    ],
  },
];

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

beforeEach(() => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    },
  });
  location.hash = '#/subjects';
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

describe('Subjects return preservation & state persistence', () => {
  it('keeps aria-expanded="true" on first commit with no collapsed flash, restores scroll without racing scrollTo(0,0), and restores focus without scrolling', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const expandedSnapshots: Array<string | null> = [];

    function RouteHarness({ subjects = SUBJECTS }: { subjects?: Subject[] }) {
      const [hash, setHash] = useState(location.hash || '#/subjects');
      const [openIds, setOpenIds] = useState<Set<string>>(() => loadOpenSubjectIds());
      const [returning, setReturning] = useState(false);
      const snapshotRef = useRef<SubjectsReturnSnapshot | null>(null);

      const toggle = useCallback((id: string) => {
        setOpenIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          saveOpenSubjectIds(next);
          return next;
        });
      }, []);

      const captureBeforeNav = useCallback(
        (info: { anchorHref: string; subjectId: string; element: HTMLElement }) => {
          if (!isSubjectsIndexHash(location.hash || '#/')) return;
          const scroller = findScrollContainer(info.element);
          snapshotRef.current = {
            scrollTop: readScrollTop(scroller),
            anchorHref: info.anchorHref,
            subjectId: info.subjectId,
          };
        },
        [],
      );

      useEffect(() => {
        const onHashChange = () => {
          const nextHash = location.hash || '#/';
          if (nextHash === hash) return;
          const leavingSubjects = isSubjectsIndexHash(hash) && !isSubjectsIndexHash(nextHash);
          if (leavingSubjects && shouldKeepSubjectsSnapshot(nextHash) && !snapshotRef.current) {
            snapshotRef.current = { scrollTop: readScrollTop(findScrollContainer(container)) };
          } else if (!shouldKeepSubjectsSnapshot(nextHash)) {
            snapshotRef.current = null;
          }
          const isReturn = isSubjectsIndexHash(nextHash) && snapshotRef.current !== null;
          flushSync(() => {
            setReturning(isReturn);
            setHash(nextHash);
          });
          // Observe the exact DOM right after the synchronous commit (before any post-paint effects).
          if (isReturn) {
            const btn = container?.querySelector<HTMLButtonElement>(
              'button.subject-trigger[data-subject-id="analysis-1"]',
            );
            expandedSnapshots.push(btn?.getAttribute('aria-expanded') ?? null);
          }
          if (!isReturn) {
            window.scrollTo(0, 0);
          }
        };
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
      }, [hash]);

      const onSubjects = isSubjectsIndexHash(hash);

      return (
        <ContentContext.Provider value={subjects}>
          <div
            data-testid="scroll-host"
            style={{ overflowY: 'auto', height: '400px' }}
          >
            <div className={`route-screen${returning ? ' route-screen-return' : ''}`}>
              {onSubjects ? (
                <SubjectGroup
                  log={[]}
                  openIds={openIds}
                  onToggle={toggle}
                  onBeforeStudyNavigate={captureBeforeNav}
                  restoreSnapshotRef={snapshotRef}
                />
              ) : (
                <div data-testid="study-view">Study route: {hash}</div>
              )}
            </div>
          </div>
        </ContentContext.Provider>
      );
    }

    const host = mount(<RouteHarness />);

    // Mock scrollable container geometry so scroll capture & clamped restore operate on the real container.
    const scroller = host.querySelector<HTMLElement>('[data-testid="scroll-host"]')!;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1200 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 });

    const trigger = host.querySelector<HTMLButtonElement>(
      'button.subject-trigger[data-subject-id="analysis-1"]',
    )!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // 1. User expands Analysis 1
    act(() => {
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.closest('.subject-details')?.classList.contains('is-user-toggled')).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(OPEN_SUBJECTS_STORAGE_KEY)!)).toEqual(['analysis-1']);

    // 2. Scroll the container and click lecture 1 Elements of Logic
    scroller.scrollTop = 320;
    const lessonLink = host.querySelector<HTMLAnchorElement>(
      'a.lesson-row[href="#/study/analysis-1/lec-1"]',
    )!;
    expect(lessonLink).toBeTruthy();

    act(() => {
      lessonLink.click();
      location.hash = '#/study/analysis-1/lec-1';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(host.querySelector('[data-testid="study-view"]')).toBeTruthy();
    expect(host.querySelector('button.subject-trigger')).toBeNull();
    // Global scrollTo(0,0) ran on entering study
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    scrollToSpy.mockClear();

    // Simulate container reset while away
    scroller.scrollTop = 0;

    // Watch for any attribute mutation on aria-expanded during return (must never flash false -> true)
    const observedAriaExpanded: Array<string | null> = [];
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes' && r.attributeName === 'aria-expanded') {
          observedAriaExpanded.push((r.target as Element).getAttribute('aria-expanded'));
        }
        for (const node of Array.from(r.addedNodes)) {
          if (node instanceof Element) {
            const btn = node.querySelector<HTMLButtonElement>(
              'button.subject-trigger[data-subject-id="analysis-1"]',
            );
            if (btn) observedAriaExpanded.push(btn.getAttribute('aria-expanded'));
          }
        }
      }
    });
    mo.observe(host, { childList: true, subtree: true, attributes: true });

    // 3. Return to #/subjects
    act(() => {
      location.hash = '#/subjects';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    mo.disconnect();

    // Expanded on the VERY FIRST commit, never flashed collapsed!
    expect(expandedSnapshots).toEqual(['true']);
    expect(observedAriaExpanded).not.toContain('false');

    const returnedTrigger = host.querySelector<HTMLButtonElement>(
      'button.subject-trigger[data-subject-id="analysis-1"]',
    )!;
    expect(returnedTrigger.getAttribute('aria-expanded')).toBe('true');

    // No expand/chevron/route animation classes on return path
    expect(returnedTrigger.closest('.subject-details')?.classList.contains('is-user-toggled')).toBe(
      false,
    );
    expect(host.querySelector('.route-screen')?.classList.contains('route-screen-return')).toBe(
      true,
    );

    // Scroll restored on actual scroll container, and global scrollTo(0, 0) did NOT race it
    expect(scroller.scrollTop).toBe(320);
    expect(scrollToSpy).not.toHaveBeenCalledWith(0, 0);

    // Focus restored to the clicked lesson link without scrolling
    const returnedLink = host.querySelector<HTMLAnchorElement>(
      'a.lesson-row[href="#/study/analysis-1/lec-1"]',
    )!;
    expect(document.activeElement).toBe(returnedLink);

    scrollToSpy.mockRestore();
  });

  it('prunes deleted subject IDs and clamps restored scroll offset when content shrinks', () => {
    saveOpenSubjectIds(new Set(['analysis-1', 'deleted-course']));
    const loaded = loadOpenSubjectIds();
    expect([...loaded]).toEqual(['analysis-1', 'deleted-course']);

    const pruned = pruneOpenSubjectIds(loaded, new Set(['analysis-1', 'robotics']));
    expect([...pruned]).toEqual(['analysis-1']);

    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 600 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
    const clamped = restoreScrollTop(el, 500);
    expect(clamped).toBe(200);
    expect(el.scrollTop).toBe(200);
  });
});
