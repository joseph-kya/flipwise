import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { retrieveSources } from '../ai/chat';
import { scopeDocuments } from '../ai/chatScope';
import { splitAiExport } from '../ai-import/aiExport';
import { cardDocuments } from '../search/documents';
import { makeSource, sourceDocuments } from './source';
import type { Subject } from '../demoSubjects';

const { notes, notesTitle } = splitAiExport(readFileSync(resolve('docs/ai-import-sample-with-notes.md'), 'utf8'));
const source = makeSource('anki-econ', notesTitle!, notes!);
const other = makeSource('anki-bio', 'L03 Mitochondria', '## Slide 2: ATP\nMitochondria make ATP by oxidative phosphorylation.');
const chunks = sourceDocuments([source, other]);

describe('imported notes in retrieval', () => {
  it('chunks by slide heading, titled and linked so the tutor can cite the slide', () => {
    expect(chunks.filter((c) => c.subjectId === 'anki-econ').map((c) => c.title)).toEqual([
      'L05 Elasticity · Slide 1: Elasticity',
      'L05 Elasticity · Slide 3: Price elasticity of demand',
      'L05 Elasticity · Slide 6: Elastic and inelastic demand',
    ]);
    expect(chunks[2].href).toBe(`#/notes/@source/${source.id}#slide-6`);
  });

  it('returns the matching slide for a question', () => {
    const [top] = retrieveSources(chunks, 'what happens to total revenue when demand is inelastic?');
    expect(top.title).toBe('L05 Elasticity · Slide 6: Elastic and inelastic demand');
  });

  it("joins the subject's chat scope, and only that subject's", () => {
    const subject: Subject = { id: 'anki-econ', name: 'Microeconomics', total: 0, dailyNew: 10, lectures: [{ id: 'L05', title: 'L05 Elasticity', cards: [] }] } as unknown as Subject;
    const scoped = scopeDocuments({ kind: 'subject', subjectId: 'anki-econ' }, [subject], chunks, null);
    expect(scoped.map((d) => d.subjectId)).toEqual(['anki-econ', 'anki-econ', 'anki-econ']);
    const lecture = scopeDocuments({ kind: 'subject', subjectId: 'anki-econ', lectureId: 'L05' }, [subject], chunks, null);
    expect(lecture).toHaveLength(3);
    expect(cardDocuments([subject])).toEqual([]);
  });
});
