import { expect, it } from 'vitest';
import { clearFlipwiseKeys } from './resetDevice';

it('clears adjacent Flipwise keys without touching keys for other apps', () => {
  const entries = new Map([
    ['flipwise.onboarded.v1', '1'],
    ['flipwise.puppy.v1.guest:adopt', 'Honey'],
    ['another-app.flipwise', 'keep'],
    ['flipwise', 'old value'],
  ]);
  const storage = {
    get length() { return entries.size; },
    key: (i: number) => [...entries.keys()][i] ?? null,
    removeItem: (key: string) => { entries.delete(key); },
  };

  clearFlipwiseKeys(storage);
  clearFlipwiseKeys(storage);

  expect([...entries]).toEqual([['another-app.flipwise', 'keep']]);
});
