import { useEffect, useState } from 'react';
import { Ambient } from '../gradient/Ambient';

/** Screens whose whole page turns into the gradient: quiz (incl. AI quiz), Test me and chat. */
export const isImmersivePractice = (parts: readonly string[]) =>
  parts[0] === 'practice' && ['quiz', 'test', 'chat'].includes(parts[1]);

const FADE_MS = 520;

/**
 * Full-screen practice background. It is one more <Ambient> surface, so it draws from the same
 * shared WebGL canvas and rAF loop as every hero (no second context), follows Gradients off /
 * still / palette / intensity, and is only mounted while shown or fading out. Rendered as a
 * direct child of .app so the app itself is its pointer target: drags on empty page swirl it,
 * taps on controls are ignored by the renderer and scrolls cancel the swirl.
 */
export function PracticeBackdrop({ active }: { active: boolean }) {
  const [mounted, setMounted] = useState(active);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (active) {
      setMounted(true);
      // Two frames so the first paint has opacity 0 and the fade-in runs as a transition.
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [active]);

  // Page text switches to its on-gradient style together with the fade.
  useEffect(() => {
    const root = document.documentElement;
    if (shown) root.dataset.practiceBg = 'on';
    else delete root.dataset.practiceBg;
    return () => {
      delete root.dataset.practiceBg;
    };
  }, [shown]);

  if (!mounted) return null;
  return (
    <Ambient
      scrim={0.75}
      scrimPx={4000}
      className={`practice-backdrop${shown ? ' is-shown' : ''}`}
    />
  );
}
