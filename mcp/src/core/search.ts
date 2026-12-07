/**
 * Pure keyword search across materialized Flipwise cards.
 * Strips HTML markup to plain text, scores token matches, and produces <=240-char snippets.
 */
import { State, type Card } from 'ts-fsrs';
import { parseSearch } from './vendor/cardSearch.js';
import { isDueState, studyDay } from './scheduler.js';
import type { MaterializedCard, MaterializedLibrary } from './types.js';

export const MAX_SEARCH_LIMIT = 20;
export const DEFAULT_SEARCH_LIMIT = 10;
export const MAX_SNIPPET_CHARS = 240;

export interface SearchOptions {
  query: string;
  subjectId?: string;
  deckId?: string;
  tag?: string;
  limit?: number;
  parsed?: ReturnType<typeof parseSearch>;
  states?: ReadonlyMap<string, Card>;
  now?: Date;
}

export interface SearchHit {
  cardId: string;
  subjectId: string;
  subjectName: string;
  deckId: string;
  deckTitle: string;
  tags: string[];
  source?: string;
  snippet: string;
  score: number;
}

export interface SearchResult {
  query: string;
  totalMatches: number;
  returned: number;
  hits: SearchHit[];
}

export function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildSnippet(frontText: string, backText: string, tokens: readonly string[]): string {
  const combined = frontText && backText
    ? `Q: ${frontText} — A: ${backText}`
    : frontText || backText;

  if (combined.length <= MAX_SNIPPET_CHARS) return combined;

  const lower = combined.toLowerCase();
  let bestPos = -1;
  for (const tok of tokens) {
    const idx = lower.indexOf(tok);
    if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
      bestPos = idx;
    }
  }

  if (bestPos <= 40) {
    return `${combined.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd()}…`;
  }

  const start = Math.max(0, bestPos - 40);
  const budget = MAX_SNIPPET_CHARS - (start > 0 ? 1 : 0) - 1;
  const end = Math.min(combined.length, start + budget);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < combined.length ? '…' : '';
  return `${prefix}${combined.slice(start, end).trim()}${suffix}`;
}

function scoreCard(
  card: MaterializedCard,
  phraseLower: string,
  tokens: readonly string[],
): { score: number; frontText: string; backText: string } | null {
  const frontText = stripHtml(card.front);
  const backText = stripHtml(card.back);
  const frontLower = frontText.toLowerCase();
  const backLower = backText.toLowerCase();
  const tagsLower = card.tags.map((t) => t.toLowerCase());
  const sourceLower = (card.source ?? '').toLowerCase();
  const extraFieldsLower = Object.entries(card.fields)
    .filter(([k]) => k !== 'Front' && k !== 'Back')
    .map(([, v]) => stripHtml(v).toLowerCase())
    .join(' ');

  let matchedTokens = 0;
  let score = 0;

  for (const tok of tokens) {
    let hit = false;
    if (frontLower.includes(tok)) {
      score += 4;
      hit = true;
    }
    if (tagsLower.some((t) => t === tok)) {
      score += 5;
      hit = true;
    } else if (tagsLower.some((t) => t.includes(tok))) {
      score += 3;
      hit = true;
    }
    if (backLower.includes(tok)) {
      score += 2;
      hit = true;
    }
    if (sourceLower.includes(tok)) {
      score += 2;
      hit = true;
    }
    if (extraFieldsLower.includes(tok)) {
      score += 1;
      hit = true;
    }
    if (hit) matchedTokens++;
  }

  if (matchedTokens === 0) return null;

  // Coverage bonus when every token matches.
  if (tokens.length > 1 && matchedTokens === tokens.length) {
    score += 4;
  }

  // Exact phrase bonus.
  if (phraseLower.length >= 2) {
    if (frontLower.includes(phraseLower)) score += 6;
    else if (backLower.includes(phraseLower)) score += 3;
  }

  return { score, frontText, backText };
}

export function searchLibrary(library: MaterializedLibrary, options: SearchOptions): SearchResult {
  const query = options.query.trim();
  const parsed = options.parsed ?? parseSearch(query);
  if (parsed.error) throw new Error(parsed.error);
  const tokens = [...new Set(parsed.words)];
  const now = options.now ?? new Date();
  const limit = Math.min(MAX_SEARCH_LIMIT, Math.max(1, options.limit ?? DEFAULT_SEARCH_LIMIT));
  const phraseLower = query.toLowerCase();
  const tagFilter = options.tag?.trim().toLowerCase();

  if (!query) {
    return { query, totalMatches: 0, returned: 0, hits: [] };
  }

  const scored: SearchHit[] = [];

  for (const subject of library.subjects) {
    if (options.subjectId && subject.id !== options.subjectId) continue;
    for (const deck of subject.decks) {
      if (options.deckId && deck.deckId !== options.deckId && deck.id !== options.deckId) continue;
      for (const card of deck.cards) {
        if (tagFilter && !card.tags.some((t) => t.toLowerCase() === tagFilter)) continue;
        const state = options.states?.get(card.cardId)
          ?? options.states?.get(card.stableId ?? card.id)
          ?? options.states?.get(card.id);
        const frontText = stripHtml(card.front);
        const backText = stripHtml(card.back);
        if (!parsed.matches?.({
          text: [frontText, backText, card.source ?? '', ...Object.values(card.fields).map(stripHtml)],
          tags: card.tags,
          deck: card.deckPath || [subject.collectionLabel, subject.name, deck.title].filter(Boolean).join('::'),
          states: {
            new: !state || state.state === State.New,
            review: state?.state === State.Review || state?.state === State.Relearning,
            due: !card.suspended && (!card.buriedUntil || card.buriedUntil <= studyDay(now)) && isDueState(state, now),
            suspended: !!card.suspended,
            flagged: !!card.flag,
          },
        })) continue;
        const result = scoreCard(card, phraseLower, tokens);
        scored.push({
          cardId: card.cardId,
          subjectId: subject.id,
          subjectName: subject.name,
          deckId: deck.deckId,
          deckTitle: deck.title,
          tags: card.tags,
          ...(card.source ? { source: card.source } : {}),
          snippet: buildSnippet(frontText, backText, tokens),
          score: result?.score ?? 0,
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.cardId.localeCompare(b.cardId));
  const hits = scored.slice(0, limit);

  return {
    query,
    totalMatches: scored.length,
    returned: hits.length,
    hits,
  };
}
