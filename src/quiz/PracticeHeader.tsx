import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Ambient } from '../gradient/Ambient';
import { getEffectiveMotion, springSamples } from '../motion';
import { ChevronLeft, PageHeader } from '../ui';

export function PracticeHeader({
  backHref,
  backLabel,
  ...header
}: ComponentProps<typeof PageHeader>) {
  return (
    <header className="practice-header">
      {backHref && backLabel && (
        <a className="back-link" href={backHref}>
          <ChevronLeft />
          {backLabel}
        </a>
      )}
      <div className="practice-hero">
        <Ambient scrim={0.9} scrimPx={900} />
        <PageHeader {...header} />
      </div>
    </header>
  );
}

const reveal = springSamples(8, 0);
export function AnswerReveal({
  children,
  status,
}: {
  children: ReactNode;
  status?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (
      getEffectiveMotion() !== 'full' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const animation = ref.current?.animate?.(
      reveal.samples.map((y) => ({ transform: `translateY(${y}px)` })),
      {
        duration: reveal.duration,
        easing: 'linear',
      },
    );
    return () => animation?.cancel();
  }, []);
  return (
    <div
      ref={ref}
      className="practice-content practice-reveal"
      role={status ? 'status' : undefined}
    >
      {children}
    </div>
  );
}
