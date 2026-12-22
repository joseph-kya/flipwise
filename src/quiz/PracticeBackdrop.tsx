import { useEffect, useState, type RefObject } from 'react';
import { Ambient, useGradientState } from '../gradient/Ambient';

/** Screens whose whole page turns into the gradient: quiz (incl. AI quiz), Test me and chat. */
export const isImmersivePractice = (parts: readonly string[]) =>
  parts[0] === 'practice' && ['quiz', 'test', 'chat'].includes(parts[1]);

const FADE_MS = 200;

/** The fade's real length, matching practice.css (reduced motion 100ms, Motion off instant). */
function fadeMs(): number {
  const motion = typeof document !== 'undefined' && document.documentElement.dataset.motion;
  if (motion === 'off') return 0;
  if (motion === 'reduced') return 100;
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return 100;
  return FADE_MS;
}

/**
 * Full-screen practice background. It is one more <Ambient> surface, so it draws from the same
 * shared WebGL canvas and rAF loop as every hero (no second context), follows Gradients off /
 * still / palette / intensity, and is only mounted while shown or fading out.
 *
 * It uses the onboarding configuration (OnboardingStage): scrim 0, so the shader field keeps its
 * bright blobs and the light band isn't pinned to the right edge. White page text gets its
 * contrast from the edge veil below and a text shadow (practice.css), never from dimming the mesh.
 * The .app root is the pointer target: drags on empty page swirl it, taps on controls are
 * ignored by the renderer and scrolls cancel the swirl.
 */
export function PracticeBackdrop({
  active,
  pointerTarget,
}: {
  active: boolean;
  pointerTarget?: RefObject<HTMLElement | null>;
}) {
  const [mounted, setMounted] = useState(active);
  const [shown, setShown] = useState(false);
  // Page text turns white only once the backdrop is fully opaque, and turns back only once it
  // has fully faded out, so text never sits in its on-gradient colour over the plain page.
  const [textOn, setTextOn] = useState(false);

  useEffect(() => {
    if (active) {
      setMounted(true);
      // Two frames so the first paint has opacity 0 and the fade-in runs as a transition.
      let second = 0;
      let timer = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
          setShown(true);
          timer = window.setTimeout(() => setTextOn(true), fadeMs());
        });
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
        window.clearTimeout(timer);
      };
    }
    setShown(false);
    const timer = window.setTimeout(() => {
      setTextOn(false);
      setMounted(false);
    }, fadeMs());
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    const root = document.documentElement;
    if (textOn) root.dataset.practiceBg = 'on';
    else delete root.dataset.practiceBg;
    return () => {
      delete root.dataset.practiceBg;
    };
  }, [textOn]);

  const { reduced } = useGradientState();

  if (!mounted) return null;
  // Settings → Appearance → Reduced gradient: the calm even field (variant="full", even scrim).
  if (reduced) {
    return (
      <Ambient
        variant="full"
        scrim={0.75}
        pointerTarget={pointerTarget}
        className={`practice-backdrop${shown ? ' is-shown' : ''}`}
      />
    );
  }
  return (
    <>
      <Ambient
        scrim={0}
        scrimPx={0}
        pointerTarget={pointerTarget}
        className={`practice-backdrop${shown ? ' is-shown' : ''}`}
      />
      <div className={`practice-backdrop-veil${shown ? ' is-shown' : ''}`} aria-hidden="true" />
    </>
  );
}
