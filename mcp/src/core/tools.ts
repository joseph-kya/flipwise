/**
 * Transport-agnostic read-only MCP tool definitions, schemas, annotations, and handlers.
 * Pure TypeScript (no Node-only APIs) so the same module runs in stdio and Cloudflare Workers.
 */
import { parseSearch } from './vendor/cardSearch.js';
import { z } from 'zod';
import { decodeReviewBuckets, materializeLibrary } from './decoder.js';
import { computeDueStats, replay, summarizeCardState } from './scheduler.js';
import { MAX_SEARCH_LIMIT, searchLibrary } from './search.js';
import type { FlipwiseDataSource, MaterializedCard } from './types.js';

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const MAX_OUTPUT_CHARS = 48_000;
const MAX_FIELD_CHARS = 16_000;

export const ListSubjectsInputSchema = z
  .object({
    includeDecks: z.boolean().optional().default(true),
    includeNotes: z.boolean().optional().default(false),
  })
  .strict();

export const SearchInputSchema = z
  .object({
    query: z.string().trim().min(1, 'query must be non-empty').max(200, 'query max length is 200'),
    kind: z.enum(['all', 'card', 'note']).optional().default('all'),
    subjectId: z.string().trim().min(1).optional(),
    deckId: z.string().trim().min(1).optional(),
    tag: z.string().trim().min(1).max(80).optional(),
    limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional().default(10),
  })
  .strict();

export const GetCardInputSchema = z
  .object({
    cardId: z.string().trim().min(1, 'cardId is required').max(300),
    includeReviewSummary: z.boolean().optional().default(false),
  })
  .strict();

export const GetNoteInputSchema = z
  .object({
    noteId: z.string().trim().min(1).max(300).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    section: z.string().trim().min(1).max(200).optional(),
    maxChars: z.number().int().min(500).max(50_000).optional().default(20_000),
  })
  .strict();

export const DueStatsInputSchema = z
  .object({
    subjectId: z.string().trim().min(1).optional(),
    deckId: z.string().trim().min(1).optional(),
    asOf: z
      .string()
      .trim()
      .refine((v) => Number.isFinite(Date.parse(v)), 'asOf must be a valid ISO-8601 date-time string')
      .optional(),
  })
  .strict();

export type ToolName = 'list_subjects' | 'search' | 'get_card' | 'get_note' | 'due_stats';

export interface ToolCallResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface ReadToolSpec<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  name: ToolName;
  title: string;
  description: string;
  inputSchema: TInput;
  annotations: typeof READ_ONLY_ANNOTATIONS;
}

export const READ_TOOLS: readonly ReadToolSpec[] = [
  {
    name: 'list_subjects',
    title: 'List Subjects',
    description:
      'List synced Flipwise subjects, their lectures/decks, and card counts (read-only).',
    inputSchema: ListSubjectsInputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'search',
    title: 'Search Flashcards',
    description:
      'Search synced cards by words, deck, tag or state. Supports quotes, negation, implicit AND, OR and parentheses. Max 20 results.',
    inputSchema: SearchInputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_card',
    title: 'Get Card',
    description:
      'Fetch the full payload of a single synced Flipwise card (front, back, tags, source, fields, hash, subject/deck, and optional FSRS review summary).',
    inputSchema: GetCardInputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_note',
    title: 'Get Lecture Note',
    description:
      'Look up a Flipwise lecture note. Note: user-imported lecture notes are not synced to Firestore yet; returns a clear status message without failing.',
    inputSchema: GetNoteInputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'due_stats',
    title: 'Due & Review Statistics',
    description:
      'Compute due today, overdue, learning due, new available, and reviewed today counts from synced reviews using Flipwise FSRS replay.',
    inputSchema: DueStatsInputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
  },
] as const;

export const READ_TOOL_NAMES: readonly ToolName[] = READ_TOOLS.map((t) => t.name);

function truncateString(value: string, max = MAX_FIELD_CHARS): { text: string; truncated: boolean } {
  if (value.length <= max) return { text: value, truncated: false };
  return { text: `${value.slice(0, max - 15)}… [truncated]`, truncated: true };
}

export function okJson(payload: unknown, maxChars = MAX_OUTPUT_CHARS): ToolCallResult {
  const raw = JSON.stringify(payload, null, 2);
  if (raw.length <= maxChars) {
    return { content: [{ type: 'text', text: raw }] };
  }
  const clipped = raw.slice(0, maxChars - 120);
  const wrapped = JSON.stringify(
    {
      truncated: true,
      maxChars,
      originalChars: raw.length,
      note: 'Output exceeded the safety cap; narrow the query with subjectId, deckId, or a smaller limit.',
      preview: clipped,
    },
    null,
    2,
  );
  return { content: [{ type: 'text', text: wrapped }] };
}

export function toolError(message: string): ToolCallResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

function formatZodError(err: z.ZodError): string {
  const details = err.issues
    .map((issue) => `${issue.path.length ? issue.path.join('.') : 'input'}: ${issue.message}`)
    .join('; ');
  return `Invalid input: ${details}`;
}

function formatCardPayload(
  card: MaterializedCard,
  subjectName: string,
  deckTitle: string,
  reviewSummary?: ReturnType<typeof summarizeCardState>,
) {
  let truncated = false;
  const front = truncateString(card.front);
  const back = truncateString(card.back);
  if (front.truncated || back.truncated) truncated = true;

  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(card.fields)) {
    const t = truncateString(v);
    if (t.truncated) truncated = true;
    fields[k] = t.text;
  }

  return {
    cardId: card.cardId,
    id: card.id,
    ...(card.stableId ? { stableId: card.stableId } : {}),
    ...(card.guid ? { guid: card.guid } : {}),
    subjectId: card.subjectId,
    subjectName,
    deckId: card.deckId,
    lessonId: card.lessonId,
    deckTitle,
    ...(card.deckPath ? { deckPath: card.deckPath } : {}),
    front: front.text,
    back: back.text,
    tags: card.tags,
    ...(card.source ? { source: card.source } : {}),
    fields,
    ...(card.extra ? { extra: card.extra } : {}),
    hash: card.hash,
    updatedAt: card.updatedAt,
    ...(reviewSummary ? { reviewSummary } : {}),
    ...(truncated ? { truncated: true } : {}),
  };
}

export interface ToolRuntimeContext {
  dataSource: FlipwiseDataSource;
  /** Optional clock override (primarily for deterministic testing). */
  now?: () => Date;
}

export async function handleListSubjects(
  rawArgs: unknown,
  ctx: ToolRuntimeContext,
): Promise<ToolCallResult> {
  const parsed = ListSubjectsInputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(formatZodError(parsed.error));

  const docs = await ctx.dataSource.fetchRecords();
  const library = materializeLibrary(docs);

  const subjects = library.subjects.map((s) => ({
    subjectId: s.id,
    name: s.name,
    ...(s.collectionLabel ? { collectionLabel: s.collectionLabel } : {}),
    ...(s.requireLectureRead ? { requireLectureRead: true } : {}),
    cardCount: s.total,
    deckCount: s.decks.length,
    ...(parsed.data.includeDecks
      ? {
          decks: s.decks.map((d) => ({
            deckId: d.deckId,
            lessonId: d.id,
            title: d.title,
            cardCount: d.cards.length,
            ...(s.requireLectureRead ? { read: Boolean(d.read) } : d.read ? { read: true } : {}),
          })),
        }
      : {}),
  }));

  const totalDecks = library.subjects.reduce((n, s) => n + s.decks.length, 0);
  const totalCards = library.subjects.reduce((n, s) => n + s.total, 0);

  return okJson({
    totalSubjects: subjects.length,
    totalDecks,
    totalCards,
    subjects,
    ...(parsed.data.includeNotes
      ? {
          notesAvailable: false,
          notesStatus:
            'Lecture notes are not synced to Firestore yet (user notes live in local browser IndexedDB).',
        }
      : {}),
    ...(subjects.length === 0
      ? { hint: 'The library is empty. Call onboarding_guide and follow its playbook to set the user up.' }
      : {}),
  });
}

export async function handleSearch(
  rawArgs: unknown,
  ctx: ToolRuntimeContext,
): Promise<ToolCallResult> {
  const parsed = SearchInputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(formatZodError(parsed.error));

  const { query, kind, subjectId, deckId, tag, limit } = parsed.data;

  if (kind === 'note') {
    return okJson({
      query,
      kind,
      totalMatches: 0,
      returned: 0,
      hits: [],
      note: 'Lecture notes are not synced yet; only synced flashcards can be searched in this Phase 0 prototype.',
    });
  }

  const syntax = parseSearch(query);
  if (syntax.error) return toolError(syntax.error);
  const [docs, states] = await Promise.all([
    ctx.dataSource.fetchRecords(),
    syntax.needsHistory ? ctx.dataSource.fetchReviews().then(docs => replay(decodeReviewBuckets(docs))) : undefined,
  ]);
  const library = materializeLibrary(docs);
  const result = searchLibrary(library, { query, subjectId, deckId, tag, limit, parsed: syntax, states, now: ctx.now?.() });

  return okJson({
    ...result,
    ...(kind === 'all'
      ? {
          notesSearched: false,
          note: 'Searched synced flashcards only (lecture notes are not synced yet).',
        }
      : {}),
  });
}

export async function handleGetCard(
  rawArgs: unknown,
  ctx: ToolRuntimeContext,
): Promise<ToolCallResult> {
  const parsed = GetCardInputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(formatZodError(parsed.error));

  const { cardId, includeReviewSummary } = parsed.data;
  const docs = await ctx.dataSource.fetchRecords();
  const library = materializeLibrary(docs);
  const card = library.cardsById.get(cardId);

  if (!card) {
    return toolError(
      `Card not found: "${cardId}". Use \`search\` or \`list_subjects\` to discover synced card IDs.`,
    );
  }

  const subject = library.subjectsById.get(card.subjectId);
  const deck = library.decksById.get(card.deckId);

  let reviewSummary: ReturnType<typeof summarizeCardState> | undefined;
  if (includeReviewSummary) {
    const reviewDocs = await ctx.dataSource.fetchReviews();
    const events = decodeReviewBuckets(reviewDocs);
    const states = replay(events);
    const fsrsCard =
      states.get(card.cardId) ??
      (card.stableId ? states.get(card.stableId) : undefined) ??
      states.get(card.id);
    reviewSummary = summarizeCardState(fsrsCard, (ctx.now ?? (() => new Date()))());
  }

  return okJson(
    formatCardPayload(card, subject?.name ?? card.subjectId, deck?.title ?? card.lessonId, reviewSummary),
  );
}

export async function handleGetNote(rawArgs: unknown): Promise<ToolCallResult> {
  const parsed = GetNoteInputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(formatZodError(parsed.error));

  return okJson({
    available: false,
    status: 'not_synced',
    message:
      'Lecture notes are not synced yet. User-imported lecture notes are stored locally in the browser (IndexedDB `flipwise-sources`), and bundled static notes are not served by this Phase 0 read-only prototype.',
    requested: {
      ...(parsed.data.noteId ? { noteId: parsed.data.noteId } : {}),
      ...(parsed.data.query ? { query: parsed.data.query } : {}),
      ...(parsed.data.section ? { section: parsed.data.section } : {}),
    },
    suggestion:
      'Use `search` or `get_card` to inspect synced card fields, tags, and `source` slide citations.',
  });
}

export async function handleDueStats(
  rawArgs: unknown,
  ctx: ToolRuntimeContext,
): Promise<ToolCallResult> {
  const parsed = DueStatsInputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(formatZodError(parsed.error));

  const { subjectId, deckId, asOf } = parsed.data;
  const asOfDate = asOf ? new Date(asOf) : (ctx.now ?? (() => new Date()))();

  const [recordDocs, reviewDocs] = await Promise.all([
    ctx.dataSource.fetchRecords(),
    ctx.dataSource.fetchReviews(),
  ]);

  const library = materializeLibrary(recordDocs);
  if (subjectId && !library.subjectsById.has(subjectId)) {
    const available = library.subjects.map((s) => s.id).slice(0, 20);
    return toolError(
      available.length > 0
        ? `Subject not found: "${subjectId}". Available subjects: ${available.join(', ')}.`
        : `Subject not found: "${subjectId}". No synced subjects were found for this account.`,
    );
  }

  const events = decodeReviewBuckets(reviewDocs);
  const stats = computeDueStats(library, events, { subjectId, deckId, asOf: asOfDate });

  return okJson(stats);
}

export async function executeReadTool(
  name: ToolName,
  rawArgs: unknown,
  ctx: ToolRuntimeContext,
): Promise<ToolCallResult> {
  try {
    switch (name) {
      case 'list_subjects':
        return await handleListSubjects(rawArgs, ctx);
      case 'search':
        return await handleSearch(rawArgs, ctx);
      case 'get_card':
        return await handleGetCard(rawArgs, ctx);
      case 'get_note':
        return await handleGetNote(rawArgs);
      case 'due_stats':
        return await handleDueStats(rawArgs, ctx);
      default:
        return toolError(`Unknown tool: ${String(name)}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return toolError(`Tool "${name}" failed: ${msg}`);
  }
}
