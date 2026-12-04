import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCardText } from '../anki/cardText';
import { splitSections } from '../sources/source';
import { splitAiExport } from './aiExport';
import { AI_IMPORT_PROMPT } from './prompt';

describe('AI import master prompt', () => {
  it('matches docs/ai-import-prompt.md byte-for-byte', () => {
    const doc = readFileSync(resolve('docs/ai-import-prompt.md'), 'utf8');
    expect(AI_IMPORT_PROMPT).toBe(doc);
    expect(AI_IMPORT_PROMPT).toContain('FLIPWISE CARDS v1');
    expect(AI_IMPORT_PROMPT).toContain('END FLIPWISE CARDS');
    expect(AI_IMPORT_PROMPT).toContain('FLIPWISE NOTES v1');
    expect(AI_IMPORT_PROMPT).toContain('END FLIPWISE NOTES');
  });

  it("has an example file that Flipwise imports as cards plus slide notes", () => {
    const example = AI_IMPORT_PROMPT.split('```markdown\n')[1].split('\n```')[0];
    const out = splitAiExport(example);
    expect(parseCardText(out.cards).cardCount).toBe(2);
    expect(splitSections(out.notes!).map((s) => s.number)).toEqual([3, 6]);
  });
});
