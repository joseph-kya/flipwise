import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Subject } from '../demoSubjects';
import { starterImport, type StarterPack } from '../onboarding/starterPack';
import { usesBundledNotes } from './bundled';
import { BUNDLED_NOTE_COURSES } from './bundledCourses.generated';

const pack = JSON.parse(readFileSync('public/starter/ai-robotics.json', 'utf8')) as StarterPack;
const index = JSON.parse(readFileSync('public/notes/index.json', 'utf8')) as { courses: { slug: string }[] };
const deck = (source?: string): Subject[] => [
  { id: 's', name: 'S', total: 1, lectures: [{ id: 'l', title: 'L', cards: [{ id: 'c', front: 'f', back: 'b', source }] }] },
];

describe('usesBundledNotes (Notes tab condition)', () => {
  it('the generated course set matches the shipped notes index', () => {
    expect([...BUNDLED_NOTE_COURSES].sort()).toEqual(index.courses.map((c) => c.slug).sort());
  });

  it('is true for the real AI & Robotics starter set', () => {
    expect(usesBundledNotes(starterImport(pack).subjects)).toBe(true);
  });

  it('is false with no decks, plain sources, or vault links to other courses', () => {
    expect(usesBundledNotes([])).toBe(false);
    expect(usesBundledNotes(deck())).toBe(false);
    expect(usesBundledNotes(deck('Lecture 3 slides'))).toBe(false);
    expect(
      usesBundledNotes(deck('obsidian://open?vault=Uni&file=University%2FRobotics%20and%20AI%2FSemester%201%2FCell%20Biology%2Fslides%2FL01')),
    ).toBe(false);
  });

  it('is true for a vault link into a bundled course', () => {
    expect(
      usesBundledNotes(deck('<a href="obsidian://open?vault=Uni&amp;file=University%2FRobotics%20and%20AI%2FSemester%201%2FAnalysis%201%2Fslides%2FL01%20Sets">L01 › Sets</a>')),
    ).toBe(true);
  });
});
