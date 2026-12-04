import { splitAiExport } from '../ai-import/aiExport';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cardTextToHtml,
  fixDoubleEscapedMath,
  parseCardText,
  sha256Hex,
} from './cardText';
import { allCards, mergeImport } from './types';

describe('sha256Hex', () => {
  it('matches Node crypto sha256 across ASCII, Unicode, and multi-block strings', () => {
    const samples = [
      '',
      'hello',
      JSON.stringify(['Spring 2027::Cell Biology::L03 Mitochondria', 'What is ATP?']),
      'Übung λ ε Δ — ' + 'x'.repeat(200),
    ];
    for (const s of samples) {
      expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
    }
  });
});

describe('parseCardText (Flipwise card text v1)', () => {
  it('parses docs/ai-import-sample.txt into 2 courses, 2 lectures, 6 cards with LaTeX and formatting intact', () => {
    const sample = readFileSync(resolve('docs/ai-import-sample.txt'), 'utf8');
    const res = parseCardText(sample, { packageName: 'ai-import-sample.txt' });

    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.data).not.toBeNull();

    const data = res.data!;
    expect(data.subjects.map((s) => [s.collectionLabel, s.name, s.lectures.map((l) => l.title), s.total])).toEqual([
      ['Spring 2027', 'Cell Biology', ['L03 Mitochondria'], 3],
      ['Spring 2027', 'Microeconomics', ['L05 Elasticity'], 3],
    ]);

    // Subject & lesson IDs match parsePackage's anki- scheme so .apkg merges cleanly
    expect(data.subjects[0].id).toBe('anki-Spring%202027%3A%3ACell%20Biology');
    expect(data.subjects[0].lectures[0].id).toBe('L03%20Mitochondria');

    const cards = allCards(data);
    expect(cards).toHaveLength(6);
    expect(cards.every((c) => c.format === 'anki' && c.ord === 0)).toBe(true);
    expect(cards.map((c) => c.queuePosition)).toEqual([1, 2, 3, 4, 5, 6]);

    // LaTeX untouched, < escaped safely, bold and bullet lists converted
    const elasticity = cards.find((c) => c.front.includes('price elasticity'))!;
    expect(elasticity.back).toContain('\\[\\varepsilon = \\frac{\\%\\Delta Q_d}{\\%\\Delta P}\\]');
    expect(elasticity.source).toBe('L05 slides, slide 3');
    expect(elasticity.tags).toEqual(['core', 'formula']);

    const inelastic = cards.find((c) => c.front.includes('0.4'))!;
    expect(inelastic.back).toContain('\\(|\\varepsilon| &lt; 1\\)');

    const cristae = cards.find((c) => c.back.includes('inner mitochondrial'))!;
    expect(cristae.back).toContain('<b>inner mitochondrial membrane</b>');

    const factors = cards.find((c) => c.front.includes('more elastic'))!;
    expect(factors.back).toContain('<ul><li>Close substitutes are available</li>');
  });

  it('parses the example block embedded inside docs/ai-import-prompt.md cleanly', () => {
    const prompt = readFileSync(resolve('docs/ai-import-prompt.md'), 'utf8');
    const block = prompt.match(/```markdown\n([\s\S]*?)```/)?.[1];
    expect(block).toBeTruthy();

    const res = parseCardText(splitAiExport(block!).cards);
    expect(res.errors).toEqual([]);
    expect(res.data).not.toBeNull();
    expect(allCards(res.data!)).toHaveLength(2);
  });

  it('keeps LaTeX untouched and isolates literal \\$ currency signs from KaTeX', () => {
    const input = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Economics::L01 Prices',
      'Q: If a widget costs \\$12 and price rises to \\$15, what is \\(\\Delta P\\)?',
      'A: \\$3, since \\(\\Delta P = 15 - 12 = 3\\) and `a * b` stays code.',
      'END FLIPWISE CARDS',
    ].join('\n');

    const res = parseCardText(input);
    expect(res.errors).toEqual([]);
    const card = allCards(res.data!)[0];
    expect(card.front).toContain('<span>$</span>12');
    expect(card.front).toContain('<span>$</span>15');
    expect(card.front).toContain('\\(\\Delta P\\)');
    expect(card.back).toContain('<span>$</span>3');
    expect(card.back).toContain('<code>a * b</code>');
  });

  it('does not corrupt ** or backticks inside LaTeX math spans and preserves multiline \\[...\\]', () => {
    const html = cardTextToHtml(
      'Check **bold** and \\(x^{a*b*c}\\) plus:\n\\[\n\\frac{a}{b} < c\n\\]',
    );
    expect(html).toContain('<b>bold</b>');
    expect(html).toContain('\\(x^{a*b*c}\\)');
    expect(html).toContain('\\[\n\\frac{a}{b} &lt; c\n\\]');
  });

  it('parses multiple pasted parts and ignores AI chatter and code fences outside blocks', () => {
    const input = [
      'Part 1 of 2, slides 1–12:',
      '```text',
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Biology::L01 Cells',
      'Q: What stores genetic info?',
      'A: DNA.',
      'END FLIPWISE CARDS',
      '```',
      '1 card covering slides 1–12. Say "next" for Part 2.',
      '',
      'Part 2 of 2, slides 13–24:',
      '```text',
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Biology::L01 Cells',
      'Q: What translates mRNA into proteins?',
      'A: Ribosomes.',
      'END FLIPWISE CARDS',
      '```',
    ].join('\n');

    const res = parseCardText(input);
    expect(res.errors).toEqual([]);
    expect(allCards(res.data!)).toHaveLength(2);
    expect(res.data!.subjects).toHaveLength(1);
    expect(res.data!.subjects[0].lectures[0].cards).toHaveLength(2);
  });

  it('reports line-numbered errors for malformed blocks, bad decks, missing answers, bad tags and bad IDs', () => {
    const input = [
      'FLIPWISE CARDS v1',
      'Q: Card before deck',
      'A: Oops',
      '# Deck: OnlyTwo::Parts',
      'Q: Still no valid deck',
      'A: Ignored',
      '# Deck: Spring 2027::Math::L01',
      'Q: Question without answer',
      'Q: Duplicate answer question',
      'A: First answer',
      'A: Second answer',
      'Tags: good_tag bad!tag',
      'ID: bad id with spaces',
      'END FLIPWISE CARDS',
    ].join('\n');

    const res = parseCardText(input);
    expect(res.data).toBeNull();
    const codes = res.errors.map((e) => [e.line, e.code]);
    expect(codes).toEqual([
      [2, 'no-deck'],
      [4, 'bad-deck'],
      [8, 'missing-answer'],
      [11, 'duplicate-answer'],
      [12, 'bad-tag'],
      [13, 'bad-id'],
    ]);
  });

  it('reports no-header error when pasted text is not Flipwise format', () => {
    const res = parseCardText('Just some random notes without a header.');
    expect(res.data).toBeNull();
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].code).toBe('no-header');
  });

  it('detects truncated replies (missing END line) and exposes recoverable complete cards', () => {
    const input = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Physics::L01 Motion',
      'Q: First law of motion?',
      'A: An object stays at rest or uniform motion unless acted on by a net force.',
      '',
      'Q: Second law of motion?',
      'A: \\(F = ma\\).',
      '',
      'Q: Third law of motion?',
      'A: For every action there is an equal and opp',
    ].join('\n');

    const res = parseCardText(input);
    expect(res.data).toBeNull();
    expect(res.truncated).toBe(true);
    expect(res.errors.some((e) => e.code === 'truncated' && e.line === 10)).toBe(true);
    expect(res.recoverableCount).toBe(2);
    expect(res.recoverableData).not.toBeNull();
    expect(allCards(res.recoverableData!)).toHaveLength(2);
    expect(allCards(res.recoverableData!).map((c) => c.front)).not.toContain('Third law of motion?');
  });

  it('dedupes identical questions in the same deck and warns with line numbers', () => {
    const input = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Bio::L01',
      'Q: What is ATP?',
      'A: Adenosine triphosphate.',
      'Q: What is ATP?',
      'A: Energy currency of the cell.',
      'END FLIPWISE CARDS',
    ].join('\n');

    const res = parseCardText(input);
    expect(res.errors).toEqual([]);
    expect(allCards(res.data!)).toHaveLength(1);
    expect(res.warnings.some((w) => w.code === 'duplicate-question' && w.message.includes('3') && w.message.includes('5'))).toBe(true);
  });

  it('produces stable GUID from deck + question so re-import updates instead of duplicating', () => {
    const v1 = readFileSync(resolve('docs/ai-import-sample.txt'), 'utf8');
    const v2 = v1.replace("most of the cell's ATP", "nearly all of the cell's ATP");

    const d1 = parseCardText(v1).data!;
    const d2 = parseCardText(v2).data!;

    expect(allCards(d1).map((c) => c.guid)).toEqual(allCards(d2).map((c) => c.guid));
    expect(allCards(d1).map((c) => c.stableId)).toEqual(allCards(d2).map((c) => c.stableId));

    const merged = mergeImport(d1, d2, []);
    expect(merged.report).toEqual({ new: 0, updated: 1, unchanged: 5, missing: 0 });
    expect(allCards(merged.data)).toHaveLength(6);
    expect(allCards(merged.data).find((c) => c.front.includes('main function'))!.back).toContain('nearly all');
  });

  it('honours explicit ID: and rejects duplicate explicit IDs', () => {
    const ok = parseCardText([
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Bio::L01',
      'Q: Original question?',
      'A: Answer.',
      'ID: bio-l01-atp',
      'END FLIPWISE CARDS',
    ].join('\n'));
    expect(ok.errors).toEqual([]);
    expect(allCards(ok.data!)[0].guid).toBe('bio-l01-atp');

    const dup = parseCardText([
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Bio::L01',
      'Q: First?',
      'A: One.',
      'ID: same-id',
      'Q: Second?',
      'A: Two.',
      'ID: same-id',
      'END FLIPWISE CARDS',
    ].join('\n'));
    expect(dup.data).toBeNull();
    expect(dup.errors.some((e) => e.code === 'duplicate-id' && e.line === 6)).toBe(true);
  });

  it('detects and auto-fixes double-escaped math while preserving LaTeX row breaks', () => {
    const broken = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::Math::L01',
      'Q: What is \\\\(\\alpha\\\\)?',
      'A: \\\\[\\\\frac{1}{2} \\\\ 3\\\\]',
      'END FLIPWISE CARDS',
    ].join('\n');

    const res = parseCardText(broken);
    expect(res.hasDoubleEscapedMath).toBe(true);
    expect(res.warnings.some((w) => w.code === 'double-escaped-math')).toBe(true);

    const fixed = fixDoubleEscapedMath(broken);
    expect(fixed).toContain('\\(\\alpha\\)');
    expect(fixed).toContain('\\[\\frac{1}{2} \\\\ 3\\]');
    expect(parseCardText(fixed).hasDoubleEscapedMath).toBe(false);
  });

  it('warns on long answers (>60 words) and unknown labels, and suggests merging course casing mismatches', () => {
    const longText = Array.from({ length: 65 }, (_, i) => `word${i}`).join(' ');
    const input = [
      'FLIPWISE CARDS v1',
      '# Deck: Spring 2027::cell biology::L04 Membranes',
      'Q: Explain membranes.',
      `A: ${longText}`,
      'Hint: think about phospholipids',
      'END FLIPWISE CARDS',
    ].join('\n');

    const existing = [{ id: 'anki-Spring%202027%3A%3ACell%20Biology', name: 'Cell Biology', collectionLabel: 'Spring 2027' }];
    const res = parseCardText(input, { existingSubjects: existing });
    expect(res.errors).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['unknown-label', 'long-answer', 'subject-case-mismatch']),
    );
    expect(res.subjectMatches).toEqual([
      {
        incomingGroup: 'Spring 2027',
        incomingCourse: 'cell biology',
        existingName: 'Cell Biology',
        existingCollectionLabel: 'Spring 2027',
      },
    ]);

    const mergedRes = parseCardText(input, { existingSubjects: existing, applySubjectMerges: true });
    expect(mergedRes.data!.subjects[0].name).toBe('Cell Biology');
    expect(mergedRes.data!.subjects[0].id).toBe('anki-Spring%202027%3A%3ACell%20Biology');
  });
});
