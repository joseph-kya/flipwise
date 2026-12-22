import { useState } from 'react';
import { Puppy, type PuppyProps } from '../art';
import { PUPPY_BREEDS, type PuppyBreed } from '../catalog';

export type Companion = { breed: PuppyBreed; name: string };

export function PuppyEditor({ initial, cosmetics, onSave }: {
  initial?: Companion;
  cosmetics?: PuppyProps['cosmetics'];
  onSave: (companion: Companion) => void;
}) {
  const [breed, setBreed] = useState(initial?.breed ?? 'golden');
  const [name, setName] = useState(initial?.name ?? '');
  const current = PUPPY_BREEDS.find(b => b.id === breed)!;
  const nextName = name.trim() || current.name;

  return (
    <form className="gm-editor" onSubmit={event => {
      event.preventDefault();
      onSave({ breed, name: nextName });
    }}>
      <div className="gm-preview"><Puppy breed={breed} cosmetics={cosmetics} /></div>
      <div className="gm-options" role="group" aria-label="Puppy coat">
        {PUPPY_BREEDS.map(b => (
          <button
            key={b.id}
            type="button"
            aria-pressed={breed === b.id}
            className="gm-option"
            onClick={() => {
              if (name.trim() === current.name) setName('');
              setBreed(b.id);
            }}
          >
            <Puppy breed={b.id} size={64} />
            {b.name}
          </button>
        ))}
      </div>
      <label className="gm-name">
        Name
        <input
          className="settings-input"
          value={name}
          maxLength={40}
          placeholder={current.name}
          onChange={event => setName(event.target.value)}
        />
      </label>
      <button type="submit" className="btn btn-primary btn-full gm-cta">
        {initial ? 'Save changes' : 'Adopt puppy'}
      </button>
    </form>
  );
}
