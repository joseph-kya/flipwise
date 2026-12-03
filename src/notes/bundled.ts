import type { Subject } from '../demoSubjects';
import { BUNDLED_NOTE_COURSES } from './bundledCourses.generated';
import { slugify } from './slug';
import { parseVaultSource } from './sourceLink';

/**
 * Whether any imported (non-demo) card links to a course whose lecture notes ship with the app:
 * only then is the Notes tab worth a slot. Returns on the first hit. Pass imported subjects only.
 */
export function usesBundledNotes(subjects: readonly Subject[]): boolean {
  for (const s of subjects) {
    for (const l of s.lectures) {
      for (const c of l.cards) {
        const source = c.source;
        if (!source || !source.includes('obsidian://')) continue;
        const parsed = parseVaultSource(source);
        if (parsed.isSemesterVault && parsed.courseName && BUNDLED_NOTE_COURSES.has(slugify(parsed.courseName))) {
          return true;
        }
      }
    }
  }
  return false;
}
