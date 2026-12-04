import type { ImportedData } from '../anki/types';
import { splitSections } from '../sources/source';
import { saveSource, type SaveStatus } from '../sources/store';
import { splitAiExport } from './aiExport';

export interface SavedNotes {
  status: SaveStatus;
  slides: number;
}

/**
 * Saves the notes part of an AI file as a source of the course its cards went into (the first
 * one, if the file names several). Title: the notes' own `# Title`, else the first lecture.
 */
export async function saveImportedNotes(
  text: string,
  imported: ImportedData,
  fallbackTitle: string,
): Promise<SavedNotes | null> {
  const { notes, notesTitle } = splitAiExport(text);
  const subject = imported.subjects[0];
  if (!notes || !subject) return null;
  const title = notesTitle ?? subject.lectures[0]?.title ?? fallbackTitle.replace(/\.\w+$/, '');
  const { status } = await saveSource(subject.id, title, notes);
  return { status, slides: splitSections(notes).length };
}
