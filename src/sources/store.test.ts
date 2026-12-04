import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadSources, resetSourceCache, saveSource } from './store';

let n = 0;
beforeEach(() => resetSourceCache(`flipwise-sources-test-${++n}`));

describe('source store', () => {
  it('saves, survives a reload, skips an identical re-import and replaces a changed one', async () => {
    const first = await saveSource('anki-econ', 'L05 Elasticity', '## Slide 1: A\r\none\n');
    expect(first.status).toBe('added');

    resetSourceCache();
    const reloaded = await loadSources();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toMatchObject({ subjectId: 'anki-econ', title: 'L05 Elasticity', markdown: '## Slide 1: A\none' });

    // Same content (CRLF and title spacing aside): no write, no duplicate.
    const same = await saveSource('anki-econ', ' L05  Elasticity ', '## Slide 1: A\none');
    expect(same.status).toBe('unchanged');
    expect(same.source.updatedAt).toBe(first.source.updatedAt);

    const changed = await saveSource('anki-econ', 'L05 Elasticity', '## Slide 1: A\none, corrected');
    expect(changed.status).toBe('replaced');
    expect(changed.source.id).toBe(first.source.id);

    resetSourceCache();
    const after = await loadSources();
    expect(after).toHaveLength(1);
    expect(after[0].markdown).toBe('## Slide 1: A\none, corrected');
  });

  it('keeps the same title in different subjects apart', async () => {
    await saveSource('a', 'Week 1', 'x');
    await saveSource('b', 'Week 1', 'x');
    expect(await loadSources()).toHaveLength(2);
  });
});
