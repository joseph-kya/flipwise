export interface SearchDocument { id: string; href: string; title: string; text: string; tags?: readonly string[]; kind: 'card' | 'note' }
export interface SearchResult { document: SearchDocument; score: number }
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase();
/** All query words must match; title and tag matches rank ahead of body matches. */
export function keywordSearch(documents: readonly SearchDocument[], query: string, limit = 20): SearchResult[] {
  const words = [...new Set(normalize(query).trim().split(/\s+/).filter(Boolean))];
  if (!words.length) return [];
  return documents.map(document => {
    const title = normalize(document.title), body = normalize(document.text), tags = normalize((document.tags ?? []).join(' '));
    const scores = words.map(word => (title.includes(word) ? 5 : 0) + (tags.includes(word) ? 3 : 0) + (body.includes(word) ? 1 : 0));
    return { document, score: scores.every(Boolean) ? scores.reduce((a, b) => a + b, 0) : 0 };
  }).filter(result => result.score > 0).sort((a, b) => b.score - a.score || a.document.id.localeCompare(b.document.id)).slice(0, Math.max(0, limit));
}
