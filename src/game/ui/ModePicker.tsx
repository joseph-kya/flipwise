import { useState } from 'react';
import { CheckIcon, LayersIcon } from '../../ui';
import { Puppy } from '../art';
import { PuppyEditor, type Companion } from './PuppyEditor';
import './game-ui.css';

export type ModeChoice =
  | { mode: 'classic'; companion?: Companion }
  | ({ mode: 'game'; game: 'puppy' } & Companion);

export function ModePicker({ initial, onDone, heading = true }: {
  initial?: ModeChoice;
  onDone: (choice: ModeChoice) => void;
  heading?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const active = initial?.mode === 'game';
  const puppy = active ? initial : initial?.companion;

  if (editing) {
    return (
      <>
        {heading && (
          <header className="ob-head on-stage">
            <h1 className="ob-title">{puppy ? 'Your puppy' : 'Meet your puppy'}</h1>
            <p className="ob-lead">Choose a coat and a name. You can change both anytime.</p>
          </header>
        )}
        <div className="ob-card gm-adopt">
          <PuppyEditor initial={puppy} onSave={choice => onDone({ mode: 'game', game: 'puppy', ...choice })} />
          <button type="button" className="btn btn-plain btn-full" onClick={() => setEditing(false)}>Back to modes</button>
        </div>
      </>
    );
  }

  return (
    <>
      {heading && (
        <header className="ob-head on-stage">
          <h1 className="ob-title">How do you want to study?</h1>
          <p className="ob-lead">Both modes use the same cards and schedule. Switch anytime in Settings.</p>
        </header>
      )}
      <div className="gm-modes">
        <button type="button" className="gm-mode ob-card" aria-pressed={!active} onClick={() => onDone({ mode: 'classic' })}>
          <span className="gm-mode-icon"><LayersIcon size={28} /></span>
          <span><strong>Focus</strong>Just your cards and daily progress.</span>
          {!active && <CheckIcon size={20} />}
        </button>
        <button type="button" className="gm-mode ob-card" aria-pressed={active} onClick={() => {
          if (!active && puppy) onDone({ mode: 'game', game: 'puppy', breed: puppy.breed, name: puppy.name });
          else setEditing(true);
        }}>
          <span className="gm-mode-icon"><Puppy breed={puppy?.breed ?? 'golden'} /></span>
          <span>
            <strong>Game mode</strong>
            {active ? `Edit ${initial.name}’s name or coat.` : puppy ? `Study with ${puppy.name} again.` :
              'Study with a puppy and earn paws for accessories.'}
          </span>
          {active && <CheckIcon size={20} />}
        </button>
      </div>
    </>
  );
}
