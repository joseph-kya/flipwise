import {
  useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type JSX, type MouseEvent, type PointerEvent,
} from 'react';
import { itemById, PUPPY_BREEDS, type CosmeticSlot, type PuppyMood } from '../catalog';
import { playPuppySound, type PuppySound } from '../sound';
import { ItemArt } from './ItemArt';
import { Puppy, type PuppyProps } from './Puppy';

export interface PuppyStageProps extends Omit<PuppyProps, 'action'> {
  /** Bump `key` each time an item is given; itemId from SHOP_ITEMS (food, 'bath', or a cosmetic being put on). */
  gift?: { itemId: string; key: number } | null;
  /** Optional: called after a tap reaction starts (e.g. for analytics/haptics). */
  onPet?: () => void;
}

type Action = NonNullable<PuppyProps['action']>;
type Point = { x: number; y: number };
type Effect = 'heart' | 'twinkle' | 'crumb' | 'bubble' | 'drop' | 'confetti' | 'puff';
type Burst = { key: number; effect: Effect; point: Point; count: number };
type Reaction = { action: Action; text: string; sound: PuppySound; effect: Effect; duration: number };

const face = { x: 89, y: 120 };
const mouth = { x: 81, y: 145 };
const back = { x: 188, y: 130 };
const wardrobePoints: Record<CosmeticSlot, Point> = {
  head: { x: 106, y: 57 }, face: { x: 89, y: 114 }, neck: { x: 117, y: 162 },
};
const tapReactions = {
  wiggle: { action: 'wiggle', text: '♡', sound: 'yip', effect: 'heart', duration: 720 },
  jump: { action: 'jump', text: 'Boing!', sound: 'happy-bark', effect: 'twinkle', duration: 720 },
  tilt: { action: 'tilt', text: '!', sound: 'yip', effect: 'twinkle', duration: 870 },
  lick: { action: 'lick', text: 'Mlem!', sound: 'giggle', effect: 'heart', duration: 810 },
  sneeze: { action: 'sneeze', text: 'Achoo!', sound: 'yip', effect: 'puff', duration: 780 },
  belly: { action: 'belly', text: 'Belly rub?', sound: 'giggle', effect: 'heart', duration: 1260 },
  spin: { action: 'spin', text: 'Zoom!', sound: 'happy-bark', effect: 'twinkle', duration: 900 },
  hopeful: { action: 'hopeful', text: '♡', sound: 'whimper', effect: 'heart', duration: 1050 },
  nuzzle: { action: 'nuzzle', text: 'Mm?', sound: 'gulp', effect: 'heart', duration: 1000 },
} satisfies Record<string, Reaction>;
type TapReaction = keyof typeof tapReactions;

type TapHistory = {
  started: number; lastTap: number; streak: number; singles: number;
  last?: TapReaction; remaining: TapReaction[];
};

function nextTap(history: TapHistory, mood: PuppyMood, now: number): TapReaction {
  const close = now - history.lastTap < 425 && now - history.started < 1200;
  history.streak = close ? history.streak + 1 : 1;
  if (!close) history.started = now;
  history.lastTap = now;
  if (mood === 'hungry' || mood === 'thin' || mood === 'starving') {
    return history.last === 'hopeful' ? 'nuzzle' : 'hopeful';
  }
  if (history.streak >= 3) return history.last === 'spin' ? 'jump' : 'spin';
  if (history.streak === 2) return 'belly';

  history.singles++;
  if (history.singles % 7 === 0) return 'sneeze';
  if (!history.remaining.length) history.remaining = ['wiggle', 'jump', 'tilt', 'lick'];
  const available = history.remaining.filter((reaction) => reaction !== history.last);
  const candidates = available.length ? available : (['wiggle', 'jump', 'tilt', 'lick'] as const).filter((entry) => entry !== history.last);
  const reaction = history.singles === 1 ? 'wiggle' : candidates[Math.floor(Math.random() * candidates.length)];
  history.remaining = history.remaining.filter((entry) => entry !== reaction);
  return reaction;
}

function motionMode() {
  const motion = document.documentElement.dataset.motion;
  if (motion === 'off') return 'off';
  return motion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
}

type GiftBeat = {
  at: number;
  action?: Action;
  text?: string;
  sound?: PuppySound;
  burst?: [Effect, Point, number];
};
type GiftPlan = {
  target: Point;
  text: string;
  sound: PuppySound;
  action: Action;
  end: number;
  beats: GiftBeat[];
  slot?: CosmeticSlot;
};

function planGift(itemId: string): GiftPlan | undefined {
  const item = itemById(itemId);
  if (!item) return;
  if (itemId === 'bath') {
    return { target: back, text: 'Squeaky clean!', sound: 'splash', action: 'happy', end: 1960, beats: [
      { at: 400, action: 'bathe', sound: 'splash', burst: ['bubble', back, 10] },
      { at: 475, burst: ['drop', back, 7] },
      { at: 855, action: 'shake', burst: ['drop', { x: 152, y: 112 }, 10] },
      { at: 960, burst: ['bubble', face, 4] },
      { at: 1300, action: 'proud', text: 'Squeaky clean!', sound: 'sparkle', burst: ['twinkle', { x: 150, y: 114 }, 9] },
    ] };
  }
  if (item.kind === 'cosmetic') {
    const target = wardrobePoints[item.slot];
    return { target, slot: item.slot, text: 'Fancy!', sound: 'sparkle', action: 'proud', end: 1440, beats: [
      { at: 400, action: 'proud', text: 'Fancy!', sound: 'sparkle', burst: ['twinkle', target, 8] },
      { at: 615, burst: ['heart', { x: 148, y: 100 }, 3] },
    ] };
  }
  const big = itemId === 'bone' || itemId === 'steak';
  const text = big ? 'Yuuum!' : 'Yum!';
  const finish: GiftBeat = big
    ? { at: 1160, action: 'celebrate', text, sound: 'happy-bark', burst: ['confetti', { x: 146, y: 127 }, 15] }
    : { at: 1070, action: 'wiggle', text, sound: 'happy-bark', burst: ['heart', face, 6] };
  return { target: mouth, text, sound: 'happy-bark', action: 'happy', end: big ? 2150 : 1770, beats: [
    { at: 125, action: 'leap' },
    { at: 400, action: 'eating', sound: 'munch', burst: ['crumb', mouth, 6] },
    { at: 560, burst: ['crumb', mouth, 4] },
    { at: big ? 940 : 845, action: 'lick', sound: 'gulp' },
    finish,
    ...(big ? [{ at: 1320, burst: ['heart', { x: 133, y: 98 }, 6] } satisfies GiftBeat] : []),
  ] };
}

type GiftScene = {
  key: number;
  action: Action;
  incoming?: { id: string; target: Point; slot?: CosmeticSlot; previous?: string };
  text?: string;
  duration?: number;
};
type Feedback = { key: number; action: Action; text: string; caption: string; duration: number };
type Stroke = {
  id: number; rect: DOMRect; head: HTMLElement | SVGElement | null; last: Point;
  distance: number; lastEffect: number; petting: boolean;
};

export function PuppyStage({ breed, mood, gift, onPet, className, title, cosmetics, ...puppy }: PuppyStageProps): JSX.Element {
  const name = title || PUPPY_BREEDS.find(({ id }) => id === breed)!.name;
  const [feedback, setFeedback] = useState<Feedback>();
  const [scene, setScene] = useState<GiftScene>();
  const [petting, setPetting] = useState(false);
  const [bursts, setBursts] = useState<Burst[]>([]);
  const serial = useRef(0);
  const history = useRef<TapHistory>({ started: -Infinity, lastTap: -Infinity, streak: 0, singles: 0, remaining: [] });
  const stroke = useRef<Stroke | null>(null);
  const skipClick = useRef(false);
  const tapTimer = useRef<number | undefined>(undefined);
  const giftTimers = useRef<number[]>([]);
  const burstTimers = useRef(new Set<number>());
  const lastGift = useRef<number | undefined>(undefined);
  const giftPlaying = useRef(false);
  const previousCosmetics = useRef(cosmetics);

  function emit(effect: Effect, point: Point, count: number) {
    if (motionMode() !== 'full') return;
    const key = ++serial.current;
    setBursts((current) => [...current.slice(-2), { key, effect, point, count }]);
    const id = window.setTimeout(() => {
      burstTimers.current.delete(id);
      setBursts((current) => current.filter((burst) => burst.key !== key));
    }, 1210);
    burstTimers.current.add(id);
  }

  useLayoutEffect(() => {
    // Props can report the equipped item before its art arrives. Keep the current slot
    // visible during the flight and reveal the new item at the point of contact.
    const previous = previousCosmetics.current;
    previousCosmetics.current = cosmetics;
    if (!gift || lastGift.current === gift.key) return;
    lastGift.current = gift.key;
    const plan = planGift(gift.itemId);
    if (!plan) return;

    giftTimers.current.forEach((id) => window.clearTimeout(id));
    giftTimers.current = [];
    giftPlaying.current = true;
    const key = ++serial.current;
    const motion = motionMode();
    const later = (at: number, run: () => void) => {
      giftTimers.current.push(window.setTimeout(run, at));
    };
    if (motion !== 'full') {
      setScene({ key, action: motion === 'off' ? 'idle' : plan.action, text: plan.text, duration: 1100 });
      playPuppySound(plan.sound);
    } else {
      setScene({
        key, action: 'tilt',
        incoming: { id: gift.itemId, target: plan.target, slot: plan.slot, previous: plan.slot && previous?.[plan.slot] },
      });
      for (const { at, action, text, sound, burst } of plan.beats) {
        later(at, () => {
          if (action) setScene((current) => current && {
            ...current, action, text: text ?? current.text, duration: text ? plan.end - at : current.duration,
            incoming: at >= 400 ? undefined : current.incoming,
          });
          if (sound) playPuppySound(sound);
          if (burst) emit(...burst);
        });
      }
    }
    later(motion === 'full' ? plan.end : 1100, () => {
      setScene(undefined);
      giftPlaying.current = false;
    });
  }, [gift, cosmetics]);

  useEffect(() => () => {
    window.clearTimeout(tapTimer.current);
    giftTimers.current.forEach((id) => window.clearTimeout(id));
    burstTimers.current.forEach((id) => window.clearTimeout(id));
    lastGift.current = undefined;
    giftPlaying.current = false;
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
    const reaction = tapReactions[choice];
    const point = event.detail > 0
      ? stagePoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
      : face;
    window.clearTimeout(tapTimer.current);
    const key = ++serial.current;
    const off = motionMode() === 'off';
    setFeedback({
      key,
      action: off ? 'idle' : reaction.action,
      text: reaction.text === '♡' && off ? 'Aww!' : reaction.text,
      duration: reaction.duration,
      caption: choice === 'hopeful' ? `${name} looks up and wags`
        : choice === 'wiggle' ? `${name} wiggles happily`
        : reaction.text,
    });
    tapTimer.current = window.setTimeout(() => setFeedback(undefined), reaction.duration);
    emit(reaction.effect, point, reaction.effect === 'puff' ? 3 : 5);
    if (!giftPlaying.current) playPuppySound(reaction.sound);
    onPet?.();
  }

  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || event.isPrimary === false) return;
    const rect = event.currentTarget.getBoundingClientRect();
    skipClick.current = false;
    stroke.current = {
      id: event.pointerId, rect, last: { x: event.clientX, y: event.clientY },
      head: event.currentTarget.querySelector<HTMLElement | SVGElement>('.pup-head'),
      distance: 0, lastEffect: -Infinity, petting: false,
    };
  }

  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    const active = stroke.current;
    if (!active || active.id !== event.pointerId) return;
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
      if (event.pointerType === 'mouse' && !giftPlaying.current) playPuppySound('giggle');
    }
    const now = Date.now();
    const point = stagePoint(event.clientX, event.clientY, active.rect);
    if (motionMode() === 'full') {
      const lean = Math.max(-1, Math.min(1, (point.x - 101) / 88));
      active.head?.style.setProperty('--pet-lean', `${lean * 11}deg`);
    }
    if (now - active.lastEffect >= 145) {
      active.lastEffect = now;
      emit('heart', point, 3);
    }
  }

  function pointerEnd(event: PointerEvent<HTMLButtonElement>) {
    const active = stroke.current;
    if (!active || active.id !== event.pointerId) return;
    stroke.current = null;
    if (!active.petting) return;
    setPetting(false);
    if (event.type === 'pointerup' && event.pointerType !== 'mouse' && !giftPlaying.current) playPuppySound('giggle');
  }

  const motionOff = (scene || petting || feedback) && motionMode() === 'off';
  const action = motionOff ? 'idle' : scene?.action ?? (petting ? 'petting' : feedback?.action ?? 'idle');
  const incoming = scene?.incoming;
  const visibleCosmetics = incoming?.slot ? { ...cosmetics, [incoming.slot]: incoming.previous } : cosmetics;
  const text = scene ? scene.text : petting ? (motionOff ? 'Aww!' : '♡') : feedback?.text;
  const duration = scene ? scene.duration : petting ? undefined : feedback?.duration;
  const caption = scene ? scene.text : petting ? `${name} leans in` : feedback?.caption;

  return <>
    <button
      type="button" role="button" aria-label={`Pet ${name}`}
      className={['pup-stage', className].filter(Boolean).join(' ')}
      onClick={tap} onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}
      onPointerLeave={(event) => { if (!stroke.current?.petting) pointerEnd(event); }}
    >
      <Puppy {...puppy} breed={breed} mood={mood} cosmetics={visibleCosmetics} action={action}/>
      <svg className="pup-stage-effects" viewBox="0 0 320 218" aria-hidden="true">
        {bursts.map(({ key, ...burst }) => <Particles key={key} {...burst}/>)}
      </svg>
      {scene && incoming && <span key={scene.key} className="pup-stage-gift" aria-hidden="true" style={{
        left: `${incoming.target.x / 3.2}%`, top: `${incoming.target.y / 2.18}%`,
      }}>
        <ItemArt id={incoming.id}/>
      </span>}
      {text && <span key={scene?.key ?? (petting ? 'pet' : feedback?.key)} className="pup-stage-bubble" aria-hidden="true"
        data-symbol={text === '!' || text === '♡' ? '' : undefined}
        style={duration ? { '--pup-bubble-exit': 'pup-bubble-out', '--pup-bubble-hold': `${duration - 150}ms` } as CSSProperties : undefined}
      >{text === '♡' ? '♥' : text}</span>}
    </button>
    <span className="pup-stage-announcement" role="status">{caption}</span>
  </>;
}

function stagePoint(x: number, y: number, rect: DOMRect): Point {
  if (!rect.width || !rect.height) return face;
  return {
    x: Math.max(12, Math.min(308, (x - rect.left) / rect.width * 320)),
    y: Math.max(10, Math.min(200, (y - rect.top) / rect.height * 218)),
  };
}

const particleColors: Record<Effect, string[]> = {
  heart: ['#ffaca4', '#f37f8d', '#ffd1b3'],
  twinkle: ['#ffe69c', '#fff7da', '#ffd184'],
  crumb: ['#d59155', '#ac6a43', '#ffcc8d'],
  bubble: ['#e7fffb', '#bfedec', '#f5ffff'],
  drop: ['#aee7e8', '#dcf9f4', '#82ced4'],
  confetti: ['#ffe58f', '#ff9fa4', '#8adccc', '#d2bff8'],
  puff: ['#fff8df', '#ffdea8', '#fff2ce'],
};

function Particles({ effect, point, count }: Omit<Burst, 'key'>) {
  const wide = effect === 'confetti' || effect === 'drop' || effect === 'bubble';
  return <g transform={`translate(${point.x} ${point.y})`}>
    {Array.from({ length: count }, (_, i) => {
      const angle = (-163 + i * 145 / (count - 1)) * Math.PI / 180;
      const distance = (wide ? 69 : effect === 'crumb' ? 26 : 40) + (i * 13) % (wide ? 47 : 21);
      const dx = Math.cos(angle) * distance;
      const dy = Math.sin(angle) * distance;
      const spin = (i % 2 ? 1 : -1) * (effect === 'confetti' ? 180 : 25 + i * 4);
      const size = .64 + (i * 6 % 11) * .065;
      const colors = particleColors[effect];
      return <g key={i} className="pup-stage-particle" data-effect={effect} fill={colors[i % colors.length]} style={{
        '--dx': `${dx}px`, '--dy': `${dy}px`, '--fall': `${dy + (wide ? 61 : 34)}px`,
        '--spin': `${spin}deg`, '--particle-size': size, '--delay': `${(i * 29) % 118}ms`,
      } as CSSProperties}>
        {effect === 'heart' && <path d="M0 5C-3 2-8-1-7-5C-6-9-2-9 0-5C2-9 6-9 7-5C8-1 3 2 0 5Z" stroke="#984b621f"/>}
        {effect === 'twinkle' && <path d="M0-9Q1-1 8 0Q1 1 0 9Q-1 1-8 0Q-1-1 0-9Z" stroke="#fff4d5" strokeWidth=".55"/>}
        {effect === 'crumb' && <path d="m-4-1 3-3 4 2 1 4-5 2-3-2z"/>}
        {effect === 'bubble' && <>
          <circle r={7 + i % 4 * 2} fillOpacity=".53" stroke="#f4fffe" strokeWidth="1.25"/>
          <path d="M-5-3q1-3 5-3" stroke="#fff" strokeWidth="1.5" fill="none" strokeLinecap="round"/>
        </>}
        {effect === 'drop' && <path d="M0-8Q8 1 4 5Q0 9-4 5Q-8 1 0-8Z" stroke="#f2ffff" strokeWidth=".8"/>}
        {effect === 'confetti' && (i % 4 === 1
          ? <circle r="3.1"/>
          : <path d="M-3.1-5h6.2v10h-6.2z" transform={`rotate(${i * 43})`} />)}
        {effect === 'puff' && <path d="M-9 2Q-10-3-5-4Q-4-9 1-6Q6-8 7-3Q11-1 8 3Q4 6-1 4Q-6 7-9 2Z" fillOpacity=".86"/>}
      </g>;
    })}
  </g>;
}
