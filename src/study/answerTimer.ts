import { useEffect, useRef } from 'react';

/** Anki's "Maximum answer seconds" default: longer answers are logged as this. */
export const MAX_ANSWER_MS = 60_000;

const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * One card presentation: a frozen timestamp (used for both the interval previews and the saved
 * review, so what you see is what gets saved) and the visible answer time, capped at 60 s.
 */
export class AnswerTimer {
  readonly presentedAt: Date;
  private accumulated = 0;
  private since: number | null;
  constructor(private readonly clock: () => number = Date.now, visible = pageVisible()) {
    const now = clock();
    this.presentedAt = new Date(now);
    this.since = visible ? now : null;
  }
  pause() {
    if (this.since === null) return;
    this.accumulated += this.clock() - this.since;
    this.since = null;
  }
  resume() {
    if (this.since === null) this.since = this.clock();
  }
  durationMs(): number {
    const running = this.since === null ? 0 : this.clock() - this.since;
    return Math.min(MAX_ANSWER_MS, Math.max(0, this.accumulated + running));
  }
}

/** A fresh AnswerTimer whenever `key` changes (a card newly displayed); pauses while the tab is hidden. */
export function useAnswerTimer(key: string) {
  const ref = useRef<{ key: string; timer: AnswerTimer } | null>(null);
  if (!ref.current || ref.current.key !== key) ref.current = { key, timer: new AnswerTimer() };
  useEffect(() => {
    const onVisibility = () => (pageVisible() ? ref.current?.timer.resume() : ref.current?.timer.pause());
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  return ref;
}
