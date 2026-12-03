import type { DemoCard } from '../demoSubjects';

type QuizCard = DemoCard & { tags?: readonly string[] };

export const normalizeAnswer = (text: string) => text.normalize('NFKC').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
/** Markdown or HTML tables (and pipe-separated rows) are unreadable as a quiz option, so such cards never become answers. */
export const isTableLike = (text: string) => /<table\b/i.test(text) || (text.match(/\|/g)?.length ?? 0) >= 2;
const tags = (card: QuizCard): string[] => 'tags' in card && Array.isArray(card.tags) ? card.tags.filter((tag): tag is string => typeof tag === 'string') : [];

/** Pass only siblings from the current lecture/subject. Never mutates the deck. */
export function distractors(card: QuizCard, siblings: readonly QuizCard[], count = 3): string[] {
  const correct = normalizeAnswer(card.back);
  const seen = new Set([correct, '']);
  return siblings.filter(other => other !== card && other.id !== card.id && !isTableLike(other.back))
    .map((other, index) => ({ other, index, shared: tags(other).filter(tag => tags(card).includes(tag)).length, distance: Math.abs(normalizeAnswer(other.back).length - correct.length) }))
    .sort((a, b) => b.shared - a.shared || a.distance - b.distance || a.index - b.index)
    .filter(({ other }) => { const key = normalizeAnswer(other.back); if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, Math.max(0, Math.floor(count))).map(({ other }) => other.back);
}

export interface LocalQuestion { card: QuizCard; options: string[]; correctIndex: number }
export function makeQuestion(card: QuizCard, siblings: readonly QuizCard[], random = Math.random): LocalQuestion | null {
  if (!normalizeAnswer(card.back) || isTableLike(card.back)) return null;
  const options = distractors(card, siblings);
  if (!options.length) return null;
  const correctIndex = Math.min(options.length, Math.max(0, Math.floor(random() * (options.length + 1))));
  options.splice(correctIndex, 0, card.back);
  return { card, options, correctIndex };
}
/** Local quiz grading deliberately has no scheduler or review-storage dependency. */
export function gradeQuestion(question: LocalQuestion, selected: number): boolean {
  return Number.isInteger(selected) && selected >= 0 && selected < question.options.length && selected === question.correctIndex;
}
