/**
 * Pure Flipwise sync record & Firestore REST value decoder.
 * Ported directly from src/sync/merge.ts without browser or Node-only APIs.
 */
import type {
  CloudDoc,
  DecodedRecord,
  MaterializedCard,
  MaterializedDeck,
  MaterializedLibrary,
  MaterializedSubject,
  Rating,
  RecordCollection,
  RecordKey,
  ReviewEvent,
  StudyLimits,
} from './types.js';

const COLLECTIONS: readonly RecordCollection[] = ['subject', 'deck', 'card', 'settings'];
const RATINGS: readonly Rating[] = ['again', 'hard', 'good', 'easy'];

// ---------------------------------------------------------------------------
// Hashing & key helpers (exact parity with src/sync/merge.ts)

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value instanceof Uint8Array) return `"<bytes:${value.length}>"`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

/** 64-bit FNV-1a as hex; exact port of hashValue() in src/sync/merge.ts. */
export function hashValue(value: unknown): string {
  const s = stableStringify(value);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export const recordKey = (c: RecordCollection, id: string): RecordKey =>
  `${c}~${encodeURIComponent(id)}`;

export function parseRecordKey(key: string): { c: RecordCollection; id: string } | null {
  const i = key.indexOf('~');
  const c = key.slice(0, i) as RecordCollection;
  if (i < 1 || !COLLECTIONS.includes(c)) return null;
  try {
    return { c, id: decodeURIComponent(key.slice(i + 1)) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Firestore REST v1 document value decoder

export interface FirestoreRestValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number | string;
  timestampValue?: string;
  stringValue?: string;
  bytesValue?: string;
  referenceValue?: string;
  geoPointValue?: { latitude?: number; longitude?: number };
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
  createTime?: string;
  updateTime?: string;
}

export function fromFirestoreValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) {
    const n = Number(val.integerValue);
    return Number.isSafeInteger(n) ? n : val.integerValue;
  }
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('timestampValue' in val) return val.timestampValue ?? '';
  if ('bytesValue' in val) return val.bytesValue ?? '';
  if ('referenceValue' in val) return val.referenceValue ?? '';
  if ('geoPointValue' in val) return val.geoPointValue;
  if ('arrayValue' in val) {
    const values = val.arrayValue?.values;
    return Array.isArray(values) ? values.map((v) => fromFirestoreValue(v)) : [];
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue?.fields);
  }
  return undefined;
}

export function fromFirestoreFields(
  fields: Record<string, FirestoreRestValue> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    const decoded = fromFirestoreValue(v);
    if (decoded !== undefined) out[k] = decoded;
  }
  return out;
}

export function fromFirestoreDocument(doc: FirestoreRestDocument): CloudDoc | null {
  if (!doc || typeof doc.name !== 'string') return null;
  const slash = doc.name.lastIndexOf('/');
  const id = slash >= 0 ? doc.name.slice(slash + 1) : doc.name;
  if (!id) return null;

  const data = fromFirestoreFields(doc.fields);
  let srv = 0;
  if (typeof data.srv === 'string') {
    const parsed = Date.parse(data.srv);
    if (Number.isFinite(parsed)) srv = parsed;
    delete data.srv;
  } else if (typeof data.srv === 'number' && Number.isFinite(data.srv)) {
    srv = data.srv;
    delete data.srv;
  } else if (doc.updateTime) {
    const parsed = Date.parse(doc.updateTime);
    if (Number.isFinite(parsed)) srv = parsed;
  }
  return { id, data, srv };
}

// ---------------------------------------------------------------------------
// Sync record envelope validation & materialization

export function readRecordDoc(doc: CloudDoc): DecodedRecord | null {
  const parsed = parseRecordKey(doc.id);
  const x = doc.data;
  if (!parsed || !x || typeof x !== 'object') return null;
  if (typeof x.u !== 'number' || typeof x.dev !== 'string' || typeof x.h !== 'string') return null;
  if (x.c !== undefined && x.c !== parsed.c) return null;
  if (x.id !== undefined && x.id !== parsed.id) return null;
  const del = x.del === true;
  if (!del && (!x.d || typeof x.d !== 'object' || Array.isArray(x.d))) return null;
  return {
    key: doc.id,
    c: parsed.c,
    id: parsed.id,
    u: x.u,
    dev: x.dev,
    h: x.h,
    ...(del ? { del: true as const } : {}),
    d: del ? null : (x.d as Record<string, unknown>),
  };
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

function asStudyLimits(value: unknown): StudyLimits | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  const out: StudyLimits = {};
  if (typeof r.newPerDay === 'number' && Number.isFinite(r.newPerDay)) out.newPerDay = r.newPerDay;
  if (typeof r.reviewsPerDay === 'number' && Number.isFinite(r.reviewsPerDay)) out.reviewsPerDay = r.reviewsPerDay;
  if (typeof r.targetDate === 'string') out.targetDate = r.targetDate;
  if (typeof r.preset === 'string') out.preset = r.preset;
  return Object.keys(out).length > 0 ? out : undefined;
}

const byPos = (a: DecodedRecord, b: DecodedRecord): number =>
  (Number(a.d?.pos) || 0) - (Number(b.d?.pos) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Decode raw Firestore `records` docs into materialized subjects -> decks -> cards
 * ordered by `(pos, id)`. Skips tombstones (`del: true`), settings, and malformed docs.
 */
export function materializeLibrary(docs: readonly CloudDoc[]): MaterializedLibrary {
  const subjectsRecs: DecodedRecord[] = [];
  const deckRecs: DecodedRecord[] = [];
  const cardRecs: DecodedRecord[] = [];
  let skippedTombstones = 0;
  let skippedMalformed = 0;

  for (const doc of docs) {
    const rec = readRecordDoc(doc);
    if (!rec) {
      skippedMalformed++;
      continue;
    }
    if (rec.del) {
      skippedTombstones++;
      continue;
    }
    if (rec.c === 'subject') subjectsRecs.push(rec);
    else if (rec.c === 'deck') deckRecs.push(rec);
    else if (rec.c === 'card') cardRecs.push(rec);
    // 'settings' records are intentionally ignored for card/subject materialization.
  }

  const subjectsById = new Map<string, MaterializedSubject>();
  const decksById = new Map<string, MaterializedDeck>();
  const cardsById = new Map<string, MaterializedCard>();

  const ensureSubject = (id: string): MaterializedSubject => {
    let s = subjectsById.get(id);
    if (!s) {
      s = {
        id,
        name: id,
        pos: Number.MAX_SAFE_INTEGER,
        total: 0,
        decks: [],
        syncPlaceholder: true,
      };
      subjectsById.set(id, s);
    }
    return s;
  };

  const ensureDeck = (subjectId: string, lessonId: string): MaterializedDeck => {
    const deckId = `${subjectId}/${lessonId}`;
    let d = decksById.get(deckId);
    if (!d) {
      d = {
        id: lessonId,
        deckId,
        subjectId,
        title: lessonId,
        pos: Number.MAX_SAFE_INTEGER,
        syncPlaceholder: true,
        cards: [],
      };
      decksById.set(deckId, d);
      ensureSubject(subjectId).decks.push(d);
    }
    return d;
  };

  const sortedSubjects = [...subjectsRecs].sort(byPos);
  for (const rec of sortedSubjects) {
    const d = rec.d!;
    const subj: MaterializedSubject = {
      id: rec.id,
      name: typeof d.name === 'string' && d.name.trim() ? d.name : rec.id,
      ...(typeof d.collectionLabel === 'string' && d.collectionLabel ? { collectionLabel: d.collectionLabel } : {}),
      ...(typeof d.dailyNew === 'number' && Number.isFinite(d.dailyNew) ? { dailyNew: d.dailyNew } : {}),
      ...(asStudyLimits(d.study) ? { study: asStudyLimits(d.study) } : {}),
      ...(d.requireLectureRead === true ? { requireLectureRead: true } : {}),
      pos: Number(d.pos) || 0,
      total: 0,
      decks: [],
    };
    subjectsById.set(rec.id, subj);
  }

  for (const rec of [...deckRecs].sort(byPos)) {
    const d = rec.d!;
    const slashIdx = rec.id.indexOf('/');
    const fallbackSubjectId = slashIdx >= 0 ? rec.id.slice(0, slashIdx) : rec.id;
    const fallbackLessonId = slashIdx >= 0 ? rec.id.slice(slashIdx + 1) : rec.id;
    const subjectId = typeof d.subjectId === 'string' && d.subjectId ? d.subjectId : fallbackSubjectId;
    const lessonId = typeof d.id === 'string' && d.id ? d.id : fallbackLessonId;
    const deckId = `${subjectId}/${lessonId}`;
    const deck: MaterializedDeck = {
      id: lessonId,
      deckId,
      subjectId,
      title: typeof d.title === 'string' && d.title.trim() ? d.title : lessonId,
      pos: Number(d.pos) || 0,
      ...(asStudyLimits(d.study) ? { study: asStudyLimits(d.study) } : {}),
      ...(d.read === true ? { read: true } : {}),
      cards: [],
    };
    decksById.set(deckId, deck);
    ensureSubject(subjectId).decks.push(deck);
  }

  for (const rec of [...cardRecs].sort(byPos)) {
    const d = rec.d!;
    const subjectId = typeof d.subjectId === 'string' && d.subjectId ? d.subjectId : 'unknown';
    const lessonId = typeof d.lessonId === 'string' && d.lessonId ? d.lessonId : 'unknown';
    const deck = ensureDeck(subjectId, lessonId);
    const stableId = typeof d.stableId === 'string' && d.stableId ? d.stableId : undefined;
    const rawId = typeof d.id === 'string' && d.id ? d.id : rec.id;
    const card: MaterializedCard = {
      cardId: rec.id,
      id: rawId,
      ...(stableId ? { stableId } : {}),
      ...(typeof d.guid === 'string' ? { guid: d.guid } : {}),
      ...(typeof d.ord === 'number' ? { ord: d.ord } : {}),
      ...(typeof d.template === 'string' ? { template: d.template } : {}),
      ...(typeof d.format === 'string' ? { format: d.format } : {}),
      suspended: d.suspended === true || (d.suspended === undefined &&
        (d.ankiSchedule as { queue?: number } | undefined)?.queue === -1),
      ...(typeof d.buriedUntil === 'string' ? { buriedUntil: d.buriedUntil } : {}),
      ...(typeof d.flag === 'number' ? { flag: d.flag } : {}),
      ...(typeof d.queuePosition === 'number' ? { queuePosition: d.queuePosition } : {}),
      subjectId,
      lessonId,
      deckId: deck.deckId,
      ...(typeof d.deckPath === 'string' ? { deckPath: d.deckPath } : {}),
      front: typeof d.front === 'string' ? d.front : '',
      back: typeof d.back === 'string' ? d.back : '',
      tags: asStringArray(d.tags),
      ...(typeof d.source === 'string' && d.source ? { source: d.source } : {}),
      fields: asStringRecord(d.fields),
      ...(Object.keys(asStringRecord(d.extra)).length > 0 ? { extra: asStringRecord(d.extra) } : {}),
      pos: Number(d.pos) || 0,
      hash: rec.h,
      updatedAt: rec.u,
    };
    deck.cards.push(card);
    cardsById.set(card.cardId, card);
    // Also index by inner id / stableId if different so lookups never miss.
    if (card.stableId && !cardsById.has(card.stableId)) cardsById.set(card.stableId, card);
    if (card.id && !cardsById.has(card.id)) cardsById.set(card.id, card);
  }

  const orderedSubjects: MaterializedSubject[] = [
    ...sortedSubjects.map((r) => subjectsById.get(r.id)!),
    ...[...subjectsById.values()].filter((s) => s.syncPlaceholder),
  ];

  for (const s of orderedSubjects) {
    s.total = s.decks.reduce((sum, deck) => sum + deck.cards.length, 0);
  }

  return {
    subjects: orderedSubjects,
    cardsById,
    subjectsById,
    decksById,
    skippedTombstones,
    skippedMalformed,
  };
}

// ---------------------------------------------------------------------------
// Review bucket decoding (exact parity with src/sync/merge.ts)

export function decodeReview(id: string, raw: unknown): ReviewEvent | null {
  if (typeof raw !== 'string') return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (
      !o ||
      typeof o.c !== 'string' ||
      typeof o.s !== 'string' ||
      typeof o.l !== 'string' ||
      typeof o.r !== 'string' ||
      !RATINGS.includes(o.r as Rating) ||
      typeof o.t !== 'string' ||
      !Number.isFinite(Date.parse(o.t))
    ) {
      return null;
    }
    return {
      id,
      cardId: o.c,
      subjectId: o.s,
      lessonId: o.l,
      rating: o.r as Rating,
      at: o.t,
      durationMs: typeof o.ms === 'number' && Number.isFinite(o.ms) ? o.ms : 0,
      isNew: false,
      ...(typeof o.ret === 'number' ? { retention: o.ret } : {}),
      ...(typeof o.fz === 'boolean' ? { fuzz: o.fz } : {}),
      ...(o.src === 'anki' ? { source: 'anki' as const } : {}),
    };
  } catch {
    return null;
  }
}

export function canonicalLog(events: readonly ReviewEvent[]): ReviewEvent[] {
  const byId = new Map<string, ReviewEvent>();
  for (const e of events) if (!byId.has(e.id)) byId.set(e.id, e);
  const sorted = [...byId.values()].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const seen = new Set<string>();
  return sorted.map((e) => {
    const isNew = !seen.has(e.cardId);
    seen.add(e.cardId);
    return e.isNew === isNew ? e : { ...e, isNew };
  });
}

/**
 * Decode all `users/{uid}/reviews/{yyyy-mm-dd}` bucket docs into a canonical
 * review log (grow-only union of `e` minus grow-only tombstones `d`).
 */
export function decodeReviewBuckets(docs: readonly CloudDoc[]): ReviewEvent[] {
  const tombstones = new Set<string>();
  for (const doc of docs) {
    const d = doc.data.d;
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      for (const [id, val] of Object.entries(d as Record<string, unknown>)) {
        if (val === true) tombstones.add(id);
      }
    }
  }

  const byId = new Map<string, ReviewEvent>();
  for (const doc of docs) {
    const e = doc.data.e;
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    for (const [id, raw] of Object.entries(e as Record<string, unknown>)) {
      if (tombstones.has(id) || byId.has(id)) continue;
      const ev = decodeReview(id, raw);
      if (ev) byId.set(id, ev);
    }
  }

  return canonicalLog([...byId.values()]);
}
