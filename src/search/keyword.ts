import { normalizeSearch, parseSearch } from '../../mcp/src/core/vendor/cardSearch';
export interface SearchDocument { id: string; href: string; title: string; text: string; tags?: readonly string[]; kind: 'card' | 'note'; /** Set on imported notes: the subject they belong to. */ subjectId?: string }
export interface SearchResult { document: SearchDocument; score: number }
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase();
/** All query words must match; title and tag matches rank ahead of body matches. */
export function keywordSearch(documents: readonly SearchDocument[], query: string, limit = 20, parsed = parseSearch(query)): SearchResult[] {
  if (!parsed.matches) return [];
  const words = [...new Set(parsed.words)];
  return documents.filter(({ title, text, tags }) => parsed.matches({ text: [title, text], tags })).map(document => {
    const title = normalizeSearch(document.title);
    const tags = (document.tags ?? []).map(normalizeSearch);
    const score = words.reduce((total, word) =>
      total + (title.includes(word) ? 5 : tags.some(tag => tag.includes(word)) ? 3 : 1), 0);
    return { document, score };
  }).sort((a, b) => b.score - a.score || a.document.id.localeCompare(b.document.id)).slice(0, Math.max(0, limit));
}

/**
 * Words that say nothing about a topic. Retrieval used to keep "even", "about", "really", so
 * "what is analysis even about?" pulled cards on even functions.
 */
export const stopwords = new Set(
  `a about above actually after again all also am an and any are as at be because been before being
  between both but by can could did do does doing done don't each else even ever every explain few for
  from get give go going got had has have having he her here hers him his how i if in into is isn't it
  its it's just kind know let like make me mean means more most much my need no not now of off on once
  one only or other our out over own please quite rather really same say she should show so some such
  tell than that that's the their them then there these they thing things this those through to too
  under understand until up us use used very want was we well were what what's when where which while
  who whom why will with would yeah yes you your`.split(/\s+/),
);

/** Lowercase word stems with stopwords removed; a light plural strip so "limits" finds "limit". */
export function contentTerms(text: string): string[] {
  const words = normalize(text).match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];
  return [
    ...new Set(
      words
        .filter((word) => word.length > 1 && !stopwords.has(word))
        .map(stem),
    ),
  ];
}
function stem(word: string) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && /(?:ches|shes|sses|xes)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

interface DocumentTerms {
  document: SearchDocument;
  title: Set<string>;
  tags: Set<string>;
  body: Set<string>;
}
/** Tokenised once per document object: chat ranks the same scope on every turn. */
const termCache = new WeakMap<SearchDocument, DocumentTerms>();
function termsOf(document: SearchDocument): DocumentTerms {
  let terms = termCache.get(document);
  if (!terms) {
    terms = {
      document,
      title: new Set(contentTerms(document.title)),
      tags: new Set(contentTerms((document.tags ?? []).join(' '))),
      body: new Set(contentTerms(document.text)),
    };
    termCache.set(document, terms);
  }
  return terms;
}

/**
 * Ranks documents for a free-text question: whole-word matches only, rarer words weigh more
 * (inverse document frequency), title and tag hits weigh more than body hits, and a document has
 * to clear a share of the best score so one stray common word can't drag in noise.
 */
export function rankDocuments(
  documents: readonly SearchDocument[],
  question: string,
  limit = 4,
): SearchResult[] {
  const terms = contentTerms(question).slice(0, 16);
  if (!terms.length || !documents.length) return [];
  const fields = documents.map(termsOf);
  const weight = new Map(
    terms.map((term) => {
      const frequency = fields.filter(
        (f) => f.title.has(term) || f.tags.has(term) || f.body.has(term),
      ).length;
      return [term, Math.log(1 + (documents.length + 1) / (frequency + 0.5))];
    }),
  );
  const scored = fields
    .map(({ document, title, tags, body }) => {
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        const hit =
          (title.has(term) ? 3 : 0) + (tags.has(term) ? 2 : 0) + (body.has(term) ? 1 : 0);
        if (hit) matched++;
        score += hit * weight.get(term)!;
      }
      // Covering more of the question beats repeating one word.
      return { document, score: score * (0.5 + (0.5 * matched) / terms.length) };
    })
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score || a.document.id.localeCompare(b.document.id));
  const best = scored[0]?.score ?? 0;
  return scored.filter((result) => result.score >= best * 0.35).slice(0, Math.max(0, limit));
}
