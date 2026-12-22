/**
 * "How do you want to study?" Focus (classic) or Game mode.
 * Instant, clutter-free transition directly into choosing & naming your 3D clay companion.
 * Used in onboarding and in Settings › Game mode.
 */
import { useRef, useState, type CSSProperties } from 'react';
import { Puppy } from '../art';
import { PUPPY_BREEDS, type PuppyBreed } from '../catalog';
import { Button, CheckIcon } from '../../ui';
import './game-ui.css';

const sv = (v: Record<string, string | number>) => v as CSSProperties;

export type ModeChoice =
  | { mode: 'classic' }
  | { mode: 'game'; game: 'puppy'; breed: PuppyBreed; name: string };

type View = 'mode' | 'puppy';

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
  const alreadyGame = initial?.mode === 'game';

  if (view === 'puppy') {
    const activeName = name.trim() || defaultName;
    return (
      <>
        {heading && (
          <header className="ob-head on-stage">
            <h1 className="ob-title">{alreadyGame ? 'Your companion' : 'Meet your companion'}</h1>
            <p className="ob-lead">Every card you review earns paws for treats and cozy style.</p>
          </header>
        )}
        <div className="ob-card gm-adopt">
          <div className="gm-adopt-stage" aria-hidden="true">
            <Puppy key={breed} breed={breed} mood="happy" action="happy" size={196} />
          </div>
          <div className="gm-breeds" role="radiogroup" aria-label="Companion coat">
            {PUPPY_BREEDS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={b.id === breed}
                className={`gm-breed${b.id === breed ? ' is-selected' : ''}`}
                onClick={() => {
                  const prevDefault = PUPPY_BREEDS.find((x) => x.id === breed)?.name;
                  setBreed(b.id);
                  if (!name.trim() || name.trim() === prevDefault) setName(b.name);
                }}
              >
                <Puppy breed={b.id} mood="happy" size={64} />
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
            onClick={() => onDone({ mode: 'game', game: 'puppy', breed, name: activeName })}
          >
            {alreadyGame ? `Save ${activeName}` : `Adopt ${activeName}`}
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
          <p className="ob-lead">Same cards and scheduling either way. Switch any time in Settings.</p>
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
          className={`gm-mode gm-mode-game ob-card${alreadyGame ? ' is-current' : ''}`}
          style={sv({ '--i': 1 })}
          onClick={() => setView('puppy')}
        >
          <span className="gm-mode-icon gm-mode-pup-thumb" aria-hidden="true">
            <Puppy breed={breed} mood="happy" size={50} />
          </span>
          <span className="gm-mode-copy">
            <span className="gm-mode-title">Game mode</span>
            <span className="gm-mode-sub">
              {alreadyGame
                ? `With ${initial.name} · tap to change coat or name`
                : 'Earn paws as you review, treat your companion, and unlock style.'}
            </span>
          </span>
          {alreadyGame && <CheckIcon size={20} className="gm-mode-check" />}
        </button>
      </div>
    </>
  );
}
