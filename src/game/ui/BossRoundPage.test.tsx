// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Subject } from '../../demoSubjects';
import type { ReviewEvent } from '../../reviewLogCore';
import type { EffectiveMotion } from '../../settings';
import {
  adopt, createGameState, eligibleBossRewards, equip, hasClearedBoss, pawBalance,
  puppyCondition, recordBossClear, setMode, unequip, unlockBossReward,
  type GameState,
} from '../state';
import type { BossClearResult, GameApi } from '../store';
import { BossRoundPage } from './BossRoundPage';
import { bossHref, canLaunchLectureBoss, canLaunchSubjectBoss, recommendBossTarget } from './bossTarget';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../anki/content', () => ({
  CardContent: ({ card, side }: { card: { front: string; back: string }; side: 'front' | 'back' }) => (
    <div data-card-side={side}>{card[side]}</div>
  ),
}));

const NOW = new Date('2026-04-15T12:00:00Z');

function makeSubject(cards: Array<{ id: string; front: string; back: string }>): Subject {
  return {
    id: 'general-deck',
    name: 'General Deck',
    total: cards.length,
    lectures: [
      {
        id: 'unit-1',
        title: 'Unit 1',
        cards,
      },
    ],
  };
}

function makeShortDeck(count = 5): Subject {
  return makeSubject(
    Array.from({ length: count }, (_, i) => ({
      id: `c${i + 1}`,
      front: `Concept question ${i + 1}`,
      back: `Concise answer ${i + 1}`,
    })),
  );
}

function makeHybridDeck(): Subject {
  return makeSubject([
    { id: 'c1', front: 'Short Q1', back: 'Alpha value' },
    { id: 'c2', front: 'Short Q2', back: 'Beta value' },
    { id: 'c3', front: 'Short Q3', back: 'Gamma value' },
    { id: 'c4', front: 'Short Q4', back: 'Delta value' },
    {
      id: 'c5',
      front: 'Compare entries in the table',
      back: '| Col A | Col B |\n| --- | --- |\n| 1 | 2 |',
    },
  ]);
}

function createFakeGame(initialClears: string[] = []): {
  api: GameApi;
  getState: () => GameState;
  recordSpy: ReturnType<typeof vi.fn>;
  equipSpy: ReturnType<typeof vi.fn>;
} {
  let step = 1;
  let state = createGameState();
  const adopted = adopt(state, 'golden', 'Sunny', 1000, `ev-${step++}`);
  if (!adopted.ok) throw new Error('adopt failed');
  state = adopted.state;
  const gameMode = setMode(state, 'game', 1010, `ev-${step++}`);
  if (gameMode.ok) state = gameMode.state;

  for (const scope of initialClears) {
    const res = recordBossClear(state, scope, 1100 + step, `ev-${step++}`);
    if (res.ok) state = res.state;
    for (const reward of eligibleBossRewards(state)) {
      const unlocked = unlockBossReward(state, reward.id, 1100 + step, `ev-${step++}`);
      if (unlocked.ok) state = unlocked.state;
    }
  }

  const recordSpy = vi.fn((scopeId: string): BossClearResult => {
    const trimmed = scopeId.trim();
    const firstClear = !hasClearedBoss(state, trimmed);
    const cleared = recordBossClear(state, trimmed, 2000 + step, `ev-${step++}`);
    if (!cleared.ok) throw new Error(cleared.reason);
    state = cleared.state;
    const unlockedRewards = [];
    for (const reward of eligibleBossRewards(state)) {
      const unlocked = unlockBossReward(state, reward.id, 2000 + step, `ev-${step++}`);
      if (unlocked.ok) {
        state = unlocked.state;
        unlockedRewards.push(reward);
      }
    }
    api.state = state;
    return { state, scopeId: trimmed, firstClear, unlockedRewards };
  });

  const equipSpy = vi.fn((itemId: string) => {
    const res = equip(state, itemId, 3000 + step, `ev-${step++}`);
    if (!res.ok) throw new Error(res.reason);
    state = res.state;
    api.state = state;
    return state;
  });

  const api: GameApi = {
    state,
    balance: pawBalance(state, 50),
    earnedTotal: 50,
    today: 0,
    condition: puppyCondition(state, 1000),
    actions: {
      adopt: () => state,
      setMode: () => state,
      buy: () => state,
      feed: () => state,
      equip: equipSpy,
      unequip: (slot) => {
        const res = unequip(state, slot, 3000 + step, `ev-${step++}`);
        if (res.ok) {
          state = res.state;
          api.state = state;
        }
        return state;
      },
      recordBossClear: recordSpy,
      unlockBossReward: () => state,
    },
  };

  return { api, getState: () => state, recordSpy, equipSpy };
}

const hosts: HTMLElement[] = [];

async function mountBoss(opts: {
  subject?: Subject;
  lessonId?: string;
  motion?: EffectiveMotion;
  game?: GameApi;
  log?: readonly ReviewEvent[];
}) {
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  const fake = createFakeGame();
  const game = opts.game ?? fake.api;
  const lessonId = opts.lessonId ?? 'all';
  const lecture =
    lessonId !== 'all' ? opts.subject?.lectures.find((l) => l.id === lessonId) : undefined;

  const renderPage = async () => {
    await act(async () => {
      root.render(
        <BossRoundPage
          subject={opts.subject}
          lecture={lecture}
          subjectId={opts.subject?.id ?? 'missing'}
          lessonId={lessonId}
          log={opts.log ?? []}
          media={{}}
          motion={opts.motion ?? 'full'}
          game={game}
          random={() => 0.25}
          at={NOW}
        />,
      );
    });
  };

  await renderPage();

  return {
    host,
    root,
    game,
    fake,
    rerender: renderPage,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

afterEach(() => {
  while (hosts.length) hosts.pop()?.remove();
});

async function clickButton(host: HTMLElement, text: string) {
  const btn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes(text),
  );
  if (!btn) throw new Error(`Button containing "${text}" not found`);
  await act(async () => {
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function pressKey(key: string, code = key) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }));
  });
}

describe('BossRoundPage', () => {
  it('clearly labels practice-only, renders scaleX Boss HP bar, and handles hybrid MCQ + table recall', async () => {
    const subject = makeHybridDeck();
    const log: ReviewEvent[] = [];
    const { host, fake, unmount } = await mountBoss({ subject, log });

    // Clearly labelled practice only
    expect(host.textContent).toContain('Practice only — doesn’t affect your schedule');
    // HP bar starts at 100% scaleX(1)
    const hpFill = host.querySelector<HTMLElement>('.boss-hp-fill')!;
    expect(hpFill.style.transform).toBe('scaleX(1)');
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50');

    // Answer the 4 MCQ cards correctly via click + keyboard
    for (let i = 0; i < 4; i++) {
      const expectedBack = subject.lectures[0].cards[i].back;
      await clickButton(host, expectedBack);
      expect(host.textContent).toContain('Hit!');
      await pressKey(' ', 'Space'); // Advance with Space
    }

    // HP dropped from 50 to 10 (scaleX(0.2))
    expect(host.querySelector<HTMLElement>('.boss-hp-fill')!.style.transform).toBe('scaleX(0.2)');

    // 5th card is a table card -> falls back to Recall format (no MCQ options)
    expect(host.querySelectorAll('.boss-option')).toHaveLength(0);
    expect(host.textContent).toContain('Show answer');

    // Reveal via Space, then Knew it via key '2' -> defeats Boss!
    await pressKey(' ', 'Space');
    expect(host.textContent).toContain('Knew it');
    await pressKey('2');

    expect(host.textContent).toContain('Boss defeated!');
    expect(host.textContent).toContain('Challenger Crest');
    expect(host.textContent).toContain('0 paws');

    // Recorded exactly one clear on the Puppy ledger at zero paw cost
    expect(fake.recordSpy).toHaveBeenCalledTimes(1);
    expect(fake.recordSpy).toHaveBeenCalledWith('general-deck');
    expect(fake.getState().spent).toBe(0);
    // Log untouched (never writes FSRS reviews)
    expect(log).toHaveLength(0);
    // ConfettiBurst renders in full motion
    expect(host.querySelector('.confetti-canvas')).not.toBeNull();

    await unmount();
  });

  it('re-queues a missed MCQ card once without self-damage and supports keyboard 1-4 shortcuts', async () => {
    const subject = makeShortDeck(5);
    const { host, fake, unmount } = await mountBoss({ subject });

    // Intentionally miss card 1 via keyboard
    const options = Array.from(host.querySelectorAll<HTMLButtonElement>('.boss-option'));
    const wrongIdx = options.findIndex((b) => !b.textContent?.includes('Concise answer 1'));
    await pressKey(String(wrongIdx + 1));

    expect(host.textContent).toContain('Not quite');
    expect(host.textContent).toContain('Comes back once at the end');
    // HP stays at 50/50 on miss
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50');

    await pressKey('Enter');

    // Answer cards 2..5 correctly + retry of card 1 correctly (5/6 = 83% >= 75% -> Win!)
    const answers = ['Concise answer 2', 'Concise answer 3', 'Concise answer 4', 'Concise answer 5', 'Concise answer 1'];
    for (let i = 0; i < answers.length; i++) {
      if (i === 4) {
        expect(host.textContent).toContain('Retry');
      }
      await clickButton(host, answers[i]);
      if (i < answers.length - 1) {
        await pressKey('Enter');
      }
    }

    expect(host.textContent).toContain('Boss defeated!');
    expect(fake.recordSpy).toHaveBeenCalledTimes(1);

    await unmount();
  });

  it('does not record a clear on defeat (< 75% accuracy) and lets the learner retry', async () => {
    const subject = makeShortDeck(5);
    const { host, fake, unmount } = await mountBoss({ subject });

    // Miss every card twice so accuracy is 0% -> Boss holds on
    for (let step = 0; step < 10; step++) {
      const frontText = host.querySelector('.boss-card-front')?.textContent ?? '';
      const num = frontText.match(/\d+/)?.[0] ?? '1';
      const rightText = `Concise answer ${num}`;
      const wrongBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.boss-option')).find(
        (b) => !b.textContent?.includes(rightText),
      )!;
      await act(async () => {
        wrongBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      await pressKey('Enter');
    }

    expect(host.textContent).toContain('Boss held on');
    expect(fake.recordSpy).not.toHaveBeenCalled();

    // Try again resets back to active round at full HP
    await clickButton(host, 'Try again');
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50');

    await unmount();
  });

  it('omits ConfettiBurst under reduced and off motion', async () => {
    for (const motion of ['reduced', 'off'] as const) {
      const subject = makeShortDeck(5);
      const { host, unmount } = await mountBoss({ subject, motion });

      for (let i = 0; i < 5; i++) {
        await clickButton(host, `Concise answer ${i + 1}`);
        if (i < 4) await pressKey('Enter');
      }

      expect(host.textContent).toContain('Boss defeated!');
      expect(host.querySelector('.confetti-canvas')).toBeNull();
      await unmount();
    }
  });

  it('lets the player equip a newly unlocked wearable cosmetic straight from the victory screen', async () => {
    // 2 existing clears -> 3rd clear unlocks Champion Ribbon (neck wearable)
    const fake = createFakeGame(['other-1', 'other-2']);
    const subject = makeShortDeck(5);
    const { host, rerender, unmount } = await mountBoss({ subject, game: fake.api });

    for (let i = 0; i < 5; i++) {
      await clickButton(host, `Concise answer ${i + 1}`);
      if (i < 4) await pressKey('Enter');
    }

    expect(host.textContent).toContain('Champion Ribbon');
    await clickButton(host, 'Wear now');
    expect(fake.equipSpy).toHaveBeenCalledWith('boss-ribbon');
    await rerender();
    expect(fake.getState().puppy?.equipped.neck).toBe('boss-ribbon');

    await unmount();
  });

  it('shows unavailable state when fewer than 5 eligible cards exist', async () => {
    const tiny = makeShortDeck(3);
    const { host, unmount } = await mountBoss({ subject: tiny });
    expect(host.textContent).toContain('Needs at least 5 cards');
    expect(host.textContent).toContain('Practice only — doesn’t affect your schedule');
    await unmount();
  });
});

describe('bossTarget helpers', () => {
  it('checks eligibility thresholds and recommends uncleared decks first', () => {
    const tiny = makeSubject([
      { id: '1', front: 'Q1', back: 'A1' },
      { id: '2', front: 'Q2', back: 'A2' },
    ]);
    const clearedDeck: Subject = { ...makeShortDeck(6), id: 'deck-a', name: 'Deck A' };
    const unclearedDeck: Subject = { ...makeShortDeck(5), id: 'deck-b', name: 'Deck B' };

    expect(canLaunchSubjectBoss(tiny, NOW)).toBe(false);
    expect(canLaunchSubjectBoss(clearedDeck, NOW)).toBe(true);
    expect(canLaunchLectureBoss(clearedDeck.id, clearedDeck.lectures[0], NOW)).toBe(true);
    expect(bossHref('deck-b', 'unit-1')).toBe('#/game/boss/deck-b/unit-1');

    // Recommends uncleared deck over cleared deck
    const rec = recommendBossTarget(
      [tiny, clearedDeck, unclearedDeck],
      new Map(),
      new Set(['deck-a']),
      NOW,
    );
    expect(rec).toMatchObject({
      subjectId: 'deck-b',
      title: 'Deck B',
      cleared: false,
      href: '#/game/boss/deck-b/all',
    });

    // Falls back to cleared deck for rematch when all are cleared
    const rematch = recommendBossTarget(
      [tiny, clearedDeck],
      new Map(),
      new Set(['deck-a']),
      NOW,
    );
    expect(rematch).toMatchObject({
      subjectId: 'deck-a',
      cleared: true,
    });

    // Returns null when no deck has >= 5 eligible cards
    expect(recommendBossTarget([tiny], new Map(), new Set(), NOW)).toBeNull();
  });
});
