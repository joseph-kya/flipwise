// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatchupPage, type CatchupCard } from './CatchupPage';
import type { Subject } from './demoSubjects';
import { earnedPaws } from './game/points';
import * as gameSound from './game/sound';
import type { ReviewEvent } from './reviewLog';
import type { EffectiveMotion } from './settings';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
  return container;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

const CARDS: CatchupCard[] = Array.from({ length: 4 }, (_, i) => ({
  id: `c${i + 1}`,
  front: `Prompt ${i + 1}`,
  back: `Answer ${i + 1}`,
  cardId: `subj/lec/c${i + 1}`,
  subjectId: 'subj',
  lessonId: 'lec',
  queuePosition: i,
}));

const SUBJECTS: Subject[] = [
  {
    id: 'subj',
    name: 'General Deck',
    total: CARDS.length,
    lectures: [{ id: 'lec', title: 'Lesson 1', cards: CARDS }],
  },
];

function makeOverdueLog(count: number): ReviewEvent[] {
  const t1 = new Date('2026-10-01T10:00:00Z');
  const t2 = new Date('2026-10-01T10:12:00Z');
  const out: ReviewEvent[] = [];
  for (let i = 0; i < count; i++) {
    const card = CARDS[i];
    out.push(
      {
        id: `seed-${i}-a`,
        cardId: card.cardId,
        subjectId: card.subjectId,
        lessonId: card.lessonId,
        rating: 'good',
        at: t1.toISOString(),
        durationMs: 1000,
        isNew: true,
        retention: 0.9,
        fuzz: false,
      },
      {
        id: `seed-${i}-b`,
        cardId: card.cardId,
        subjectId: card.subjectId,
        lessonId: card.lessonId,
        rating: 'good',
        at: t2.toISOString(),
        durationMs: 1000,
        isNew: false,
        retention: 0.9,
        fuzz: false,
      },
    );
  }
  return out;
}

function Harness({
  initialLog = [],
  gameOn = true,
  motion = 'off',
  onAppendSpy,
}: {
  initialLog?: ReviewEvent[];
  gameOn?: boolean;
  motion?: EffectiveMotion;
  onAppendSpy?: (e: ReviewEvent) => void;
}) {
  const [log, setLog] = useState<ReviewEvent[]>(initialLog);
  return (
    <CatchupPage
      scope={{ subjectId: 'subj', lessonId: 'lec' }}
      subjects={SUBJECTS}
      catalog={CARDS}
      log={log}
      retention={0.9}
      media={{}}
      motion={motion}
      gameReward={gameOn ? { name: 'Honey', hungry: false, earnedTotal: earnedPaws(log, Date.now(), 'UTC').total } : undefined}
      onAppend={async (e) => {
        onAppendSpy?.(e);
        const next = [...log, e];
        setLog(next);
        return next;
      }}
      onRemove={async (ids) => {
        const next = log.filter((e) => !ids.includes(e.id));
        setLog(next);
        return next;
      }}
      onActiveChange={() => undefined}
    />
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('CatchupPage in-session combos', () => {
  it('does not render combo UI or play combo cues in Focus mode', async () => {
    const soundSpy = vi.spyOn(gameSound, 'playComboSound');
    const host = mount(<Harness initialLog={makeOverdueLog(3)} gameOn={false} />);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button.btn-primary')!.click();
    });
    expect(host.querySelector('.gm-combo')).toBeNull();

    const knew = () => host.querySelector<HTMLButtonElement>('.catchup-actions button:last-child')!;
    for (let i = 0; i < 2; i++) {
      await act(async () => knew().click());
      await flush();
    }
    expect(host.querySelector('.gm-combo')).toBeNull();
    expect(soundSpy).not.toHaveBeenCalled();
  });

  it('builds combos on practice cards with zero FSRS writes and zero extra paws', async () => {
    const appended: ReviewEvent[] = [];
    const soundSpy = vi.spyOn(gameSound, 'playComboSound');
    const host = mount(<Harness initialLog={[]} gameOn onAppendSpy={(e) => appended.push(e)} />);

    // Enable "Review everything" since none of the 4 cards are due yet (all practice).
    const toggle = host.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    await act(async () => toggle.click());
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button.btn-primary')!.click();
    });

    const pill = () => host.querySelector<HTMLElement>('.catchup-bar .gm-combo')!;
    const missed = () => host.querySelector<HTMLButtonElement>('.catchup-actions button:first-child')!;
    const knew = () => host.querySelector<HTMLButtonElement>('.catchup-actions button:last-child')!;

    expect(pill().dataset.active).toBe('false');

    // 3× Knew it -> builds 3× milestone combo
    await act(async () => knew().click());
    await flush();
    expect(pill().dataset.active).toBe('false');

    await act(async () => knew().click());
    await flush();
    expect(pill().dataset.active).toBe('true');
    expect(pill().querySelector('.gm-combo-value')?.textContent).toBe('2×');
    expect(soundSpy).toHaveBeenLastCalledWith(2, null);

    await act(async () => knew().click());
    await flush();
    expect(pill().querySelector('.gm-combo-value')?.textContent).toBe('3×');
    expect(pill().dataset.milestone).toBe('3');
    expect(soundSpy).toHaveBeenLastCalledWith(3, 3);

    // 4th card Didn't know -> resets combo and completes summary
    soundSpy.mockClear();
    await act(async () => missed().click());
    await flush();
    expect(soundSpy).not.toHaveBeenCalled();

    // Zero FSRS writes & zero paws for practice cards!
    expect(appended).toHaveLength(0);
    expect(host.querySelector('.gm-reward-title .sr-only')?.textContent).toBe('+0 paws for Honey');
    expect(host.querySelector('.gm-reward-combo')?.textContent).toBe('Best combo: 3×');
  });

  it('recalculates combo accurately on Undo without replaying sound', async () => {
    const soundSpy = vi.spyOn(gameSound, 'playComboSound');
    const host = mount(<Harness initialLog={makeOverdueLog(4)} gameOn />);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button.btn-primary')!.click();
    });

    const pill = () => host.querySelector<HTMLElement>('.catchup-bar .gm-combo')!;
    const missed = () => host.querySelector<HTMLButtonElement>('.catchup-actions button:first-child')!;
    const knew = () => host.querySelector<HTMLButtonElement>('.catchup-actions button:last-child')!;

    await act(async () => knew().click());
    await flush();
    await act(async () => knew().click());
    await flush();
    expect(pill().querySelector('.gm-combo-value')?.textContent).toBe('2×');

    // Miss resets to 0
    await act(async () => missed().click());
    await flush();
    expect(pill().dataset.active).toBe('false');

    // Undo restores 2× without playing sound
    soundSpy.mockClear();
    const undoBtn = host.querySelector<HTMLButtonElement>('.catchup-undo')!;
    await act(async () => undoBtn.click());
    await flush();
    expect(pill().dataset.active).toBe('true');
    expect(pill().querySelector('.gm-combo-value')?.textContent).toBe('2×');
    expect(soundSpy).not.toHaveBeenCalled();
  });
});
