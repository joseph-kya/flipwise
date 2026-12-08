/**
 * Pure port of the record half of the robust-sync contract (src/sync/merge.ts and
 * src/settings.ts sanitizeSettings) so MCP writes records exactly like an app device.
 * No I/O, no Node-only APIs. Parity with the app is enforced by test/syncContract.unit.ts,
 * which runs the same inputs through the app's own modules.
 */
import { hashValue, recordKey } from './decoder.js';
import type { RecordCollection, RecordKey } from './types.js';

export const SETTINGS_KEY: RecordKey = 'settings~appearance';
export const MAX_BATCH_WRITES = 500;
export const MAX_BATCH_BYTES = 8_000_000;
export const MAX_RECORD_BYTES = 900_000;
export const LEGACY_U = 1;
export const BASELINE_U = 0;
/** Built-in demo content is never synced; MCP refuses to write under these prefixes. */
export const DEMO_PREFIXES = ['analysis-1/', 'robotics/', 'physics-1/', 'programming-1/'] as const;
export const DEMO_SUBJECT_IDS = ['analysis-1', 'robotics', 'physics-1', 'programming-1'] as const;

// ---------------------------------------------------------------------------
// App data shapes (src/demoSubjects.ts, src/anki/types.ts, src/studyOptions.ts)

export type PresetId = 'slow' | 'medium' | 'aggressive' | 'exam' | 'custom';

export interface AppStudyLimits {
  newPerDay?: number;
  reviewsPerDay?: number;
  targetDate?: string;
  preset?: PresetId;
}

export interface AppCard {
  suspended?: boolean;
  flag?: number;
  buriedUntil?: string | null;
  id: string;
  front: string;
  back: string;
  stableId?: string;
  guid?: string;
  ord?: number;
  template?: string;
  queuePosition?: number;
  format?: 'anki';
  source?: string;
  tags?: string[];
  extra?: Record<string, string>;
  fields?: Record<string, string>;
  deckPath?: string;
  [key: string]: unknown;
}

export interface AppLecture {
  id: string;
  title: string;
  cards: AppCard[];
  syncPlaceholder?: boolean;
  study?: AppStudyLimits;
  read?: boolean;
  [key: string]: unknown;
}

export interface AppSubject {
  id: string;
  name: string;
  total: number;
  lectures: AppLecture[];
  study?: AppStudyLimits;
  requireLectureRead?: boolean;
  syncPlaceholder?: boolean;
  collectionLabel?: string;
  dailyNew?: number;
  [key: string]: unknown;
}

export interface AppLibrary {
  subjects: AppSubject[];
}

export interface SyncRecord {
  c: RecordCollection;
  id: string;
  d: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// decompose / materialize (exact ports)

export function decompose(data: AppLibrary | null): Map<RecordKey, SyncRecord> {
  const out = new Map<RecordKey, SyncRecord>();
  if (!data) return out;
  data.subjects.forEach((subject, si) => {
    const { lectures, total: _total, ...subjectRest } = subject;
    if (!subject.syncPlaceholder)
      out.set(recordKey('subject', subject.id), { c: 'subject', id: subject.id, d: { ...subjectRest, pos: si } });
    lectures.forEach((lecture, li) => {
      const { cards, ...lectureRest } = lecture;
      const deckId = `${subject.id}/${lecture.id}`;
      if (!lecture.syncPlaceholder)
        out.set(recordKey('deck', deckId), { c: 'deck', id: deckId, d: { ...lectureRest, subjectId: subject.id, pos: li } });
      cards.forEach((card, ci) => {
        const id = card.stableId ?? `${subject.id}/${lecture.id}/${card.id}`;
        out.set(recordKey('card', id), { c: 'card', id, d: { ...card, subjectId: subject.id, lessonId: lecture.id, pos: ci } });
      });
    });
  });
  return out;
}

const byPos = (a: SyncRecord, b: SyncRecord) =>
  (Number(a.d.pos) || 0) - (Number(b.d.pos) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function materialize(records: Iterable<SyncRecord>): AppLibrary {
  const subjects: SyncRecord[] = [], decks: SyncRecord[] = [], cards: SyncRecord[] = [];
  for (const r of records) (r.c === 'subject' ? subjects : r.c === 'deck' ? decks : r.c === 'card' ? cards : []).push(r);
  const subjectMap = new Map<string, AppSubject>();
  const lectureMap = new Map<string, AppLecture>();
  const strip = (d: Record<string, unknown>, ...keys: string[]) => {
    const copy = { ...d };
    for (const k of keys) delete copy[k];
    return copy;
  };
  const ensureSubject = (id: string): AppSubject => {
    let s = subjectMap.get(id);
    if (!s) {
      s = { id, name: id, total: 0, lectures: [], syncPlaceholder: true };
      subjectMap.set(id, s);
    }
    return s;
  };
  const ensureLecture = (subjectId: string, lectureId: string): AppLecture => {
    const key = `${subjectId}/${lectureId}`;
    let l = lectureMap.get(key);
    if (!l) {
      l = { id: lectureId, title: lectureId, cards: [], syncPlaceholder: true };
      lectureMap.set(key, l);
      ensureSubject(subjectId).lectures.push(l);
    }
    return l;
  };
  for (const r of [...subjects].sort(byPos))
    subjectMap.set(r.id, { ...(strip(r.d, 'pos') as unknown as AppSubject), id: r.id, total: 0, lectures: [] });
  for (const r of [...decks].sort(byPos)) {
    const subjectId = String(r.d.subjectId ?? r.id.split('/')[0]);
    const lecture = { ...(strip(r.d, 'pos', 'subjectId') as unknown as AppLecture), cards: [] } as AppLecture;
    lectureMap.set(`${subjectId}/${lecture.id}`, lecture);
    ensureSubject(subjectId).lectures.push(lecture);
  }
  for (const r of [...cards].sort(byPos)) {
    const lecture = ensureLecture(String(r.d.subjectId), String(r.d.lessonId));
    lecture.cards.push(strip(r.d, 'pos', 'subjectId', 'lessonId') as unknown as AppCard);
  }
  const ordered = [
    ...[...subjects].sort(byPos).map((r) => subjectMap.get(r.id)!),
    ...[...subjectMap.values()].filter((s) => s.syncPlaceholder),
  ];
  for (const s of ordered) s.total = s.lectures.reduce((n, l) => n + l.cards.length, 0);
  return { subjects: ordered };
}

/** Total order for record versions: (u, dev, h). */
export function compareVersion(a: { u: number; dev: string; h: string }, b: { u: number; dev: string; h: string }): number {
  if (a.u !== b.u) return a.u < b.u ? -1 : 1;
  if (a.dev !== b.dev) return a.dev < b.dev ? -1 : 1;
  if (a.h !== b.h) return a.h < b.h ? -1 : 1;
  return 0;
}

/** Hybrid clock: a write after seeing version `prevU` always beats it. */
export const nextU = (now: number, prevU?: number) => Math.max(now, (prevU ?? 0) + 1);

// ---------------------------------------------------------------------------
// Settings (exact port of src/settings.ts sanitizeSettings + DEFAULT_SETTINGS)

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type EasyDayLevel = 'normal' | 'reduced' | 'minimum';
export type EasyDays = Record<Weekday, EasyDayLevel>;

export const DEFAULT_EASY_DAYS: EasyDays = {
  mon: 'normal',
  tue: 'normal',
  wed: 'normal',
  thu: 'normal',
  fri: 'normal',
  sat: 'normal',
  sun: 'normal',
};

const VALID_EASY_DAY_LEVELS = new Set<string>(['normal', 'reduced', 'minimum']);

export function sanitizeEasyDays(input: unknown): EasyDays {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const pick = (day: Weekday): EasyDayLevel =>
    typeof raw[day] === 'string' && VALID_EASY_DAY_LEVELS.has(raw[day])
      ? (raw[day] as EasyDayLevel)
      : 'normal';
  return {
    mon: pick('mon'),
    tue: pick('tue'),
    wed: pick('wed'),
    thu: pick('thu'),
    fri: pick('fri'),
    sat: pick('sat'),
    sun: pick('sun'),
  };
}

export interface AppSettings {
  loadBalance: boolean;
  easyDays: EasyDays;
  retention: number;
  newPerDay: number;
  reviewsPerDay: number | null;
  pace: PresetId;
  accent: string;
  theme: string;
  cardStyle: string;
  font: string;
  textSize: string;
  motion: string;
  gradientSurfaces: boolean;
  gradientBackground: boolean;
  gradientMotion: string;
  gradientPalette: string;
  gradientIntensity: string;
  gradientReduced: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  loadBalance: false,
  easyDays: DEFAULT_EASY_DAYS,
  retention: .9,
  newPerDay: 40,
  reviewsPerDay: null,
  pace: 'custom',
  accent: 'blue',
  theme: 'auto',
  cardStyle: 'classic',
  font: 'system',
  textSize: 'md',
  motion: 'full',
  gradientSurfaces: true,
  gradientBackground: false,
  gradientMotion: 'animated',
  gradientPalette: 'ocean',
  gradientIntensity: 'bold',
  gradientReduced: false,
};

const VALID_PALETTES = new Set(['ocean', 'dusk', 'ember', 'moss', 'twilight', 'glacier', 'rose', 'gold', 'ink']);
const VALID_ACCENTS = new Set(['blue', 'indigo', 'purple', 'pink', 'orange', 'teal']);
const VALID_THEMES = new Set(['auto', 'light', 'dark', 'black']);
const VALID_CARDS = new Set(['classic', 'glass', 'paper']);
const VALID_FONTS = new Set(['system', 'rounded', 'serif']);
const VALID_SIZES = new Set(['sm', 'md', 'lg']);
const VALID_MOTIONS = new Set(['full', 'reduced', 'off']);
const PACES = ['slow', 'medium', 'aggressive', 'exam', 'custom'];

export function sanitizeSettings(input: unknown): AppSettings {
  if (!input || typeof input !== 'object') return { ...DEFAULT_SETTINGS, easyDays: { ...DEFAULT_EASY_DAYS } };
  const raw = input as Record<string, unknown>;
  const pick = (k: keyof AppSettings, ok: Set<string>) =>
    typeof raw[k] === 'string' && ok.has(raw[k] as string) ? (raw[k] as string) : (DEFAULT_SETTINGS[k] as string);
  return {
    retention: typeof raw.retention === 'number' && raw.retention >= .7 && raw.retention <= .99 ? raw.retention : .9,
    loadBalance: typeof raw.loadBalance === 'boolean' ? raw.loadBalance : DEFAULT_SETTINGS.loadBalance,
    easyDays: sanitizeEasyDays(raw.easyDays),
    newPerDay: typeof raw.newPerDay === 'number' && Number.isFinite(raw.newPerDay) && raw.newPerDay >= 0 && raw.newPerDay <= 500 ? Math.round(raw.newPerDay) : DEFAULT_SETTINGS.newPerDay,
    reviewsPerDay: typeof raw.reviewsPerDay === 'number' && Number.isFinite(raw.reviewsPerDay) && raw.reviewsPerDay >= 1 && raw.reviewsPerDay <= 5000 ? Math.round(raw.reviewsPerDay) : null,
    pace: typeof raw.pace === 'string' && PACES.includes(raw.pace) ? (raw.pace as PresetId) : DEFAULT_SETTINGS.pace,
    accent: pick('accent', VALID_ACCENTS),
    theme: pick('theme', VALID_THEMES),
    cardStyle: pick('cardStyle', VALID_CARDS),
    font: pick('font', VALID_FONTS),
    textSize: pick('textSize', VALID_SIZES),
    motion: pick('motion', VALID_MOTIONS),
    gradientSurfaces: typeof raw.gradientSurfaces === 'boolean' ? raw.gradientSurfaces : DEFAULT_SETTINGS.gradientSurfaces,
    gradientBackground: typeof raw.gradientBackground === 'boolean' ? raw.gradientBackground : DEFAULT_SETTINGS.gradientBackground,
    gradientMotion: raw.gradientMotion === 'animated' || raw.gradientMotion === 'still' ? raw.gradientMotion : DEFAULT_SETTINGS.gradientMotion,
    gradientPalette: typeof raw.gradientPalette === 'string' && VALID_PALETTES.has(raw.gradientPalette) ? raw.gradientPalette : DEFAULT_SETTINGS.gradientPalette,
    gradientIntensity: raw.gradientIntensity === 'subtle' || raw.gradientIntensity === 'bold' ? raw.gradientIntensity : DEFAULT_SETTINGS.gradientIntensity,
    gradientReduced: typeof raw.gradientReduced === 'boolean' ? raw.gradientReduced : DEFAULT_SETTINGS.gradientReduced,
  };
}

/** src/anki/types.ts courseCap + STUDY_CONFIG (src/scheduler.ts). */
const STUDY_COURSE_NEW: Record<string, number> = { 'analysis-1': 6, robotics: 11, 'physics-1': 18, 'programming-1': 5 };
export function courseCap(name: string): number {
  const key = ({ 'analysis 1': 'analysis-1', 'introduction to robotics': 'robotics', robotics: 'robotics', 'physics 1': 'physics-1', 'programming 1': 'programming-1' } as Record<string, string>)[name.trim().toLowerCase()];
  return key ? STUDY_COURSE_NEW[key] : 20;
}
