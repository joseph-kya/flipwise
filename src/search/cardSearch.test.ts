import { expect, it } from 'vitest';
import { parseSearch } from '../../mcp/src/core/vendor/cardSearch';

const target = {
  deck: 'Semester 1::Analysis 1::Épsilon::Limits',
  text: ['A "quoted" theorem', 'Café'],
  tags: ['coverage', 'Superseded-26w', 'Álgebra'],
  states: { new: true, suspended: false, due: false, flagged: true },
};
const matches = (query: string, card = target) => parseSearch(query).matches?.(card);

it('matches the requested deck, coverage, new and unsuspended query', () => {
  const query = 'deck:"Semester 1::Analysis 1" tag:coverage is:new -is:suspended';
  expect(matches(query)).toBe(true);
  expect(matches(query, { ...target, states: { ...target.states, suspended: true } })).toBe(false);
  expect(matches(query, { ...target, deck: 'Semester 1::Analysis 10' })).toBe(false);
});

it('matches superseded-26W case insensitively as a complete tag', () => {
  expect(matches('tag:superseded-26W')).toBe(true);
  expect(matches('tag:superseded')).toBe(false);
});

it('uses literal tag boundaries and evaluates negation across all tags', () => {
  const card = { ...target, tags: ['x:y', 'outer::x', 'x::yellow', 'X.Y::child'] };
  expect(matches('tag:x::y', card)).toBe(false);
  expect(matches('tag:x.y', card)).toBe(true);
  expect(matches('tag:x.y*', { ...card, tags: ['xay'] })).toBe(false);
  expect(matches('-tag:x', card)).toBe(false);
  expect(matches('-tag:x', { ...card, tags: [] })).toBe(true);
  expect(matches('tag:x', { ...card, tags: ['x:y', 'outer::x'] })).toBe(false);
});

it('handles quoted phrases, escaped quotes, Unicode normalization and literal unknown prefixes', () => {
  expect(matches(String.raw`DECK:"semester 1::analysis 1::épsilon" TAG:ÁLGEBRA "a \"quoted\" theorem" café`)).toBe(true);
  expect(matches('custom:value', { ...target, text: ['custom:value'] })).toBe(true);
  expect(matches('"OR"', { ...target, text: ['or'] })).toBe(true);
  expect(matches('unknown')).toBe(false);
  expect(matches('  ')).toBe(false);
});

it('binds negation before implicit AND, and AND before OR', () => {
  expect(matches('tag:coverage OR missing is:due')).toBe(true);
  expect(matches('(tag:coverage OR missing) is:due')).toBe(false);
  expect(matches('-tag:coverage OR is:flagged')).toBe(true);
  expect(matches('-(tag:coverage OR is:flagged)')).toBe(false);
  expect(matches('tag:coverage missing')).toBe(false);
});

it.each(['deck:"unclosed', '-', 'OR tag:coverage', 'tag:coverage OR', 'x OR OR y', '(x', 'x)', '()', 'tag:', 'is:unknown', '"x"y', 'x"y"', '-'.repeat(100) + 'x'])(
  'rejects malformed search %s',
  query => expect(parseSearch(query).error).toBeTruthy(),
);
