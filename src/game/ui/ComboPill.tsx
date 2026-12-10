import { useEffect, useLayoutEffect, useRef } from 'react';
import type { EffectiveMotion } from '../../settings';
import { FlameIcon } from '../../ui';
import { COMBO_VISIBLE_MIN, comboTier, type ComboState } from '../combo';
import './game-ui.css';

export function ComboPill({
  combo,
  motion,
  showIdle = false,
  className = '',
}: {
  combo: ComboState;
  motion: EffectiveMotion;
  /** Desktop sidebar row overlays a quiet dash when no combo is active so the slot stays stable. */
  showIdle?: boolean;
  className?: string;
}) {
  const pillRef = useRef<HTMLSpanElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);
  const animsRef = useRef<Animation[]>([]);
  const prevCountRef = useRef(combo.current);
  const lastShownRef = useRef(combo.current);

  const active = combo.current >= COMBO_VISIBLE_MIN;
  if (active) lastShownRef.current = combo.current;
  const displayCount = active ? combo.current : lastShownRef.current;
  const tier = comboTier(displayCount);

  useEffect(() => {
    if (motion !== 'full') {
      for (const a of animsRef.current) a.cancel();
      animsRef.current = [];
    }
    return () => {
      for (const a of animsRef.current) a.cancel();
      animsRef.current = [];
    };
  }, [motion]);

  useLayoutEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = combo.current;

    // Frequent steps get zero bounce; only forward milestone beats (3, 5, 10, 20) get delight.
    if (
      motion !== 'full' ||
      combo.milestone === null ||
      combo.current !== prev + 1
    ) {
      return;
    }

    const pill = pillRef.current;
    // Skip animating offscreen/hidden responsive duplicates (e.g., mobile bar on desktop).
    if (!pill || typeof pill.animate !== 'function' || pill.getClientRects().length === 0) return;

    for (const a of animsRef.current) a.cancel();
    animsRef.current = [];

    const nextAnims: Animation[] = [];
    const pop = pill.animate(
      [
        { transform: 'scale(0.95)' },
        { transform: 'scale(1.12)', offset: 0.42 },
        { transform: 'scale(0.99)', offset: 0.78 },
        { transform: 'scale(1)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
    nextAnims.push(pop);

    const ring = ringRef.current;
    if (ring && typeof ring.animate === 'function') {
      const pulse = ring.animate(
        [
          { opacity: 0.6, transform: 'scale(0.94)' },
          { opacity: 0, transform: 'scale(1.32)' },
        ],
        { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      );
      nextAnims.push(pulse);
    }

    animsRef.current = nextAnims;
    for (const a of nextAnims) {
      a.finished.then(
        () => { animsRef.current = animsRef.current.filter((x) => x !== a); },
        () => { animsRef.current = animsRef.current.filter((x) => x !== a); },
      );
    }
  }, [combo.current, combo.milestone, motion]);

  const milestoneAnnouncement =
    active && combo.milestone !== null ? `${combo.milestone} in a row` : '';

  const pill = (
    <span
      ref={pillRef}
      className={`gm-combo ${showIdle ? '' : className}`.trim()}
      data-active={active ? 'true' : 'false'}
      data-tier={tier}
      data-milestone={active && combo.milestone !== null ? String(combo.milestone) : undefined}
      aria-hidden={active ? undefined : true}
      aria-label={active ? `${combo.current} in a row` : undefined}
    >
      <span ref={ringRef} className="gm-combo-ring" aria-hidden="true" />
      <FlameIcon size={12} className="gm-combo-icon" />
      <span className="gm-combo-value tabular">{displayCount > 0 ? `${displayCount}×` : ''}</span>
      <span className="sr-only" role="status" aria-live="polite">{milestoneAnnouncement}</span>
    </span>
  );

  if (!showIdle) return pill;

  return (
    <span className={`gm-combo-slot ${className}`.trim()} data-active={active ? 'true' : 'false'}>
      <span className="gm-combo-idle tabular" aria-hidden={active ? true : undefined}>—</span>
      {pill}
    </span>
  );
}
