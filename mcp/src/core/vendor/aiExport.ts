// VENDORED from src/ai-import/aiExport.ts (body byte-identical, enforced by test/vendor.unit.ts);
// markdownTitle comes from a vendored copy of src/sources/source.ts below.
import { markdownTitle } from './sourceTitle.js';
// --- VENDORED BODY ---

/**
 * The AI's file has two parts: the card block (FLIPWISE CARDS v1 … END FLIPWISE CARDS) and the
 * clean notes of the slides (FLIPWISE NOTES v1 … END FLIPWISE NOTES). This splits them, tolerating
 * CRLF, code fences around the whole file or each part, decorated marker lines, either order, a
 * missing END line, and a missing notes marker (headed markdown after the card block).
 */
export interface AiExport {
  /** Text for parseCardText; the whole input when there is no notes part. */
  cards: string;
  /** Clean markdown of the slides, or null when the file has none. */
  notes: string | null;
  /** `# Title` at the top of the notes, if the AI wrote one. */
  notesTitle: string | null;
}

const FENCE = /^\s*(?:```|~~~)[\w+-]*\s*$/;
/** A marker line, allowing decoration such as `=== FLIPWISE NOTES v1 ===` or `**…**`. */
const marker = (words: string) => new RegExp(`^[\\s=#*_>-]*${words}[\\s=#*_-]*$`, 'i');
const NOTES_START = marker('FLIPWISE\\s+NOTES(?:\\s+v\\d+)?');
const NOTES_END = marker('END\\s+FLIPWISE\\s+NOTES');
const CARDS_START = marker('FLIPWISE\\s+CARDS(?:\\s+v\\d+)?');
const CARDS_END = marker('END\\s+FLIPWISE\\s+CARDS');
const HEADING = /^#{1,6}\s+\S/;

/** Drops blank edges and a code fence wrapped around the part (not fences inside it). */
function unwrap(lines: string[]): string {
  const out = [...lines];
  const trim = () => {
    while (out.length && !out[0].trim()) out.shift();
    while (out.length && !out[out.length - 1].trim()) out.pop();
  };
  trim();
  if (out.length && FENCE.test(out[0])) out.shift();
  trim();
  if (out.length && FENCE.test(out[out.length - 1]) && out.filter((l) => FENCE.test(l)).length % 2 === 1) out.pop();
  trim();
  return out.join('\n');
}

const PART = /\s*\((?:part|teil)\s+\d+\s*(?:of|von|\/)\s*\d+\)\s*$/i;

export function splitAiExport(text: string): AiExport {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const cards: string[] = [];
  const parts: string[] = [];
  for (let i = 0; i < lines.length; ) {
    if (!NOTES_START.test(lines[i])) {
      cards.push(lines[i++]);
      continue;
    }
    let end = lines.findIndex((line, j) => j > i && (NOTES_END.test(line) || CARDS_START.test(line)));
    if (end < 0) end = lines.length;
    parts.push(unwrap(lines.slice(i + 1, end)));
    i = end < lines.length && NOTES_END.test(lines[end]) ? end + 1 : end;
  }
  if (!parts.length) {
    // No marker: headed markdown after the last card block (or a file with no card block at all).
    const hasCards = lines.some((line) => CARDS_START.test(line));
    const from = hasCards ? lines.reduce((last, line, i) => (CARDS_END.test(line) ? i : last), -1) : -1;
    const rest = lines.slice(from + 1);
    if ((hasCards && from < 0) || !rest.some((line) => HEADING.test(line)))
      return { cards: text, notes: null, notesTitle: null };
    cards.length = from + 1;
    parts.push(unwrap(rest));
  }
  const kept = parts.filter((part) => part.trim());
  if (!kept.length) return { cards: unwrap(cards), notes: null, notesTitle: null };
  // Several parts of one lecture pasted together: one source, titled without "(Part 1 of 3)".
  const title = markdownTitle(kept[0]);
  const notes = kept
    .map((part, i) => (i && markdownTitle(part) ? part.replace(/^\s*#\s+.*\n?/, '') : part))
    .join('\n\n');
  return {
    cards: unwrap(cards),
    notes,
    notesTitle: title && kept.length > 1 ? title.replace(PART, '') : title,
  };
}
