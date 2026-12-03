import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * Markdown-lite plus KaTeX for AI text (chat answers, suggestions, quiz stems, Test me feedback).
 * Same KaTeX as cards and notes; math is cut out before any Markdown runs, so `*` or `_` inside a
 * formula never turns into emphasis. Handles $…$, $$…$$, \(…\) and \[…\]. While an answer streams,
 * an unclosed formula simply shows as text until its closing delimiter arrives.
 */

const MATH =
  /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$\w])\$(?![\s$])((?:\\\$|[^$\n])+?)(?<![\s\\])\$(?!\d)/g;
const OPEN = '';
const CLOSE = '';

interface MathPart {
  tex: string;
  display: boolean;
}

const cache = new Map<string, string>();
export function mathHtml(tex: string, display: boolean): string {
  const key = `${display ? 'D' : 'I'}${tex}`;
  let html = cache.get(key);
  if (html === undefined) {
    html = katex.renderToString(tex.trim(), {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    });
    if (cache.size > 800) cache.clear();
    cache.set(key, html);
  }
  return html;
}

/** Replaces every formula with a placeholder; returns the text and the formulas in order. */
export function extractMath(text: string): { text: string; math: MathPart[] } {
  const math: MathPart[] = [];
  const replaced = text.replace(MATH, (_whole, block, bracket, paren, dollar) => {
    math.push({ tex: block ?? bracket ?? paren ?? dollar, display: Boolean(block ?? bracket) });
    return `${OPEN}${math.length - 1}${CLOSE}`;
  });
  return { text: replaced, math };
}

/**
 * A formula that is wider than its line scrolls sideways in its own box, with a fade on the side
 * that has more, so it is never clipped silently. Inline math stays inline (KaTeX breaks it
 * between terms); only one that still can't fit becomes such a box.
 */
const minScale = 0.85;
function ScrollBox({ html, display }: { html: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const scale = useRef(1);
  const [edges, setEdges] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      // A formula only a little too wide is shrunk (to 85% at most) so it shows whole. Measure the
      // formula itself: once it fits, the box's scrollWidth is just the box width.
      const formula = el.querySelector<HTMLElement>('.katex');
      const width = formula?.getBoundingClientRect().width || el.scrollWidth;
      const natural = width / scale.current;
      const room = el.clientWidth;
      const fit = room > 0 && natural > room ? Math.max(minScale, (room - 2) / natural) : 1;
      if (Math.abs(fit - scale.current) > 0.005) {
        scale.current = fit;
        el.style.fontSize = fit < 1 ? `${fit}em` : '';
      }
      const left = el.scrollLeft > 1;
      const right = Math.ceil(el.scrollLeft + el.clientWidth) < el.scrollWidth - 1;
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }));
    };
    update();
    // The formula's width changes after mount: KaTeX fonts finish loading, the bubble resizes,
    // the answer streams in. Watch the box and the formula inside it, and the fonts, so the right
    // fade is there at rest whenever something is cut off, not only after a scroll.
    const frame = requestAnimationFrame(update);
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(el);
    const inner = el.querySelector('.katex-html, .katex');
    if (inner) observer?.observe(inner);
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    let live = true;
    fonts?.ready.then(() => live && update(), () => undefined);
    fonts?.addEventListener?.('loadingdone', update);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
      fonts?.removeEventListener?.('loadingdone', update);
    };
  }, [html]);
  const overflowing = edges.left || edges.right;
  return (
    <span
      ref={ref}
      className={`rt-math-scroll${display ? ' rt-math-display' : ''}`}
      data-more-left={edges.left || undefined}
      data-more-right={edges.right || undefined}
      tabIndex={overflowing ? 0 : undefined}
      aria-label={overflowing ? 'Formula, scroll sideways to see all of it' : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function Formula({ tex, display }: { tex: string; display: boolean }) {
  const html = mathHtml(tex, display);
  const ref = useRef<HTMLSpanElement>(null);
  const [tooWide, setTooWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const line = el?.parentElement;
    if (display || !el || !line) return;
    // Wider than its paragraph even after KaTeX's own line breaks: give it a scroll box.
    const check = () => {
      const width = line.clientWidth;
      if (width > 0 && el.getBoundingClientRect().width > width + 1) setTooWide(true);
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [html, display]);
  if (display || tooWide) return <ScrollBox html={html} display={display} />;
  return <span ref={ref} className="rt-math" dangerouslySetInnerHTML={{ __html: html }} />;
}

const INLINE = new RegExp(
  `(${OPEN}\\d+${CLOSE}|\\*\\*[^*]+\\*\\*|__[^_]+__|\`[^\`]+\`|\\[\\d+(?:\\s*,\\s*\\d+)*\\]|(?<![\\w*])\\*(?![\\s*])[^*\\n]+?\\*(?!\\w))`,
  'g',
);

type Cite = (n: number) => ReactNode;

function inline(text: string, math: MathPart[], cite?: Cite, key = ''): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const k = `${key}${i}`;
    if (!part) return null;
    const placeholder = new RegExp(`^${OPEN}(\\d+)${CLOSE}$`).exec(part);
    if (placeholder) {
      const item = math[Number(placeholder[1])];
      return (
        <Formula key={k} tex={item.tex} display={item.display} />
      );
    }
    if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__')))
      return <strong key={k}>{inline(part.slice(2, -2), math, cite, k)}</strong>;
    if (part.startsWith('`') && part.endsWith('`')) return <code key={k}>{part.slice(1, -1)}</code>;
    const citation = /^\[(\d+(?:\s*,\s*\d+)*)\]$/.exec(part);
    if (citation) {
      const chips = citation[1].split(',').map((n) => cite?.(Number(n)) ?? null);
      // Without a matching source, drop the bracket rather than show a dead "[3]".
      return chips.some(Boolean) ? <Fragment key={k}>{chips.map((chip, n) => <Fragment key={n}>{chip}</Fragment>)}</Fragment> : null;
    }
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*'))
      return <em key={k}>{inline(part.slice(1, -1), math, cite, k)}</em>;
    return part;
  });
}

const BULLET = /^\s*[-*+•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;
const HEADING = /^\s*#{1,6}\s+/;
const FENCE = /^\s*```/;
const DISPLAY_ONLY = new RegExp(`^\\s*${OPEN}\\d+${CLOSE}\\s*$`);

function blocks(text: string, math: MathPart[], cite?: Cite): ReactNode[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${i}`;
    if (!line.trim()) {
      i++;
    } else if (FENCE.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i++;
      // Restore any formula text that was cut out of the code.
      const raw = code.join('\n').replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g'), (_m, n) => math[Number(n)].tex);
      out.push(<pre key={key} className="rt-code"><code>{raw}</code></pre>);
    } else if (HEADING.test(line)) {
      out.push(<p key={key} className="rt-heading">{inline(line.replace(HEADING, ''), math, cite, key)}</p>);
      i++;
    } else if (BULLET.test(line) || NUMBER.test(line)) {
      const ordered = NUMBER.test(line);
      const pattern = ordered ? NUMBER : BULLET;
      const items: string[] = [];
      while (i < lines.length && (pattern.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (pattern.test(lines[i])) items.push(lines[i].replace(pattern, ''));
        else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      const List = ordered ? 'ol' : 'ul';
      out.push(<List key={key}>{items.map((item, n) => <li key={n}>{inline(item, math, cite, `${key}-${n}`)}</li>)}</List>);
    } else {
      const paragraph: string[] = [];
      const breaks = (next: string) =>
        !next.trim() || FENCE.test(next) || HEADING.test(next) || BULLET.test(next) || NUMBER.test(next);
      paragraph.push(lines[i++]);
      while (i < lines.length && !breaks(lines[i])) paragraph.push(lines[i++]);
      // A formula alone on its line renders as a block, even if the model used $…$.
      if (paragraph.length === 1 && DISPLAY_ONLY.test(paragraph[0])) {
        const n = Number(paragraph[0].trim().slice(1, -1));
        out.push(
          <Formula key={key} tex={math[n].tex} display />,
        );
        continue;
      }
      out.push(
        <p key={key}>
          {paragraph.map((part, n) => (
            <Fragment key={n}>
              {n > 0 && <br />}
              {inline(part, math, cite, `${key}-${n}`)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return out;
}

/** Block rendering: paragraphs, lists, code, display math. */
export function RichText({ text, cite, className }: { text: string; cite?: Cite; className?: string }) {
  const content = useMemo(() => {
    const { text: plain, math } = extractMath(text);
    return blocks(plain, math, cite);
  }, [text, cite]);
  return <div className={`rt${className ? ` ${className}` : ''}`}>{content}</div>;
}

/** One-line rendering for buttons, options and stems: lists and breaks flattened, math inline. */
export function RichInline({ text }: { text: string }) {
  const content = useMemo(() => {
    const flat = text.replace(/\r\n/g, '\n').replace(/^\s*[-*+•]\s+/gm, '').replace(/\s*\n+\s*/g, ' ').trim();
    const { text: plain, math } = extractMath(flat);
    // Inline places can't hold a block; show display formulas inline.
    return inline(plain, math.map((item) => ({ ...item, display: false })));
  }, [text]);
  return <span className="rt rt-inline">{content}</span>;
}
