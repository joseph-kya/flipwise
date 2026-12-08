const states = ['new', 'due', 'review', 'suspended', 'flagged'] as const;
type State = typeof states[number];
type Field = 'text' | 'deck' | 'tag' | 'is';
type Node =
  | { kind: 'term'; field: Field; value: string }
  | { kind: 'not'; child: Node }
  | { kind: 'and'; children: Node[] }
  | { kind: 'or'; children: Node[] };

export interface SearchTarget {
  text: readonly string[];
  deck?: string;
  tags?: readonly string[];
  states?: Partial<Record<State, boolean>>;
}

export const normalizeSearch = (value: string) => value.normalize('NFC').toLowerCase();
type Token = { kind: '(' | ')' | '-' | 'or' } | { kind: 'term'; field: Field; value: string };

function tokenize(query: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < query.length) {
    const char = query[i];
    if (/\s/u.test(char)) { i++; continue; }
    if (char === '(' || char === ')' || char === '-') {
      tokens.push({ kind: char });
      i++;
      continue;
    }
    const prefix = /^(deck|tag|is):/i.exec(query.slice(i));
    const field = prefix ? normalizeSearch(prefix[1]) as Field : 'text';
    if (prefix) i += prefix[0].length;
    const quoted = query[i] === '"';
    let value = '';
    if (quoted) {
      i++;
      while (i < query.length && query[i] !== '"') {
        if (query[i] === '\\' && /["\\]/.test(query[i + 1] ?? '')) i++;
        value += query[i++];
      }
      if (query[i++] !== '"') throw new Error('Unclosed quote.');
      if (i < query.length && !/[\s()]/u.test(query[i])) throw new Error('Expected space after quoted term.');
    } else {
      while (i < query.length && !/[\s()"]/u.test(query[i])) value += query[i++];
      if (query[i] === '"') throw new Error('Start the term with a quote.');
    }
    value = normalizeSearch(value);
    if (!value) throw new Error('Expected a search term.');
    if (field === 'is' && !states.some(state => state === value)) throw new Error(`Unknown card state “${value}”.`);
    tokens.push(!quoted && field === 'text' && value === 'or' ? { kind: 'or' } : { kind: 'term', field, value });
  }
  return tokens;
}

export function parseSearch(query: string) {
  try {
    const tokens = tokenize(query);
    let i = 0;
    let needsHistory = false;
    const words: string[] = [];
    function atom(depth: number): Node {
      if (depth > 64) throw new Error('Search is nested too deeply.');
      const token = tokens[i++];
      if (token?.kind === '-') return { kind: 'not', child: atom(depth + 1) };
      if (token?.kind === '(') {
        const node = group(depth + 1);
        if (tokens[i++]?.kind !== ')') throw new Error('Expected closing parenthesis.');
        return node;
      }
      if (token?.kind !== 'term') throw new Error('Expected a search term.');
      if (token.field === 'text') words.push(token.value);
      if (token.field === 'is' && ['new', 'due', 'review'].includes(token.value)) needsHistory = true;
      return token;
    }
    function and(depth: number): Node {
      const children = [atom(depth)];
      while (tokens[i] && tokens[i].kind !== 'or' && tokens[i].kind !== ')') children.push(atom(depth));
      return children.length === 1 ? children[0] : { kind: 'and', children };
    }
    function group(depth: number): Node {
      const children = [and(depth)];
      while (tokens[i]?.kind === 'or') {
        i++;
        children.push(and(depth));
      }
      return children.length === 1 ? children[0] : { kind: 'or', children };
    }
    const root = tokens.length ? group(0) : undefined;
    if (i !== tokens.length) throw new Error('Unexpected closing parenthesis.');
    const structured = query.includes('"') || tokens.some(token => token.kind !== 'term' || token.field !== 'text');
    return { structured, needsHistory, words, matches: (target: SearchTarget) => !!root && evaluate(root, target) };
  } catch (failure) {
    return { error: (failure as Error).message };
  }
}

function evaluate(node: Node, target: SearchTarget): boolean {
  if (node.kind === 'not') return !evaluate(node.child, target);
  if (node.kind === 'and') return node.children.every(child => evaluate(child, target));
  if (node.kind === 'or') return node.children.some(child => evaluate(child, target));
  const { field, value } = node;
  if (field === 'is') return target.states?.[value as State] === true;
  if (field === 'tag') {
    const prefix = value.slice(0, -1);
    if (value.endsWith('*') && !prefix.includes('*') && !prefix.endsWith('\\')) {
      return target.tags?.some(tag => normalizeSearch(tag).startsWith(prefix)) ?? false;
    }
    const descendants = value + '::';
    return target.tags?.some(tag => {
      const normalized = normalizeSearch(tag);
      return normalized === value || normalized.startsWith(descendants);
    }) ?? false;
  }
  if (field === 'deck') {
    const deck = normalizeSearch(target.deck ?? '');
    return deck === value || deck.startsWith(value + '::');
  }
  return [...target.text, ...(target.tags ?? [])].some(text => normalizeSearch(text).includes(value));
}
