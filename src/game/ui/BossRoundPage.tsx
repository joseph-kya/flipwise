/**
 * Lazy-loaded, phone-first Boss Round UI for Game mode › Puppy.
 *
 * Hard invariants:
 * - Practice only: never accepts `onAppend`, never writes any `ReviewEvent`, never alters FSRS.
 * - Zero paws: victory unlocks cosmetics/trophies only via `game.actions.recordBossClear`.
 * - Subject-agnostic copy and geometric crest art across any deck.
 * - 3-tier motion: `full` gets brief hit/victory transform/opacity beats + ConfettiBurst;
 *   `reduced` and `off` get none.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Card } from 'ts-fsrs';
import { RichInline } from '../../ai/RichText';
import { CardContent } from '../../anki/content';
import { stableCardId } from '../../anki/types';
import type { DemoCard, Lecture, Subject } from '../../demoSubjects';
import { AccuracyRing, ConfettiBurst, springSamples } from '../../motion';
import { plural } from '../../plural';
import type { ReviewEvent } from '../../reviewLogCore';
import { plainText } from '../../search/documents';
import type { EffectiveMotion } from '../../settings';
import { Button, CheckIcon, ChevronLeft, RatingButton } from '../../ui';
import { ItemArt } from '../art/ItemArt';
import {
  answerBossMcq,
  answerBossRecall,
  BOSS_MIN_CARDS,
  BOSS_WIN_ACCURACY,
  bossCardsFromLecture,
  bossCardsFromSubject,
  bossHpRatio,
  createBossRound,
  revealBossCard,
  type BossLastOutcome,
  type BossRoundState,
  type BossStep,
  type BossTier,
} from '../boss';
import { BOSS_REWARDS, bossScopeId, type BossRewardItem } from '../catalog';
import { playPuppySound } from '../sound';
import { bossClearCount } from '../state';
import type { BossClearResult, GameApi } from '../store';
import { GameSoundButton } from './GameSound';
import './boss-round.css';

export interface BossRoundPageProps {
  subject?: Subject;
  lecture?: Lecture;
  subjectId: string;
  lessonId: string;
  log: readonly ReviewEvent[];
  states?: ReadonlyMap<string, Card>;
  media: Record<string, string>;
  motion: EffectiveMotion;
  game: GameApi;
  /** Optional deterministic RNG for MCQ placement in tests. */
  random?: () => number;
  /** Optional reference clock for tests. */
  at?: Date;
}

const SWIPE_COMMIT = 0.32;
const FLICK_VELOCITY = 0.5;
const PRACTICE_NOTICE = 'Practice only — doesn’t affect your schedule';

const CrossIcon = ({ size = 14 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

/** Subject-neutral geometric Boss crest scaled solely by generic tier (1–3). */
function BossCrest({ tier, size = 34 }: { tier: BossTier; size?: number }) {
  if (tier === 3) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path
          d="M20 4 32 10l3 13-8 11-7 3-7-3-8-11 3-13Z"
          fill="#c94f14"
          stroke="#7a2c08"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M12 18 14 11l6 4 6-4 2 7Z"
          fill="#ffdf8a"
          stroke="#7a2c08"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="m20 20 2.2 4.6 5 .6-3.7 3.4.9 5-4.4-2.4-4.4 2.4.9-5-3.7-3.4 5-.6Z"
          fill="#fff3c4"
        />
      </svg>
    );
  }
  if (tier === 2) {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path
          d="M20 4 34 12v16L20 36 6 28V12Z"
          fill="#e0621c"
          stroke="#7a2c08"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M20 10 29 15v10l-9 5-9-5V15Z"
          fill="#ffad66"
          opacity="0.35"
        />
        <path
          d="m20 12 2.4 5.2 5.6.7-4.1 3.8 1 5.6L20 24.6 15.1 27.3l1-5.6-4.1-3.8 5.6-.7Z"
          fill="#fff4cc"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path
        d="M20 5 33 12v10c0 7.5-5.3 12.6-13 15-7.7-2.4-13-7.5-13-15V12Z"
        fill="#ff8a3d"
        stroke="#8f3810"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="m20 13 6 7-6 7-6-7Z"
        fill="#fff4cc"
        stroke="#8f3810"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface McqReview {
  step: BossStep;
  selectedIndex: number;
  outcome: BossLastOutcome;
}

export function BossRoundPage({
  subject,
  lecture,
  subjectId,
  lessonId,
  log,
  states,
  media,
  motion,
  game,
  random,
  at,
}: BossRoundPageProps) {
  const isLectureScope = Boolean(lecture && lessonId && lessonId !== 'all');
  const scopeId = bossScopeId(subject?.id ?? subjectId, isLectureScope ? lecture?.id : undefined);
  const scopeTitle = isLectureScope ? lecture!.title : (subject?.name ?? 'Boss round');
  const backHref = subject ? `#/subjects/${encodeURIComponent(subject.id)}` : '#/subjects';
  const backLabel = subject?.name ?? 'Subjects';

  const { bossCards, cardById } = useMemo(() => {
    const map = new Map<string, DemoCard>();
    if (!subject) return { bossCards: [], cardById: map };
    const lectures = isLectureScope && lecture ? [lecture] : subject.lectures;
    for (const l of lectures) {
      for (const c of l.cards) {
        map.set(stableCardId(subject.id, l.id, c), c);
      }
    }
    const list =
      isLectureScope && lecture
        ? bossCardsFromLecture(subject.id, lecture)
        : bossCardsFromSubject(subject);
    return { bossCards: list, cardById: map };
  }, [subject, lecture, isLectureScope]);

  const toDemoCard = (card: BossStep['card']): DemoCard =>
    cardById.get(card.cardId) ?? { id: card.id ?? card.cardId, front: card.front, back: card.back };

  const buildRound = useCallback(
    () =>
      createBossRound({
        scopeId,
        cards: bossCards,
        events: log,
        states,
        at,
        random,
      }),
    [scopeId, bossCards, log, states, at, random],
  );

  const [round, setRound] = useState<BossRoundState | null>(() => buildRound());
  const [mcqReview, setMcqReview] = useState<McqReview | null>(null);
  const [clearResult, setClearResult] = useState<BossClearResult | null>(null);

  const emblemRef = useRef<HTMLDivElement>(null);
  const hitAnimRef = useRef<Animation | null>(null);

  // Reset if route scope changes (e.g., different subject or lecture).
  const scopeKey = `${scopeId}:${subject?.id ?? ''}:${lecture?.id ?? ''}`;
  const prevScopeKeyRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeKeyRef.current !== scopeKey) {
      prevScopeKeyRef.current = scopeKey;
      setRound(buildRound());
      setMcqReview(null);
      setClearResult(null);
    }
  }, [scopeKey, buildRound]);

  // Cancel any in-flight hit recoil on unmount or motion reduction.
  useEffect(() => {
    if (motion !== 'full') {
      hitAnimRef.current?.cancel();
      hitAnimRef.current = null;
    }
    return () => {
      hitAnimRef.current?.cancel();
      hitAnimRef.current = null;
    };
  }, [motion]);

  const playHitBeat = useCallback(() => {
    if (motion !== 'full') return;
    const el = emblemRef.current;
    if (!el || typeof el.animate !== 'function') return;
    hitAnimRef.current?.cancel();
    const anim = el.animate(
      [
        { transform: 'translate3d(0, 0, 0) scale(1)' },
        { transform: 'translate3d(4px, -2px, 0) scale(0.93)' },
        { transform: 'translate3d(-2px, 0, 0) scale(1.03)' },
        { transform: 'translate3d(0, 0, 0) scale(1)' },
      ],
      { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
    hitAnimRef.current = anim;
    const clear = () => {
      if (hitAnimRef.current === anim) hitAnimRef.current = null;
    };
    anim.finished.then(clear, clear);
  }, [motion]);

  const recordVictoryIfNeeded = useCallback(
    (next: BossRoundState) => {
      if (next.status !== 'won') return;
      playPuppySound('sparkle');
      if (!game.state.puppy) return;
      try {
        setClearResult(game.actions.recordBossClear(scopeId));
      } catch {
        setClearResult(null);
      }
    },
    [game, scopeId],
  );

  const handleRestart = useCallback(() => {
    setRound(buildRound());
    setMcqReview(null);
    setClearResult(null);
  }, [buildRound]);

  const handleSelectMcq = useCallback(
    (optionIndex: number) => {
      if (!round || round.status !== 'active' || mcqReview) return;
      const step = round.queue[0];
      if (!step || step.format !== 'mcq' || !step.question) return;
      if (optionIndex < 0 || optionIndex >= step.question.options.length) return;

      const next = answerBossMcq(round, optionIndex);
      setRound(next);

      const outcome = next.lastOutcome;
      if (outcome?.correct) {
        playHitBeat();
        if (next.status === 'won') {
          setMcqReview(null);
          recordVictoryIfNeeded(next);
          return;
        }
        playPuppySound('yip');
      }

      if (outcome) {
        setMcqReview({ step, selectedIndex: optionIndex, outcome });
      }
    },
    [round, mcqReview, playHitBeat, recordVictoryIfNeeded],
  );

  const handleAdvanceMcq = useCallback(() => {
    setMcqReview(null);
  }, []);

  const handleRevealRecall = useCallback(() => {
    if (!round || round.status !== 'active' || round.revealed) return;
    const step = round.queue[0];
    if (!step || step.format !== 'recall') return;
    setRound(revealBossCard(round));
  }, [round]);

  const handleAnswerRecall = useCallback(
    (knew: boolean) => {
      if (!round || round.status !== 'active') return;
      const step = round.queue[0];
      if (!step || step.format !== 'recall') return;

      const next = answerBossRecall(round, knew);
      setRound(next);

      if (knew) {
        playHitBeat();
        if (next.status === 'won') {
          recordVictoryIfNeeded(next);
          return;
        }
        playPuppySound('yip');
      }
    },
    [round, playHitBeat, recordVictoryIfNeeded],
  );

  // Keyboard shortcuts (instant state update, never delayed by animations).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input, textarea, select, [contenteditable]'))
      ) {
        return;
      }
      if (!round) return;

      if (mcqReview) {
        if (e.code === 'Space' || e.key === 'Enter') {
          e.preventDefault();
          handleAdvanceMcq();
        }
        return;
      }

      if (round.status !== 'active') {
        if (e.key.toLowerCase() === 'r') {
          e.preventDefault();
          handleRestart();
        }
        return;
      }

      const current = round.queue[0];
      if (!current) return;

      if (current.format === 'mcq' && current.question) {
        const lower = e.key.toLowerCase();
        const digitIdx = e.key >= '1' && e.key <= '4' ? Number(e.key) - 1 : -1;
        const letterIdx = lower >= 'a' && lower <= 'd' ? lower.charCodeAt(0) - 97 : -1;
        const idx = digitIdx >= 0 ? digitIdx : letterIdx;
        if (idx >= 0 && idx < current.question.options.length) {
          e.preventDefault();
          handleSelectMcq(idx);
        }
        return;
      }

      if (current.format === 'recall') {
        if (!round.revealed && (e.code === 'Space' || e.key === 'Enter')) {
          e.preventDefault();
          handleRevealRecall();
        } else if (round.revealed) {
          if (e.key === '1' || e.key === 'ArrowLeft') {
            e.preventDefault();
            handleAnswerRecall(false);
          } else if (e.key === '2' || e.key === 'ArrowRight') {
            e.preventDefault();
            handleAnswerRecall(true);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [round, mcqReview, handleSelectMcq, handleAdvanceMcq, handleRevealRecall, handleAnswerRecall, handleRestart]);

  // Unavailable states: missing deck or fewer than 5 eligible cards.
  if (!subject || !round) {
    return (
      <div className="boss-page">
        <div className="boss-topbar">
          <a className="back-link" href={backHref}>
            <ChevronLeft />
            {backLabel}
          </a>
          <div className="boss-topbar-actions">
            <GameSoundButton />
          </div>
        </div>
        <section className="boss-summary" aria-label="Boss round unavailable">
          <div className="boss-summary-copy">
            <h1 className="boss-summary-title">
              {!subject ? 'Deck not found' : `Needs at least ${BOSS_MIN_CARDS} cards`}
            </h1>
            <p className="boss-summary-sub">
              {!subject
                ? 'Choose a deck from Subjects to start a Boss round.'
                : `${scopeTitle} needs at least ${BOSS_MIN_CARDS} active (non-suspended, non-buried) cards for a Boss round.`}
            </p>
            <p className="boss-summary-sub">{PRACTICE_NOTICE}.</p>
          </div>
          <div className="boss-summary-actions">
            <Button variant="primary" href={backHref}>
              Back to {backLabel}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  const hpRatio = bossHpRatio(round);
  const showingSummary = round.status !== 'active' && !mcqReview;
  const activeStep = mcqReview ? mcqReview.step : round.queue[0];

  const totalClears = bossClearCount(clearResult ? clearResult.state : game.state);
  const nextMilestone = BOSS_REWARDS.find((r) => !game.state.owned.includes(r.id) && r.requiredClears > totalClears);

  const toggleWearReward = (reward: BossRewardItem) => {
    if (!reward.slot || !game.state.puppy) return;
    try {
      if (game.state.puppy.equipped[reward.slot] === reward.id) {
        game.actions.unequip(reward.slot);
      } else {
        game.actions.equip(reward.id);
      }
    } catch {
      // Ignore if state changed concurrently.
    }
  };

  return (
    <div className="boss-page" data-boss-status={round.status}>
      <div className="boss-topbar">
        <a className="back-link" href={backHref}>
          <ChevronLeft />
          {backLabel}
        </a>
        <div className="boss-topbar-actions">
          <GameSoundButton />
        </div>
      </div>

      {/* Generic, subject-agnostic Boss HP Header */}
      <header className="boss-header" aria-label="Boss encounter">
        <div ref={emblemRef} className="boss-emblem">
          <BossCrest tier={round.tier} />
        </div>
        <div className="boss-header-body">
          <div className="boss-header-row">
            <div className="boss-title-wrap">
              <h1 className="boss-title">{scopeTitle}</h1>
              <span className="boss-tier-pill">Tier {round.tier}</span>
            </div>
            <span className="boss-hp-readout tabular" aria-live="polite">
              {round.bossHp} / {round.maxHp} HP
            </span>
          </div>
          <div
            className="boss-hp-track"
            role="progressbar"
            aria-label="Boss HP"
            aria-valuemin={0}
            aria-valuemax={round.maxHp}
            aria-valuenow={round.bossHp}
          >
            <div
              className="boss-hp-fill"
              style={{ transform: `scaleX(${hpRatio})` }}
            />
          </div>
        </div>
        <div className="boss-header-meta">
          <p className="boss-practice-note">{PRACTICE_NOTICE}</p>
          <span className="boss-meta-right tabular">
            {round.combo >= 2 && (
              <span className="boss-combo-pill">
                {round.combo}× combo
              </span>
            )}
            <span>
              {round.clearedCardIds.length} / {round.initialCount} cleared
            </span>
          </span>
        </div>
      </header>

      {showingSummary ? (
        <section
          className={`boss-summary${round.status === 'won' ? ' is-victory' : ''}`}
          aria-label={round.status === 'won' ? 'Boss defeated' : 'Boss round summary'}
        >
          <ConfettiBurst active={round.status === 'won'} motion={motion} />
          <div className="boss-summary-head">
            <AccuracyRing
              percent={Math.round(round.accuracy * 100)}
              size={64}
              strokeWidth={6}
              motion={motion}
            />
            <div className="boss-summary-copy">
              <h2 className="boss-summary-title">
                {round.status === 'won' ? 'Boss defeated!' : 'Boss held on'}
              </h2>
              <p className="boss-summary-sub">
                {round.status === 'won'
                  ? `${scopeTitle} · ${PRACTICE_NOTICE} · 0 paws`
                  : `Reach ${Math.round(BOSS_WIN_ACCURACY * 100)}% accuracy with all cards cleared to defeat the Boss.`}
              </p>
            </div>
          </div>

          <dl className="boss-stats tabular">
            <div className="boss-stat">
              <dt>Cleared</dt>
              <dd>
                {round.clearedCardIds.length}/{round.initialCount}
              </dd>
            </div>
            <div className="boss-stat">
              <dt>Best combo</dt>
              <dd>{round.bestCombo}</dd>
            </div>
            <div className="boss-stat">
              <dt>Paws</dt>
              <dd>0</dd>
            </div>
          </dl>

          {round.status === 'won' && clearResult && clearResult.unlockedRewards.length > 0 && (
            <div className="boss-rewards" aria-label="Unlocked rewards">
              <h3 className="boss-rewards-heading">Unlocked cosmetics</h3>
              {clearResult.unlockedRewards.map((reward) => {
                const wearing = Boolean(
                  reward.slot && game.state.puppy?.equipped[reward.slot] === reward.id,
                );
                return (
                  <div key={reward.id} className="boss-reward-card">
                    <ItemArt id={reward.id} size={60} />
                    <div className="boss-reward-copy">
                      <span className="boss-reward-tag">
                        {reward.rewardKind === 'trophy' ? 'Trophy unlocked' : 'Wardrobe unlocked'}
                      </span>
                      <span className="boss-reward-name">{reward.name}</span>
                      <span className="boss-reward-blurb">{reward.blurb}</span>
                    </div>
                    {reward.slot && game.state.puppy && (
                      <button
                        type="button"
                        className={`boss-wear-btn${wearing ? ' is-wearing' : ''}`}
                        aria-pressed={wearing}
                        onClick={() => toggleWearReward(reward)}
                      >
                        {wearing ? 'Wearing' : 'Wear now'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {round.status === 'won' && (
            <p className="boss-milestone-note">
              {!game.state.puppy
                ? 'Switch to Game mode in Settings to save Boss clears and unlock puppy trophies.'
                : nextMilestone
                  ? `${plural(totalClears, 'Boss clear')} total · ${plural(nextMilestone.requiredClears - totalClears, 'more clear')} to unlock ${nextMilestone.name}.`
                  : `${plural(totalClears, 'Boss clear')} total · All Boss trophies and cosmetics unlocked.`}
            </p>
          )}

          <div className="boss-summary-actions">
            <Button variant="primary" className="boss-primary-btn" href={backHref}>
              Done
            </Button>
            <Button variant="secondary" onClick={handleRestart}>
              {round.status === 'won' ? 'Rematch' : 'Try again'}
            </Button>
          </div>
        </section>
      ) : activeStep ? (
        <div className="boss-stage">
          {activeStep.format === 'recall' ? (
            <RecallSwipeCard
              key={activeStep.stepId}
              step={activeStep}
              card={toDemoCard(activeStep.card)}
              revealed={round.revealed}
              media={media}
              motion={motion}
              onReveal={handleRevealRecall}
              onAnswer={handleAnswerRecall}
            />
          ) : (
            <article className="boss-card" aria-label="Boss question">
              <div className="boss-card-meta">
                <span>Quick hit</span>
                {activeStep.retried && <span className="boss-retry-badge">Retry</span>}
              </div>
              <div className="boss-card-front">
                <CardContent card={toDemoCard(activeStep.card)} side="front" media={media} math />
              </div>
            </article>
          )}

          <div className="boss-controls">
            {activeStep.format === 'mcq' && activeStep.question ? (
              <>
                <div className="boss-options" role="group" aria-label="Answer choices">
                  {activeStep.question.options.map((option, i) => {
                    const locked = mcqReview !== null;
                    const isCorrectOption = i === activeStep.question!.correctIndex;
                    const isPicked = mcqReview?.selectedIndex === i;
                    const stateClass = !locked
                      ? ''
                      : isCorrectOption
                        ? ' is-correct'
                        : isPicked
                          ? ' is-wrong'
                          : ' is-dim';
                    return (
                      <button
                        key={i}
                        type="button"
                        className={`boss-option${stateClass}`}
                        aria-pressed={isPicked}
                        disabled={locked}
                        onClick={() => handleSelectMcq(i)}
                      >
                        <span className="boss-option-key" aria-hidden="true">
                          {locked && isCorrectOption ? (
                            <CheckIcon size={15} />
                          ) : isPicked ? (
                            <CrossIcon />
                          ) : (
                            i + 1
                          )}
                        </span>
                        <span className="boss-option-text">
                          <RichInline text={plainText(option)} />
                        </span>
                        {locked && isCorrectOption && (
                          <span className="boss-option-verdict">Correct</span>
                        )}
                        {isPicked && !isCorrectOption && (
                          <span className="boss-option-verdict">Incorrect</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {mcqReview && (
                  <div
                    className={`boss-feedback ${mcqReview.outcome.correct ? 'is-hit' : 'is-miss'}`}
                    role="status"
                  >
                    <div className="boss-feedback-head">
                      <h2 className="boss-feedback-title">
                        {mcqReview.outcome.correct
                          ? `Hit! −${mcqReview.outcome.damage} HP${mcqReview.outcome.visualMultiplier > 1 ? ` · ${mcqReview.outcome.visualMultiplier}×` : ''}`
                          : 'Not quite'}
                      </h2>
                      {!mcqReview.outcome.correct && (
                        <span className="boss-feedback-sub">
                          {mcqReview.outcome.requeued
                            ? 'Comes back once at the end'
                            : 'No self-damage'}
                        </span>
                      )}
                    </div>
                    {!mcqReview.outcome.correct && (
                      <div className="boss-feedback-answer">
                        <CardContent card={toDemoCard(mcqReview.step.card)} side="back" media={media} math />
                      </div>
                    )}
                    <Button
                      variant="primary"
                      className="boss-primary-btn"
                      onClick={handleAdvanceMcq}
                    >
                      {round.status === 'active' ? 'Next card' : 'See summary'}
                    </Button>
                  </div>
                )}

                <div className="boss-shortcut-row" aria-hidden="true">
                  {mcqReview ? (
                    <span>Space or Enter: continue</span>
                  ) : (
                    <span>Keys 1–{activeStep.question.options.length} or A–D to answer</span>
                  )}
                </div>
              </>
            ) : !round.revealed ? (
              <>
                <Button
                  variant="primary"
                  className="boss-primary-btn"
                  onClick={handleRevealRecall}
                >
                  Show answer
                </Button>
                <div className="boss-shortcut-row" aria-hidden="true">
                  <span>Space or Enter: show answer</span>
                </div>
              </>
            ) : (
              <>
                <div className="boss-recall-actions">
                  <RatingButton
                    tone="again"
                    className="boss-recall-btn"
                    shortcut="1"
                    onClick={() => handleAnswerRecall(false)}
                  >
                    Didn’t know
                  </RatingButton>
                  <RatingButton
                    tone="easy"
                    className="boss-recall-btn"
                    shortcut="2"
                    onClick={() => handleAnswerRecall(true)}
                  >
                    Knew it
                  </RatingButton>
                </div>
                <div className="boss-shortcut-row" aria-hidden="true">
                  <span>1 / ← Didn’t know · 2 / → Knew it</span>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Tap-to-reveal + 1:1 horizontal swipe recall card for long, multi-step, or table cards.
 * Direct `style.transform` writes keep drag tracking off React's render loop; velocity-seeded
 * spring snap-back runs only in `full` motion.
 */
function RecallSwipeCard({
  step,
  card,
  revealed,
  media,
  motion,
  onReveal,
  onAnswer,
}: {
  step: BossStep;
  card: DemoCard;
  revealed: boolean;
  media: Record<string, string>;
  motion: EffectiveMotion;
  onReveal: () => void;
  onAnswer: (knew: boolean) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const missedRef = useRef<HTMLSpanElement>(null);
  const knewRef = useRef<HTMLSpanElement>(null);
  const springRef = useRef<Animation | null>(null);
  const dragRef = useRef<{
    id: number;
    x: number;
    y: number;
    dx: number;
    locked: 'none' | 'x' | 'y';
    hist: { x: number; t: number }[];
  } | null>(null);
  const movedRef = useRef(false);

  useEffect(() => {
    if (motion !== 'full') {
      springRef.current?.cancel();
      springRef.current = null;
    }
    return () => {
      springRef.current?.cancel();
      springRef.current = null;
    };
  }, [motion]);

  const transformFor = (dx: number) =>
    `translate3d(${dx}px, 0, 0) rotate(${motion === 'full' ? dx * 0.035 : 0}deg)`;

  const applyDrag = (dx: number) => {
    const el = wrapRef.current;
    if (!el) return;
    el.style.transform = dx === 0 ? '' : transformFor(dx);
    const width = el.offsetWidth || 1;
    const progress = Math.max(-1, Math.min(1, dx / (width * SWIPE_COMMIT)));
    if (missedRef.current) missedRef.current.style.opacity = String(Math.max(0, -progress));
    if (knewRef.current) knewRef.current.style.opacity = String(Math.max(0, progress));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!revealed || e.button > 0 || dragRef.current) return;
    if ((e.target as HTMLElement).closest('a, button, .table-scroll')) return;
    movedRef.current = false;
    let start = 0;
    if (springRef.current && wrapRef.current) {
      const m = new DOMMatrixReadOnly(getComputedStyle(wrapRef.current).transform);
      start = m.m41;
      springRef.current.cancel();
      springRef.current = null;
      applyDrag(start);
    }
    dragRef.current = {
      id: e.pointerId,
      x: e.clientX - start,
      y: e.clientY,
      dx: start,
      locked: start ? 'x' : 'none',
      hist: [],
    };
    if (start) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported.
      }
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId || d.locked === 'y') return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (d.locked === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      d.locked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (d.locked === 'y') return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported.
      }
    }
    movedRef.current = true;
    d.dx = dx;
    d.hist.push({ x: e.clientX, t: performance.now() });
    if (d.hist.length > 5) d.hist.shift();
    applyDrag(dx);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    const el = wrapRef.current;
    if (d.locked !== 'x' || !el) return;
    const first = d.hist[0];
    const last = d.hist.at(-1);
    const v = first && last && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
    const width = el.offsetWidth || 1;
    const committed =
      Math.abs(d.dx) > width * SWIPE_COMMIT ||
      (Math.abs(v) > FLICK_VELOCITY && Math.sign(v) === Math.sign(d.dx));

    if (committed) {
      applyDrag(0);
      onAnswer(d.dx > 0);
      return;
    }

    applyDrag(0);
    if (motion !== 'full' || typeof el.animate !== 'function') return;
    const { samples, duration } = springSamples(d.dx, v);
    springRef.current?.cancel();
    const anim = el.animate(
      samples.map((x) => ({ transform: transformFor(x) })),
      { duration, easing: 'linear' },
    );
    springRef.current = anim;
    const clear = () => {
      if (springRef.current === anim) springRef.current = null;
    };
    anim.finished.then(clear, clear);
  };

  return (
    <div
      ref={wrapRef}
      className={`boss-card-wrap${!revealed ? ' is-tappable' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={(e) => {
        if (!revealed && !movedRef.current && !(e.target as HTMLElement).closest('a, button')) {
          onReveal();
        }
      }}
    >
      <span ref={missedRef} className="boss-swipe-badge boss-swipe-missed" aria-hidden="true">
        Didn’t know
      </span>
      <span ref={knewRef} className="boss-swipe-badge boss-swipe-knew" aria-hidden="true">
        Knew it
      </span>
      <article className="boss-card" aria-label="Boss recall card">
        <div className="boss-card-meta">
          <span>Recall</span>
          {step.retried && <span className="boss-retry-badge">Retry</span>}
        </div>
        <div className="boss-card-front">
          <CardContent card={card} side="front" media={media} math />
        </div>
        {revealed ? (
          <div className="boss-card-back">
            <CardContent card={card} side="back" media={media} math />
          </div>
        ) : (
          <p className="boss-reveal-hint">Tap to show the answer</p>
        )}
      </article>
    </div>
  );
}

export default BossRoundPage;
