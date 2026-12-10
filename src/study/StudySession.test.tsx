// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Subject } from '../demoSubjects';
import { earnedPaws, FIRST_REVIEW_BONUS, PAWS_PER_RATING } from '../game/points';
import * as gameSound from '../game/sound';
import type { Rating, ReviewEvent } from '../reviewLog';
import { DEFAULT_LIMITS, intervalLabel, queue, replay, schedule, studyDay, type BalanceOptions } from '../scheduler';
import { DEFAULT_EASY_DAYS } from '../settings';
import { createEmptyCard, State, type Card } from 'ts-fsrs';
import { StudySession, type StudyCard } from './StudySession';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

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

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

const SUBJECTS: Subject[] = [
  {
    id: 'analysis-1',
    name: 'Analysis 1',
    total: 2,
    lectures: [
      {
        id: 'lec-1',
        title: 'Limits',
        cards: [
          { id: 'c1', front: 'Define limit', back: 'Epsilon-delta answer' },
          { id: 'c2', front: 'Define continuity', back: 'Limit equals value answer' },
        ],
      },
      {
        id: 'lec-empty',
        title: 'Empty lecture',
        cards: [],
      },
    ],
  },
  {
    id: 'physics-1',
    name: 'Physics 1',
    total: 1,
    lectures: [
      {
        id: 'lec-p1',
        title: 'Kinematics',
        cards: [{ id: 'p1', front: 'Define velocity', back: 'Derivative of position answer' }],
      },
    ],
  },
];

const CATALOG: StudyCard[] = [
  {
    id: 'c1',
    front: 'Define limit',
    back: 'Epsilon-delta answer',
    cardId: 'analysis-1/lec-1/c1',
    subjectId: 'analysis-1',
    lessonId: 'lec-1',
    queuePosition: 0,
  },
  {
    id: 'c2',
    front: 'Define continuity',
    back: 'Limit equals value answer',
    cardId: 'analysis-1/lec-1/c2',
    subjectId: 'analysis-1',
    lessonId: 'lec-1',
    queuePosition: 1,
  },
  {
    id: 'p1',
    front: 'Define velocity',
    back: 'Derivative of position answer',
    cardId: 'physics-1/lec-p1/p1',
    subjectId: 'physics-1',
    lessonId: 'lec-p1',
    queuePosition: 1000,
  },
];

const VISIBLE_IDS = new Set(CATALOG.map((c) => c.cardId));

function baseProps(overrides: Partial<React.ComponentProps<typeof StudySession>> = {}) {
  return {
    storageReady: true,
    globalStudy: false,
    subjectId: 'analysis-1',
    lectureId: 'lec-1',
    subjects: SUBJECTS,
    catalog: CATALOG,
    visibleIds: VISIBLE_IDS,
    cards: CATALOG.slice(0, 2),
    log: [] as ReviewEvent[],
    studyLog: [] as ReviewEvent[],
    states: new Map(),
    limits: DEFAULT_LIMITS,
    queueAt: new Date('2026-11-24T12:00:00Z'),
    now: Date.parse('2026-11-24T12:00:00Z'),
    retention: 0.9,
    media: {},
    effectiveMotion: 'full' as const,
    streakDays: 3,
    noteOverlayOpen: false,
    hasStorage: true,
    onAppendEvent: vi.fn(async (event: ReviewEvent) => [event]),
    onRemoveEvents: vi.fn(async () => []),
    onStorageError: vi.fn(),
    onOpenStudySheet: vi.fn(),
    onCompleteChange: vi.fn(),
    ...overrides,
  };
}

describe('StudySession deck-open transition & state integrity', () => {
  it('renders a stable placeholder before the queue is ready, then only the front card once ready', () => {
    let setReady!: (ready: boolean) => void;

    function Harness() {
      const [ready, _setReady] = useState(false);
      setReady = _setReady;
      return (
        <StudySession
          {...baseProps({
            storageReady: ready,
            cards: ready ? CATALOG.slice(0, 2) : [],
          })}
        />
      );
    }

    const host = mount(<Harness />);

    // Before storageReady: stable placeholder, no empty-state / not-found / card / answer flash
    expect(host.querySelector('[data-study-state="loading"]')).toBeTruthy();
    expect(host.querySelector('.study-card-placeholder')).toBeTruthy();
    expect(host.textContent).not.toContain('All caught up');
    expect(host.textContent).not.toContain('Page not found');
    expect(host.textContent).not.toContain('Session complete');
    expect(host.textContent).not.toContain('Define limit');
    expect(host.textContent).not.toContain('Epsilon-delta answer');
    expect(host.querySelector('.card-shell')).toBeNull();

    // Once queue is ready: mounts front card only, no back face / answer in DOM
    act(() => {
      setReady(true);
    });

    expect(host.querySelector('[data-study-state="loading"]')).toBeNull();
    const shell = host.querySelector('.card-shell');
    expect(shell).toBeTruthy();
    expect(shell!.classList.contains('card-shell-enter')).toBe(true);
    expect(shell!.classList.contains('card-shell-overlap')).toBe(false);
    expect(host.querySelector('.card-stagger')).toBeNull();
    expect(host.querySelector('.card-stage')?.classList.contains('is-flipped')).toBe(false);
    expect(host.querySelector('.card-face-front')?.textContent).toContain('Define limit');
    expect(host.querySelector('.card-face-back')).toBeNull();
    expect(host.textContent).not.toContain('Epsilon-delta answer');
  });

  it('enters the first card cleanly once when storage is already ready on deck open', () => {
    const host = mount(<StudySession {...baseProps({ storageReady: true })} />);
    const shell = host.querySelector('.card-shell');
    expect(shell).toBeTruthy();
    expect(shell!.classList.contains('card-shell-enter')).toBe(true);
    expect(shell!.classList.contains('card-shell-overlap')).toBe(false);
  });

  it('also holds a stable placeholder for global study (#/study/global/all) until ready', () => {
    const host = mount(
      <StudySession
        {...baseProps({
          storageReady: false,
          globalStudy: true,
          subjectId: 'global',
          lectureId: 'all',
          cards: [],
        })}
      />,
    );

    expect(host.querySelector('[data-study-state="loading"]')).toBeTruthy();
    expect(host.textContent).not.toContain('All caught up');
    expect(host.textContent).not.toContain('Page not found');
  });

  it('goes back to where study started: Today for global, the subject page otherwise', () => {
    const global = mount(
      <StudySession {...baseProps({ globalStudy: true, subjectId: 'global', lectureId: 'all' })} />,
    );
    const globalBack = global.querySelector<HTMLAnchorElement>('.back-link');
    expect(globalBack?.getAttribute('href')).toBe('#/');
    expect(globalBack?.textContent).toContain('Today');

    const scoped = mount(<StudySession {...baseProps()} />);
    expect(scoped.querySelector('.back-link')?.getAttribute('href')).toBe('#/subjects/analysis-1');
  });

  it('reveals the answer face on demand without animating stage height', () => {
    const host = mount(<StudySession {...baseProps()} />);
    const stage = host.querySelector<HTMLElement>('.card-stage')!;
    const animateSpy = vi.fn();
    stage.animate = animateSpy;

    expect(host.querySelector('.card-face-back')).toBeNull();

    const showBtn = host.querySelector<HTMLButtonElement>('.card-reveal-wrap button')!;
    act(() => {
      showBtn.click();
    });

    expect(stage.classList.contains('is-flipped')).toBe(true);
    expect(host.querySelector('.card-face-back')?.textContent).toContain('Epsilon-delta answer');
    expect(host.querySelector('.ratings-bar')).toBeTruthy();
    expect(animateSpy).not.toHaveBeenCalled();
  });

  it('resets reveal and session state synchronously when switching to another session', () => {
    let switchScope!: (next: { key: string; subjectId: string; lectureId: string; cards: StudyCard[]; globalStudy?: boolean }) => void;

    function Harness() {
      const [scope, setScope] = useState({
        key: 'analysis-1/lec-1',
        subjectId: 'analysis-1',
        lectureId: 'lec-1',
        cards: CATALOG.slice(0, 2),
        globalStudy: false,
      });
      switchScope = (next) => setScope({ globalStudy: false, ...next });
      return (
        <StudySession
          key={scope.key}
          {...baseProps({
            globalStudy: scope.globalStudy,
            subjectId: scope.subjectId,
            lectureId: scope.lectureId,
            cards: scope.cards,
          })}
        />
      );
    }

    const host = mount(<Harness />);

    // Reveal first card in analysis-1/lec-1
    act(() => {
      host.querySelector<HTMLButtonElement>('.card-reveal-wrap button')!.click();
    });
    expect(host.querySelector('.card-face-back')?.textContent).toContain('Epsilon-delta answer');

    // Switch to physics-1/lec-p1: must immediately mount unrevealed front card, never previous answer
    act(() => {
      switchScope({
        key: 'physics-1/lec-p1',
        subjectId: 'physics-1',
        lectureId: 'lec-p1',
        cards: [CATALOG[2]],
      });
    });

    expect(host.querySelector('.card-stage')?.classList.contains('is-flipped')).toBe(false);
    expect(host.querySelector('.card-face-back')).toBeNull();
    expect(host.querySelector('.ratings-bar')).toBeNull();
    expect(host.querySelector('.card-face-front')?.textContent).toContain('Define velocity');
    expect(host.textContent).not.toContain('Derivative of position answer');
    expect(host.textContent).not.toContain('Epsilon-delta answer');

    // Switch to an empty lecture: must show caught-up, never Session complete
    act(() => {
      switchScope({
        key: 'analysis-1/lec-empty',
        subjectId: 'analysis-1',
        lectureId: 'lec-empty',
        cards: [],
      });
    });
    expect(host.textContent).toContain('All caught up');
    expect(host.textContent).not.toContain('Session complete');
  });

  it('never leaks revealed state if the top card in the queue changes', () => {
    let swapCards!: (cards: StudyCard[]) => void;

    function Harness() {
      const [cards, setCards] = useState(CATALOG.slice(0, 2));
      swapCards = setCards;
      return <StudySession {...baseProps({ cards })} />;
    }

    const host = mount(<Harness />);
    act(() => {
      host.querySelector<HTMLButtonElement>('.card-reveal-wrap button')!.click();
    });
    expect(host.querySelector('.card-face-back')?.textContent).toContain('Epsilon-delta answer');

    // Top card changes to c2 (e.g. from sync or learning step becoming due)
    act(() => {
      swapCards([CATALOG[1]]);
    });
    expect(host.querySelector('.card-stage')?.classList.contains('is-flipped')).toBe(false);
    expect(host.querySelector('.card-face-back')).toBeNull();
    expect(host.querySelector('.card-face-front')?.textContent).toContain('Define continuity');
    expect(host.textContent).not.toContain('Limit equals value answer');
  });

  it('uses single-screen transform+opacity entrance without view-transition overlap, hides unflipped back face, and respects prefers-reduced-motion', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8');
    const mainTsx = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf8');

    expect(mainTsx).not.toContain('startViewTransition');
    expect(css).not.toContain('::view-transition-');

    const screenEnterMatch = css.match(/@keyframes\s+screen-enter\s*\{[^}]*\}/);
    expect(screenEnterMatch).toBeTruthy();
    const screenEnter = screenEnterMatch![0];
    expect(screenEnter).toContain('opacity');
    expect(screenEnter).toContain('transform');
    expect(screenEnter).not.toMatch(/\b(height|width|margin|padding|top|left)\s*:/);

    const cardEnterMatch = css.match(/@keyframes\s+card-enter\s*\{[^}]*\}/);
    expect(cardEnterMatch).toBeTruthy();
    const cardEnter = cardEnterMatch![0];
    expect(cardEnter).toContain('opacity');
    expect(cardEnter).toContain('transform');
    expect(cardEnter).not.toMatch(/\b(height|width|margin|padding|top|left)\s*:/);

    expect(css).toMatch(/\.route-screen\s*\{[^}]*animation:\s*screen-enter[^;]*backwards/);
    expect(css).toMatch(/\.route-screen-study[\s\S]*?animation:\s*none/);
    expect(css).toMatch(/\.card-face-back\s*\{[^}]*visibility:\s*hidden/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.route-screen[\s\S]*?\.card-shell-enter[\s\S]*?animation:\s*none/);
    expect(css).toContain(':root[data-motion="reduced"] .route-screen');
    expect(css).toContain(':root[data-motion="reduced"] .card-shell-enter');
  });
});

describe('StudySession catch-up offer', () => {
  const overdue = (n: number) => {
    const cards: StudyCard[] = Array.from({ length: n }, (_, i) => ({
      id: `o${i}`, front: `Q${i}`, back: `A${i}`,
      cardId: `analysis-1/lec-1/o${i}`, subjectId: 'analysis-1', lessonId: 'lec-1', queuePosition: i,
    }));
    const states = new Map<string, Card>(cards.map((c) => [c.cardId, {
      ...createEmptyCard(new Date('2026-10-01T12:00:00Z')),
      state: State.Review,
      due: new Date('2026-11-01T12:00:00Z'),
    }]));
    return { cards, states };
  };
  afterEach(() => sessionStorage.clear());

  it('has no Catch up button in the study header', () => {
    const host = mount(<StudySession {...baseProps()} />);
    expect(host.querySelector('.study-page-head')?.textContent).not.toContain('Catch up');
    expect(host.querySelector('.catchup-offer')).toBeNull();
  });

  it('offers a fast pass above the card only past the backlog threshold, and remembers a dismissal', () => {
    const big = overdue(51);
    const host = mount(<StudySession {...baseProps({ lectureId: 'all', catalog: big.cards, cards: big.cards, states: big.states })} />);
    const offer = host.querySelector('.catchup-offer')!;
    expect(offer.textContent).toContain('You’re 51 behind.');
    expect(offer.querySelector('a')!.getAttribute('href')).toBe('#/catchup/analysis-1/all');
    expect(offer.compareDocumentPosition(host.querySelector('.card-deck')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => host.querySelector<HTMLButtonElement>('.catchup-offer-dismiss')!.click());
    expect(host.querySelector('.catchup-offer')).toBeNull();
    expect(sessionStorage.getItem('flipwise.catchupOffer.dismissed')).toBe('1');

    act(() => root!.unmount());
    root = null;
    container?.remove();
    const again = mount(<StudySession {...baseProps({ lectureId: 'all', catalog: big.cards, cards: big.cards, states: big.states })} />);
    expect(again.querySelector('.catchup-offer')).toBeNull();
  });

  it('stays quiet at or under the threshold', () => {
    const small = overdue(50);
    const host = mount(<StudySession {...baseProps({ lectureId: 'all', catalog: small.cards, cards: small.cards, states: small.states })} />);
    expect(host.querySelector('.catchup-offer')).toBeNull();
  });
});

describe('StudySession Anki parity', () => {
  const T = new Date('2026-11-24T12:00:00Z');
  const ONE: StudyCard[] = [CATALOG[0]];
  afterEach(() => vi.useRealTimers());

  /** A parent that owns the log and recomputes the queue with the real scheduler, like main.tsx. */
  function Harness({ scope = ONE, onAppend, puppy = false, initialLog = [], scheduleBalance }: {
    scope?: StudyCard[]; onAppend?: (e: ReviewEvent) => void; puppy?: boolean; initialLog?: ReviewEvent[]; scheduleBalance?: BalanceOptions;
  }) {
    const [log, setLog] = useState(initialLog);
    const nowMs = Date.now();
    const cards = queue(scope, log, new Date(nowMs));
    return (
      <StudySession
        {...baseProps({
          catalog: scope,
          cards,
          log,
          studyLog: log,
          states: replay(log),
          queueAt: new Date(nowMs),
          now: nowMs,
          scheduleBalance,
          gameReward: puppy ? { name: 'Honey', hungry: true, earnedTotal: earnedPaws(log, nowMs).total } : undefined,
          ...(puppy ? { effectiveMotion: 'off' as const } : {}),
          onAppendEvent: async (e) => { onAppend?.(e); const next = [...log, e]; setLog(next); return next; },
          onRemoveEvents: async (ids) => { const next = log.filter((e) => !ids.includes(e.id)); setLog(next); return next; },
        })}
      />
    );
  }
  const key = async (init: KeyboardEventInit, target: EventTarget = window) => {
    await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })); });
  };
  const SPACE = { key: ' ', code: 'Space' };

  it('shows only this session’s earned paws and a care reminder for a hungry puppy', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const previous: ReviewEvent = {
      id: 'previous', cardId: 'math/lesson/old', subjectId: 'math', lessonId: 'lesson',
      rating: 'good', at: '2026-11-20T12:00:00Z', durationMs: 1000, isNew: true,
    };
    const realCard = { ...CATALOG[1], cardId: 'math/lesson/new', queuePosition: 1 };
    const host = mount(<Harness puppy scope={[CATALOG[0], realCard]} initialLog={[previous]} />);

    await key(SPACE);
    await key({ key: '4' });
    await key(SPACE);
    await key({ key: '4' });

    expect(host.querySelector('.complete-title')?.textContent).toBe('Session complete');
    expect(host.querySelector('.gm-reward-title .sr-only')?.textContent)
      .toBe(`+${PAWS_PER_RATING.easy + FIRST_REVIEW_BONUS} paws for Honey`);
    expect(host.querySelector('.gm-reward-nudge')?.textContent).toBe('Honey is hungry. Time for a meal!');
  });

  it('Space/Enter reveal, then rate Good; 1–4 rate; a focused button keeps its own Enter', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const saved: ReviewEvent[] = [];
    const host = mount(<Harness scope={CATALOG.slice(0, 2)} onAppend={(e) => saved.push(e)} />);
    await key(SPACE);
    expect(host.querySelector('.card-face-back')).toBeTruthy();
    await key({ key: 'Enter' });
    expect(saved.map((e) => e.rating)).toEqual(['good']);
    expect(host.querySelector('.card-face-back')).toBeNull();

    await key({ key: 'Enter' }); // reveal c2
    const hardBtn = host.querySelector<HTMLButtonElement>('.rating-hard')!;
    hardBtn.focus();
    await key({ key: 'Enter' }, hardBtn); // the focused control owns Enter: no Good from the shortcut
    expect(saved).toHaveLength(1);
    await key({ key: '2' });
    expect(saved.map((e) => e.rating)).toEqual(['good', 'hard']);
  });

  it('Again on the last card brings it back (learn-ahead) instead of confetti; complete only when nothing remains', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const host = mount(<Harness />);
    await key(SPACE);
    await key({ key: '1' });
    expect(host.textContent).not.toContain('Session complete');
    expect(host.querySelector('canvas')).toBeNull(); // no confetti
    expect(host.querySelector('.card-face-front')?.textContent).toContain('Define limit');

    await key(SPACE);
    await key({ key: '4' }); // Easy graduates it: nothing left today
    expect(host.textContent).toContain('Session complete');
  });

  it('shows live new + learning + review counts with the shown card\'s bucket current, no "N of M"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const host = mount(<Harness scope={CATALOG.slice(0, 2)} />);
    const read = () => {
      const group = host.querySelector('.study-progress-mobile [aria-label="Cards left"]')!;
      const n = (b: string) => group.querySelector(`.remaining-${b}`)!;
      return {
        new: n('new').firstChild!.textContent, learning: n('learning').firstChild!.textContent, review: n('review').firstChild!.textContent,
        current: group.querySelector('.is-current')?.className.match(/remaining-(new|learning|review)/)?.[1],
        label: n('new').textContent,
      };
    };
    expect(read()).toEqual({ new: '2', learning: '0', review: '0', current: 'new', label: '2 new cards left, including this card' });
    expect(host.textContent).not.toMatch(/\d+ of \d+|\d+ \/ \d+ done/);
    // Desktop sidebar shows the same counts.
    expect(host.querySelector('.study-sidebar [aria-label="Cards left"]')?.textContent).toBe(host.querySelector('.study-progress-mobile [aria-label="Cards left"]')?.textContent);

    await key(SPACE);
    await key({ key: '1' }); // Again: new 2 → 1, learning 0 → 1
    expect(read()).toMatchObject({ new: '1', learning: '1', review: '0', current: 'new' });
    await key(SPACE);
    await key({ key: '1' }); // Again on the last new card: new 0, learning 2, learning card is shown
    expect(read()).toMatchObject({ new: '0', learning: '2', current: 'learning' });
  });

  it('shows a calm countdown, not "Session complete", while a learning card is pending beyond 20 min', () => {
    const answered = new Date(+T + 15 * 60_000);
    const log: ReviewEvent[] = [{ id: 'e1', cardId: ONE[0].cardId, subjectId: 'analysis-1', lessonId: 'lec-1', rating: 'good', at: answered.toISOString(), durationMs: 1000, isNew: true, fuzz: false }];
    const onCompleteChange = vi.fn();
    const host = mount(
      <StudySession {...baseProps({ catalog: ONE, cards: [], log, studyLog: log, states: replay(log), now: +T, onCompleteChange })} />,
    );
    expect(host.textContent).toContain('Next card in 25 min');
    expect(host.textContent).not.toContain('Session complete');
    expect(host.textContent).not.toContain('All caught up');
    expect(onCompleteChange).not.toHaveBeenCalledWith(true);
  });

  it('saves the frozen presentation time with capped visible duration, and resets the timer after undo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const saved: ReviewEvent[] = [];
    const host = mount(<Harness scope={CATALOG.slice(0, 2)} onAppend={(e) => saved.push(e)} />);
    const goodPreview = () => host.querySelector('.rating-good .rating-interval')?.textContent;

    vi.setSystemTime(+T + 5 * 60_000); // away for 5 min: capped at 60 s
    await key(SPACE);
    const preview = goodPreview();
    await key({ key: '3' });
    expect(saved[0].durationMs).toBe(60_000);
    expect(saved[0].at).toBe(T.toISOString()); // same timestamp as the preview
    expect(intervalLabel(replay(saved).get(saved[0].cardId)!, T)).toBe(preview);

    // Undo brings c1 back as a fresh presentation: its timer restarts.
    await act(async () => { host.querySelector<HTMLButtonElement>('.sidebar-undo-btn')!.click(); });
    const undoneAt = +T + 5 * 60_000;
    vi.setSystemTime(undoneAt + 4_000);
    await key(SPACE);
    await key({ key: '3' });
    expect(saved[1].cardId).toBe(saved[0].cardId);
    expect(saved[1].durationMs).toBe(4_000);
    expect(saved[1].at).toBe(new Date(undoneAt).toISOString());
  });

  it('shows a "Mark lecture as read" prompt for an unread gated lecture and lets the user unlock it', () => {
    const onToggleLectureRead = vi.fn();
    const gatedSubjects = [{ ...SUBJECTS[0], requireLectureRead: true }];
    const host = mount(
      <StudySession
        {...baseProps({
          subjects: gatedSubjects,
          catalog: ONE,
          cards: [],
          log: [],
          studyLog: [],
          states: new Map(),
          now: +T,
          onToggleLectureRead,
        })}
      />,
    );
    expect(host.textContent).toContain('Mark lecture as read');
    expect(host.textContent).toContain('stay paused until you mark it as read');
    expect(host.textContent).not.toContain('Next available');
    const btn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Mark as read')!;
    expect(btn).toBeTruthy();
    act(() => btn.click());
    expect(onToggleLectureRead).toHaveBeenCalledWith('analysis-1', 'lec-1', true);
  });
  it('preview matches saved interval for every rating when load balancing and Easy Days are enabled', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Build a mature card plus sibling review cards creating uneven future loads.
    const past = new Date('2026-10-01T12:00:00Z');
    const history: ReviewEvent[] = [
      { id: 'h-0', cardId: CATALOG[0].cardId, subjectId: 'analysis-1', lessonId: 'lec-1', rating: 'easy', at: past.toISOString(), durationMs: 1000, retention: 0.9, fuzz: false, isNew: true },
      { id: 'h-1', cardId: CATALOG[1].cardId, subjectId: 'analysis-1', lessonId: 'lec-1', rating: 'easy', at: '2026-11-20T12:00:00Z', durationMs: 1000, retention: 0.9, fuzz: false, isNew: true },
      { id: 'h-2', cardId: CATALOG[2].cardId, subjectId: 'analysis-1', lessonId: 'lec-1', rating: 'easy', at: '2026-11-20T12:01:00Z', durationMs: 1000, retention: 0.9, fuzz: false, isNew: true },
    ];
    const scheduleBalance: BalanceOptions = {
      loadBalance: true,
      easyDays: { ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' },
    };

    const ratingKeys = [
      { key: '1', cls: 'rating-again', expectScheduledDays: false },
      { key: '2', cls: 'rating-hard', expectScheduledDays: true },
      { key: '3', cls: 'rating-good', expectScheduledDays: true },
      { key: '4', cls: 'rating-easy', expectScheduledDays: true },
    ] as const;

    for (const { key: k, cls, expectScheduledDays } of ratingKeys) {
      vi.setSystemTime(T);
      const saved: ReviewEvent[] = [];
      const host = mount(
        <Harness scope={[CATALOG[0]]} initialLog={history} scheduleBalance={scheduleBalance} onAppend={(e) => saved.push(e)} />,
      );
      await key(SPACE);
      const preview = host.querySelector(`.${cls} .rating-interval`)?.textContent;
      expect(preview).toBeTruthy();
      await key({ key: k });
      expect(saved).toHaveLength(1);
      if (expectScheduledDays) expect(saved[0].scheduledDays).toBeTypeOf('number');
      else expect(saved[0].scheduledDays).toBeUndefined();
      expect(intervalLabel(replay([...history, saved[0]]).get(CATALOG[0].cardId)!, T)).toBe(preview);
      if (root) {
        act(() => root!.unmount());
        root = null;
      }
      container?.remove();
      container = null;
    }
  });
});

it('uses Anki card shortcuts without logging a review', async () => {
  const update = vi.fn(async () => {});
  const props = baseProps({ onCardStatus: () => update });
  mount(<StudySession {...props} />);
  for (const event of [ { key: '7', ctrlKey: true }, { key: '-' }, { key: '@', shiftKey: true } ]) {
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', event)); });
  }
  expect(update.mock.calls).toEqual([
    [[props.cards[0].cardId], { flag: 7 }],
    [[props.cards[0].cardId], { buriedUntil: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }],
    [[props.cards[0].cardId], { suspended: true }],
  ]);
  expect(props.onAppendEvent).not.toHaveBeenCalled();
});

it('edits the revealed card without consuming study shortcuts inside the editor', async () => {
  const onAppendEvent = vi.fn(async () => []);
  const saved = vi.fn();
  function Studying() {
    const [cards, setCards] = useState(() => CATALOG.map((card) => ({ ...card, format: 'anki' as const })));
    return <StudySession {...baseProps({
      cards,
      onAppendEvent,
      canEditCard: () => true,
      onEditCard: async (id, edit) => {
        saved(id, edit);
        setCards((current) => current.map((card) => card.cardId === id ? { ...card, ...edit } : card));
      },
    })} />;
  }
  const host = mount(<Studying />);
  const key = (key: string, target: EventTarget = window) =>
    act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  const button = (label: string, within: ParentNode = host) =>
    Array.from(within.querySelectorAll('button')).find((b) => b.textContent === label)!;
  const dialog = () => document.body.querySelector('[role="dialog"]');

  const input = document.createElement('input');
  host.append(input);
  key('e', input);
  expect(dialog()).toBeNull();
  key(' ');
  expect(host.querySelector('.card-face-back')).toBeTruthy();
  key('E');
  const front = dialog()!.querySelector('textarea')!;
  const edited = '<pre><code>  a &lt; b\n    c</code></pre>  ';
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(front, edited);
    front.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (const shortcut of ['e', ' ', 'Enter', '3']) key(shortcut, front);
  key('3', button('Save card', dialog()!));
  expect(onAppendEvent).not.toHaveBeenCalled();
  await act(async () => button('Save card', dialog()!).click());
  expect(saved).toHaveBeenCalledWith(CATALOG[0].cardId, { front: edited });
  expect(dialog()).toBeNull();
  expect(host.querySelector('pre code')?.textContent).toBe('  a < b\n    c');
  expect(host.textContent).toContain('Epsilon-delta answer');

  act(() => button('Edit card').click());
  expect(dialog()!.querySelector('textarea')!.value).toBe(edited);
  key('Escape');
  expect(dialog()).toBeNull();
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
  expect(onAppendEvent).toHaveBeenCalledOnce();
});

describe('StudySession shown interval == saved interval', () => {
  const RATINGS: readonly Rating[] = ['again', 'hard', 'good', 'easy'];
  const TARGET = CATALOG[0];
  const BALANCE_ON: BalanceOptions = {
    loadBalance: true,
    easyDays: { ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' },
  };
  const bucketAt = (ms: number) => new Date(Math.floor(ms / 15_000) * 15_000 + 14_999);

  afterEach(() => vi.useRealTimers());

  function unmountCurrent() {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container?.remove();
    container = null;
  }

  /** Build prior ReviewEvents putting TARGET into each of the four FSRS states at `at`. */
  function historyForState(
    kind: 'new' | 'learning' | 'review' | 'relearning',
    at: Date,
    extraSiblings: ReviewEvent[] = [],
  ): ReviewEvent[] {
    const ev = (id: string, rating: Rating, when: Date, isNew = false): ReviewEvent => ({
      id,
      cardId: TARGET.cardId,
      subjectId: TARGET.subjectId,
      lessonId: TARGET.lessonId,
      rating,
      at: when.toISOString(),
      durationMs: 2000,
      retention: 0.9,
      fuzz: false,
      isNew,
    });
    if (kind === 'new') return [...extraSiblings];
    if (kind === 'learning') {
      return [...extraSiblings, ev('learn-1', 'good', new Date(+at - 11 * 60_000), true)];
    }
    const t0 = new Date(+at - 120 * 86_400_000);
    const s0 = schedule(undefined, 'easy', t0, 0.9, false);
    const t1 = new Date(+s0.due + 60_000);
    const mature = [ev('rev-1', 'easy', t0, true), ev('rev-2', 'good', t1, false)];
    if (kind === 'review') return [...extraSiblings, ...mature];
    // Relearning: lapse the mature review card 11 minutes before `at` so its 10m step is due now.
    return [...extraSiblings, ...mature, ev('rel-1', 'again', new Date(+at - 11 * 60_000), false)];
  }

  /** Sibling mature review cards scheduled across future days so load balancing has real due counts. */
  function siblingLoadHistory(anchor: Date): ReviewEvent[] {
    const events: ReviewEvent[] = [];
    for (let i = 0; i < 6; i++) {
      const cardId = `analysis-1/lec-1/sib-${i}`;
      const reviewedAt = new Date(+anchor - (2 + (i % 3)) * 86_400_000 + i * 1_000);
      events.push({
        id: `sib-${i}`,
        cardId,
        subjectId: 'analysis-1',
        lessonId: 'lec-1',
        rating: 'easy',
        at: reviewedAt.toISOString(),
        durationMs: 1500,
        retention: 0.9,
        fuzz: false,
        isNew: true,
        scheduledDays: 4 + (i % 4),
      });
    }
    return events;
  }

  /**
   * Renders the real StudySession with main.tsx's 15 s bucketed `queueAt` and exposes
   * `advanceClock(ms)` + `pushLog(next)` to simulate clock ticks, rollovers, and live sync.
   */
  function mountBucketedSession({
    initialLog,
    retention = 0.9,
    scheduleBalance,
  }: {
    initialLog: ReviewEvent[];
    retention?: number;
    scheduleBalance?: BalanceOptions;
  }) {
    const saved: ReviewEvent[] = [];
    let setNowExternal!: (ms: number) => void;
    let setLogExternal!: (next: ReviewEvent[]) => void;

    function Harness() {
      const [log, setLog] = useState(initialLog);
      const [nowMs, setNowMs] = useState(() => Date.now());
      setNowExternal = setNowMs;
      setLogExternal = setLog;
      const queueAt = bucketAt(nowMs);
      const cards = queue([TARGET], log, queueAt);
      return (
        <StudySession
          {...baseProps({
            catalog: [TARGET],
            cards,
            log,
            studyLog: log,
            states: replay(log),
            queueAt,
            now: nowMs,
            retention,
            scheduleBalance,
            effectiveMotion: 'off',
            onAppendEvent: async (e) => {
              saved.push(e);
              const next = [...log, e];
              setLog(next);
              return next;
            },
            onRemoveEvents: async (ids) => {
              const next = log.filter((e) => !ids.includes(e.id));
              setLog(next);
              return next;
            },
          })}
        />
      );
    }

    const host = mount(<Harness />);
    const reveal = () => {
      const showBtn = host.querySelector<HTMLButtonElement>('.card-reveal-wrap button');
      expect(showBtn).toBeTruthy();
      act(() => showBtn!.click());
    };
    const readLabels = (): Record<Rating, string> => ({
      again: host.querySelector('.rating-again .rating-interval')?.textContent ?? '',
      hard: host.querySelector('.rating-hard .rating-interval')?.textContent ?? '',
      good: host.querySelector('.rating-good .rating-interval')?.textContent ?? '',
      easy: host.querySelector('.rating-easy .rating-interval')?.textContent ?? '',
    });
    const clickRating = async (rating: Rating) => {
      const btn = host.querySelector<HTMLButtonElement>(`.rating-${rating}`);
      expect(btn).toBeTruthy();
      await act(async () => {
        btn!.click();
      });
    };
    const advanceTo = (nextMs: number) => {
      vi.setSystemTime(nextMs);
      act(() => setNowExternal(nextMs));
    };
    const syncLog = (nextLog: ReviewEvent[]) => {
      act(() => setLogExternal(nextLog));
    };
    return { host, saved, reveal, readLabels, clickRating, advanceTo, syncLog };
  }

  it.each(['new', 'learning', 'review', 'relearning'] as const)(
    'shown button label equals stored interval/due for all 4 ratings in %s state (standard FSRS fuzz)',
    async (stateKind) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const shownAt = new Date('2026-11-24T12:00:02.000Z');
      const history = historyForState(stateKind, shownAt);
      const before = replay(history).get(TARGET.cardId);
      if (stateKind === 'new') expect(before).toBeUndefined();
      else if (stateKind === 'learning') expect(before?.state).toBe(State.Learning);
      else if (stateKind === 'review') expect(before?.state).toBe(State.Review);
      else expect(before?.state).toBe(State.Relearning);

      for (const rating of RATINGS) {
        vi.setSystemTime(shownAt);
        const session = mountBucketedSession({ initialLog: history });
        session.reveal();
        const shownLabel = session.readLabels()[rating];
        expect(shownLabel).toBeTruthy();

        await session.clickRating(rating);
        expect(session.saved).toHaveLength(1);
        const event = session.saved[0];
        // Saved review uses the frozen presentation time, not the 15 s bucket end (12:00:14.999Z).
        expect(event.at).toBe(shownAt.toISOString());
        expect(event.at).not.toBe(bucketAt(+shownAt).toISOString());

        const derived = replay([...history, event]).get(TARGET.cardId)!;
        const expected = schedule(before, rating, shownAt, 0.9, true);
        expect(intervalLabel(derived, new Date(event.at))).toBe(shownLabel);
        expect(+derived.due).toBe(+expected.due);
        expect(derived.scheduled_days).toBe(expected.scheduled_days);
        unmountCurrent();
      }
    },
  );

  it('keeps shown label == stored interval/due when the button press happens in a different 15 s bucket than the render', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const renderAt = new Date('2026-11-24T12:00:02.000Z');
    const pressAt = new Date('2026-11-24T12:00:24.000Z'); // next 15 s bucket
    expect(+bucketAt(+renderAt)).not.toBe(+bucketAt(+pressAt));

    const history = historyForState('review', renderAt);
    const before = replay(history).get(TARGET.cardId)!;

    // Prove this scenario is fuzz-sensitive: using the 15 s bucket or pressAt instead of renderAt
    // would produce a different fuzzed interval for at least one rating.
    const fuzzSensitive = RATINGS.some(
      (r) =>
        schedule(before, r, renderAt, 0.9, true).scheduled_days !==
          schedule(before, r, bucketAt(+renderAt), 0.9, true).scheduled_days ||
        schedule(before, r, renderAt, 0.9, true).scheduled_days !==
          schedule(before, r, pressAt, 0.9, true).scheduled_days,
    );
    expect(fuzzSensitive).toBe(true);

    for (const rating of RATINGS) {
      vi.setSystemTime(renderAt);
      const session = mountBucketedSession({ initialLog: history });
      session.reveal();
      const labelsAtRender = session.readLabels();

      // Clock advances into a new 15 s bucket and parent re-renders with the new queueAt.
      session.advanceTo(+pressAt);
      expect(session.readLabels()).toEqual(labelsAtRender);

      await session.clickRating(rating);
      expect(session.saved).toHaveLength(1);
      const event = session.saved[0];
      expect(event.at).toBe(renderAt.toISOString());
      expect(event.durationMs).toBe(+pressAt - +renderAt);

      const derived = replay([...history, event]).get(TARGET.cardId)!;
      const expected = schedule(before, rating, renderAt, 0.9, true);
      expect(intervalLabel(derived, new Date(event.at))).toBe(labelsAtRender[rating]);
      expect(+derived.due).toBe(+expected.due);
      unmountCurrent();
    }
  });

  it('keeps shown label == stored interval/due across the 04:00 local rollover (both standard fuzz and load balance + Easy Days)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const beforeRollover = new Date(2026, 10, 24, 3, 59, 50, 0);
    const afterRollover = new Date(2026, 10, 24, 4, 0, 10, 0);
    expect(studyDay(beforeRollover)).not.toBe(studyDay(afterRollover));
    expect(+bucketAt(+beforeRollover)).not.toBe(+bucketAt(+afterRollover));

    const history = historyForState('review', beforeRollover, siblingLoadHistory(beforeRollover));

    for (const scheduleBalance of [undefined, BALANCE_ON]) {
      for (const rating of RATINGS) {
        vi.setSystemTime(beforeRollover);
        const session = mountBucketedSession({ initialLog: history, scheduleBalance });
        session.reveal();
        const labelsBefore = session.readLabels();

        // Cross both the 15 s bucket and the 04:00 study-day rollover before clicking.
        session.advanceTo(+afterRollover);
        expect(session.readLabels()).toEqual(labelsBefore);

        await session.clickRating(rating);
        expect(session.saved).toHaveLength(1);
        const event = session.saved[0];
        expect(event.at).toBe(beforeRollover.toISOString());

        const derived = replay([...history, event]).get(TARGET.cardId)!;
        expect(intervalLabel(derived, new Date(event.at))).toBe(labelsBefore[rating]);
        if (scheduleBalance && derived.state === State.Review) {
          expect(event.scheduledDays).toBe(derived.scheduled_days);
        } else {
          expect(event.scheduledDays).toBeUndefined();
        }
        unmountCurrent();
      }
    }
  });

  it.each(['new', 'learning', 'review', 'relearning'] as const)(
    'shown button label equals stored interval/due for all 4 ratings in %s state with load balancing + Easy Days on across a 15 s bucket change',
    async (stateKind) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const renderAt = new Date('2026-11-24T12:00:03.000Z');
      const pressAt = new Date('2026-11-24T12:00:28.000Z');
      const history = historyForState(stateKind, renderAt, siblingLoadHistory(renderAt));

      for (const rating of RATINGS) {
        vi.setSystemTime(renderAt);
        const session = mountBucketedSession({ initialLog: history, scheduleBalance: BALANCE_ON });
        session.reveal();
        const labelsAtRender = session.readLabels();
        expect(labelsAtRender[rating]).toBeTruthy();

        session.advanceTo(+pressAt);
        expect(session.readLabels()).toEqual(labelsAtRender);

        await session.clickRating(rating);
        expect(session.saved).toHaveLength(1);
        const event = session.saved[0];
        expect(event.at).toBe(renderAt.toISOString());

        const derived = replay([...history, event]).get(TARGET.cardId)!;
        expect(intervalLabel(derived, new Date(event.at))).toBe(labelsAtRender[rating]);
        if (derived.state === State.Review) {
          expect(event.scheduledDays).toBe(derived.scheduled_days);
          expect(+derived.due).toBe(+renderAt + event.scheduledDays! * 86_400_000);
        } else {
          expect(event.scheduledDays).toBeUndefined();
        }
        unmountCurrent();
      }
    },
  );

  it('keeps shown label == stored interval/due when a card has a synced last_review ahead of the local clock', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const localClock = new Date('2026-11-24T12:00:00.000Z');
    const syncedFuture = new Date('2026-11-24T12:00:45.000Z'); // 45 s ahead (e.g. another device's clock)
    const history: ReviewEvent[] = [
      {
        id: 'synced-1',
        cardId: TARGET.cardId,
        subjectId: TARGET.subjectId,
        lessonId: TARGET.lessonId,
        rating: 'again',
        at: syncedFuture.toISOString(),
        durationMs: 1500,
        retention: 0.9,
        fuzz: false,
        isNew: true,
      },
    ];

    // Ensure the card is still in the queue (via learn-ahead) and click Good.
    vi.setSystemTime(localClock);
    const session = mountBucketedSession({ initialLog: history, scheduleBalance: BALANCE_ON });
    session.reveal();
    const shownLabel = session.readLabels().good;
    expect(shownLabel).toBe('10m');

    await session.clickRating('good');
    expect(session.saved).toHaveLength(1);
    const event = session.saved[0];
    // Clamped to last_review so replay never sorts the new review before the synced event.
    expect(Date.parse(event.at)).toBe(+syncedFuture);

    const derived = replay([...history, event]).get(TARGET.cardId)!;
    expect(derived.reps).toBe(2);
    expect(intervalLabel(derived, new Date(event.at))).toBe(shownLabel);
    expect(+derived.due).toBe(+syncedFuture + 10 * 60_000);
    unmountCurrent();
  });

  it('resets the frozen presentation timestamp when sync updates the displayed card mid-presentation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = new Date('2026-11-24T12:00:00.000Z');
    const tSync = new Date('2026-11-24T12:01:00.000Z');
    const tClick = new Date('2026-11-24T12:01:05.000Z');

    vi.setSystemTime(t0);
    const session = mountBucketedSession({ initialLog: [] });
    session.reveal();

    // Another device rates the same card Again at tSync while it is still on screen here.
    const syncedEvent: ReviewEvent = {
      id: 'sync-mid',
      cardId: TARGET.cardId,
      subjectId: TARGET.subjectId,
      lessonId: TARGET.lessonId,
      rating: 'again',
      at: tSync.toISOString(),
      durationMs: 2000,
      retention: 0.9,
      fuzz: true,
      isNew: true,
    };
    vi.setSystemTime(tClick);
    session.syncLog([syncedEvent]);

    const shownGood = session.readLabels().good;
    await session.clickRating('good');
    expect(session.saved).toHaveLength(1);
    const event = session.saved[0];
    expect(event.at).toBe(tClick.toISOString());

    const derived = replay([syncedEvent, event]).get(TARGET.cardId)!;
    expect(derived.reps).toBe(2);
    expect(intervalLabel(derived, new Date(event.at))).toBe(shownGood);
    unmountCurrent();
  });
});

describe('StudySession in-session combos (Game mode only)', () => {
  const T = new Date('2026-11-24T12:00:00Z');
  const CARDS: StudyCard[] = Array.from({ length: 6 }, (_, i) => ({
    id: `combo-${i + 1}`,
    front: `Question ${i + 1}`,
    back: `Answer ${i + 1}`,
    cardId: `course-1/lec-1/combo-${i + 1}`,
    subjectId: 'course-1',
    lessonId: 'lec-1',
    queuePosition: i,
  }));
  const COMBO_SUBJECTS: Subject[] = [
    {
      id: 'course-1',
      name: 'General Course',
      total: CARDS.length,
      lectures: [{ id: 'lec-1', title: 'Unit 1', cards: CARDS }],
    },
  ];

  function ComboHarness({
    gameOn = true,
    motion = 'full',
  }: {
    gameOn?: boolean;
    motion?: 'full' | 'reduced' | 'off';
  }) {
    const [log, setLog] = useState<ReviewEvent[]>([]);
    const nowMs = Date.now();
    const cards = queue(CARDS, log, new Date(nowMs));
    return (
      <StudySession
        {...baseProps({
          subjectId: 'course-1',
          lectureId: 'lec-1',
          subjects: COMBO_SUBJECTS,
          catalog: CARDS,
          cards,
          log,
          studyLog: log,
          states: replay(log),
          queueAt: new Date(nowMs),
          now: nowMs,
          effectiveMotion: motion,
          gameReward: gameOn
            ? { name: 'Honey', hungry: false, earnedTotal: earnedPaws(log, nowMs, 'UTC').total }
            : undefined,
          onAppendEvent: async (e) => {
            const next = [...log, e];
            setLog(next);
            return next;
          },
          onRemoveEvents: async (ids) => {
            const next = log.filter((e) => !ids.includes(e.id));
            setLog(next);
            return next;
          },
        })}
      />
    );
  }

  const key = async (init: KeyboardEventInit) => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    });
  };
  const SPACE = { key: ' ', code: 'Space' };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('hides the combo pill and never plays combo cues in Focus (classic) mode', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const soundSpy = vi.spyOn(gameSound, 'playComboSound');
    const host = mount(<ComboHarness gameOn={false} />);

    expect(host.querySelector('.gm-combo')).toBeNull();
    for (let i = 0; i < 3; i++) {
      await key(SPACE);
      await key({ key: '3' }); // Good
    }
    expect(host.querySelector('.gm-combo')).toBeNull();
    expect(soundSpy).not.toHaveBeenCalled();
  });

  it('tracks Good/Easy +1, Hard holds, Again resets, Undo restores, and awards zero extra paws', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const soundSpy = vi.spyOn(gameSound, 'playComboSound');
    const host = mount(<ComboHarness gameOn motion="full" />);

    const mobilePill = () => host.querySelector<HTMLElement>('.progress-meta .gm-combo')!;
    expect(mobilePill().dataset.active).toBe('false');

    // 1st Easy -> 1x (still hidden, no sound)
    await key(SPACE);
    await key({ key: '4' });
    expect(mobilePill().dataset.active).toBe('false');
    expect(soundSpy).not.toHaveBeenCalled();

    // 2nd Easy -> 2x (visible, soft ascending cue, no milestone)
    await key(SPACE);
    await key({ key: '4' });
    expect(mobilePill().dataset.active).toBe('true');
    expect(mobilePill().querySelector('.gm-combo-value')?.textContent).toBe('2×');
    expect(mobilePill().dataset.milestone).toBeUndefined();
    expect(soundSpy).toHaveBeenLastCalledWith(2, null);

    // 3rd Easy -> 3x milestone beat
    await key(SPACE);
    await key({ key: '4' });
    expect(mobilePill().querySelector('.gm-combo-value')?.textContent).toBe('3×');
    expect(mobilePill().dataset.milestone).toBe('3');
    expect(mobilePill().dataset.tier).toBe('1');
    expect(soundSpy).toHaveBeenLastCalledWith(3, 3);

    // 4th Hard -> holds 3x without resetting or re-triggering milestone sound
    soundSpy.mockClear();
    await key(SPACE);
    await key({ key: '2' });
    expect(mobilePill().dataset.active).toBe('true');
    expect(mobilePill().querySelector('.gm-combo-value')?.textContent).toBe('3×');
    expect(mobilePill().dataset.milestone).toBeUndefined();
    expect(soundSpy).not.toHaveBeenCalled();

    // 5th Again -> calmly resets to hidden, no sound
    await key(SPACE);
    await key({ key: '1' });
    expect(mobilePill().dataset.active).toBe('false');
    expect(soundSpy).not.toHaveBeenCalled();

    // Undo the Again -> restores 3x cleanly without playing a sound
    await key({ key: 'z', ctrlKey: true });
    expect(mobilePill().dataset.active).toBe('true');
    expect(mobilePill().querySelector('.gm-combo-value')?.textContent).toBe('3×');
    expect(soundSpy).not.toHaveBeenCalled();

    // Finish remaining cards (card 5, card 6, and card 4 returning from Hard learning step) with Easy
    await key(SPACE);
    await key({ key: '4' }); // 4x
    await key(SPACE);
    await key({ key: '4' }); // 5x milestone
    expect(soundSpy).toHaveBeenLastCalledWith(5, 5);
    await key(SPACE);
    await key({ key: '4' }); // 6x -> session complete

    expect(host.querySelector('.complete-title')?.textContent).toBe('Session complete');
    // 6 distinct new cards, max rating Easy each = 6 * (3 + 1) = 24 paws — ZERO extra combo paws!
    const expectedPaws = 6 * (PAWS_PER_RATING.easy + FIRST_REVIEW_BONUS);
    expect(host.querySelector('.gm-reward-title .sr-only')?.textContent).toBe(`+${expectedPaws} paws for Honey`);
    expect(host.querySelector('.gm-reward-combo')?.textContent).toBe('Best combo: 6×');
  });

  it('animates only on milestones in full motion and never under reduced or off motion', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
    const animateCalls: Element[] = [];

    for (const mode of ['full', 'reduced', 'off'] as const) {
      animateCalls.length = 0;
      const host = mount(<ComboHarness gameOn motion={mode} />);
      const pill = host.querySelector<HTMLElement>('.progress-meta .gm-combo')!;
      pill.getClientRects = () => [new DOMRect(0, 0, 48, 24)] as unknown as DOMRectList;
      pill.animate = vi.fn(() => {
        animateCalls.push(pill);
        return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation;
      });

      // 1x, 2x -> never animates even in full motion
      await key(SPACE);
      await key({ key: '3' });
      await key(SPACE);
      await key({ key: '3' });
      expect(animateCalls).toHaveLength(0);

      // 3x milestone -> animates ONLY in full motion
      await key(SPACE);
      await key({ key: '3' });
      expect(animateCalls).toHaveLength(mode === 'full' ? 1 : 0);

      // 4x regular -> never animates
      await key(SPACE);
      await key({ key: '3' });
      expect(animateCalls).toHaveLength(mode === 'full' ? 1 : 0);

      act(() => root!.unmount());
      root = null;
      container?.remove();
      container = null;
    }
  });
});
