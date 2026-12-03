/**
 * "How Flipwise works": three swipeable, animated panels on one persistent gradient stage
 * (onboarding steps 1–3 + Settings → Replay intro / How Flipwise works).
 *
 * Motion budget: only transform, opacity and SVG stroke-dashoffset animate. The shared <Ambient>
 * stage persists across panels without remounting. Each visual plays when its panel arrives,
 * finishes cleanly if interrupted, pauses while offscreen, and collapses to a complete static
 * frame under Motion = Reduced/Off or prefers-reduced-motion.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Ambient } from '../gradient/Ambient';
import type { Rating } from '../reviewLog';
import { IconButton, RatingButton } from '../ui';
import { formatGap, goodChain, ratingOutcomes, shortGap } from './fsrsDemo';

export const EXPLAINER_PANELS = 3;

type Motion = 'full' | 'reduced' | 'off';
export const currentMotion = (): Motion => {
  const m = typeof document !== 'undefined' ? document.documentElement.dataset.motion : undefined;
  return m === 'reduced' || m === 'off' ? m : 'full';
};

const sv = (vars: Record<string, string | number>) => vars as CSSProperties;

// The numbers never change for a session: compute them once, not on every panel arrival.
let chainCache: number[] | null = null;
let outcomeCache: Record<Rating, number> | null = null;
const cachedChain = () => (chainCache ??= goodChain(5));
const cachedOutcomes = () => (outcomeCache ??= ratingOutcomes());

// ---------------------------------------------------------------------------
// Panel 1: memory fades, a review catches it just before it's gone, gaps stretch.

function CurveVisual({ active, motion }: { active: boolean; motion: Motion }) {
  const gaps = cachedChain();
  const W = 320;
  const top = 28;
  const catchY = 102;
  const forgetY = 112;
  const axisY = 158;
  const x0 = 14;
  const weights = gaps.map((g) => Math.log10(g / 60_000) + 0.6);
  const scale = (W - x0 - 20) / weights.reduce((a, b) => a + b, 0);
  const xs = weights.reduce<number[]>((acc, w) => [...acc, acc.at(-1)! + w * scale], [x0]);

  // Timeline starts 120ms after arrival: each decay takes longer than the last, each catch is quick.
  const times: { start: number; dur: number }[] = [];
  let t = 0.14;
  for (let i = 0; i < gaps.length; i++) {
    const dur = 0.34 + i * 0.08;
    times.push({ start: t, dur });
    t += dur + 0.18;
  }

  const glyph = useRef<SVGGElement>(null);

  useEffect(() => {
    const g = glyph.current;
    if (!g || !active || motion !== 'full' || typeof g.animate !== 'function') return;
    const total = t * 1000;
    const frames: Keyframe[] = [{ transform: `translateX(${xs[0]}px)`, offset: 0 }];
    times.forEach(({ start, dur }, i) => {
      const land = (start + dur) * 1000;
      frames.push({ transform: `translateX(${xs[i]}px)`, offset: Math.min(1, land / total) });
      frames.push({
        transform: `translateX(${xs[i + 1]}px)`,
        offset: Math.min(1, (land + 180) / total),
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      });
    });
    frames.sort((a, b) => (a.offset as number) - (b.offset as number));
    const anim = g.animate(frames, { duration: total, fill: 'both', easing: 'linear' });
    return () => anim.cancel();
  }, [active, motion]);

  const decay = (i: number) => {
    const a = xs[i];
    const b = xs[i + 1];
    const w = b - a;
    return `M ${a} ${top} C ${a + w * 0.14} ${top + (catchY - top) * 0.78}, ${a + w * 0.48} ${catchY - 2}, ${b} ${catchY}`;
  };

  return (
    <svg
      className="xp-svg"
      viewBox={`0 0 ${W} 186`}
      role="img"
      aria-label={`Memory fades after each review. Each review catches it just before you'd forget, and the gaps stretch: ${gaps.map(formatGap).join(', ')}.`}
    >
      <line className="xp-forget" x1={x0} x2={W - 6} y1={forgetY} y2={forgetY} />
      <text className="xp-forget-label" x={W - 6} y={forgetY + 14}>forgotten</text>
      <text className="xp-axis-label" x={x0} y={14}>memory</text>
      <line className="xp-axis" x1={x0} x2={W - 6} y1={axisY} y2={axisY} />
      {gaps.map((g, i) => {
        const { start, dur } = times[i];
        const end = start + dur;
        const cx = xs[i + 1];
        return (
          <g key={i}>
            <path
              className="xp-anim xp-draw xp-decay"
              pathLength={1}
              d={decay(i)}
              style={sv({ animationDelay: `${start}s`, animationDuration: `${dur}s` })}
            />
            <line
              className="xp-anim xp-draw xp-rise"
              pathLength={1}
              x1={cx}
              x2={cx}
              y1={catchY}
              y2={top}
              style={sv({ animationDelay: `${end + 0.04}s`, animationDuration: '0.16s' })}
            />
            {/* Small flashcard chip lifting out of the curve on each catch */}
            <rect
              className="xp-anim xp-chip"
              x={cx - 5}
              y={catchY - 14}
              width={10}
              height={7}
              rx={2}
              style={sv({ animationDelay: `${end}s` })}
            />
            <circle
              className="xp-anim xp-catch"
              cx={cx}
              cy={catchY}
              r={4.5}
              style={sv({ animationDelay: `${end}s`, transformOrigin: `${cx}px ${catchY}px` })}
            />
            <line
              className="xp-anim xp-tick"
              x1={cx}
              x2={cx}
              y1={axisY - 4}
              y2={axisY + 4}
              style={sv({ animationDelay: `${end}s` })}
            />
            <text
              className="xp-anim xp-gap"
              x={(xs[i] + cx) / 2}
              y={axisY + 20}
              style={sv({ animationDelay: `${end + 0.04}s` })}
            >
              {shortGap(g)}
            </text>
          </g>
        );
      })}
      <circle cx={xs[0]} cy={top} r={4.5} className="xp-start" />
      <g
        ref={glyph}
        className="xp-glyph"
        style={{ transform: `translateX(${motion === 'full' ? xs[0] : xs.at(-1)}px)` }}
      >
        <rect x={-7} y={axisY - 24} width={14} height={18} rx={3} />
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Panel 2: demo card flips to reveal answer, rating buttons + meaning chips + real ts-fsrs bars.

const RATINGS: { key: Rating; label: string; meaning: string }[] = [
  { key: 'again', label: 'Again', meaning: 'forgot' },
  { key: 'hard', label: 'Hard', meaning: 'struggled' },
  { key: 'good', label: 'Good', meaning: 'got it' },
  { key: 'easy', label: 'Easy', meaning: 'instant' },
];

function RatingsVisual({ active, motion }: { active: boolean; motion: Motion }) {
  const outcomes = cachedOutcomes();
  const [picked, setPicked] = useState<Rating>('good');
  const [flipped, setFlipped] = useState(motion !== 'full');
  const [pulseKey, setPulseKey] = useState(0);

  useEffect(() => {
    if (!active) return;
    setPicked('good');
    if (motion !== 'full') {
      setFlipped(true);
      return;
    }
    setFlipped(false);
    const id = window.setTimeout(() => setFlipped(true), 140);
    return () => window.clearTimeout(id);
  }, [active, motion]);

  const maxLog = Math.log(outcomes.easy / 60_000);
  const frac = (ms: number) => Math.max(0.06, Math.log(ms / 60_000) / maxLog);
  const chosen = RATINGS.find((r) => r.key === picked)!;

  return (
    <div className="xp-ratings-wrap">
      {/* Mini demo flashcard */}
      <button
        type="button"
        className={`xp-demo-stage${flipped ? ' is-flipped' : ''}`}
        aria-pressed={flipped}
        aria-label={flipped ? 'Show question side of demo card' : 'Flip demo card to see answer'}
        onClick={() => setFlipped((f) => !f)}
      >
        <span className="xp-demo-flipper">
          <span className="xp-demo-face xp-demo-front">
            <span className="xp-demo-kicker">Question</span>
            <span className="xp-demo-text">What is the main function of mitochondria?</span>
          </span>
          <span className="xp-demo-face xp-demo-back">
            <span className="xp-demo-kicker">Answer</span>
            <span className="xp-demo-text">Produces most of the cell’s ATP.</span>
          </span>
        </span>
      </button>

      {/* Rating buttons + meaning chips + growing interval bars */}
      <div className="xp-ratings">
        <div className="xp-anim xp-rate-buttons" role="group" aria-label="Try a rating">
          {RATINGS.map((r) => (
            <div key={r.key} className={`xp-rate-choice${picked === r.key ? ' is-picked' : ''}`}>
              <RatingButton
                tone={r.key}
                className="xp-rate-btn-compact"
                onClick={() => {
                  setPicked(r.key);
                  setPulseKey((k) => k + 1);
                }}
              >
                <span>{r.label}</span>
              </RatingButton>
              <span className="xp-rate-meaning">{r.meaning}</span>
            </div>
          ))}
        </div>

        <div className="xp-bars">
          {RATINGS.map((r, i) => {
            const isPicked = picked === r.key;
            return (
              <div key={r.key} className={`xp-bar-row${isPicked ? ' is-picked' : ''}`}>
                <span className="xp-bar-name">{r.label}</span>
                <span className="xp-rate-track" aria-hidden="true">
                  <span
                    key={isPicked ? `${r.key}-${pulseKey}` : r.key}
                    className={`xp-anim xp-rate-bar xp-rate-${r.key}${isPicked && pulseKey > 0 ? ' is-pulsing' : ''}`}
                    style={sv({ '--f': frac(outcomes[r.key]), animationDelay: `${0.52 + i * 0.03}s` })}
                  />
                </span>
                <span className="xp-anim xp-rate-gap tabular" style={sv({ animationDelay: `${0.56 + i * 0.03}s` })}>
                  {shortGap(outcomes[r.key])}
                </span>
              </div>
            );
          })}
        </div>

        <p className="xp-rate-caption" aria-live="polite">
          <strong>{chosen.label}</strong> ({chosen.meaning}): you’ll see it again in {formatGap(outcomes[picked])}.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel 3: Courses & lectures — 9 card chips self-sort into 3 course columns.

const DEFAULT_COURSES = ['Biology', 'Economics', 'Programming'] as const;
const COURSE_HUES = ['var(--hue-analysis)', 'var(--hue-robotics)', 'var(--hue-physics)'] as const;

// Scatter offsets (in px / deg) from each chip's final column slot back to a loose central pile.
const CHIP_SCATTER: ReadonlyArray<ReadonlyArray<{ x: number; y: number; r: number; delay: number }>> = [
  [
    { x: 74, y: 24, r: -14, delay: 120 },
    { x: 64, y: -6, r: 9, delay: 220 },
    { x: 80, y: -32, r: -7, delay: 300 },
  ],
  [
    { x: -6, y: 30, r: 8, delay: 160 },
    { x: 10, y: 2, r: -11, delay: 260 },
    { x: -12, y: -28, r: 5, delay: 340 },
  ],
  [
    { x: -72, y: 20, r: 13, delay: 200 },
    { x: -66, y: -8, r: -8, delay: 280 },
    { x: -78, y: -34, r: 10, delay: 360 },
  ],
];

const LECTURE_LABELS = [
  ['L01 Cells', 'L02 ATP', 'L03 DNA'],
  ['L01 Supply', 'L02 Demand', 'L03 Prices'],
  ['L01 Loops', 'L02 Trees', 'L03 Graphs'],
] as const;

function CoursesVisual({ courseNames }: { courseNames: readonly string[] }) {
  const cols = [0, 1, 2].map((i) => courseNames[i] || DEFAULT_COURSES[i]);
  return (
    <div className="xp-courses" aria-label={`Courses sorted into lectures: ${cols.join(', ')}`}>
      <div className="xp-courses-grid">
        {cols.map((name, colIdx) => (
          <div key={colIdx} className="xp-course-col">
            <div className="xp-course-head-wrap">
              {colIdx === 1 && (
                <span className="xp-anim xp-today-pill">Today</span>
              )}
              <div
                className="xp-anim xp-course-head"
                style={sv({
                  '--col-hue': COURSE_HUES[colIdx],
                  animationDelay: `${160 + colIdx * 45}ms`,
                })}
              >
                <span className="xp-course-dot" aria-hidden="true" />
                <span className="xp-course-name">{name}</span>
              </div>
            </div>
            <div className="xp-course-chips">
              {CHIP_SCATTER[colIdx].map((chip, rowIdx) => (
                <div
                  key={rowIdx}
                  className="xp-anim xp-sort-chip"
                  style={sv({
                    '--col-hue': COURSE_HUES[colIdx],
                    '--px': `${chip.x}px`,
                    '--py': `${chip.y}px`,
                    '--pr': `${chip.r}deg`,
                    animationDelay: `${chip.delay}ms`,
                  })}
                >
                  <span className="xp-sort-bar" aria-hidden="true" />
                  <span className="xp-sort-label">{LECTURE_LABELS[colIdx][rowIdx]}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="xp-courses-foot">
        Daily new-card limits are capped per course so reviews stay steady.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Panel({
  i,
  active,
  motion,
  courseNames,
}: {
  i: number;
  active: boolean;
  motion: Motion;
  courseNames: readonly string[];
}) {
  if (i === 0) {
    return (
      <>
        <h2 className="ob-title xp-title">Each card comes back right before you’d forget it</h2>
        <p className="ob-lead xp-lead">
          Flipwise predicts when a memory is about to fade and shows you the card just in time. Every review makes the next gap longer.
        </p>
        <CurveVisual active={active} motion={motion} />
      </>
    );
  }
  if (i === 1) {
    return (
      <>
        <h2 className="ob-title xp-title">Your rating sets the next gap</h2>
        <p className="ob-lead xp-lead">
          After you flip a card, tell Flipwise how it went. Be honest: rating Good when you guessed only means you’ll forget it later.
        </p>
        <RatingsVisual active={active} motion={motion} />
      </>
    );
  }
  return (
    <>
      <h2 className="ob-title xp-title">Your courses, lecture by lecture</h2>
      <p className="ob-lead xp-lead">
        Cards live in courses, split into lectures. Study everything due in one tap, or focus on one lecture before its exam.
      </p>
      <CoursesVisual courseNames={courseNames} />
    </>
  );
}

/** Apple's momentum projection (Designing Fluid Interfaces), velocity in px/ms. */
const project = (v: number, d = 0.998) => (((v * 1000) / 1000) * d) / (1 - d);

export function Explainer({
  index,
  onIndex,
  courseNames = [],
}: {
  index: number;
  onIndex: (i: number) => void;
  /** Optional real course names (up to 3) to personalize panel 3. */
  courseNames?: readonly string[];
}) {
  const motion = currentMotion();
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const panelRefs = useRef<Array<HTMLElement | null>>([]);
  const prevIndexRef = useRef<number>(index);
  const mounted = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [visible, setVisible] = useState(true);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    dx: number;
    lock: 'none' | 'x' | 'y';
    hist: { x: number; t: number }[];
  } | null>(null);
  const suppressClick = useRef(false);

  // Interruption: finish running animations on the outgoing panel so it settles cleanly.
  useEffect(() => {
    const prev = prevIndexRef.current;
    if (prev !== index) {
      const outgoing = panelRefs.current[prev];
      outgoing?.getAnimations?.({ subtree: true }).forEach((a) => {
        try {
          a.finish();
        } catch {
          /* ignore */
        }
      });
      prevIndexRef.current = index;
    }
  }, [index]);

  // Pause everything while scrolled out of view.
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) root.current?.getAnimations?.({ subtree: true }).forEach((a) => a.pause());
    else {
      root.current?.getAnimations?.({ subtree: true }).forEach((a) => {
        if (a.playState === 'paused') a.play();
      });
    }
  }, [visible]);

  const place = (dx = 0, animate = true) => {
    const el = track.current;
    if (!el) return;
    el.style.transition =
      animate && motion === 'full' ? 'transform var(--dur-sheet) var(--ease-drawer)' : 'none';
    el.style.transform = `translate3d(calc(${-index * 100}% + ${dx}px), 0, 0)`;
  };
  useLayoutEffect(() => {
    place(0, mounted.current);
    mounted.current = true;
  }, [index, motion]);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button > 0 || drag.current) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, lock: 'none', hist: [] };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || d.lock === 'y') return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (d.lock === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      d.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (d.lock === 'y') return;
      setDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    const atEdge = (index === 0 && dx > 0) || (index === EXPLAINER_PANELS - 1 && dx < 0);
    const w = root.current?.offsetWidth || 1;
    d.dx = atEdge ? (dx * w * 0.55) / (w + 0.55 * Math.abs(dx)) : dx;
    d.hist.push({ x: e.clientX, t: performance.now() });
    if (d.hist.length > 5) d.hist.shift();
    place(d.dx, false);
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.lock !== 'x') return;
    setDragging(false);
    suppressClick.current = true;
    const first = d.hist[0];
    const last = d.hist.at(-1);
    const v = first && last && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
    const w = root.current?.offsetWidth || 1;
    const projected = d.dx + project(v, 0.99);
    const next = Math.max(
      0,
      Math.min(
        EXPLAINER_PANELS - 1,
        index + (projected < -w / 2 ? 1 : projected > w / 2 ? -1 : 0),
      ),
    );
    if (next !== index) onIndex(next);
    else place(0, true);
  };

  return (
    <div
      className={`xp${visible ? '' : ' is-offscreen'}${dragging ? ' is-dragging' : ''}`}
      ref={root}
      data-motion-mode={motion}
    >
      {/* Shared persistent gradient stage behind all 3 panels (single WebGL surface, never remounts) */}
      <div className="group hero-surface xp-stage">
        <Ambient scrim={0.7} scrimPx={460} />
        <div
          className="xp-viewport"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onClickCapture={(e) => {
            if (suppressClick.current) {
              e.stopPropagation();
              e.preventDefault();
              suppressClick.current = false;
            }
          }}
        >
          <div className="xp-track" ref={track}>
            {Array.from({ length: EXPLAINER_PANELS }, (_, i) => (
              <section
                key={i}
                ref={(el) => {
                  panelRefs.current[i] = el;
                }}
                className={`xp-panel${i === index ? ' is-active' : ''}`}
                aria-roledescription="slide"
                aria-label={`${i + 1} of ${EXPLAINER_PANELS}`}
                aria-hidden={i !== index}
                inert={i !== index ? true : undefined}
              >
                <Panel i={i} active={i === index} motion={motion} courseNames={courseNames} />
              </section>
            ))}
          </div>
        </div>
      </div>

      <div className="xp-dots" role="group" aria-label="Explainer pages">
        {Array.from({ length: EXPLAINER_PANELS }, (_, i) => (
          <IconButton
            key={i}
            className={`xp-dot${i === index ? ' is-on' : ''}`}
            ariaLabel={`Page ${i + 1} of ${EXPLAINER_PANELS}${i === index ? ', current' : ''}`}
            onClick={() => onIndex(i)}
          >
            <span />
          </IconButton>
        ))}
      </div>
    </div>
  );
}
