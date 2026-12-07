export type CardFlag = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

// Absent fields are the legacy representation of an active, unflagged card.
export interface CardStatus {
  suspended?: boolean;
  flag?: CardFlag;
  buriedUntil?: string | null;
}

export const flagNames = ['None', 'Red', 'Orange', 'Green', 'Blue', 'Pink', 'Turquoise', 'Purple'] as const;

// Packages imported before card status existed could already carry Anki's suspended queue.
export function isSuspended(card: CardStatus & { ankiSchedule?: { queue: number } }): boolean {
  return card.suspended ?? (card.ankiSchedule?.queue === -1);
}
