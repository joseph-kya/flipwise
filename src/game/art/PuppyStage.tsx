import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { PUPPY_BREEDS } from '../catalog';
import { ItemArt } from './ItemArt';
import { BREED_EXPRESSIONS, Puppy, type PuppyProps } from './Puppy';
import { useOffscreenPause } from './useOffscreenPause';

export interface PuppyStageProps extends Pick<PuppyProps, 'breed' | 'title' | 'cosmetics'> {
  treat: number;
}

type Stroke = { id: number; x: number; y: number; moved: boolean };

export function PuppyStage({ breed, title, cosmetics, treat }: PuppyStageProps) {
  const name = title || PUPPY_BREEDS.find(b => b.id === breed)!.name;
  const stage = useRef<HTMLButtonElement>(null);
  const lean = useRef<HTMLSpanElement>(null);
  const stroke = useRef<Stroke | null>(null);
  const paused = useOffscreenPause(stage);
  const [petting, setPetting] = useState(false);
  const [reaction, setReaction] = useState<'pet' | 'treat' | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastTreat = useRef(treat);

  useEffect(() => {
    // Preload expressions only for the interactive puppy, never the picker thumbnails.
    const poses = BREED_EXPRESSIONS[breed];
    for (const src of [poses.happy, poses.cozy]) new Image().src = src;
    setReaction(null);
    return () => window.clearTimeout(timer.current);
  }, [breed]);

  function reactTo(kind: 'pet' | 'treat') {
    window.clearTimeout(timer.current);
    setReaction(kind);
    timer.current = window.setTimeout(() => setReaction(null), 900);
  }

  useEffect(() => {
    if (treat === lastTreat.current) return;
    lastTreat.current = treat;
    reactTo('treat');
  }, [treat]);

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = stroke.current;
    if (active) {
      if (event.pointerId !== active.id) return;
      if (!active.moved) {
        if (Math.hypot(event.clientX - active.x, event.clientY - active.y) < 10) return;
        active.moved = true;
        setPetting(true);
      }
    } else if (event.pointerType !== 'mouse' || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
      return;
    }

    if (!lean.current || document.documentElement.dataset.motion !== 'full' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const axis = (value: number) => Math.min(1, Math.max(-1, value * 2 - 1));
    const x = axis((event.clientX - rect.left) / rect.width);
    const y = axis((event.clientY - rect.top) / rect.height);
    lean.current.style.transform = `perspective(800px) rotateX(${-y * 4}deg) rotateY(${x * 7}deg) rotate(${x * 2}deg)`;
  }

  function end(event: PointerEvent<HTMLButtonElement>) {
    if (stroke.current && stroke.current.id !== event.pointerId) return;
    stroke.current = null;
    setPetting(false);
    if (lean.current) lean.current.style.transform = '';
  }

  const expression = petting ? 'cozy' : reaction ? 'happy' : 'idle';
  const message = petting || reaction === 'pet' ? `${name} loves being petted` :
    reaction === 'treat' ? `${name} enjoyed the biscuit` : '';

  return (
    <>
      <button
        ref={stage}
        type="button"
        aria-label={`Pet ${name}`}
        className="pup-stage"
        data-expression={expression}
        data-paused={paused || undefined}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || stroke.current) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          stroke.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onPointerLeave={event => { if (!stroke.current) end(event); }}
        onClick={() => reactTo('pet')}
      >
        <Puppy breed={breed} expression={expression} cosmetics={cosmetics} leanRef={lean} />
        <span className="pup-heart" aria-hidden="true">♥</span>
        {reaction === 'treat' && (
          <span className="pup-biscuit" aria-hidden="true"><ItemArt id="treat" /></span>
        )}
      </button>
      <span className="sr-only" role="status">{message}</span>
    </>
  );
}
