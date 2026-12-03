import { useMemo } from "react";
import DOMPurify from "dompurify";
import renderMathInElement from "katex/contrib/auto-render";
import "katex/dist/katex.min.css";
import type { DemoCard } from "../demoSubjects";
import { Markdown } from "../markdown";
import { RichText } from "../ai/RichText";
import { parseVaultSource, resolveCardSource, useNotesIndex, useOpenNote } from "../notes/sourceLink";
export const MATH_DELIMITERS = [
  { left: "$$", right: "$$", display: true },
  { left: "\\[", right: "\\]", display: true },
  { left: "\\(", right: "\\)", display: false },
  { left: "$", right: "$", display: false },
];
export function hasMath(text: string) {
  return /\\\(|\\\[|\$[^$]+\$/.test(text);
}
export function sanitizeAnki(
  text: string,
  media: Record<string, string> = {},
): string {
  // Rewrite image URLs inside the inert sanitizer document, before parsing into
  // a live document can initiate any remote image request.
  DOMPurify.addHook('afterSanitizeAttributes', node => {
    if (node.nodeName !== 'IMG') return;
    const raw = node.getAttribute('src') ?? '';
    let key = raw;
    try { key = decodeURIComponent(raw); } catch { /* retain original filename */ }
    const src = Object.hasOwn(media, key) ? media[key] : undefined;
    if (typeof src === 'string' && src.startsWith('blob:')) node.setAttribute('src', src);
    else node.remove();
  });
  let html: string;
  try {
  html = DOMPurify.sanitize(text, {
    ALLOWED_TAGS: [
      "b",
      "i",
      "u",
      "em",
      "strong",
      "br",
      "p",
      "div",
      "span",
      "ul",
      "ol",
      "li",
      "sub",
      "sup",
      "code",
      "pre",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "td",
      "th",
      "img",
      "a",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "title", "colspan", "rowspan"],
    ALLOW_DATA_ATTR: false,
  });
  } finally { DOMPurify.removeHook('afterSanitizeAttributes'); }
  const holder = document.createElement("div");
  holder.innerHTML = html;
  for (const a of Array.from(holder.querySelectorAll("a"))) {
    if (!/^https:\/\//i.test(a.getAttribute("href") ?? ""))
      a.removeAttribute("href");
    else {
      a.setAttribute("rel", "noopener noreferrer");
      a.setAttribute("target", "_blank");
    }
  }
  return holder.innerHTML;
}
export function sourceUrl(source: string): string | undefined {
  const text = document.createElement("div");
  text.innerHTML = DOMPurify.sanitize(source, {
    ALLOWED_TAGS: ["a"],
    ALLOWED_ATTR: ["href"],
    ALLOWED_URI_REGEXP: /^(?:obsidian:\/\/|https:\/\/)/i,
  });
  const candidate =
    text.querySelector("a")?.getAttribute("href") ??
    text.textContent?.trim() ??
    "";
  return /^(obsidian:\/\/|https:\/\/)/i.test(candidate) ? candidate : undefined;
}
const cardHtmlCache = new Map<string, string>();
const MAX_CARD_HTML_CACHE = 400;

let katexFontsWarmed = false;
/** Preload & decode core KaTeX font faces off the interaction critical path. */
export function warmKatexFonts(): void {
  if (katexFontsWarmed || typeof document === "undefined" || !("fonts" in document)) return;
  katexFontsWarmed = true;
  const faces = [
    '400 1em KaTeX_Main',
    'italic 400 1em KaTeX_Math',
    '400 1em KaTeX_AMS',
    '400 1em KaTeX_Size1',
    '400 1em KaTeX_Size2',
  ];
  for (const face of faces) {
    void document.fonts.load(face).catch(() => undefined);
  }
}

function renderAnkiHtml(
  card: DemoCard,
  side: "front" | "back",
  media: Record<string, string> = {},
): string {
  if (card.format !== "anki") return "";
  const text = card[side];
  const hasMedia = Object.keys(media).length > 0;
  const cacheKey = !hasMedia ? `${card.id}:${side}:${text}` : null;
  if (cacheKey) {
    const cached = cardHtmlCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }
  const holder = document.createElement("div");
  holder.innerHTML = sanitizeAnki(text, media);
  if (text.includes('$') || text.includes('\\(') || text.includes('\\[')) {
    renderMathInElement(holder, {
      delimiters: MATH_DELIMITERS,
      throwOnError: false,
      trust: false,
      strict: "ignore",
    });
  }
  const result = holder.innerHTML;
  if (cacheKey) {
    if (cardHtmlCache.size >= MAX_CARD_HTML_CACHE) {
      const firstKey = cardHtmlCache.keys().next().value;
      if (firstKey !== undefined) cardHtmlCache.delete(firstKey);
    }
    cardHtmlCache.set(cacheKey, result);
  }
  return result;
}

/** Pre-populate sanitized + KaTeX-rendered HTML for an upcoming card during idle. */
export function prewarmCardHtml(
  card: DemoCard | undefined,
  side: "front" | "back" = "front",
  media: Record<string, string> = {},
): void {
  if (!card || card.format !== "anki" || typeof document === "undefined") return;
  renderAnkiHtml(card, side, media);
}

export function CardContent({
  card,
  side,
  media = {},
  math = false,
}: {
  card: DemoCard;
  side: "front" | "back";
  media?: Record<string, string>;
  /** Render $…$ / \(…\) in Markdown cards with KaTeX (practice screens). Tables keep Markdown. */
  math?: boolean;
}) {
  const text = card[side];
  const html = useMemo(
    () => renderAnkiHtml(card, side, media),
    [card.id, side, text, card.format, media],
  );
  const openNote = useOpenNote();
  const parsedVault = useMemo(
    () => (card.source && side === "back" ? parseVaultSource(card.source) : null),
    [card.source, side],
  );
  const notesIndex = useNotesIndex(Boolean(parsedVault?.isSemesterVault));
  const noteSource = useMemo(
    () => (parsedVault?.isSemesterVault ? resolveCardSource(card.source, notesIndex) : null),
    [parsedVault, card.source, notesIndex],
  );
  const url =
    card.source && side === "back" && !parsedVault?.isSemesterVault
      ? sourceUrl(card.source)
      : undefined;
  const plainSource =
    card.source && side === "back" && !parsedVault?.isSemesterVault && !url
      ? card.source.trim()
      : "";
  return (
    <>
      {card.format === "anki" ? (
        <div
          className="anki-content"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : math && hasMath(text) && !/^\s*\|?\s*:?-{3,}/m.test(text) ? (
        <RichText className="card-rich" text={text} />
      ) : (
        <Markdown text={text} />
      )}
      {noteSource?.kind === "note" ? (
        <a
          className="source-note-link"
          href={`#/notes/${noteSource.courseSlug}/${noteSource.noteSlug}${noteSource.headingId ? `#${noteSource.headingId}` : ""}`}
          onClick={(e) => {
            if (openNote) {
              e.preventDefault();
              openNote({
                courseSlug: noteSource.courseSlug,
                noteSlug: noteSource.noteSlug,
                headingId: noteSource.headingId,
              });
            }
          }}
        >
          <span className="source-note-kicker">Read in notes</span>
          <span className="source-note-sep" aria-hidden="true">›</span>
          <span className="source-note-heading">{noteSource.headingLabel}</span>
        </a>
      ) : noteSource?.kind === "plain" ? (
        <span className="source-plain">{noteSource.text}</span>
      ) : url ? (
        <a
          className="source-link"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open source
        </a>
      ) : plainSource ? (
        <span className="source-plain">{plainSource}</span>
      ) : null}
    </>
  );
}

/**
 * Compact inline renderer for card fronts in lists (leeches, previews, etc.).
 * Uses the same DOMPurify + KaTeX pipeline when math or HTML tags are present
 * and cleanly strips markdown emphasis markers so raw delimiters never appear.
 */
export function InlineCardText({ text }: { text: string }) {
  const html = useMemo(() => {
    const plainMd = text
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();

    if (!hasMath(plainMd) && !/<[a-z][\s\S]*>/i.test(plainMd)) {
      return null;
    }

    const holder = document.createElement('span');
    holder.innerHTML = DOMPurify.sanitize(plainMd, {
      ALLOWED_TAGS: ['b', 'i', 'em', 'strong', 'sub', 'sup', 'code', 'span'],
      ALLOWED_ATTR: [],
      ALLOW_DATA_ATTR: false,
    });
    renderMathInElement(holder, {
      delimiters: MATH_DELIMITERS,
      throwOnError: false,
      trust: false,
      strict: 'ignore',
    });
    return holder.innerHTML;
  }, [text]);

  if (html !== null) {
    return (
      <span
        className="inline-card-text"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  const cleaned = text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return <span className="inline-card-text">{cleaned}</span>;
}
