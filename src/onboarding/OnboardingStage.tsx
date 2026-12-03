import { useRef, type CSSProperties, type ReactNode } from 'react';
import { Ambient, useGradientState } from '../gradient/Ambient';

export function OnboardingProgress({
  index,
  total,
  ariaLabel = 'Setup progress',
}: {
  index: number;
  total: number;
  ariaLabel?: string;
}) {
  const clamped = Math.max(0, Math.min(total - 1, index));
  return (
    <div
      className="ob-progress"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={clamped + 1}
      style={{ '--ob-total': total, '--ob-idx': clamped } as CSSProperties}
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`ob-progress-seg${i <= clamped ? ' is-on' : ''}${i < clamped ? ' is-done' : ''}${i === clamped ? ' is-current' : ''}`}
        />
      ))}
      <span className="ob-progress-pill" aria-hidden="true" />
    </div>
  );
}

/**
 * Full-screen fixed interactive gradient stage shared by first-run onboarding and Replay intro (#/intro).
 * Mounts ONE <Ambient> outside step transitions so the liquid field persists smoothly across steps.
 */
export function OnboardingStage({
  stageIndex,
  stageMode = 'show',
  className,
  children,
}: {
  stageIndex: number;
  stageMode?: 'show' | 'work';
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { on: gradientOn } = useGradientState();

  return (
    <div
      ref={rootRef}
      className={`onboarding${className ? ` ${className}` : ''}`}
      data-stage={stageMode}
    >
      {gradientOn && (
        <>
          <div
            className="ob-stage"
            style={{ '--ob-i': stageIndex } as CSSProperties}
            aria-hidden="true"
          >
            <Ambient
              scrim={0}
              scrimPx={0}
              pointerTarget={rootRef}
              paused={stageMode === 'work'}
            />
          </div>
          <div className="ob-scrim" aria-hidden="true" />
        </>
      )}
      <div className="ob-column">{children}</div>
    </div>
  );
}
