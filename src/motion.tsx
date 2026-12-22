import { useEffect, useRef, useState } from 'react';
import type { Rating } from './reviewLog';
import type { EffectiveMotion } from './settings';

/** Reads the active effective motion mode set by `applyAppearance` / `resolveMotion`. */
export function getEffectiveMotion(): EffectiveMotion {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.motion;
    if (attr === 'off' || attr === 'reduced' || attr === 'full') return attr;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
  }
  return 'full';
}

const activeAnimations = new WeakMap<HTMLElement, Animation>();

function playTracked(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation {
  activeAnimations.get(el)?.cancel();
  const anim = el.animate(keyframes, options);
  activeAnimations.set(el, anim);
  const clear = () => {
    if (activeAnimations.get(el) === anim) activeAnimations.delete(el);
  };
  anim.finished.then(clear, clear);
  return anim;
}

export function AnimatedNumber({
  value,
  motion,
  suffix = '',
}: {
  value: number;
  motion: EffectiveMotion;
  suffix?: string;
}) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    if (motion !== 'full' || fromRef.current === value) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }

    const start = fromRef.current;
    const delta = value - start;
    const duration = 260;
    const t0 = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(start + delta * eased));
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        fromRef.current = value;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      fromRef.current = value;
    };
  }, [value, motion]);

  return (
    <span className="tabular">
      {display}
      {suffix}
    </span>
  );
}

export function AccuracyRing({
  percent,
  hasData = true,
  size = 44,
  strokeWidth = 4,
  motion = 'full',
  showLabel = true,
}: {
  percent: number;
  hasData?: boolean;
  size?: number;
  strokeWidth?: number;
  motion?: EffectiveMotion;
  showLabel?: boolean;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = hasData ? Math.max(0, Math.min(100, percent)) : 0;
  const offset = circumference * (1 - clamped / 100);

  return (
    <div
      className="accuracy-ring"
      style={{ width: size, height: size }}
      role="img"
      aria-label={hasData ? `${Math.round(clamped)}% accuracy` : 'No ratings yet'}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="accuracy-ring-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={strokeWidth}
        />
        <circle
          className="accuracy-ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={motion === 'off' ? { transition: 'none' } : undefined}
        />
      </svg>
      {showLabel && (
        <span className="accuracy-ring-label tabular" style={{ fontSize: size >= 72 ? 'var(--text-lg)' : '11px' }}>
          {hasData ? <AnimatedNumber value={Math.round(clamped)} motion={motion} suffix="%" /> : '—'}
        </span>
      )}
    </div>
  );
}

export function ConfettiBurst({ active, motion }: { active: boolean; motion: EffectiveMotion }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active || motion !== 'full') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 320;
    const height = canvas.clientHeight || 220;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const accent = getComputedStyle(canvas).color || '#007aff';
    const colors = [accent, '#43c9b0', '#f7ac47', '#859bff'];

    const cx = width / 2;
    const cy = height * 0.42;
    const particles = Array.from({ length: 28 }, (_, i) => {
      const angle = (Math.PI * 2 * i) / 28 + ((i % 3) - 1) * 0.12;
      const speed = 130 + (i % 5) * 34;
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 65,
        size: 4 + (i % 3) * 1.8,
        rot: (i * 0.7) % Math.PI,
        vrot: (i % 2 === 0 ? 1 : -1) * (4 + (i % 4)),
        color: colors[i % colors.length],
        opacityScale: i % 3 === 0 ? 0.55 : i % 2 === 0 ? 0.8 : 1,
        circle: i % 3 === 0,
      };
    });

    const duration = 980;
    const start = performance.now();
    let last = start;
    let rafId = 0;

    const frame = (now: number) => {
      const elapsed = now - start;
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, width, height);

      const progress = Math.min(1, elapsed / duration);
      const alpha = progress < 0.65 ? 1 : 1 - (progress - 0.65) / 0.35;

      const drag = Math.pow(0.96, dt * 60);
      for (const p of particles) {
        p.vx *= drag;
        p.vy = p.vy * drag + 260 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;

        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha * 0.92 * p.opacityScale);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.circle) {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
        }
        ctx.restore();
      }

      if (elapsed < duration) {
        rafId = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [active, motion]);

  if (!active || motion !== 'full') return null;
  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />;
}

export function animateButtonSpring(el: HTMLElement | null, motion: EffectiveMotion) {
  if (!el || motion !== 'full' || typeof el.animate !== 'function') return;
  playTracked(
    el,
    [
      { transform: 'scale(0.97)' },
      { transform: 'scale(1)' },
    ],
    {
      duration: 150,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    },
  );
}

const EXIT_TRANSFORMS: Record<Rating, string> = {
  again: 'translate3d(-76px, 8px, 0) rotate(-6deg)',
  hard: 'translate3d(-34px, 0, 0) rotate(-2deg)',
  good: 'translate3d(76px, -4px, 0) rotate(5deg)',
  easy: 'translate3d(14px, -86px, 0) rotate(3deg) scale(0.96)',
};

export function animateCardExit(
  el: HTMLElement | null,
  rating: Rating,
  motion: EffectiveMotion,
  startTransform = 'translate3d(0, 0, 0) rotate(0deg)',
): Promise<void> {
  if (!el || motion === 'off' || typeof el.animate !== 'function') {
    return Promise.resolve();
  }
  if (motion === 'reduced') {
    const anim = playTracked(el, [{ opacity: 1 }, { opacity: 0 }], {
      duration: 100,
      easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      fill: 'forwards',
    });
    return anim.finished.then(() => undefined, () => undefined);
  }
  const anim = playTracked(
    el,
    [
      { transform: startTransform, opacity: 1 },
      { transform: `${startTransform} ${EXIT_TRANSFORMS[rating]}`, opacity: 0 },
    ],
    {
      duration: 185,
      easing: 'cubic-bezier(0.4, 0, 0.75, 0.7)',
      fill: 'forwards',
    },
  );
  return anim.finished.then(() => undefined, () => undefined);
}

/**
 * Sampled damped spring from `from` to 0, seeded with the gesture's release velocity (px/ms),
 * so a released drag continues at the finger's speed instead of restarting from rest.
 * Returns positions at 60 Hz for a WAAPI animation with linear easing.
 */
export function springSamples(from: number, velocity: number, { stiffness = 420, damping = 34, mass = 1 } = {}) {
  const dt = 1 / 60;
  let x = from, v = velocity * 1000; // px/s
  const out = [x];
  for (let i = 0; i < 120; i++) {
    const a = (-stiffness * x - damping * v) / mass;
    v += a * dt;
    x += v * dt;
    out.push(x);
    if (Math.abs(x) < 0.4 && Math.abs(v) < 8) break;
  }
  out.push(0);
  return { samples: out, duration: Math.round((out.length - 1) * dt * 1000) };
}
