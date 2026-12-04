import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCardText } from '../anki/cardText';
import { splitSections } from '../sources/source';
import { splitAiExport } from './aiExport';

const sample = readFileSync(resolve('docs/ai-import-sample-with-notes.md'), 'utf8');
const cardsOnly = readFileSync(resolve('docs/ai-import-sample.txt'), 'utf8');
const cardsOf = (text: string) => parseCardText(splitAiExport(text).cards);

describe('splitAiExport', () => {
  it('splits the two-part sample into cards and slide notes', () => {
    const out = splitAiExport(sample);
    expect(cardsOf(sample).cardCount).toBe(2);
    expect(cardsOf(sample).errors).toEqual([]);
    expect(out.notesTitle).toBe('L05 Elasticity');
    expect(out.notes).not.toMatch(/FLIPWISE/);
    const sections = splitSections(out.notes!);
    expect(sections.map((s) => [s.anchor, s.number, s.heading])).toEqual([
      ['slide-1', 1, 'Slide 1: Elasticity'],
      ['slide-3', 3, 'Slide 3: Price elasticity of demand'],
      ['slide-6', 6, 'Slide 6: Elastic and inelastic demand'],
    ]);
    expect(sections[1].body).toContain('$$\\varepsilon = \\frac{\\%\\Delta Q_d}{\\%\\Delta P}$$');
  });

  it('leaves a cards-only file exactly as before', () => {
    const out = splitAiExport(cardsOnly);
    expect(out).toEqual({ cards: cardsOnly, notes: null, notesTitle: null });
    expect(cardsOf(cardsOnly).cardCount).toBe(parseCardText(cardsOnly).cardCount);
  });

  it('tolerates code fences around the whole file and around each part', () => {
    const whole = '```markdown\n' + sample + '\n```\n';
    const each = sample
      .replace('FLIPWISE CARDS v1', '```text\nFLIPWISE CARDS v1')
      .replace('END FLIPWISE CARDS', 'END FLIPWISE CARDS\n```')
      .replace('FLIPWISE NOTES v1', '```markdown\nFLIPWISE NOTES v1')
      .replace('END FLIPWISE NOTES', 'END FLIPWISE NOTES\n```');
    for (const text of [whole, 'Here is your file:\n\n' + each]) {
      const out = splitAiExport(text);
      expect(cardsOf(text).cardCount).toBe(2);
      expect(out.notes).not.toMatch(/```/);
      expect(splitSections(out.notes!)).toHaveLength(3);
    }
  });

  it('normalizes CRLF line endings', () => {
    const crlf = sample.replace(/\n/g, '\r\n');
    const out = splitAiExport(crlf);
    expect(cardsOf(crlf).cardCount).toBe(2);
    expect(out.notes).not.toContain('\r');
    expect(out.notes).toBe(splitAiExport(sample).notes);
  });

  it('finds the notes when the marker lines are missing or decorated', () => {
    const missing = sample.replace('FLIPWISE NOTES v1\n', '').replace('END FLIPWISE NOTES\n', '');
    expect(splitAiExport(missing).notesTitle).toBe('L05 Elasticity');
    expect(splitSections(splitAiExport(missing).notes!)).toHaveLength(3);
    expect(cardsOf(missing).cardCount).toBe(2);
    const decorated = sample.replace('FLIPWISE NOTES v1', '=== **FLIPWISE NOTES v1** ===').replace('END FLIPWISE NOTES', '--- END FLIPWISE NOTES ---');
    expect(splitAiExport(decorated).notes).toBe(splitAiExport(sample).notes);
  });

  it('ignores chatter without headings after the card block', () => {
    const chatter = cardsOnly + '\n\n6 cards, slides 3–12. Skipped the title slide.\n';
    expect(splitAiExport(chatter).notes).toBeNull();
  });

  it('joins several pasted parts into one source without the part label', () => {
    const part = (n: number, slide: number) =>
      `FLIPWISE CARDS v1\n# Deck: G::C::L05 Elasticity\nQ: q${n}?\nA: a${n}\nEND FLIPWISE CARDS\n\nFLIPWISE NOTES v1\n# L05 Elasticity (Part ${n} of 2)\n\n## Slide ${slide}: S${slide}\ntext ${slide}\nEND FLIPWISE NOTES\n`;
    const text = part(1, 1) + '\n' + part(2, 2);
    const out = splitAiExport(text);
    expect(cardsOf(text).cardCount).toBe(2);
    expect(out.notesTitle).toBe('L05 Elasticity');
    expect(splitSections(out.notes!).map((s) => s.heading)).toEqual(['Slide 1: S1', 'Slide 2: S2']);
  });
});
