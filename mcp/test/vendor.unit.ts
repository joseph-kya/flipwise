/** The MCP copies of app code must stay identical to the app (no drift). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as appCardText from '../../src/anki/cardText';
import { courseCap as appCourseCap } from '../../src/anki/types';
import { splitAiExport as appSplit } from '../../src/ai-import/aiExport';
import { decompose as appDecompose, hashValue as appHash, materialize as appMaterialize } from '../../src/sync/merge';
import { DEFAULT_SETTINGS as APP_DEFAULTS, sanitizeSettings as appSanitize } from '../../src/settings';
import { markdownTitle as appTitle } from '../../src/sources/source';
import { hashValue } from '../src/core/decoder.js';
import { courseCap, decompose, DEFAULT_SETTINGS, materialize, sanitizeSettings } from '../src/core/syncContract.js';
import * as cardText from '../src/core/vendor/cardText.js';
import { splitAiExport } from '../src/core/vendor/aiExport.js';
import { markdownTitle } from '../src/core/vendor/sourceTitle.js';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const bodyAfter = (src: string, marker: RegExp) => {
  const lines = src.split('\n');
  return lines.slice(lines.findIndex((l) => marker.test(l)) + 1).join('\n');
};

const SAMPLE = `FLIPWISE CARDS v1
# Deck: Semester 2::Analysis 1::Lecture 3 — Series
Q: When does \\(\\sum r^n\\) converge?
A: Exactly when \\(|r| < 1\\).
Tags: series geometric
Source: Slide 4

Q: What is **absolute** convergence?
A: - \\(\\sum |a_n|\\) converges
- implies convergence
ID: abs-conv
END FLIPWISE CARDS

FLIPWISE NOTES v1
# Series
## Slide 1
Text
END FLIPWISE NOTES`;

describe('vendored app code', () => {
  it('cardText.ts body is byte-identical to src/anki/cardText.ts', () => {
    expect(bodyAfter(read('../src/core/vendor/cardText.ts'), /^\/\/ --- VENDORED BODY ---/))
      .toBe(bodyAfter(read('../../src/anki/cardText.ts'), /^import \{ courseCap/));
  });
  it('aiExport.ts body is byte-identical to src/ai-import/aiExport.ts', () => {
    expect(bodyAfter(read('../src/core/vendor/aiExport.ts'), /^\/\/ --- VENDORED BODY ---/))
      .toBe(bodyAfter(read('../../src/ai-import/aiExport.ts'), /^import \{ markdownTitle/));
  });
  it('parser output equals the app parser on a real export', () => {
    const opts = { packageName: 'x', existingSubjects: [{ id: 's', name: 'analysis 1' }], applySubjectMerges: true };
    expect(splitAiExport(SAMPLE)).toEqual(appSplit(SAMPLE));
    expect(cardText.parseCardText(splitAiExport(SAMPLE).cards, opts)).toEqual(appCardText.parseCardText(appSplit(SAMPLE).cards, opts));
    expect(cardText.sha256Hex('flipwise')).toBe(appCardText.sha256Hex('flipwise'));
    for (const t of ['# T\n## a', '# T', 'x', '## a\n# b']) expect(markdownTitle(t)).toBe(appTitle(t));
  });
  it('courseCap, settings sanitizer and defaults match the app', () => {
    for (const n of ['Analysis 1', 'robotics', 'Physics 1 ', 'Other']) expect(courseCap(n)).toBe(appCourseCap(n));
    expect(DEFAULT_SETTINGS).toEqual(APP_DEFAULTS);
    for (const raw of [null, {}, { retention: 0.85, newPerDay: 12.4, reviewsPerDay: 0, accent: 'pink', gradientPalette: 'moss', pace: 'exam' }, { retention: 2, theme: 'x', reviewsPerDay: 7000 }])
      expect(sanitizeSettings(raw)).toEqual(appSanitize(raw));
  });
  it('decompose/materialize/hash match src/sync/merge.ts', () => {
    const parsed = appCardText.parseCardText(appSplit(SAMPLE).cards).data!;
    const lib = { ...parsed, subjects: [...parsed.subjects, { id: 'x', name: 'X', total: 0, lectures: [{ id: 'l', title: 'L', cards: [{ id: 'c1', front: 'f', back: 'b' }], study: { newPerDay: 3 } }], study: { newPerDay: 5, preset: 'custom' as const } }] };
    const mine = [...decompose(lib as never)], app = [...appDecompose(lib as never)];
    expect(mine).toEqual(app);
    const shuffled = [...app.map(([, r]) => r)].reverse();
    expect(decompose(materialize(shuffled as never))).toEqual(appDecompose(appMaterialize(shuffled as never, null)));
    for (const v of [lib, 'x', [1, { b: 2, a: undefined }], null]) expect(hashValue(v)).toBe(appHash(v));
  });
});
