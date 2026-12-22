import type { GameApi } from '../store';
import type { ModeChoice } from './ModePicker';

/** Apply a mode choice. Adopts on first visit, or updates breed/name cleanly when already adopted. */
export function applyModeChoice(game: GameApi, choice: ModeChoice): void {
  if (choice.mode === 'classic') {
    game.actions.setMode('classic');
    return;
  }
  if (!game.state.puppy) {
    game.actions.adopt(choice.breed, choice.name);
  } else {
    game.actions.updatePuppy(choice.breed, choice.name);
  }
  game.actions.setMode('game');
}

/** What the picker should show as already chosen. */
export function currentChoice(game: GameApi): ModeChoice {
  const p = game.state.puppy;
  if (!p) return { mode: 'classic' };
  const companion = { breed: p.breed, name: p.name };
  return game.state.mode === 'game' ? { mode: 'game', game: 'puppy', ...companion } : { mode: 'classic', companion };
}
