/**
 * "How do you want to study?" Focus (classic) or Game mode. Game mode plays a burst, then the
 * game picker (Puppy; more later), then choose + name your puppy. Used in onboarding and in
 * Settings › Game mode.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Puppy } from '../art';
import { PUPPY_BREEDS, type PuppyBreed } from '../catalog';
import { Button, CheckIcon } from '../../ui';
import './game-ui.css';

const sv = (v: Record<string, string | number>) => v as CSSProperties;

export type ModeChoice =
  | { mode: 'classic' }
  | { mode: 'game'; game: 'puppy'; breed: PuppyBreed; name: string };

type View = 'mode' | 'burst' | 'games' | 'puppy';

const GAMES = [
  { id: 'puppy', title: 'Puppy', sub: 'Raise a puppy. Study to feed it.', ready: true },
  { id: 'garden', title: 'Garden', sub: 'Grow plants with every review', ready: false },
  { id: 'aquarium', title: 'Aquarium', sub: 'Fill a tank, one fish a day', ready: false },
] as const;

function motionOff() {
  const m = document.documentElement.dataset.motion;
  return m === 'off' || m === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ModePicker({
  initial,
  onDone,
  heading = true,
}: {
  initial?: ModeChoice;
  onDone: (choice: ModeChoice) => void;
  heading?: boolean;
}) {
  const [view, setView] = useState<View>('mode');
  const [breed, setBreed] = useState<PuppyBreed>(initial?.mode === 'game' ? initial.breed : 'golden');
  const [name, setName] = useState(initial?.mode === 'game' ? initial.name : '');
  const nameRef = useRef<HTMLInputElement>(null);
  const defaultName = PUPPY_BREEDS.find((b) => b.id === breed)!.name;

  useEffect(() => {
    if (view !== 'burst') return;
    const id = window.setTimeout(() => setView('games'), motionOff() ? 0 : 1100);
    return () => window.clearTimeout(id);
  }, [view]);

  if (view === 'burst') {
    return (
      <div className="gm-burst" role="status" aria-label="Game mode on">
        <span className="gm-burst-ring" />
        <span className="gm-burst-ring gm-burst-ring-2" />
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="gm-spark" style={sv({ '--a': `${i * 30}deg`, '--d': `${(i % 3) * 40}ms` })} />
        ))}
        <span className="gm-burst-core">
          <PawGlyph size={44} />
        </span>
        <span className="gm-burst-title">Game mode</span>
      </div>
    );
  }

  if (view === 'games') {
    return (
      <>
        {heading && (
          <header className="ob-head on-stage">
            <h1 className="ob-title">Pick your game</h1>
            <p className="ob-lead">Every card you study earns paws. Spend them in the shop.</p>
          </header>
        )}
        <div className="gm-games">
          {GAMES.map((g, i) => (
            <button
              key={g.id}
              type="button"
              className={`gm-game ob-card${g.ready ? '' : ' is-locked'}`}
              style={sv({ '--i': i })}
              disabled={!g.ready}
              onClick={() => setView('puppy')}
            >
              <span className="gm-game-art" aria-hidden="true">
                {g.id === 'puppy' ? <Puppy breed="golden" mood="happy" action="happy" size={92} /> : <span className="gm-soon-glyph">{g.id === 'garden' ? '🌱' : '🐠'}</span>}
              </span>
              <span className="gm-game-copy">
                <span className="gm-game-title">{g.title}</span>
                <span className="gm-game-sub">{g.ready ? g.sub : 'Coming soon'}</span>
              </span>
            </button>
          ))}
        </div>
      </>
    );
  }

  if (view === 'puppy') {
    return (
      <>
        {heading && (
          <header className="ob-head on-stage">
            <h1 className="ob-title">Choose your puppy</h1>
            <p className="ob-lead">Feed it with the paws you earn by studying. It gets hungry if you skip days.</p>
          </header>
        )}
        <div className="ob-card gm-adopt">
          <div className="gm-adopt-stage" aria-hidden="true">
            <Puppy key={breed} breed={breed} mood="happy" action="happy" size={200} />
          </div>
          <div className="gm-breeds" role="radiogroup" aria-label="Puppy">
            {PUPPY_BREEDS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={b.id === breed}
                className={`gm-breed${b.id === breed ? ' is-selected' : ''}`}
                onClick={() => setBreed(b.id)}
              >
                <Puppy breed={b.id} mood="content" size={64} />
                <span className="gm-breed-name">{b.name}</span>
              </button>
            ))}
          </div>
          <p className="ob-note gm-breed-blurb">{PUPPY_BREEDS.find((b) => b.id === breed)!.blurb}</p>
          <label className="gm-name">
            <span>Name</span>
            <input
              ref={nameRef}
              className="settings-input"
              value={name}
              maxLength={20}
              placeholder={defaultName}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            size="full"
            className="gm-cta"
            onClick={() => onDone({ mode: 'game', game: 'puppy', breed, name: name.trim() || defaultName })}
          >
            Adopt {name.trim() || defaultName}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      {heading && (
        <header className="ob-head on-stage">
          <h1 className="ob-title">How do you want to study?</h1>
          <p className="ob-lead">Same cards and scheduling either way. You can switch any time in Settings.</p>
        </header>
      )}
      <div className="gm-modes">
        <button
          type="button"
          className={`gm-mode ob-card${initial?.mode === 'classic' ? ' is-current' : ''}`}
          style={sv({ '--i': 0 })}
          onClick={() => onDone({ mode: 'classic' })}
        >
          <span className="gm-mode-icon gm-mode-focus" aria-hidden="true" />
          <span className="gm-mode-copy">
            <span className="gm-mode-title">Focus</span>
            <span className="gm-mode-sub">Calm and minimal. Just you and your cards.</span>
          </span>
          {initial?.mode === 'classic' && <CheckIcon size={20} className="gm-mode-check" />}
        </button>
        <button
          type="button"
          className={`gm-mode gm-mode-game ob-card${initial?.mode === 'game' ? ' is-current' : ''}`}
          style={sv({ '--i': 1 })}
          onClick={() => setView('burst')}
        >
          <span className="gm-mode-icon gm-mode-paw" aria-hidden="true">
            <PawGlyph size={26} />
          </span>
          <span className="gm-mode-copy">
            <span className="gm-mode-title">Game mode</span>
            <span className="gm-mode-sub">Earn paws by studying, raise a puppy, unlock goodies.</span>
          </span>
          {initial?.mode === 'game' && <CheckIcon size={20} className="gm-mode-check" />}
        </button>
      </div>
    </>
  );
}

export function PawGlyph({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <ellipse cx="6.2" cy="9.4" rx="2.1" ry="2.6" transform="rotate(-18 6.2 9.4)" />
      <ellipse cx="10" cy="5.8" rx="2.1" ry="2.7" />
      <ellipse cx="14.6" cy="5.9" rx="2.1" ry="2.7" />
      <ellipse cx="18.3" cy="9.6" rx="2.1" ry="2.6" transform="rotate(18 18.3 9.6)" />
      <path d="M12.3 11.2c-3.4 0-6.4 3.6-6.4 6.3 0 1.9 1.4 2.9 3.1 2.9 1.4 0 2.1-.7 3.3-.7s1.9.7 3.3.7c1.7 0 3.1-1 3.1-2.9 0-2.7-3-6.3-6.4-6.3z" />
    </svg>
  );
}
