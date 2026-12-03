import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_IMPORT_PROMPT } from './prompt';

describe('AI import master prompt', () => {
  it('matches docs/ai-import-prompt.md byte-for-byte', () => {
    const doc = readFileSync(resolve('docs/ai-import-prompt.md'), 'utf8');
    expect(AI_IMPORT_PROMPT).toBe(doc);
    expect(AI_IMPORT_PROMPT).toContain('FLIPWISE CARDS v1');
    expect(AI_IMPORT_PROMPT).toContain('END FLIPWISE CARDS');
  });
});
