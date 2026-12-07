/**
 * MCP write tools (flipwise:write scope). Transport-agnostic: the stdio server registers them only
 * when writes are enabled, and the future Worker maps the OAuth scope `flipwise:write` onto them.
 * Every tool goes through runWrite(), which writes records exactly like an app device.
 */
import { z } from 'zod';
import { hashValue, recordKey } from './decoder.js';
import { okJson, toolError, type ToolCallResult } from './tools.js';
import {
  cloneLibrary,
  planned,
  runWrite,
  WriteToolError,
  type CloudVersion,
  type MutationOutput,
  type PlannedWrite,
  type Snapshot,
  type WriteRunContext,
} from './writeEngine.js';
import {
  courseCap,
  DEMO_SUBJECT_IDS,
  nextU,
  SETTINGS_KEY,
  type AppCard,
  type AppLecture,
  type AppLibrary,
  type AppStudyLimits,
  type AppSubject,
  type SyncRecord,
} from './syncContract.js';
import { cardTextToHtml, parseCardText, sha256Hex } from './vendor/cardText.js';
import { splitAiExport } from './vendor/aiExport.js';

// ---------------------------------------------------------------------------
// Scopes

export const SCOPE_READ = 'flipwise:read';
export const SCOPE_WRITE = 'flipwise:write';
export type FlipwiseScope = typeof SCOPE_READ | typeof SCOPE_WRITE;
export const hasWriteScope = (scopes: readonly string[] | undefined) => !!scopes?.includes(SCOPE_WRITE);

// ---------------------------------------------------------------------------
// Annotations

const WRITE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const DESTRUCTIVE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

// ---------------------------------------------------------------------------
// Limits & schemas

export const MAX_ADD_CARDS = 200;
export const MAX_IMPORT_CARDS = 500;
export const MAX_IDS = 500;
const MAX_TEXT = 16_000;
const TAG_RE = /^[A-Za-z0-9_-]+$/;
const CARD_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

const idemKey = z.string().trim().min(8, 'idempotency_key must be at least 8 characters').max(128).optional()
  .describe('Any unique string (e.g. a UUID). A retry with the same key and arguments returns the first result instead of writing again.');
const dryRun = (def: boolean) => z.boolean().optional().default(def).describe(def ? 'Preview only (default true). Set false to write.' : 'Preview only, without writing.');
const nameStr = (what: string) => z.string().trim().min(1, `${what} must be non-empty`).max(160, `${what} max length is 160`);
const tags = z.array(z.string().trim().regex(TAG_RE, 'tags may only use letters, digits, - and _')).max(20).optional();
const idList = (what: string) => z.array(z.string().trim().min(1).max(300)).min(1, `${what} must list at least one id`).max(MAX_IDS, `at most ${MAX_IDS} ids per call`);
const cardType = z.enum(['basic', 'basic_reverse']).describe('basic = one card; basic_reverse = also a reversed card (back -> front), like Anki "Basic (and reversed card)". Cloze is not supported by the app.');
const dedupeScope = z.enum(['deck', 'subject', 'all', 'none']).optional().default('subject')
  .describe('Skip cards whose normalized front text already exists in this scope (default subject).');

export const CreateSubjectSchema = z.object({ name: nameStr('name'), collectionLabel: nameStr('collectionLabel').optional(), idempotency_key: idemKey }).strict();
export const RenameSubjectSchema = z.object({ subjectId: z.string().trim().min(1), name: nameStr('name').optional(), collectionLabel: nameStr('collectionLabel').optional() })
  .strict().refine((v) => v.name || v.collectionLabel, 'give name and/or collectionLabel');
export const DeleteSubjectSchema = z.object({ subjectId: z.string().trim().min(1), cascade: z.boolean().optional().default(false).describe('Required when the subject still has decks/cards: soft-deletes them too (as the app does).'), dry_run: dryRun(false) }).strict();
export const RestoreSubjectSchema = z.object({ subjectId: z.string().trim().min(1) }).strict();
export const CreateDeckSchema = z.object({ subjectId: z.string().trim().min(1), title: nameStr('title'), idempotency_key: idemKey }).strict();
export const RenameDeckSchema = z.object({ deckId: z.string().trim().min(1), title: nameStr('title') }).strict();
export const DeleteDeckSchema = z.object({ deckId: z.string().trim().min(1), cascade: z.boolean().optional().default(false).describe('Required when the deck still has cards: soft-deletes them too.'), dry_run: dryRun(false) }).strict();
export const RestoreDeckSchema = z.object({ deckId: z.string().trim().min(1) }).strict();

const NewCardSchema = z.object({
  front: z.string().trim().min(1, 'front must be non-empty').max(MAX_TEXT),
  back: z.string().trim().min(1, 'back must be non-empty').max(MAX_TEXT),
  type: cardType.optional().default('basic'),
  tags,
  source: z.string().trim().max(200).optional(),
  id: z.string().trim().regex(CARD_ID_RE, 'id must be 1-80 chars of letters, digits, _ . : -').optional().describe('Optional stable note id (like the ID: line of AI import).'),
}).strict();

export const AddCardsSchema = z.object({
  deckId: z.string().trim().min(1).optional().describe('Existing deck (from list_subjects). Or give subjectId/subjectName + deckTitle.'),
  subjectId: z.string().trim().min(1).optional(),
  subjectName: nameStr('subjectName').optional().describe('Creates the subject if no subject has this name.'),
  collectionLabel: nameStr('collectionLabel').optional(),
  deckTitle: nameStr('deckTitle').optional().describe('Creates the deck in the subject if missing.'),
  cards: z.array(NewCardSchema).min(1).max(MAX_ADD_CARDS, `at most ${MAX_ADD_CARDS} cards per call`),
  dedupe: dedupeScope,
  dry_run: dryRun(true),
  idempotency_key: idemKey,
}).strict().refine((v) => v.deckId || ((v.subjectId || v.subjectName) && v.deckTitle), 'give deckId, or subjectId/subjectName plus deckTitle');

export const UpdateCardSchema = z.object({
  cardId: z.string().trim().min(1),
  front: z.string().trim().min(1).max(MAX_TEXT).optional(),
  back: z.string().trim().min(1).max(MAX_TEXT).optional(),
  tags,
  source: z.string().trim().max(200).nullable().optional().describe('null clears the source'),
  type: cardType.optional(),
  expected_hash: z.string().trim().min(1).optional().describe('hash from get_card; refuses if the card changed since.'),
}).strict();

const CardStatusSchema = z.object({
  cardIds: idList('cardIds'),
  dry_run: dryRun(false),
  idempotency_key: idemKey,
}).strict();
const FlagCardsSchema = CardStatusSchema.extend({
  flag: z.number().int().min(0).max(7).describe('Anki flag colour (1–7), or 0 to clear.'),
});

export const MoveCardsSchema = z.object({
  cardIds: idList('cardIds'),
  targetDeckId: z.string().trim().min(1),
  include_siblings: z.boolean().optional().default(true).describe('Also move the reverse card of the same note.'),
  dry_run: dryRun(false),
}).strict();

export const DeleteCardsSchema = z.object({
  cardIds: idList('cardIds'),
  include_siblings: z.boolean().optional().default(true).describe('Also delete the reverse card of the same note.'),
  dry_run: dryRun(false),
}).strict();
export const RestoreCardsSchema = z.object({ cardIds: idList('cardIds') }).strict();

export const ImportCardsSchema = z.object({
  text: z.string().min(1).max(1_000_000).describe('A FLIPWISE CARDS v1 block (or a whole AI export .md with notes) as produced by the app\'s AI import prompt.'),
  dedupe: dedupeScope,
  apply_subject_merges: z.boolean().optional().default(true).describe('Adopt the casing of an existing course with the same name (app default when you tap Merge).'),
  allow_partial: z.boolean().optional().default(false).describe('If the text was cut off, import the complete cards before the cut.'),
  dry_run: dryRun(true),
  idempotency_key: idemKey,
}).strict();

const dayRe = /^\d{4}-\d{2}-\d{2}$/;
export const UpdateStudySettingsSchema = z.object({
  scope: z.enum(['global', 'subject', 'deck']),
  subjectId: z.string().trim().min(1).optional(),
  deckId: z.string().trim().min(1).optional(),
  retention: z.number().min(0.7).max(0.99).optional().describe('global only: desired retention 0.70-0.99'),
  newPerDay: z.number().int().min(0).optional().describe('global 0-500, subject/deck 0-200'),
  reviewsPerDay: z.number().int().min(0).nullable().optional().describe('global 1-5000 or null (no limit); subject/deck 0-1000 or null (inherit)'),
  targetDate: z.string().regex(dayRe, 'targetDate must be YYYY-MM-DD').nullable().optional().describe('subject/deck only: exam date, null clears'),
  requireLectureRead: z.boolean().optional().describe('subject only: hold new cards of a lecture until that lecture is marked read'),
}).strict().superRefine((v, ctx) => {
  const bad = (m: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message: m });
  if (v.scope === 'subject' && !v.subjectId) bad('scope subject needs subjectId');
  if (v.scope === 'deck' && !v.deckId) bad('scope deck needs deckId');
  if (v.requireLectureRead !== undefined && v.scope !== 'subject') bad('requireLectureRead is a per-subject setting (scope subject)');
  if (v.scope === 'global') {
    if (v.targetDate !== undefined) bad('targetDate is per subject/deck');
    if (v.newPerDay !== undefined && v.newPerDay > 500) bad('global newPerDay max is 500');
    if (v.reviewsPerDay !== undefined && v.reviewsPerDay !== null && (v.reviewsPerDay < 1 || v.reviewsPerDay > 5000)) bad('global reviewsPerDay must be 1-5000 or null');
  } else {
    if (v.retention !== undefined) bad('retention is a global setting (scope global)');
    if (v.newPerDay !== undefined && v.newPerDay > 200) bad('subject/deck newPerDay max is 200');
    if (v.reviewsPerDay != null && v.reviewsPerDay > 1000) bad('subject/deck reviewsPerDay max is 1000');
  }
  if ([v.retention, v.newPerDay, v.reviewsPerDay, v.targetDate, v.requireLectureRead].every((x) => x === undefined)) bad('nothing to change');
});

export const SetLectureReadSchema = z.object({
  subject: z.string().trim().min(1, 'subject must be non-empty').max(300)
    .describe('Subject id or name (from list_subjects).'),
  deck: z.string().trim().min(1, 'deck must be non-empty').max(300)
    .describe('Lecture deck id (<subjectId>/<lessonId>), lesson id, or title within the subject.'),
  read: z.boolean()
    .describe('true to mark the lecture as read (unblocks new cards when the subject gate is on); false to mark unread.'),
  dry_run: dryRun(false),
  idempotency_key: idemKey,
}).strict();

// ---------------------------------------------------------------------------
// Tool catalogue

export type WriteToolName =
  | 'create_subject' | 'rename_subject' | 'delete_subject' | 'restore_subject'
  | 'create_deck' | 'rename_deck' | 'delete_deck' | 'restore_deck'
  | 'suspend_cards' | 'unsuspend_cards' | 'flag_cards'
  | 'add_cards' | 'update_card' | 'move_cards' | 'delete_cards' | 'restore_cards'
  | 'import_cards' | 'update_study_settings' | 'set_lecture_read';

export interface WriteToolSpec {
  name: WriteToolName;
  title: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  annotations: typeof WRITE_ANNOTATIONS | typeof DESTRUCTIVE_ANNOTATIONS;
}

const spec = (name: WriteToolName, title: string, description: string, inputSchema: z.ZodTypeAny, destructive = false): WriteToolSpec =>
  ({ name, title, description, inputSchema, annotations: destructive ? DESTRUCTIVE_ANNOTATIONS : WRITE_ANNOTATIONS });

export const WRITE_TOOLS: readonly WriteToolSpec[] = [
  spec('create_subject', 'Create Subject', 'Create a subject (course). Returns the existing one if a live subject already has this id.', CreateSubjectSchema),
  spec('rename_subject', 'Rename Subject', 'Rename a subject and/or change its collection label.', RenameSubjectSchema),
  spec('delete_subject', 'Delete Subject', 'Soft-delete a subject. Refuses if it has decks/cards unless cascade=true (then they are soft-deleted too, as the app does). Undo with restore_subject.', DeleteSubjectSchema, true),
  spec('restore_subject', 'Restore Subject', 'Restore a subject deleted through MCP, with the decks and cards that the same delete removed.', RestoreSubjectSchema),
  spec('create_deck', 'Create Deck', 'Create a deck (lecture) in a subject. Returns the existing deck if it already exists.', CreateDeckSchema),
  spec('rename_deck', 'Rename Deck', 'Rename a deck (lecture).', RenameDeckSchema),
  spec('delete_deck', 'Delete Deck', 'Soft-delete a deck (lecture). Refuses if it has cards unless cascade=true. Undo with restore_deck.', DeleteDeckSchema, true),
  spec('restore_deck', 'Restore Deck', 'Restore a deck deleted through MCP, with the cards that the same delete removed.', RestoreDeckSchema),
  spec('add_cards', 'Add Cards', `Add up to ${MAX_ADD_CARDS} cards (basic or basic_reverse) to a deck, creating the subject/deck if needed. Text uses the app's card syntax (LaTeX \\( \\), **bold**, \`code\`, "- " lists). Skips duplicates by normalized front. dry_run defaults to true.`, AddCardsSchema),
  spec('update_card', 'Update Card', 'Edit a card\'s front, back, tags, source or type (basic/basic_reverse). The reverse card of the same note is kept in sync.', UpdateCardSchema),
  spec('suspend_cards', 'Suspend Cards', 'Exclude the selected cards from study.', CardStatusSchema),
  spec('unsuspend_cards', 'Unsuspend Cards', 'Return the selected cards to study.', CardStatusSchema),
  spec('flag_cards', 'Flag Cards', 'Set or clear the Anki flag on selected cards.', FlagCardsSchema),
  spec('move_cards', 'Move Cards', 'Move cards to another deck (any subject). Cards keep their ids and review history.', MoveCardsSchema),
  spec('delete_cards', 'Delete Cards', 'Soft-delete cards (tombstones that sync to every device). Undo with restore_cards.', DeleteCardsSchema, true),
  spec('restore_cards', 'Restore Cards', 'Restore cards deleted through MCP (their deck must exist).', RestoreCardsSchema),
  spec('import_cards', 'Import AI Cards', `Import a FLIPWISE CARDS v1 block with the app's own AI-import parser (up to ${MAX_IMPORT_CARDS} cards). Creates subjects/decks, upserts by note id, skips duplicates. dry_run defaults to true.`, ImportCardsSchema),
  spec('update_study_settings', 'Update Study Settings', 'Change study limits: global (desired retention, new/reviews per day) via the per-field settings merge, or per subject/deck (new/reviews per day, exam date, subject requireLectureRead gate).', UpdateStudySettingsSchema),
  spec('set_lecture_read', 'Set Lecture Read', 'Mark a lecture deck as read or unread (used by the per-subject reading gate for introducing new cards). Accepts subject id/name and deck id/lesson id/title.', SetLectureReadSchema),
];

export const WRITE_TOOL_NAMES: readonly WriteToolName[] = WRITE_TOOLS.map((t) => t.name);

// ---------------------------------------------------------------------------
// Helpers over the materialized library

export function normalizeFront(text: string): string {
  return text
    .replace(/<\/?(?:br|p|div|li|ul|ol)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const cardKeyId = (s: AppSubject, l: AppLecture, c: AppCard) => c.stableId ?? `${s.id}/${l.id}/${c.id}`;

interface CardLoc { subject: AppSubject; lecture: AppLecture; card: AppCard; cardId: string }

function indexCards(lib: AppLibrary): Map<string, CardLoc> {
  const out = new Map<string, CardLoc>();
  for (const subject of lib.subjects) for (const lecture of subject.lectures) for (const card of lecture.cards)
    out.set(cardKeyId(subject, lecture, card), { subject, lecture, card, cardId: cardKeyId(subject, lecture, card) });
  return out;
}

const liveSubject = (lib: AppLibrary, id: string) => lib.subjects.find((s) => s.id === id && !s.syncPlaceholder);

function liveDeck(lib: AppLibrary, deckId: string): { subject: AppSubject; lecture: AppLecture } | null {
  for (const subject of lib.subjects) for (const lecture of subject.lectures)
    if (`${subject.id}/${lecture.id}` === deckId && !lecture.syncPlaceholder && !subject.syncPlaceholder) return { subject, lecture };
  return null;
}

function requireSubject(lib: AppLibrary, id: string): AppSubject {
  const s = liveSubject(lib, id);
  if (!s) throw new WriteToolError(`Subject not found: "${id}". Use list_subjects to see subject ids${DEMO_SUBJECT_IDS.includes(id as never) ? ' (built-in demo subjects are not synced and cannot be edited)' : ''}.`);
  return s;
}

function requireDeck(lib: AppLibrary, deckId: string) {
  const d = liveDeck(lib, deckId);
  if (!d) throw new WriteToolError(`Deck not found: "${deckId}". Deck ids look like "<subjectId>/<lessonId>"; use list_subjects.`);
  return d;
}

/** Resolve a subject by exact id or case-insensitive name (or "collectionLabel::name"). */
function resolveSubject(lib: AppLibrary, query: string): AppSubject {
  assertNotDemo(query);
  const exact = liveSubject(lib, query);
  if (exact) return exact;
  const q = query.trim().toLowerCase();
  const live = lib.subjects.filter((s) => !s.syncPlaceholder);
  const matches = live.filter(
    (s) =>
      s.name.trim().toLowerCase() === q ||
      (s.collectionLabel && `${s.collectionLabel}::${s.name}`.trim().toLowerCase() === q),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new WriteToolError(
      `Ambiguous subject "${query}" matches multiple subjects: ${matches.map((s) => s.id).join(', ')}. Pass the exact subjectId.`,
    );
  }
  throw new WriteToolError(`Subject not found: "${query}". Use list_subjects to see available subjects.`);
}

/** Resolve a lecture deck inside `subject` by deckId, lessonId, encoded lessonId, or case-insensitive title. */
function resolveDeck(subject: AppSubject, query: string): AppLecture {
  const live = subject.lectures.filter((l) => !l.syncPlaceholder);
  const exact = live.find(
    (l) => `${subject.id}/${l.id}` === query || l.id === query || l.id === encodeURIComponent(query),
  );
  if (exact) return exact;
  const q = query.trim().toLowerCase();
  const matches = live.filter((l) => l.title.trim().toLowerCase() === q);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new WriteToolError(
      `Ambiguous deck "${query}" in "${subject.name}" matches: ${matches.map((l) => `${subject.id}/${l.id}`).join(', ')}. Pass the exact deckId.`,
    );
  }
  throw new WriteToolError(`Deck not found in "${subject.name}": "${query}". Use list_subjects to see available decks.`);
}

export const subjectIdFor = (name: string, collectionLabel?: string) =>
  `anki-${encodeURIComponent(collectionLabel ? `${collectionLabel}::${name}` : name)}`;
export const lessonIdFor = (title: string) => encodeURIComponent(title);

function deckPathOf(subject: AppSubject, lecture: AppLecture): string {
  const existing = lecture.cards.find((c) => typeof c.deckPath === 'string' && c.deckPath)?.deckPath;
  if (existing) return existing;
  return [subject.collectionLabel, subject.name, lecture.title].filter(Boolean).join('::');
}

function nextQueuePosition(subject: AppSubject): number {
  let max = 0;
  for (const l of subject.lectures) for (const c of l.cards) if (typeof c.queuePosition === 'number' && c.queuePosition > max) max = c.queuePosition;
  return max + 1;
}

/** Note siblings: cards of the same Anki note (same guid) — the reverse card of basic_reverse. */
function siblings(index: Map<string, CardLoc>, loc: CardLoc): CardLoc[] {
  const guid = loc.card.guid;
  if (!guid) return [];
  return [...index.values()].filter((o) => o !== loc && o.card.guid === guid);
}

function removeCard(loc: CardLoc) {
  const i = loc.lecture.cards.indexOf(loc.card);
  if (i >= 0) loc.lecture.cards.splice(i, 1);
}

function frontsInScope(lib: AppLibrary, scope: 'deck' | 'subject' | 'all' | 'none', subjectId: string, deckId: string): Map<string, string> {
  const out = new Map<string, string>();
  if (scope === 'none') return out;
  for (const s of lib.subjects) for (const l of s.lectures) {
    if (scope === 'subject' && s.id !== subjectId) continue;
    if (scope === 'deck' && `${s.id}/${l.id}` !== deckId) continue;
    for (const c of l.cards) if (!c.ord) out.set(normalizeFront(String(c.front ?? '')), cardKeyId(s, l, c));
  }
  return out;
}

function assertNotDemo(id: string) {
  if (DEMO_SUBJECT_IDS.some((d) => id === d || id.startsWith(`${d}/`)))
    throw new WriteToolError(`"${id}" is built-in demo content, which never syncs; MCP cannot write it.`);
}

/** New basic / reverse cards exactly as the AI-import parser builds them (src/anki/cardText.ts). */
export function buildNoteCards(input: { front: string; back: string; type: 'basic' | 'basic_reverse'; tags?: string[]; source?: string; id?: string }, deckPath: string, queuePosition: number): AppCard[] {
  const guid = input.id || sha256Hex(JSON.stringify([deckPath, input.front])).slice(0, 32);
  const front = cardTextToHtml(input.front);
  const back = cardTextToHtml(input.back);
  const fields: Record<string, string> = { Front: front, Back: back };
  if (input.source) fields.Source = input.source;
  const make = (ord: number): AppCard => {
    const stableId = `anki:${encodeURIComponent(guid)}:${ord}`;
    return {
      id: stableId,
      stableId,
      guid,
      ord,
      template: `Card ${ord + 1}`,
      front: ord === 1 ? back : front,
      back: ord === 1 ? front : back,
      ...(input.source ? { source: input.source } : {}),
      format: 'anki',
      queuePosition,
      tags: input.tags ?? [],
      fields: { ...fields },
      extra: {},
      deckPath,
    };
  };
  return input.type === 'basic_reverse' ? [make(0), make(1)] : [make(0)];
}

/** Ensure a subject + deck exist (creating like the AI import would) and return them. */
function ensureTarget(lib: AppLibrary, t: { deckId?: string; subjectId?: string; subjectName?: string; collectionLabel?: string; deckTitle?: string }) {
  const created: string[] = [];
  if (t.deckId) { assertNotDemo(t.deckId); return { ...requireDeck(lib, t.deckId), created }; }
  let subject: AppSubject | undefined;
  if (t.subjectId) subject = requireSubject(lib, t.subjectId);
  else {
    const name = t.subjectName!;
    subject = lib.subjects.find((s) => !s.syncPlaceholder && s.name.trim().toLowerCase() === name.trim().toLowerCase() && (!t.collectionLabel || s.collectionLabel === t.collectionLabel));
    if (!subject) {
      const id = subjectIdFor(name, t.collectionLabel);
      assertNotDemo(id);
      subject = lib.subjects.find((s) => s.id === id);
      if (!subject) {
        subject = { id, name, ...(t.collectionLabel ? { collectionLabel: t.collectionLabel } : {}), total: 0, dailyNew: courseCap(name), lectures: [] };
        lib.subjects.push(subject);
        created.push(`subject:${id}`);
      } else if (subject.syncPlaceholder) {
        Object.assign(subject, { name, ...(t.collectionLabel ? { collectionLabel: t.collectionLabel } : {}), dailyNew: courseCap(name) });
        delete subject.syncPlaceholder;
        created.push(`subject:${id}`);
      }
    }
  }
  assertNotDemo(subject.id);
  const title = t.deckTitle!;
  let lecture = subject.lectures.find((l) => !l.syncPlaceholder && l.title.trim().toLowerCase() === title.trim().toLowerCase());
  if (!lecture) {
    const lessonId = lessonIdFor(title);
    lecture = subject.lectures.find((l) => l.id === lessonId);
    if (!lecture) {
      lecture = { id: lessonId, title, cards: [] };
      subject.lectures.push(lecture);
    } else {
      lecture.title = title;
      delete lecture.syncPlaceholder;
    }
    created.push(`deck:${subject.id}/${lecture.id}`);
  }
  return { subject, lecture, created };
}

// ---------------------------------------------------------------------------
// Handlers

export interface WriteToolContext extends WriteRunContext {
  /** Granted scopes; write tools refuse without `flipwise:write` (defense in depth). */
  scopes: readonly string[];
}

function formatZod(err: z.ZodError): string {
  return `Invalid input: ${err.issues.map((i) => `${i.path.length ? i.path.join('.') : 'input'}: ${i.message}`).join('; ')}`;
}

const stripControl = (args: Record<string, unknown>) => {
  const { idempotency_key: _k, dry_run: _d, ...rest } = args;
  return rest;
};

/** Restore tombstones written by MCP (they carry the deleted payload in `mcpPrev`). */
function restorable(v: CloudVersion | undefined): Record<string, unknown> | null {
  const prev = v?.raw.mcpPrev;
  return v?.del && prev && typeof prev === 'object' && !Array.isArray(prev) ? (prev as Record<string, unknown>) : null;
}

/** Re-insert restored records at their old positions (pos) in the live library. */
function insertRestored(snap: Snapshot, restored: SyncRecord[]): AppLibrary {
  const lib = cloneLibrary(snap.lib);
  const rank = { subject: 0, deck: 1, card: 2, settings: 3 } as const;
  const sorted = [...restored].sort((a, b) => rank[a.c] - rank[b.c] || (Number(a.d.pos) || 0) - (Number(b.d.pos) || 0));
  const at = <T>(arr: T[], pos: unknown, item: T) => arr.splice(Math.min(arr.length, Math.max(0, Number(pos) || 0)), 0, item);
  for (const r of sorted) {
    const { pos, subjectId, lessonId, ...rest } = r.d as Record<string, unknown> & { pos?: number; subjectId?: string; lessonId?: string };
    if (r.c === 'subject') at(lib.subjects, pos, { ...(rest as unknown as AppSubject), id: r.id, total: 0, lectures: [] });
    else if (r.c === 'deck') {
      const s = lib.subjects.find((x) => x.id === String(subjectId ?? r.id.split('/')[0]));
      if (s) at(s.lectures, pos, { ...(rest as unknown as AppLecture), cards: [] });
    } else if (r.c === 'card') {
      const l = liveDeck(lib, `${String(subjectId)}/${String(lessonId)}`)?.lecture;
      if (l) at(l.cards, pos, rest as unknown as AppCard);
    }
  }
  for (const s of lib.subjects) s.total = s.lectures.reduce((n, l) => n + l.cards.length, 0);
  return lib;
}

function restoreGroup(snap: Snapshot, root: CloudVersion, filter: (v: CloudVersion) => boolean): AppLibrary {
  const op = root.raw.mcpOp;
  const records: SyncRecord[] = [];
  const add = (v: CloudVersion) => { const d = restorable(v); if (d) records.push({ c: v.c, id: v.id, d }); };
  add(root);
  if (typeof op === 'string')
    for (const v of snap.versions.values()) if (v !== root && v.raw.mcpOp === op && filter(v) && !snap.live.has(v.key)) add(v);
  return insertRestored(snap, records);
}

function settingsWrite(snap: Snapshot, patch: Record<string, unknown>, now: number, dev: string): PlannedWrite | null {
  const cur = snap.settings && !snap.settings.del ? snap.settings : null;
  const curD = (cur?.d ?? {}) as Record<string, unknown>;
  const changed = Object.entries(patch).filter(([k, v]) => hashValue(curD[k]) !== hashValue(v) || !(k in curD));
  if (!changed.length) return null;
  const rawF = (cur?.raw.f && typeof cur.raw.f === 'object' ? cur.raw.f : {}) as Record<string, { u?: unknown; dev?: unknown }>;
  const f: Record<string, { u: number; dev: string }> = {};
  let maxU = cur?.u ?? snap.settings?.u ?? 0;
  for (const k of Object.keys(curD)) {
    const s = rawF[k];
    // A field without its own stamp was versioned by the record (what mergeSettings assumes):
    // freeze that explicitly, or the new record version would make old values look new.
    f[k] = s && typeof s.u === 'number' && typeof s.dev === 'string' ? { u: s.u, dev: s.dev } : { u: cur!.u, dev: cur!.dev };
    maxU = Math.max(maxU, f[k].u);
  }
  const u = nextU(now, maxU);
  const d = { ...curD };
  for (const [k, v] of changed) { d[k] = v; f[k] = { u, dev }; }
  return planned(SETTINGS_KEY, 'settings', `records/${SETTINGS_KEY}`, { c: 'settings', id: 'appearance', u, dev, h: hashValue(d), d, f }, snap.settings ? snap.settings.updateTime || undefined : false);
}

function editLimits(current: AppStudyLimits | undefined, patch: { newPerDay?: number | null; reviewsPerDay?: number | null; targetDate?: string | null }): AppStudyLimits | undefined {
  // src/studyOptions.ts editLimits (set => preset custom) + resetLimits (null => inherit).
  let next: AppStudyLimits = { ...current };
  const sets = Object.entries(patch).filter(([, v]) => v !== undefined && v !== null);
  const clears = Object.entries(patch).filter(([, v]) => v === null).map(([k]) => k as keyof AppStudyLimits);
  if (sets.length) next = { ...next, ...Object.fromEntries(sets), preset: 'custom' };
  for (const k of clears) {
    delete next[k];
    if (k === 'targetDate' && next.preset === 'exam') delete next.preset;
  }
  const meaningful = next.newPerDay !== undefined || next.reviewsPerDay !== undefined || next.targetDate !== undefined;
  return meaningful ? next : undefined;
}

type Handler = (args: any, ctx: WriteToolContext) => Promise<unknown>;

type R = Record<string, unknown>;
const run = (ctx: WriteToolContext, tool: string, args: Record<string, unknown>, mutate: (snap: Snapshot) => MutationOutput<R>) =>
  runWrite<R>(ctx, { tool, dryRun: args.dry_run === true, idempotencyKey: args.idempotency_key as string | undefined, args: stripControl(args) }, mutate)
    .then(({ summary, result }) => ({ ...result, ...summary }));

function setCardStatus(tool: WriteToolName, ctx: WriteToolContext, args: R, patch: Partial<AppCard>) {
  return run(ctx, tool, args, snap => {
    const lib = cloneLibrary(snap.lib);
    const index = indexCards(lib);
    const cardIds: string[] = [], notFound: string[] = [];
    for (const id of new Set(args.cardIds as string[])) {
      const loc = index.get(id);
      if (!loc) { notFound.push(id); continue; }
      assertNotDemo(id);
      Object.assign(loc.card, patch);
      cardIds.push(id);
    }
    if (!cardIds.length) throw new WriteToolError('None of the selected cards were found.');
    return { lib, result: { cardIds, notFound } };
  });
}

const HANDLERS: Record<WriteToolName, Handler> = {
  async create_subject(a, ctx) {
    return run(ctx, 'create_subject', a, (snap) => {
      const id = subjectIdFor(a.name, a.collectionLabel);
      assertNotDemo(id);
      if (liveSubject(snap.lib, id)) return { result: { subjectId: id, created: false, note: 'Subject already exists.' } };
      const lib = cloneLibrary(snap.lib);
      const ph = lib.subjects.find((s) => s.id === id);
      const fields = { name: a.name, ...(a.collectionLabel ? { collectionLabel: a.collectionLabel } : {}), dailyNew: courseCap(a.name) };
      if (ph) { Object.assign(ph, fields); delete ph.syncPlaceholder; }
      else lib.subjects.push({ id, total: 0, lectures: [], ...fields });
      return { lib, result: { subjectId: id, created: true } };
    });
  },

  async rename_subject(a, ctx) {
    return run(ctx, 'rename_subject', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const s = requireSubject(lib, a.subjectId);
      if (a.name) s.name = a.name;
      if (a.collectionLabel) s.collectionLabel = a.collectionLabel;
      return { lib, result: { subjectId: s.id, name: s.name, ...(s.collectionLabel ? { collectionLabel: s.collectionLabel } : {}) } };
    });
  },

  async delete_subject(a, ctx) {
    return run(ctx, 'delete_subject', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const s = requireSubject(lib, a.subjectId);
      const decks = s.lectures.length, cards = s.total;
      if ((decks || cards) && !a.cascade)
        throw new WriteToolError(`Subject "${s.name}" still has ${decks} deck(s) and ${cards} card(s). Pass cascade=true to soft-delete them too (restore_subject undoes it).`);
      lib.subjects.splice(lib.subjects.indexOf(s), 1);
      return { lib, result: { subjectId: a.subjectId, deletedDecks: decks, deletedCards: cards } };
    });
  },

  async restore_subject(a, ctx) {
    return run(ctx, 'restore_subject', a, (snap) => {
      if (liveSubject(snap.lib, a.subjectId)) return { result: { subjectId: a.subjectId, restored: false, note: 'Subject is not deleted.' } };
      const root = snap.versions.get(recordKey('subject', a.subjectId));
      if (!restorable(root))
        throw new WriteToolError(root?.del ? `Subject "${a.subjectId}" was deleted on a device; its content is not kept in the cloud, so MCP cannot restore it (re-import instead).` : `No deleted subject "${a.subjectId}".`);
      const lib = restoreGroup(snap, root!, (v) => v.c !== 'subject');
      const s = liveSubject(lib, a.subjectId)!;
      return { lib, result: { subjectId: a.subjectId, restored: true, decks: s.lectures.length, cards: s.total } };
    });
  },

  async create_deck(a, ctx) {
    return run(ctx, 'create_deck', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      requireSubject(lib, a.subjectId);
      assertNotDemo(a.subjectId);
      const { subject, lecture, created } = ensureTarget(lib, { subjectId: a.subjectId, deckTitle: a.title });
      const deckId = `${subject.id}/${lecture.id}`;
      return created.length ? { lib, result: { deckId, created: true } } : { result: { deckId, created: false, note: 'Deck already exists.' } };
    });
  },

  async rename_deck(a, ctx) {
    return run(ctx, 'rename_deck', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const { lecture } = requireDeck(lib, a.deckId);
      lecture.title = a.title;
      return { lib, result: { deckId: a.deckId, title: a.title } };
    });
  },

  async delete_deck(a, ctx) {
    return run(ctx, 'delete_deck', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const { subject, lecture } = requireDeck(lib, a.deckId);
      if (lecture.cards.length && !a.cascade)
        throw new WriteToolError(`Deck "${lecture.title}" still has ${lecture.cards.length} card(s). Pass cascade=true to soft-delete them too (restore_deck undoes it).`);
      subject.lectures.splice(subject.lectures.indexOf(lecture), 1);
      return { lib, result: { deckId: a.deckId, deletedCards: lecture.cards.length } };
    });
  },

  async restore_deck(a, ctx) {
    return run(ctx, 'restore_deck', a, (snap) => {
      if (liveDeck(snap.lib, a.deckId)) return { result: { deckId: a.deckId, restored: false, note: 'Deck is not deleted.' } };
      const root = snap.versions.get(recordKey('deck', a.deckId));
      if (!restorable(root))
        throw new WriteToolError(root?.del ? `Deck "${a.deckId}" was deleted on a device; its content is not kept in the cloud, so MCP cannot restore it.` : `No deleted deck "${a.deckId}".`);
      const subjectId = String(restorable(root)!.subjectId);
      if (!liveSubject(snap.lib, subjectId)) throw new WriteToolError(`Its subject "${subjectId}" is deleted; restore_subject first.`);
      const lib = restoreGroup(snap, root!, (v) => v.c === 'card');
      return { lib, result: { deckId: a.deckId, restored: true, cards: liveDeck(lib, a.deckId)?.lecture.cards.length ?? 0 } };
    });
  },

  async add_cards(a, ctx) {
    return run(ctx, 'add_cards', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const { subject, lecture, created } = ensureTarget(lib, a);
      const deckId = `${subject.id}/${lecture.id}`;
      const deckPath = deckPathOf(subject, lecture);
      const index = indexCards(lib);
      const fronts = frontsInScope(lib, a.dedupe, subject.id, deckId);
      let qp = nextQueuePosition(subject);
      const added: string[] = [];
      const skipped: Array<{ index: number; reason: string; cardId?: string }> = [];
      const warnings: string[] = [];
      a.cards.forEach((input: z.infer<typeof NewCardSchema>, i: number) => {
        const cards = buildNoteCards(input, deckPath, qp);
        const norm = normalizeFront(cards[0].front);
        const dupe = fronts.get(norm);
        if (dupe) return skipped.push({ index: i, reason: added.includes(dupe) ? 'duplicate_in_request' : 'duplicate_front', cardId: dupe });
        const existing = index.get(cards[0].stableId!);
        if (existing) return skipped.push({ index: i, reason: 'id_exists', cardId: existing.cardId });
        if (input.back.split(/\s+/).length > 60) warnings.push(`card ${i}: long answer (>60 words) is hard to rate honestly`);
        qp++;
        for (const c of cards) { lecture.cards.push(c); added.push(c.stableId!); }
        fronts.set(norm, cards[0].stableId!);
      });
      return {
        lib,
        result: { deckId, subjectId: subject.id, created, added: added.length, addedCardIds: added.slice(0, 50), skipped, ...(warnings.length ? { warnings: warnings.slice(0, 10) } : {}) },
      };
    });
  },

  async update_card(a, ctx) {
    return run(ctx, 'update_card', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const index = indexCards(lib);
      const loc = index.get(a.cardId);
      if (!loc) throw new WriteToolError(`Card not found: "${a.cardId}". Use search to find card ids.`);
      assertNotDemo(loc.cardId);
      if (a.expected_hash) {
        const v = snap.versions.get(recordKey('card', loc.cardId));
        if (v && v.h !== a.expected_hash) throw new WriteToolError(`Card "${a.cardId}" changed since you read it (hash ${v.h}, expected ${a.expected_hash}). Re-read it with get_card and retry.`);
      }
      const sibs = siblings(index, loc);
      const note = [loc, ...sibs];
      const isRev = (l: CardLoc) => l.card.ord === 1;
      const primary = note.find((l) => !isRev(l)) ?? loc;
      // Edits address the note: front/back mean the primary (ord 0) direction.
      const frontHtml = a.front !== undefined ? cardTextToHtml(a.front) : undefined;
      const backHtml = a.back !== undefined ? cardTextToHtml(a.back) : undefined;
      for (const l of note) {
        const c = l.card;
        const f = isRev(l) ? backHtml : frontHtml, b = isRev(l) ? frontHtml : backHtml;
        if (f !== undefined) c.front = f;
        if (b !== undefined) c.back = b;
        if (c.fields) {
          if (frontHtml !== undefined && 'Front' in c.fields) c.fields.Front = frontHtml;
          if (backHtml !== undefined && 'Back' in c.fields) c.fields.Back = backHtml;
        }
        if (a.tags) c.tags = a.tags;
        if (a.source === null) { delete c.source; if (c.fields) delete c.fields.Source; }
        else if (a.source !== undefined) { c.source = a.source; if (c.fields) c.fields.Source = a.source; }
      }
      const changes: string[] = [];
      if (a.type === 'basic') {
        for (const l of note.filter(isRev)) { removeCard(l); changes.push(`removed reverse ${l.cardId}`); }
      } else if (a.type === 'basic_reverse' && !note.some(isRev)) {
        const c = primary.card;
        if (!c.guid) throw new WriteToolError('This card has no note id (guid), so a reverse card cannot be added.');
        const stableId = `anki:${encodeURIComponent(c.guid)}:1`;
        const rev: AppCard = { ...structuredClone(c), id: stableId, stableId, ord: 1, template: 'Card 2', front: c.back, back: c.front };
        primary.lecture.cards.splice(primary.lecture.cards.indexOf(c) + 1, 0, rev);
        changes.push(`added reverse ${stableId}`);
      }
      return { lib, result: { cardId: loc.cardId, noteCards: note.map((l) => l.cardId), ...(changes.length ? { changes } : {}) } };
    });
  },

  suspend_cards: (a, ctx) => setCardStatus('suspend_cards', ctx, a, { suspended: true }),
  unsuspend_cards: (a, ctx) => setCardStatus('unsuspend_cards', ctx, a, { suspended: false }),
  flag_cards: (a, ctx) => setCardStatus('flag_cards', ctx, a, { flag: a.flag }),

  async move_cards(a, ctx) {
    return run(ctx, 'move_cards', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const { subject, lecture } = requireDeck(lib, a.targetDeckId);
      assertNotDemo(a.targetDeckId);
      const index = indexCards(lib);
      const deckPath = deckPathOf(subject, lecture);
      const missing: string[] = [], moved: string[] = [], already: string[] = [];
      const seen = new Set<string>();
      for (const id of a.cardIds as string[]) {
        const loc = index.get(id);
        if (!loc) { missing.push(id); continue; }
        for (const l of a.include_siblings ? [loc, ...siblings(index, loc)] : [loc]) {
          if (seen.has(l.cardId)) continue;
          seen.add(l.cardId);
          if (l.lecture === lecture) { already.push(l.cardId); continue; }
          removeCard(l);
          if (l.card.deckPath !== undefined) l.card.deckPath = deckPath;
          lecture.cards.push(l.card);
          moved.push(l.cardId);
        }
      }
      if (!moved.length && missing.length) throw new WriteToolError(`None of the cards were found: ${missing.slice(0, 10).join(', ')}.`);
      return { lib, result: { targetDeckId: a.targetDeckId, moved: moved.length, movedCardIds: moved.slice(0, 50), alreadyThere: already.length, notFound: missing } };
    });
  },

  async delete_cards(a, ctx) {
    return run(ctx, 'delete_cards', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const index = indexCards(lib);
      const missing: string[] = [], deleted = new Set<string>();
      for (const id of a.cardIds as string[]) {
        const loc = index.get(id);
        if (!loc) { missing.push(id); continue; }
        for (const l of a.include_siblings ? [loc, ...siblings(index, loc)] : [loc]) {
          if (deleted.has(l.cardId)) continue;
          deleted.add(l.cardId);
          removeCard(l);
        }
      }
      if (!deleted.size) throw new WriteToolError(`None of the cards were found (already deleted?): ${missing.slice(0, 10).join(', ')}.`);
      return { lib, result: { deleted: deleted.size, deletedCardIds: [...deleted].slice(0, 50), notFound: missing } };
    });
  },

  async restore_cards(a, ctx) {
    return run(ctx, 'restore_cards', a, (snap) => {
      const records: SyncRecord[] = [];
      const restored: string[] = [], problems: Array<{ cardId: string; reason: string }> = [];
      for (const id of a.cardIds as string[]) {
        const key = recordKey('card', id);
        if (snap.live.has(key)) { problems.push({ cardId: id, reason: 'not_deleted' }); continue; }
        const v = snap.versions.get(key), d = restorable(v);
        if (!d) { problems.push({ cardId: id, reason: v?.del ? 'deleted_on_device_not_recoverable' : 'not_found' }); continue; }
        if (!liveDeck(snap.lib, `${String(d.subjectId)}/${String(d.lessonId)}`)) { problems.push({ cardId: id, reason: 'deck_deleted_restore_deck_first' }); continue; }
        records.push({ c: 'card', id, d });
        restored.push(id);
      }
      if (!restored.length) throw new WriteToolError(`Nothing to restore: ${problems.slice(0, 10).map((p) => `${p.cardId} (${p.reason})`).join(', ')}.`);
      return { lib: insertRestored(snap, records), result: { restored: restored.length, restoredCardIds: restored.slice(0, 50), problems } };
    });
  },

  async import_cards(a, ctx) {
    return run(ctx, 'import_cards', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const existingSubjects = lib.subjects.filter((s) => !s.syncPlaceholder).map((s) => ({ id: s.id, name: s.name, collectionLabel: s.collectionLabel }));
      const split = splitAiExport(a.text);
      const parsed = parseCardText(split.cards, { packageName: 'MCP import', existingSubjects, applySubjectMerges: a.apply_subject_merges });
      const data = parsed.data ?? (a.allow_partial ? parsed.recoverableData : null);
      if (!data) {
        const errs = parsed.errors.slice(0, 10).map((e) => e.message);
        const hint = parsed.truncated && parsed.recoverableCount ? ` ${parsed.recoverableCount} complete card(s) before the cut can be imported with allow_partial=true.` : '';
        throw new WriteToolError(`The card text has ${parsed.errors.length} error(s): ${errs.join(' | ')}${hint}`);
      }
      const total = data.subjects.reduce((n, s) => n + s.lectures.reduce((m, l) => m + l.cards.length, 0), 0);
      if (total > MAX_IMPORT_CARDS) throw new WriteToolError(`The text has ${total} cards; import at most ${MAX_IMPORT_CARDS} per call (split it).`);
      const index = indexCards(lib);
      let added = 0, updated = 0, unchanged = 0;
      const skipped: Array<{ cardId: string; reason: string; existing?: string }> = [];
      const created: string[] = [];
      for (const inSub of data.subjects) {
        assertNotDemo(inSub.id);
        let subject = lib.subjects.find((s) => s.id === inSub.id);
        if (!subject || subject.syncPlaceholder) {
          const { lectures: _l, ...rest } = inSub;
          if (subject) { Object.assign(subject, rest, { total: subject.total }); delete subject.syncPlaceholder; }
          else { subject = { ...rest, total: 0, lectures: [] }; lib.subjects.push(subject); }
          created.push(`subject:${inSub.id}`);
        }
        for (const inLec of inSub.lectures) {
          let lecture = subject.lectures.find((l) => l.id === inLec.id);
          if (!lecture || lecture.syncPlaceholder) {
            if (lecture) { lecture.title = inLec.title; delete lecture.syncPlaceholder; }
            else { lecture = { id: inLec.id, title: inLec.title, cards: [] }; subject.lectures.push(lecture); }
            created.push(`deck:${subject.id}/${inLec.id}`);
          }
          const fronts = frontsInScope(lib, a.dedupe, subject.id, `${subject.id}/${lecture.id}`);
          for (const card of inLec.cards) {
            const id = card.stableId!;
            const prev = index.get(id);
            if (prev) {
              // Upsert by note id, like mergeImport: same id = same note.
              const merged = { ...prev.card, ...card, queuePosition: prev.card.queuePosition ?? card.queuePosition };
              if (hashValue(merged) === hashValue(prev.card)) { unchanged++; continue; }
              Object.keys(prev.card).forEach((k) => delete (prev.card as Record<string, unknown>)[k]);
              Object.assign(prev.card, merged);
              updated++;
              continue;
            }
            const norm = normalizeFront(card.front);
            const dupe = fronts.get(norm);
            if (dupe) { skipped.push({ cardId: id, reason: 'duplicate_front', existing: dupe }); continue; }
            lecture.cards.push(card);
            fronts.set(norm, id);
            index.set(id, { subject, lecture, card, cardId: id });
            added++;
          }
        }
      }
      return {
        lib,
        result: {
          parsedCards: total, added, updated, unchanged, skipped: skipped.slice(0, 100), created,
          ...(parsed.warnings.length ? { warnings: parsed.warnings.slice(0, 10).map((w) => w.message) } : {}),
          ...(split.notes ? { notesIgnored: 'The export also has lecture notes; notes do not sync yet, so only the cards were imported.' } : {}),
        },
      };
    });
  },

  async update_study_settings(a, ctx) {
    return run(ctx, 'update_study_settings', a, (snap) => {
      if (a.scope === 'global') {
        const patch: Record<string, unknown> = {};
        for (const k of ['retention', 'newPerDay', 'reviewsPerDay'] as const) if (a[k] !== undefined) patch[k] = a[k];
        const w = settingsWrite(snap, patch, (ctx.now ?? Date.now)(), ctx.deviceId ?? 'mcp:local');
        return { extra: w ? [w] : [], result: { scope: 'global', changed: w ? Object.keys(patch) : [], ...(w ? {} : { note: 'Already set.' }) } };
      }
      const lib = cloneLibrary(snap.lib);
      const target = a.scope === 'subject' ? requireSubject(lib, a.subjectId) : requireDeck(lib, a.deckId).lecture;
      assertNotDemo(a.scope === 'subject' ? a.subjectId : a.deckId);
      const hasLimitPatch = a.newPerDay !== undefined || a.reviewsPerDay !== undefined || a.targetDate !== undefined;
      if (hasLimitPatch) {
        const study = editLimits(target.study, { newPerDay: a.newPerDay, reviewsPerDay: a.reviewsPerDay, targetDate: a.targetDate });
        if (study) target.study = study; else delete target.study;
      }
      if (a.scope === 'subject' && a.requireLectureRead !== undefined) {
        if (a.requireLectureRead) (target as AppSubject).requireLectureRead = true;
        else delete (target as AppSubject).requireLectureRead;
      }
      return {
        lib,
        result: {
          scope: a.scope,
          id: a.scope === 'subject' ? a.subjectId : a.deckId,
          study: target.study ?? null,
          ...(a.scope === 'subject' ? { requireLectureRead: Boolean((target as AppSubject).requireLectureRead) } : {}),
        },
      };
    });
  },

  async set_lecture_read(a, ctx) {
    return run(ctx, 'set_lecture_read', a, (snap) => {
      const lib = cloneLibrary(snap.lib);
      const subject = resolveSubject(lib, a.subject);
      assertNotDemo(subject.id);
      const lecture = resolveDeck(subject, a.deck);
      const deckId = `${subject.id}/${lecture.id}`;
      const previousRead = Boolean(lecture.read);
      if (a.read) lecture.read = true;
      else delete lecture.read;
      return {
        lib,
        result: {
          subjectId: subject.id,
          subjectName: subject.name,
          deckId,
          lessonId: lecture.id,
          deckTitle: lecture.title,
          read: a.read,
          previousRead,
          changed: previousRead !== a.read,
          subjectGateEnabled: Boolean(subject.requireLectureRead),
        },
      };
    });
  },
};

export async function executeWriteTool(name: WriteToolName, rawArgs: unknown, ctx: WriteToolContext): Promise<ToolCallResult> {
  if (!hasWriteScope(ctx.scopes))
    return toolError(`Tool "${name}" needs the ${SCOPE_WRITE} scope. Start flipwise-mcp with --write (or FLIPWISE_MCP_WRITE=1) to enable writes.`);
  const spec = WRITE_TOOLS.find((t) => t.name === name);
  if (!spec) return toolError(`Unknown tool: ${String(name)}`);
  const parsed = spec.inputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(formatZod(parsed.error));
  try {
    return okJson(await HANDLERS[name](parsed.data, ctx));
  } catch (err) {
    if (err instanceof WriteToolError) return toolError(err.message);
    return toolError(`Tool "${name}" failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
