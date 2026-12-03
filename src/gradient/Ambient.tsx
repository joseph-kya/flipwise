import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import type { MeshHandle } from './meshRenderer';

/**
 * One gradient system for the whole app. Every place uses <Ambient>; the palette and intensity
 * are the user's (Settings → Appearance → Gradients) and live in CSS as `--g0…--g4` and
 * `--g-intensity` on <html>, so the static CSS mesh and the shader read the same source.
 *
 * - `data-gradient="off"` hides every Ambient and each host falls back to its flat surface.
 * - One lazy-loaded WebGL renderer serves every surface (see meshRenderer.ts).
 * - It pauses offscreen, in a hidden tab, and when gradients are still (one frame).
 * - No WebGL (or a lost context): the CSS mesh underneath stays visible.
 */
export type AmbientVariant = 'card' | 'band' | 'full';

interface GradientState {
  on: boolean;
  animate: boolean;
  /** Palette + intensity: a change re-reads the colours in place (see refreshLook). */
  look: string;
  /** Settings → Appearance → Reduced gradient: full-screen backdrops use the calm even field. */
  reduced: boolean;
}

const OFF: GradientState = { on: false, animate: false, look: '', reduced: false };
let snapshot: GradientState = OFF;

function read(): GradientState {
  if (typeof document === 'undefined') return OFF;
  const ds = document.documentElement.dataset;
  const on = ds.gradient === 'on';
  const animate = on && ds.gradientMotion === 'animated';
  const look = `${ds.gradientPalette ?? ''}/${ds.gradientIntensity ?? ''}`;
  const reduced = on && ds.gradientReduced === 'on';
  if (on !== snapshot.on || animate !== snapshot.animate || look !== snapshot.look || reduced !== snapshot.reduced) {
    snapshot = { on, animate, look, reduced };
  }
  return snapshot;
}

function subscribe(cb: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => {};
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-gradient', 'data-gradient-motion', 'data-gradient-palette', 'data-gradient-intensity', 'data-gradient-reduced'],
  });
  return () => mo.disconnect();
}

export function useGradientState(): GradientState {
  return useSyncExternalStore(subscribe, read, () => OFF);
}

let meshModule: Promise<typeof import('./meshRenderer')> | null = null;
const loadMesh = () => (meshModule ??= import('./meshRenderer'));

export function Ambient({
  variant = 'card',
  scrim = 0,
  scrimPx = 300,
  pointerTarget,
  paused = false,
  className,
}: {
  /**
   * card: fills a hero card. band: a soft band at the top of a sheet, melting into it.
   * full: a viewport-sized backdrop; colour spreads evenly and the scrim covers it evenly
   * (scrimPx is ignored), instead of a left text zone with the light colour on the right.
   */
  variant?: AmbientVariant;
  /** 0–1: deepen the text side so white type there keeps its contrast. */
  scrim?: number;
  /** Width in CSS px, from the left edge, that holds text and gets the full scrim. */
  scrimPx?: number;
  /** Explicit element that receives passive pointer events (e.g. a root container above a fixed stage). */
  pointerTarget?: RefObject<HTMLElement | null>;
  /** Pause drift + swirl loop (renders one still frame) without unmounting. */
  paused?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<MeshHandle | null>(null);
  const { on, animate, look } = useGradientState();
  const effectiveAnimate = animate && !paused;
  const animateRef = useRef(effectiveAnimate);
  animateRef.current = effectiveAnimate;

  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    let cancelled = false;
    let started = false;
    let idle: number | null = null;
    let obs: IntersectionObserver | null = null;
    const target = pointerTarget ? pointerTarget.current : el.parentElement;
    const ric = 'requestIdleCallback' in window ? window.requestIdleCallback.bind(window) : null;

    const mount = () => {
      if (started || cancelled) return;
      started = true;
      obs?.disconnect();
      obs = null;
      target?.removeEventListener('pointerdown', mount);
      target?.removeEventListener('pointerenter', mount);
      void loadMesh()
        .then((m) => {
          if (cancelled) return;
          handle.current = m.mountMesh(el, {
            scrim,
            scrimPx,
            full: variant === 'full',
            animate: animateRef.current,
            target: target ?? undefined,
          });
        })
        .catch(() => {
          /* CSS fallback stays */
        });
    };

    const scheduleMount = () => {
      if (started || cancelled || idle !== null) return;
      // Let the page's own first paint and data work go first; the CSS mesh covers the wait.
      idle = ric ? ric(mount, { timeout: 900 }) : window.setTimeout(mount, 250);
    };

    target?.addEventListener('pointerdown', mount, { passive: true, once: true });
    target?.addEventListener('pointerenter', mount, { passive: true, once: true });

    // Defer mounting offscreen surfaces (e.g. below-the-fold Settings preview) until near viewport.
    if (typeof IntersectionObserver !== 'undefined') {
      obs = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            obs?.disconnect();
            obs = null;
            scheduleMount();
          }
        },
        { rootMargin: '120px' },
      );
      obs.observe(el);
    } else {
      scheduleMount();
    }

    return () => {
      cancelled = true;
      obs?.disconnect();
      target?.removeEventListener('pointerdown', mount);
      target?.removeEventListener('pointerenter', mount);
      if (idle !== null) {
        if (ric) window.cancelIdleCallback(idle);
        else window.clearTimeout(idle);
      }
      handle.current?.destroy();
      handle.current = null;
    };
  }, [on, scrim, scrimPx, variant, pointerTarget]);

  useEffect(() => {
    handle.current?.setAnimate(effectiveAnimate);
  }, [effectiveAnimate]);

  // A new palette keeps the same surface (and any swirl in progress) and crossfades its colours.
  // A mesh still loading reads the current colours when it mounts.
  const lastLook = useRef(look);
  useEffect(() => {
    if (lastLook.current === look) return;
    lastLook.current = look;
    handle.current?.refreshLook();
  }, [look]);

  return (
    <div
      ref={ref}
      className={`ambient${className ? ` ${className}` : ''}`}
      data-variant={variant}
      data-scrim={scrim > 0 ? '' : undefined}
      aria-hidden="true"
    />
  );
}

/**
 * Pause the app background drift while the tab is hidden. Browsers throttle hidden tabs
 * anyway; this makes the pause explicit (and resumes where it left off).
 */
export function installPageVisibility(root: HTMLElement = document.documentElement): () => void {
  const sync = () => {
    if (document.visibilityState === 'hidden') root.dataset.pageHidden = '';
    else delete root.dataset.pageHidden;
  };
  sync();
  document.addEventListener('visibilitychange', sync);
  return () => document.removeEventListener('visibilitychange', sync);
}
