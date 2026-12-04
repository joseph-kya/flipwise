import type { GameApi } from '../store';
import type { ModeChoice } from './ModePicker';

/** Apply a mode choice. An existing puppy is kept (switching back to Game mode never re-adopts). */
export function applyModeChoice(game: GameApi, choice: ModeChoice): void {
  if (choice.mode === 'classic') {
    game.actions.setMode('classic');
    return;
  }
  if (!game.state.puppy) game.actions.adopt(choice.breed, choice.name);
  game.actions.setMode('game');
}

/** What the picker should show as already chosen. */
export function currentChoice(game: GameApi): ModeChoice {
  const p = game.state.puppy;
  return game.state.mode === 'game' && p ? { mode: 'game', game: 'puppy', breed: p.breed, name: p.name } : { mode: 'classic' };
}
