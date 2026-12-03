import { useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { GRADIENT_PALETTES, type AppearanceSettings, type GradientPalette } from '../settings';
import { CheckIcon } from '../ui';

/** A palette, or "plain": gradients off (the same switch as Settings › Appearance › Gradients). */
export type LookChoice = GradientPalette | 'off';

export type LookSettings = Pick<AppearanceSettings, 'gradientSurfaces' | 'gradientPalette'>;

export const LOOK_CHOICES: ReadonlyArray<{ id: LookChoice; label: string; swatch: string }> = [
  ...GRADIENT_PALETTES,
  { id: 'off', label: 'Plain', swatch: '' },
];

export const currentLook = (s: LookSettings): LookChoice => (s.gradientSurfaces ? s.gradientPalette : 'off');

/**
 * The settings patch for a choice. Matches Appearance: turning gradients back on also lifts an
 * old "still" choice, and Plain only turns gradients off (the palette is kept for later).
 */
export function lookPatch(choice: LookChoice, current: LookSettings): Partial<AppearanceSettings> {
  if (choice === 'off') return { gradientSurfaces: false };
  if (!current.gradientSurfaces) return { gradientSurfaces: true, gradientMotion: 'animated', gradientPalette: choice };
  return { gradientPalette: choice };
}

/**
 * First onboarding step (and the first panel of Replay intro): pick how Flipwise looks.
 * Each tap writes the setting at once, so the full-screen stage behind the card changes live.
 */
export function LookStep({
  settings,
  onChange,
}: {
  settings: LookSettings;
  onChange: (patch: Partial<AppearanceSettings>) => void;
}) {
  const value = currentLook(settings);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const choose = (id: LookChoice) => {
    if (id !== value) onChange(lookPatch(id, settings));
  };

  // Radio group keys: arrows move and select, like any native radio set.
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + LOOK_CHOICES.length) % LOOK_CHOICES.length;
    refs.current[next]?.focus();
    choose(LOOK_CHOICES[next].id);
  };

  return (
    <>
      <header className="ob-head on-stage">
        <h1 className="ob-title">Pick a look</h1>
        <p className="ob-lead">Tap a colour to try it on. You can change it any time in Settings › Appearance.</p>
      </header>
      <div className="ob-card ob-look-card" style={{ '--i': 0 } as CSSProperties}>
        <div className="ob-look-grid" role="radiogroup" aria-label="Look">
          {LOOK_CHOICES.map((c, i) => {
            const selected = c.id === value;
            return (
              <button
                key={c.id}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                className={`ob-look-option${selected ? ' is-selected' : ''}`}
                data-look={c.id}
                onClick={() => choose(c.id)}
                onKeyDown={(e) => onKey(e, i)}
              >
                <span
                  className={`ob-look-swatch${c.id === 'off' ? ' is-plain' : ''}`}
                  style={c.swatch ? { background: c.swatch } : undefined}
                  aria-hidden="true"
                >
                  {selected && <CheckIcon size={16} className="ob-look-check" />}
                </span>
                <span className="ob-look-label">{c.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
