import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Ambient } from '../gradient/Ambient';
import { getEffectiveMotion, springSamples } from '../motion';
import { ChevronLeft } from '../ui';

/**
 * One gradient hero per practice screen. The shared Ambient surface follows the user's gradient
 * settings (off → flat surface, still → one frame) and reacts to touch; text sits on its scrim.
 */
export function PracticeHeader({
  title,
  subtitle,
  backHref,
  backLabel,
  topTrailing,
  children,
  plain = false,
}: {
  title: string;
  subtitle?: ReactNode;
  backHref?: string;
  backLabel?: string;
  topTrailing?: ReactNode;
  children?: ReactNode;
  /** On screens with the full-page gradient (PracticeBackdrop) the hero draws no gradient of its own. */
  plain?: boolean;
}) {
  const backLink =
    backHref && backLabel ? (
      <a className="back-link" href={backHref}>
        <ChevronLeft />
        {backLabel}
      </a>
    ) : null;
  return (
    <header className={`practice-header${plain ? ' is-plain' : ''}`}>
      {topTrailing ? (
        <div className="practice-header-bar">
          {backLink}
          {topTrailing}
        </div>
      ) : (
        backLink
      )}
      <div className="practice-hero">
        {!plain && <Ambient scrim={0.9} scrimPx={900} />}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
        {children}
      </div>
    </header>
  );
}

/** Progress inside the hero: "Question 2 of 8" and a thin bar. */
export function PracticeProgress({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  return (
    <div className="practice-progress">
      <span className="tabular">{label}</span>
      <span
        className="practice-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={value}
      >
        <span
          className="practice-progress-fill"
          style={{ transform: `scaleX(${total ? Math.min(1, value / total) : 0})` }}
        />
      </span>
    </div>
  );
}

const reveal = springSamples(14, 0);
/**
 * Answer panel that springs up 14px (near-critically damped, so it settles without wobble) and
 * fades in. Reduced or still motion: a 150ms fade only.
 */
export function AnswerReveal({
  children,
  status,
  className = '',
}: {
  children: ReactNode;
  status?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el?.animate) return;
    const full =
      getEffectiveMotion() === 'full' &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const animation = full
      ? el.animate(
          reveal.samples.map((y, i) => ({
            transform: `translateY(${y}px)`,
            opacity: Math.min(1, 0.2 + (i / 8) * 0.8),
          })),
          { duration: reveal.duration, easing: 'linear' },
        )
      : el.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 150,
          easing: 'ease-out',
        });
    // On a phone the answer lands below the options: bring it into view (scroll-margin clears the tab bar).
    el.scrollIntoView?.({ block: 'nearest', behavior: full ? 'smooth' : 'auto' });
    return () => animation.cancel();
  }, []);
  return (
    <div
      ref={ref}
      className={`practice-content practice-reveal ${className}`}
      role={status ? 'status' : undefined}
    >
      {children}
    </div>
  );
}
