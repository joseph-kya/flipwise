import {
  useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type JSX, type MouseEvent, type PointerEvent,
} from 'react';
import { PUPPY_BREEDS, resolveItemById, type CosmeticSlot, type PuppyMood } from '../catalog';
import { ItemArt } from './ItemArt';
import { Puppy, type PuppyAction, type PuppyProps } from './Puppy';

export interface PuppyStageProps extends Omit<PuppyProps, 'action'> {
  /** Bump `key` each time a treat or accessory is given; itemId from SHOP_ITEMS. */
  gift?: { itemId: string; key: number } | null;
  /** Optional: called after a tap reaction starts. */
  onPet?: () => void;
}

type Point = { x: number; y: number };
type Effect = 'heart' | 'twinkle' | 'crumb' | 'confetti';
type Burst = { key: number; effect: Effect; point: Point; count: number };
type Reaction = { action: PuppyAction; text: string; effect: Effect; duration: number };

// Normalized 0..100 coordinates aligned to the 1:1 3D clay puppy canvas
const FACE_PT: Point = { x: 45, y: 34 };
const MOUTH_PT: Point = { x: 44, y: 45 };
const WARDROBE_PTS: Record<CosmeticSlot, Point> = {
  head: { x: 46, y: 14 },
  face: { x: 45, y: 26 },
  neck: { x: 45, y: 50 },
};

const TAP_REACTIONS = {
  wiggle: { action: 'wiggle', text: '♡', effect: 'heart', duration: 680 },
  hop: { action: 'hop', text: 'Boing!', effect: 'twinkle', duration: 680 },
  joy: { action: 'joy', text: 'Yay!', effect: 'heart', duration: 880 },
  happy: { action: 'happy', text: '♡', effect: 'heart', duration: 760 },
  hopeful: { action: 'hopeful', text: 'Treat?', effect: 'heart', duration: 860 },
} satisfies Record<string, Reaction>;
type TapReaction = keyof typeof TAP_REACTIONS;

type TapHistory = {
  started: number;
  lastTap: number;
  streak: number;
  singles: number;
  last?: TapReaction;
  remaining: TapReaction[];
};

function nextTap(history: TapHistory, mood: PuppyMood, now: number): TapReaction {
  const close = now - history.lastTap < 440 && now - history.started < 1300;
  history.streak = close ? history.streak + 1 : 1;
  if (!close) history.started = now;
  history.lastTap = now;

  if (mood === 'hungry') {
    return history.last === 'hopeful' ? 'happy' : 'hopeful';
  }
  if (history.streak >= 2) return history.last === 'joy' ? 'hop' : 'joy';

  history.singles++;
  if (!history.remaining.length) history.remaining = ['wiggle', 'hop', 'happy'];
  const available = history.remaining.filter((r) => r !== history.last);
  const candidates = available.length ? available : (['wiggle', 'hop', 'happy'] as const).filter((r) => r !== history.last);
  const reaction = history.singles === 1 ? 'wiggle' : candidates[Math.floor(Math.random() * candidates.length)];
  history.remaining = history.remaining.filter((r) => r !== reaction);
  return reaction;
}

function motionMode(): 'full' | 'reduced' | 'off' {
  const motion = document.documentElement.dataset.motion;
  if (motion === 'off') return 'off';
  return motion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
}

type GiftBeat = {
  at: number;
  action?: PuppyAction;
  text?: string;
  burst?: [Effect, Point, number];
};
type GiftPlan = {
  target: Point;
  text: string;
  action: PuppyAction;
  end: number;
  beats: GiftBeat[];
  slot?: CosmeticSlot;
};

function planGift(itemId: string): GiftPlan | undefined {
  const item = resolveItemById(itemId);
  if (!item) return;
  if (item.kind === 'cosmetic') {
    const target = WARDROBE_PTS[item.slot];
    return {
      target,
      slot: item.slot,
      text: 'Snazzy!',
      action: 'proud',
      end: 1320,
      beats: [
        { at: 360, action: 'proud', text: 'Snazzy!', burst: ['twinkle', target, 8] },
        { at: 560, burst: ['heart', FACE_PT, 4] },
      ],
    };
  }
  const big = item.id === 'steak';
  const text = big ? 'Feast!' : 'Yum!';
  return {
    target: MOUTH_PT,
    text,
    action: 'happy',
    end: big ? 1750 : 1480,
    beats: [
      { at: 340, action: 'eating', burst: ['crumb', MOUTH_PT, 6] },
      { at: 620, burst: ['heart', FACE_PT, 5] },
      {
        at: 860,
        action: big ? 'joy' : 'hop',
        text,
        burst: [big ? 'confetti' : 'twinkle', FACE_PT, big ? 12 : 7],
      },
    ],
  };
}

type GiftScene = {
  key: number;
  action: PuppyAction;
  incoming?: { id: string; target: Point; slot?: CosmeticSlot; previous?: string };
  text?: string;
  duration?: number;
};
type Feedback = { key: number; action: PuppyAction; text: string; caption: string; duration: number };
type Stroke = {
  id: number;
  rect: DOMRect;
  last: Point;
  distance: number;
  lastEffect: number;
  petting: boolean;
};

export function PuppyStage({ breed, mood, gift, onPet, className, title, cosmetics, ...puppy }: PuppyStageProps): JSX.Element {
  const name = title || PUPPY_BREEDS.find(({ id }) => id === breed)!.name;
  const [feedback, setFeedback] = useState<Feedback>();
  const [scene, setScene] = useState<GiftScene>();
  const [petting, setPetting] = useState(false);
  const [bursts, setBursts] = useState<Burst[]>([]);
  const stageRef = useRef<HTMLButtonElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const serial = useRef(0);
  const history = useRef<TapHistory>({ started: -Infinity, lastTap: -Infinity, streak: 0, singles: 0, remaining: [] });
  const stroke = useRef<Stroke | null>(null);
  const skipClick = useRef(false);
  const tapTimer = useRef<number | undefined>(undefined);
  const giftTimers = useRef<number[]>([]);
  const burstTimers = useRef(new Set<number>());
  const lastGift = useRef<number | undefined>(undefined);
  const previousCosmetics = useRef(cosmetics);

  function emit(effect: Effect, point: Point, count: number) {
    if (motionMode() !== 'full') return;
    const key = ++serial.current;
    setBursts((current) => [...current.slice(-2), { key, effect, point, count }]);
    const id = window.setTimeout(() => {
      burstTimers.current.delete(id);
      setBursts((current) => current.filter((burst) => burst.key !== key));
    }, 1150);
    burstTimers.current.add(id);
  }

  /** Direct compositor transform write (zero React re-renders, zero inherited CSS var recalc). */
  function applyTilt(clientX: number, clientY: number, rect: DOMRect, strength = 1) {
    if (motionMode() !== 'full' || !tiltRef.current || !rect.width || !rect.height) return;
    const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height - 0.5) * 2));
    const rx = (-ny * 5.5 * strength).toFixed(2);
    const ry = (nx * 7.5 * strength).toFixed(2);
    const tx = (nx * 4 * strength).toFixed(2);
    const ty = (ny * 2.5 * strength).toFixed(2);
    tiltRef.current.style.transform = `perspective(720px) rotateX(${rx}deg) rotateY(${ry}deg) translate3d(${tx}px, ${ty}px, 0)`;
  }

  function resetTilt() {
    if (tiltRef.current) tiltRef.current.style.transform = '';
  }

  useLayoutEffect(() => {
    const previous = previousCosmetics.current;
    previousCosmetics.current = cosmetics;
    if (!gift || lastGift.current === gift.key) return;
    lastGift.current = gift.key;
    const plan = planGift(gift.itemId);
    if (!plan) return;

    giftTimers.current.forEach((id) => window.clearTimeout(id));
    giftTimers.current = [];
    const key = ++serial.current;
    const motion = motionMode();
    const later = (at: number, run: () => void) => {
      giftTimers.current.push(window.setTimeout(run, at));
    };
    if (motion !== 'full') {
      setScene({ key, action: motion === 'off' ? 'idle' : plan.action, text: plan.text, duration: 1050 });
    } else {
      setScene({
        key,
        action: 'happy',
        incoming: { id: gift.itemId, target: plan.target, slot: plan.slot, previous: plan.slot && previous?.[plan.slot] },
      });
      for (const { at, action, text, burst } of plan.beats) {
        later(at, () => {
          if (action || text) {
            setScene((current) => current && {
              ...current,
              action: action ?? current.action,
              text: text ?? current.text,
              duration: text ? plan.end - at : current.duration,
              incoming: at >= 340 ? undefined : current.incoming,
            });
          }
          if (burst) emit(...burst);
        });
      }
    }
    later(motion === 'full' ? plan.end : 1050, () => {
      setScene(undefined);
    });
  }, [gift, cosmetics]);

  useEffect(() => () => {
    window.clearTimeout(tapTimer.current);
    giftTimers.current.forEach((id) => window.clearTimeout(id));
    burstTimers.current.forEach((id) => window.clearTimeout(id));
    lastGift.current = undefined;
  }, []);

  function tap(event: MouseEvent<HTMLButtonElement>) {
    if (skipClick.current && event.detail > 0) {
      skipClick.current = false;
      return;
    }
    skipClick.current = false;
    const now = Date.now();
    const choice = nextTap(history.current, mood, now);
    history.current.last = choice;
    const reaction = TAP_REACTIONS[choice];
    const point = event.detail > 0
      ? stagePoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
      : FACE_PT;
    window.clearTimeout(tapTimer.current);
    const key = ++serial.current;
    const off = motionMode() === 'off';
    setFeedback({
      key,
      action: off ? 'idle' : reaction.action,
      text: reaction.text === '♡' && off ? 'Aww!' : reaction.text,
      duration: reaction.duration,
      caption: choice === 'hopeful' ? `${name} looks up hopefully`
        : choice === 'wiggle' ? `${name} wiggles happily`
        : reaction.text,
    });
    tapTimer.current = window.setTimeout(() => setFeedback(undefined), reaction.duration);
    emit(reaction.effect, point, 5);
    onPet?.();
  }

  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || event.isPrimary === false) return;
    const rect = event.currentTarget.getBoundingClientRect();
    skipClick.current = false;
    stroke.current = {
      id: event.pointerId,
      rect,
      last: { x: event.clientX, y: event.clientY },
      distance: 0,
      lastEffect: -Infinity,
      petting: false,
    };
  }

  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    const active = stroke.current;
    if (!active) {
      // Gentle desktop hover 3D tilt parallax
      if (event.pointerType === 'mouse' && stageRef.current) {
        applyTilt(event.clientX, event.clientY, stageRef.current.getBoundingClientRect(), 0.75);
      }
      return;
    }
    if (active.id !== event.pointerId) return;
    const dx = event.clientX - active.last.x;
    const dy = event.clientY - active.last.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 4) return;
    active.last = { x: event.clientX, y: event.clientY };
    active.distance += distance;
    if (active.distance < 12) return;
    if (!active.petting) {
      active.petting = true;
      skipClick.current = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setFeedback(undefined);
      setPetting(true);
    }
    applyTilt(event.clientX, event.clientY, active.rect, 1.15);
    const now = Date.now();
    if (now - active.lastEffect >= 150) {
      active.lastEffect = now;
      emit('heart', stagePoint(event.clientX, event.clientY, active.rect), 3);
    }
  }

  function pointerEnd(event: PointerEvent<HTMLButtonElement>) {
    const active = stroke.current;
    if (!active || active.id !== event.pointerId) return;
    stroke.current = null;
    resetTilt();
    if (!active.petting) return;
    setPetting(false);
  }

  const motionOff = (scene || petting || feedback) && motionMode() === 'off';
  const action: PuppyAction = motionOff ? 'idle' : scene?.action ?? (petting ? 'petting' : feedback?.action ?? 'idle');
  const incoming = scene?.incoming;
  const visibleCosmetics = incoming?.slot ? { ...cosmetics, [incoming.slot]: incoming.previous } : cosmetics;
  const text = scene ? scene.text : petting ? (motionOff ? 'Aww!' : '♡') : feedback?.text;
  const duration = scene ? scene.duration : petting ? undefined : feedback?.duration;
  const caption = scene ? scene.text : petting ? `${name} leans in happily` : feedback?.caption;

  return (
    <>
      <button
        ref={stageRef}
        type="button"
        role="button"
        aria-label={`Pet ${name}`}
        className={['pup-stage', className].filter(Boolean).join(' ')}
        onClick={tap}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onLostPointerCapture={pointerEnd}
        onPointerLeave={(event) => {
          if (!stroke.current?.petting) {
            pointerEnd(event);
            resetTilt();
          }
        }}
      >
        <div ref={tiltRef} className="pup-tilt-shell">
          <Puppy {...puppy} breed={breed} mood={mood} cosmetics={visibleCosmetics} action={action} />
        </div>
        <svg className="pup-stage-effects" viewBox="0 0 100 100" aria-hidden="true">
          {bursts.map(({ key, ...burst }) => <Particles key={key} {...burst} />)}
        </svg>
        {scene && incoming && (
          <span
            key={scene.key}
            className="pup-stage-gift"
            aria-hidden="true"
            style={{ left: `${incoming.target.x}%`, top: `${incoming.target.y}%` }}
          >
            <ItemArt id={incoming.id} size={76} />
          </span>
        )}
        {text && (
          <span
            key={scene?.key ?? (petting ? 'pet' : feedback?.key)}
            className="pup-stage-bubble"
            aria-hidden="true"
            data-symbol={text === '♡' ? '' : undefined}
            style={duration ? { '--pup-bubble-exit': 'pup-bubble-out', '--pup-bubble-hold': `${Math.max(120, duration - 150)}ms` } as CSSProperties : undefined}
          >
            {text === '♡' ? '♥' : text}
          </span>
        )}
      </button>
      <span className="pup-stage-announcement" role="status">{caption}</span>
    </>
  );
}

function stagePoint(x: number, y: number, rect: DOMRect): Point {
  if (!rect.width || !rect.height) return FACE_PT;
  return {
    x: Math.max(12, Math.min(88, ((x - rect.left) / rect.width) * 100)),
    y: Math.max(10, Math.min(86, ((y - rect.top) / rect.height) * 100)),
  };
}

const PARTICLE_COLORS: Record<Effect, string[]> = {
  heart: ['#ff9c94', '#f26f82', '#ffd0ad'],
  twinkle: ['#ffe58f', '#fff7d6', '#ffc973'],
  crumb: ['#d99658', '#ad6a3e', '#ffd094'],
  confetti: ['#ffe58f', '#ff969c', '#7fd4c4', '#ffb870'],
};

function Particles({ effect, point, count }: Omit<Burst, 'key'>) {
  const wide = effect === 'confetti';
  return (
    <g transform={`translate(${point.x} ${point.y})`}>
      {Array.from({ length: count }, (_, i) => {
        const denom = Math.max(1, count - 1);
        const angle = (-162 + (i * 144) / denom) * (Math.PI / 180);
        const distance = (wide ? 24 : effect === 'crumb' ? 11 : 16) + ((i * 7) % (wide ? 14 : 8));
        const dx = Math.cos(angle) * distance;
        const dy = Math.sin(angle) * distance;
        const spin = (i % 2 ? 1 : -1) * (effect === 'confetti' ? 160 : 22 + i * 5);
        const size = 0.34 + ((i * 5) % 9) * 0.032;
        const colors = PARTICLE_COLORS[effect];
        return (
          <g
            key={i}
            className="pup-stage-particle"
            data-effect={effect}
            fill={colors[i % colors.length]}
            style={{
              '--dx': `${dx}px`,
              '--dy': `${dy}px`,
              '--fall': `${dy + (wide ? 20 : 12)}px`,
              '--spin': `${spin}deg`,
              '--particle-size': size,
              '--delay': `${(i * 28) % 110}ms`,
            } as CSSProperties}
          >
            {effect === 'heart' && <path d="M0 5C-3 2-8-1-7-5C-6-9-2-9 0-5C2-9 6-9 7-5C8-1 3 2 0 5Z" />}
            {effect === 'twinkle' && <path d="M0-9Q1-1 8 0Q1 1 0 9Q-1 1-8 0Q-1-1 0-9Z" />}
            {effect === 'crumb' && <path d="m-4-1 3-3 4 2 1 4-5 2-3-2z" />}
            {effect === 'confetti' && (i % 3 === 0
              ? <circle r="3.2" />
              : <path d="M-3-5h6v10h-6z" transform={`rotate(${i * 41})`} />)}
          </g>
        );
      })}
    </g>
  );
}
