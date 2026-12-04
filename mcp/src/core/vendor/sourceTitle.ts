// VENDORED from src/sources/source.ts (normalizeMarkdown, HEADING, markdownTitle); parity in test/vendor.unit.ts.
export const normalizeMarkdown = (markdown: string) =>
  markdown.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

export function markdownTitle(markdown: string): string | null {
  const lines = normalizeMarkdown(markdown).split('\n');
  const first = lines.find((line) => line.trim());
  const match = first?.match(HEADING);
  if (!match || match[1].length !== 1) return null;
  return lines.some((line) => /^##\s/.test(line)) ? match[2] : null;
}
