import { stableCardId, type ImportedCard, type ImportedData } from '../anki/types';
import { isSuspended, type CardStatus } from '../cardStatus';
import type { DemoCard, Lecture, Subject } from '../demoSubjects';
import { normalizeSearch } from '../../mcp/src/core/vendor/cardSearch';
import { hashValue } from '../sync/merge';

export type BulkAction =
  | { kind: 'status'; patch: Pick<CardStatus, 'suspended' | 'flag'> }
  | { kind: 'move'; subjectId: string; lectureId: string }
  | { kind: 'tag' | 'untag'; tag: string }
  | { kind: 'delete' };

type Placement = { subjectId: string; lectureId: string; index: number; card: DemoCard };
type Change = { id: string; before: Placement; after?: Placement };

export function deckPath(subject: Subject, lecture: Lecture): string {
  return lecture.cards.map(card => (card as Partial<ImportedCard>).deckPath).find(Boolean)
    || [subject.collectionLabel, subject.name, lecture.title].filter(Boolean).join('::');
}

function placements(data: ImportedData) {
  const found = new Map<string, Placement>();
  for (const subject of data.subjects) {
    for (const lecture of subject.lectures) {
      lecture.cards.forEach((card, index) => found.set(stableCardId(subject.id, lecture.id, card), {
        subjectId: subject.id, lectureId: lecture.id, index, card,
      }));
    }
  }
  return found;
}

function apply(data: ImportedData, changes: readonly Change[], undo = false): ImportedData {
  const ids = new Set(changes.map(change => change.id));
  const subjects = data.subjects.map(subject => {
    const lectures = subject.lectures.map(lecture => {
      const cards = lecture.cards.filter(card => !ids.has(stableCardId(subject.id, lecture.id, card)));
      const inserts = changes.map(change => undo ? change.before : change.after)
        .filter(place => place?.subjectId === subject.id && place.lectureId === lecture.id)
        .sort((a, b) => a!.index - b!.index);
      for (const place of inserts) if (place) cards.splice(place.index, 0, place.card);
      return { ...lecture, cards };
    });
    return { ...subject, lectures, total: lectures.reduce((total, lecture) => total + lecture.cards.length, 0) };
  });
  const notes = new Set(subjects.flatMap(subject => subject.lectures.flatMap(lecture =>
    lecture.cards.map(card => (card as Partial<ImportedCard>).guid ?? stableCardId(subject.id, lecture.id, card))))).size;
  return { ...data, subjects, notes };
}

export function bulkEdit(data: ImportedData, ids: readonly string[], action: BulkAction) {
  const current = placements(data);
  const selected = new Set(ids);
  const noteIds = new Set(ids.map(id => (current.get(id)?.card as Partial<ImportedCard> | undefined)?.guid).filter(Boolean));
  const subject = action.kind === 'move' ? data.subjects.find(item => item.id === action.subjectId) : undefined;
  const lecture = action.kind === 'move' ? subject?.lectures.find(item => item.id === action.lectureId) : undefined;
  if (action.kind === 'move' && !lecture) throw new Error('The destination deck no longer exists.');
  if ((action.kind === 'tag' || action.kind === 'untag') && !/^[^\s]+$/u.test(action.tag)) {
    throw new Error('Enter one tag without spaces.');
  }
  const changes: Change[] = [];
  const destinationPath = subject && lecture ? deckPath(subject, lecture) : undefined;
  let end = lecture?.cards.length ?? 0;
  for (const [id, before] of current) {
    const card = before.card as ImportedCard;
    const tagging = action.kind === 'tag' || action.kind === 'untag';
    if (!selected.has(id) && !(tagging && card.guid && noteIds.has(card.guid))) continue;
    let after: Placement | undefined;
    if (action.kind === 'status') after = { ...before, card: { ...card, ...action.patch } };
    if (tagging) {
      const tags = card.tags ?? [];
      const key = normalizeSearch(action.tag);
      const matches = (tag: string) => normalizeSearch(tag) === key;
      const next = action.kind === 'untag' ? tags.filter(tag => !matches(tag))
        : tags.some(matches) ? tags : [...tags, action.tag];
      after = { ...before, card: { ...card, tags: next } as ImportedCard };
    }
    if (subject && lecture) {
      if (before.subjectId === subject.id && before.lectureId === lecture.id) continue;
      after = { subjectId: subject.id, lectureId: lecture.id, index: end++,
        card: { ...card, stableId: card.stableId ?? id, deckPath: destinationPath } as ImportedCard };
    }
    if (!after || hashValue(after) !== hashValue(before)) changes.push({ id, before, after });
  }
  return {
    data: changes.length ? apply(data, changes) : data,
    undo(latest: ImportedData) {
      const live = placements(latest);
      for (const { id, before, after } of changes) {
        const card = live.get(id);
        if (!latest.subjects.some(s => s.id === before.subjectId && s.lectures.some(l => l.id === before.lectureId))
          || card?.subjectId !== after?.subjectId || card?.lectureId !== after?.lectureId
          || hashValue(card?.card ?? null) !== hashValue(after?.card ?? null)) {
          throw new Error('Undo is unavailable because a selected card or deck changed.');
        }
      }
      if (!changes.length) return latest;
      if (action.kind !== 'status') return apply(latest, changes, true);
      // Older records omit default status fields. Sync interprets omitted fields
      // as a legacy write, so undo must send the prior values explicitly.
      const restored = changes.map(change => {
        const card = change.before.card as ImportedCard;
        return { ...change, before: { ...change.before, card: {
          ...card,
          ...(action.patch.suspended !== undefined ? { suspended: isSuspended(card) } : {}),
          ...(action.patch.flag !== undefined ? { flag: card.flag ?? 0 } : {}),
        } } };
      });
      return apply(latest, restored, true);
    },
  };
}
