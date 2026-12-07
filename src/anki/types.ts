import { STUDY_CONFIG } from '../scheduler';
import type { Subject, DemoCard } from "../demoSubjects";
import type { ReviewEvent } from "../reviewLog";
import type { AnkiSchedule } from "./progress";
export interface ImportedCard extends DemoCard {
  ankiSchedule?: AnkiSchedule;
  stableId: string;
  guid: string;
  ord: number;
  template: string;
  queuePosition: number;
  format: "anki";
  source?: string;
  tags: string[];
  extra: Record<string, string>;
  fields: Record<string, string>;
  deckPath: string;
}
export interface ImportedData {
  subjects: Subject[];
  media: Record<string, Uint8Array>;
  packageName: string;
  notes: number;
  revlog: ReviewEvent[];
  warnings: string[];
}
export interface ImportReport {
  new: number;
  updated: number;
  unchanged: number;
  missing: number;
}
export const stableCardId = (s: string, l: string, c: DemoCard) =>
  c.stableId ?? `${s}/${l}/${c.id}`;
export type CardContentEdit = Partial<Pick<DemoCard, "front" | "back">>;

export function editCardContent(data: ImportedData | null, id: string, edit: CardContentEdit): ImportedData {
  const target = data?.subjects.flatMap((subject) =>
    subject.lectures.flatMap((lecture) =>
      lecture.cards.filter((card) => stableCardId(subject.id, lecture.id, card) === id),
    ),
  )[0] as ImportedCard | undefined;
  if (!data || !target) throw new Error("This card is no longer available.");

  // Imported notes can have a reverse card sharing the same fields.
  const forward = target.ord === 1 ? { front: edit.back, back: edit.front } : edit;
  const subjects = data.subjects.map((subject) => ({
    ...subject,
    lectures: subject.lectures.map((lecture) => ({
      ...lecture,
      cards: lecture.cards.map((entry) => {
        const card = entry as ImportedCard;
        if (card !== target && (!target.guid || card.guid !== target.guid)) return card;
        const fields = { ...card.fields };
        const keys = Object.keys(fields);
        for (const [index, side] of (["front", "back"] as const).entries()) {
          const value = forward[side];
          if (value === undefined) continue;
          const key = keys.find((name) => name.toLowerCase() === side) ?? keys[index];
          if (key !== undefined) fields[key] = value;
        }
        const reverse = card.ord === 1;
        return {
          ...card,
          front: (reverse ? forward.back : forward.front) ?? card.front,
          back: (reverse ? forward.front : forward.back) ?? card.back,
          ...(card.fields && { fields }),
        };
      }),
    })),
  }));
  return { ...data, subjects };
}
export function courseCap(name: string) {
  const key = ({'analysis 1':'analysis-1','introduction to robotics':'robotics',robotics:'robotics','physics 1':'physics-1','programming 1':'programming-1'} as Record<string, keyof typeof STUDY_CONFIG.courseNew>)[name.trim().toLowerCase()];
  return key ? STUDY_CONFIG.courseNew[key] : STUDY_CONFIG.defaultNew;
}
export function allCards(data: Pick<ImportedData, "subjects">): ImportedCard[] {
  return data.subjects.flatMap((s) =>
    s.lectures.flatMap((l) => l.cards),
  ) as ImportedCard[];
}
/** Notes are upserted by GUID; removed notes are retained and reported. */
export function mergeImport(
  previous: ImportedData | null,
  incoming: ImportedData,
  events: readonly ReviewEvent[],
  includeProgress = true,
) {
  const old = allCards(previous ?? { subjects: [] }),
    next = allCards(incoming);
  const oldNotes = new Map<string, string>(),
    newNotes = new Map<string, string>();
  const signature = (c: ImportedCard) =>
    JSON.stringify({ fields: c.fields, tags: c.tags, deckPath: c.deckPath });
  old.forEach((c) => oldNotes.set(c.guid, signature(c)));
  next.forEach((c) => newNotes.set(c.guid, signature(c)));
  const report: ImportReport = { new: 0, updated: 0, unchanged: 0, missing: 0 };
  newNotes.forEach((sig, guid) => {
    report[
      !oldNotes.has(guid)
        ? "new"
        : oldNotes.get(guid) === sig
          ? "unchanged"
          : "updated"
    ]++;
  });
  oldNotes.forEach((_, guid) => {
    if (!newNotes.has(guid)) report.missing++;
  });
  const learned = new Set(events.map((e) => e.cardId));
  const byId = new Map(old.map((c) => [c.stableId, c]));
  const merged = new Map(old.map((c) => [c.stableId, c]));
  for (const c of next)
    merged.set(c.stableId, {
      ...byId.get(c.stableId),
      ...c,
      ankiSchedule: learned.has(c.stableId) || !includeProgress
        ? byId.get(c.stableId)?.ankiSchedule : c.ankiSchedule,
      queuePosition: learned.has(c.stableId)
        ? (byId.get(c.stableId)?.queuePosition ?? c.queuePosition)
        : c.queuePosition,
    });
  const subjects: Subject[] = [];
  for (const subject of [...incoming.subjects, ...(previous?.subjects ?? [])]) {
    let target = subjects.find((s) => s.id === subject.id);
    if (!target) {
      // Study limits and lecture read-gate state are the user's, not the package's: a re-import keeps them.
      const prevSubject = previous?.subjects.find((s) => s.id === subject.id);
      const study = prevSubject?.study ?? subject.study;
      const requireLectureRead = prevSubject?.requireLectureRead ?? subject.requireLectureRead;
      target = {
        ...subject,
        lectures: [],
        total: 0,
        ...(study ? { study } : {}),
        ...(requireLectureRead ? { requireLectureRead: true } : {}),
      };
      if (!requireLectureRead) delete target.requireLectureRead;
      subjects.push(target);
    }
    for (const lesson of subject.lectures) {
      let dest = target.lectures.find((l) => l.id === lesson.id);
      if (!dest) {
        const prevLecture = previous?.subjects.find((s) => s.id === subject.id)?.lectures.find((l) => l.id === lesson.id);
        const study = prevLecture?.study ?? lesson.study;
        const read = prevLecture?.read ?? lesson.read;
        dest = {
          ...lesson,
          cards: [],
          ...(study ? { study } : {}),
          ...(read ? { read: true } : {}),
        };
        if (!read) delete dest.read;
        target.lectures.push(dest);
      }
      for (const card of lesson.cards as ImportedCard[]) {
        const c = merged.get(card.stableId);
        if (!c || c.deckPath !== card.deckPath) continue;
        if (!dest.cards.some((x) => x.stableId === c.stableId))
          dest.cards.push(c);
      }
    }
    target.total = target.lectures.reduce((n, l) => n + l.cards.length, 0);
  }
  return {
    data: {
      ...incoming,
      subjects,
      notes: new Set([...merged.values()].map((c) => c.guid)).size,
      media: { ...previous?.media, ...incoming.media },
    },
    report,
  };
}
export function mergeReviews(
  local: readonly ReviewEvent[],
  incoming: readonly ReviewEvent[],
) {
  const keys = new Set(local.map((e) => `${e.cardId}/${e.at}`));
  return [
    ...local,
    ...incoming.filter((e) => {
      const key = `${e.cardId}/${e.at}`;
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    }),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
