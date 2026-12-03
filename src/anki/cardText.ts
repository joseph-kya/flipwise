/**
 * Parser for "Flipwise card text v1" (paste or .txt upload from ChatGPT / Claude / Gemini).
 *
 * Pure and synchronous so live validation in the paste UI stays instant with zero worker overhead.
 * Outputs the exact ImportedData shape used by parsePackage (.apkg) and mergeImport, including
 * compatible subjectId / lessonId / stableId schemes so AI-imported and .apkg decks merge cleanly.
 */
import type { Subject } from '../demoSubjects';
import { courseCap, type ImportedCard, type ImportedData } from './types';

export type ParseIssueCode =
  | 'no-header'
  | 'truncated'
  | 'bad-deck'
  | 'no-deck'
  | 'missing-question'
  | 'missing-answer'
  | 'duplicate-answer'
  | 'field-outside-card'
  | 'bad-tag'
  | 'bad-id'
  | 'duplicate-id'
  | 'unexpected-line'
  | 'duplicate-question'
  | 'long-answer'
  | 'double-escaped-math'
  | 'unknown-label'
  | 'subject-case-mismatch';

export interface ParseIssue {
  severity: 'error' | 'warning';
  line?: number;
  code: ParseIssueCode;
  message: string;
}

export interface SubjectMatchSuggestion {
  incomingGroup: string;
  incomingCourse: string;
  existingName: string;
  existingCollectionLabel?: string;
}

export interface ExistingSubjectRef {
  id: string;
  name: string;
  collectionLabel?: string;
}

export interface ParseCardTextOptions {
  packageName?: string;
  existingSubjects?: readonly ExistingSubjectRef[];
  /** When true, automatically adopt matching existing course casing/spacing. */
  applySubjectMerges?: boolean;
}

export interface ParseCardTextResult {
  /** Parsed data when there are no blocking errors; otherwise null. */
  data: ImportedData | null;
  /**
   * When the paste was truncated (missing END FLIPWISE CARDS) and has at least one
   * complete card before the incomplete trailing card, contains those complete cards
   * so the UI can offer "Import the N complete cards".
   */
  recoverableData: ImportedData | null;
  recoverableCount: number;
  truncated: boolean;
  hasDoubleEscapedMath: boolean;
  subjectMatches: SubjectMatchSuggestion[];
  errors: ParseIssue[];
  warnings: ParseIssue[];
  cardCount: number;
  deckCount: number;
}

// ---------------------------------------------------------------------------
// Pure-TS synchronous SHA-256 (FIPS 180-4) so GUID generation works identically
// in browser and Node without async SubtleCrypto or node:crypto.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const encoder = new TextEncoder();

export function sha256Hex(input: string): string {
  const bytes = encoder.encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

// ---------------------------------------------------------------------------
// Content → safe HTML (preserving LaTeX verbatim and isolating literal \$)

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Split a string into math spans (\[...\], \(...\)) and plain text spans. */
function splitMathSegments(text: string): Array<{ math: boolean; value: string }> {
  const segments: Array<{ math: boolean; value: string }> = [];
  const re = /(\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      segments.push({ math: false, value: text.slice(last, match.index) });
    }
    segments.push({ math: true, value: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    segments.push({ math: false, value: text.slice(last) });
  }
  return segments;
}

function formatPlainSegment(raw: string): string {
  // 1. Escape HTML characters first.
  // 2. Isolate escaped literal currency \$ in its own text node (<span>$</span>)
  //    so KaTeX auto-render's opening `$` delimiter never turns currency into math.
  // 3. Apply inline **bold** and `code` formatting.
  return escapeHtml(raw)
    .replace(/\\\$/g, '<span>$</span>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');
}

function formatInline(line: string): string {
  return splitMathSegments(line)
    .map((seg) => (seg.math ? escapeHtml(seg.value) : formatPlainSegment(seg.value)))
    .join('');
}

export function cardTextToHtml(raw: string): string {
  // Protect multi-line \[ ... \] display math blocks so newlines inside them stay raw \n
  // rather than getting split with <br>.
  const mathPlaceholders: string[] = [];
  const protectedRaw = raw.replace(/\\\[[\s\S]*?\\\]/g, (m) => {
    const idx = mathPlaceholders.length;
    mathPlaceholders.push(escapeHtml(m));
    return `\x00MATH${idx}\x00`;
  });

  const lines = protectedRaw.split('\n');
  const out: string[] = [];
  let list: string[] = [];
  const flushList = () => {
    if (list.length > 0) {
      out.push(`<ul>${list.map((item) => `<li>${formatInline(item)}</li>`).join('')}</ul>`);
      list = [];
    }
  };
  for (const line of lines) {
    if (/^- /.test(line)) {
      list.push(line.slice(2));
    } else {
      flushList();
      out.push(formatInline(line));
    }
  }
  flushList();

  return out
    .join('<br>')
    .replace(/<br><ul>/g, '<ul>')
    .replace(/<\/ul><br>/g, '</ul>')
    .replace(/\x00MATH(\d+)\x00/g, (_, idx) => mathPlaceholders[Number(idx)] ?? '');
}

// ---------------------------------------------------------------------------
// Double-backslash math detection & automatic fix

const DOUBLE_ESCAPED_RE = /(?<!\\)\\\\(\(|\)|\[|\]|[a-zA-Z]{2,})/;

export function detectDoubleEscapedMath(text: string): boolean {
  return DOUBLE_ESCAPED_RE.test(text);
}

/**
 * Fix double-escaped LaTeX (`\\(`, `\\[`, `\\frac`, `\\alpha`, …) while preserving
 * valid LaTeX matrix/aligned row breaks (`\\\\` followed by whitespace or `[dim]`).
 */
export function fixDoubleEscapedMath(text: string): string {
  return text.replace(/(?<!\\)\\\\(\(|\)|\[|\]|[a-zA-Z]{2,})/g, '\\$1');
}

// ---------------------------------------------------------------------------
// Helpers

const FIELD_RE = /^(Q|A|Tags|Source|ID):(?:\s(.*)|)$/;
const DECK_RE = /^#\s*Deck:\s*(.*)$/;
const UNKNOWN_LABEL_RE = /^([A-Z][a-zA-Z]{1,15}):\s/;
const TAG_RE = /^[A-Za-z0-9_-]+$/;
const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const HEADER_LINE = 'FLIPWISE CARDS v1';
const END_LINE = 'END FLIPWISE CARDS';

const identity = (s: string) => encodeURIComponent(s);
const normKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

function countAnswerWords(raw: string): number {
  const withoutMath = raw
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ');
  const words = withoutMath.trim().split(/\s+/).filter(Boolean);
  return words.length;
}

interface ParsedCardDraft {
  group: string;
  course: string;
  lecture: string;
  deck: string;
  rawQ: string;
  rawA: string;
  tags: string[];
  source: string;
  explicitId: string;
  line: number;
  blockIndex: number;
}

function buildImportedData(
  cards: readonly ParsedCardDraft[],
  packageName: string,
  warnings: readonly string[],
): ImportedData {
  const subjects: Subject[] = [];
  const guids = new Set<string>();

  cards.forEach((c, idx) => {
    const subjectId = `anki-${identity(`${c.group}::${c.course}`)}`;
    const lessonId = identity(c.lecture);

    let subject = subjects.find((s) => s.id === subjectId);
    if (!subject) {
      subject = {
        id: subjectId,
        name: c.course,
        collectionLabel: c.group,
        total: 0,
        dailyNew: courseCap(c.course),
        lectures: [],
      };
      subjects.push(subject);
    }

    let lesson = subject.lectures.find((l) => l.id === lessonId);
    if (!lesson) {
      lesson = { id: lessonId, title: c.lecture, cards: [] };
      subject.lectures.push(lesson);
    }

    const guid = c.explicitId || sha256Hex(JSON.stringify([c.deck, c.rawQ])).slice(0, 32);
    guids.add(guid);
    const stableId = `anki:${identity(guid)}:0`;
    const front = cardTextToHtml(c.rawQ);
    const back = cardTextToHtml(c.rawA);

    const fields: Record<string, string> = {
      Front: front,
      Back: back,
    };
    if (c.source) fields.Source = c.source;

    const card: ImportedCard = {
      id: stableId,
      stableId,
      guid,
      ord: 0,
      template: 'Card 1',
      front,
      back,
      ...(c.source ? { source: c.source } : {}),
      format: 'anki',
      queuePosition: idx + 1,
      tags: c.tags,
      fields,
      extra: {},
      deckPath: c.deck,
    };

    lesson.cards.push(card);
    subject.total++;
  });

  return {
    subjects,
    media: Object.create(null),
    packageName,
    notes: guids.size,
    revlog: [],
    warnings: [...warnings],
  };
}

// ---------------------------------------------------------------------------
// Main parser

export function parseCardText(
  text: string,
  options: ParseCardTextOptions = {},
): ParseCardTextResult {
  const packageName = options.packageName ?? 'AI cards';
  const existingSubjects = options.existingSubjects ?? [];
  const applySubjectMerges = options.applySubjectMerges ?? false;

  const errors: ParseIssue[] = [];
  const warnings: ParseIssue[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  interface CurCard {
    q: string[];
    a: string[] | null;
    tags: string[];
    source: string;
    id: string;
    line: number;
    deckParts: [string, string, string] | null;
    hadInvalidDeck: boolean;
  }

  let inBlock = false;
  let sawAnyHeader = false;
  let truncated = false;
  let blockIndex = -1;
  let currentDeckParts: [string, string, string] | null = null;
  let currentDeckInvalid = false;
  let cur: CurCard | null = null;
  let field: 'q' | 'a' | null = null;

  const allParsed: ParsedCardDraft[] = [];
  const recoverablePool: ParsedCardDraft[] = [];
  let currentBlockCards: ParsedCardDraft[] = [];

  const seenQuestions = new Map<string, number>();
  const seenIds = new Map<string, number>();
  const longAnswerLines: number[] = [];
  let hasDoubleEscapedMath = false;

  const existingByNorm = new Map<string, ExistingSubjectRef>();
  for (const s of existingSubjects) {
    existingByNorm.set(normKey(s.name), s);
  }
  const matchedSuggestions = new Map<string, SubjectMatchSuggestion>();

  const resolveDeckParts = (parts: [string, string, string]): [string, string, string] => {
    const [group, course, lecture] = parts;
    const match = existingByNorm.get(normKey(course));
    if (match && match.name !== course) {
      const key = `${group}::${course}`;
      if (!matchedSuggestions.has(key)) {
        matchedSuggestions.set(key, {
          incomingGroup: group,
          incomingCourse: course,
          existingName: match.name,
          existingCollectionLabel: match.collectionLabel,
        });
        warnings.push({
          severity: 'warning',
          code: 'subject-case-mismatch',
          message: `“${course}” looks like your course “${match.name}”.`,
        });
      }
      if (applySubjectMerges) {
        return [match.collectionLabel ?? group, match.name, lecture];
      }
    }
    return parts;
  };

  const finishCard = (isTruncatedTail = false) => {
    if (!cur) return;
    const card = cur;
    cur = null;
    field = null;

    const rawQ = card.q.join('\n').trim();
    const rawA = (card.a ?? []).join('\n').trim();

    if (!rawQ) {
      if (!isTruncatedTail) {
        errors.push({
          severity: 'error',
          line: card.line,
          code: 'missing-question',
          message: `Line ${card.line}: question is empty.`,
        });
      }
      return;
    }

    if (card.a === null || !rawA) {
      if (!isTruncatedTail) {
        errors.push({
          severity: 'error',
          line: card.line,
          code: 'missing-answer',
          message: `Line ${card.line}: question has no answer.`,
        });
      }
      return;
    }

    if (!card.deckParts) {
      return;
    }

    if (!hasDoubleEscapedMath && (detectDoubleEscapedMath(rawQ) || detectDoubleEscapedMath(rawA))) {
      hasDoubleEscapedMath = true;
    }

    const [group, course, lecture] = resolveDeckParts(card.deckParts);
    const deck = `${group}::${course}::${lecture}`;

    if (card.id) {
      const prevLine = seenIds.get(card.id);
      if (prevLine !== undefined) {
        errors.push({
          severity: 'error',
          line: card.line,
          code: 'duplicate-id',
          message: `Line ${card.line}: duplicate ID “${card.id}” (already used on line ${prevLine}).`,
        });
        return;
      }
      seenIds.set(card.id, card.line);
    }

    const qKey = `${deck}\0${rawQ}`;
    const prevQLine = seenQuestions.get(qKey);
    if (prevQLine !== undefined) {
      warnings.push({
        severity: 'warning',
        line: card.line,
        code: 'duplicate-question',
        message: `2 cards ask the same question (lines ${prevQLine}, ${card.line}). The second one is skipped.`,
      });
      return;
    }
    seenQuestions.set(qKey, card.line);

    if (countAnswerWords(rawA) > 60) {
      longAnswerLines.push(card.line);
    }

    const draft: ParsedCardDraft = {
      group,
      course,
      lecture,
      deck,
      rawQ,
      rawA,
      tags: card.tags,
      source: card.source,
      explicitId: card.id,
      line: card.line,
      blockIndex,
    };

    allParsed.push(draft);
    currentBlockCards.push(draft);
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();
    const n = i + 1;

    if (trimmed === HEADER_LINE) {
      if (inBlock) {
        // Previous block never got END FLIPWISE CARDS.
        const hadOpenCard = cur !== null;
        finishCard(true);
        truncated = true;
        errors.push({
          severity: 'error',
          line: Math.max(1, n - 1),
          code: 'truncated',
          message: `Line ${Math.max(1, n - 1)}: the cards stop mid-way. Your AI’s reply was probably cut off. Ask it: “continue from the last card”.`,
        });
        // Keep complete cards from the unclosed block (drop the possibly cut-off last card if none was already dropped).
        const safeCount = hadOpenCard ? currentBlockCards.length - 1 : Math.max(0, currentBlockCards.length - 1);
        recoverablePool.push(...currentBlockCards.slice(0, Math.max(0, safeCount)));
      }
      inBlock = true;
      sawAnyHeader = true;
      blockIndex++;
      currentDeckParts = null;
      currentDeckInvalid = false;
      currentBlockCards = [];
      cur = null;
      field = null;
      continue;
    }

    if (trimmed === END_LINE) {
      if (!inBlock) continue;
      finishCard(false);
      recoverablePool.push(...currentBlockCards);
      currentBlockCards = [];
      inBlock = false;
      currentDeckParts = null;
      currentDeckInvalid = false;
      continue;
    }

    if (!inBlock) continue;

    const deckMatch = line.match(DECK_RE);
    if (deckMatch) {
      finishCard(false);
      const parts = deckMatch[1].split('::').map((p) => p.trim());
      if (parts.length !== 3 || parts.some((p) => !p)) {
        errors.push({
          severity: 'error',
          line: n,
          code: 'bad-deck',
          message: `Line ${n}: deck needs Group::Course::Lecture.`,
        });
        currentDeckParts = null;
        currentDeckInvalid = true;
      } else {
        currentDeckParts = [parts[0], parts[1], parts[2]];
        currentDeckInvalid = false;
      }
      continue;
    }

    const fieldMatch = line.match(FIELD_RE);
    if (fieldMatch) {
      const [, key, val = ''] = fieldMatch;
      if (key === 'Q') {
        finishCard(false);
        if (!currentDeckParts && !currentDeckInvalid) {
          errors.push({
            severity: 'error',
            line: n,
            code: 'no-deck',
            message: `Line ${n}: card has no deck. Add a “# Deck: Group::Course::Lecture” line first.`,
          });
        }
        cur = {
          q: [val],
          a: null,
          tags: [],
          source: '',
          id: '',
          line: n,
          deckParts: currentDeckParts,
          hadInvalidDeck: currentDeckInvalid,
        };
        field = 'q';
      } else if (!cur) {
        errors.push({
          severity: 'error',
          line: n,
          code: 'field-outside-card',
          message: `Line ${n}: ${key}: appears outside a card.`,
        });
      } else if (key === 'A') {
        if (cur.a !== null) {
          errors.push({
            severity: 'error',
            line: n,
            code: 'duplicate-answer',
            message: `Line ${n}: card already has an A: line.`,
          });
        } else {
          cur.a = [val];
          field = 'a';
        }
      } else if (key === 'Tags') {
        const tags = val.trim().split(/\s+/).filter(Boolean);
        if (tags.some((t) => !TAG_RE.test(t))) {
          errors.push({
            severity: 'error',
            line: n,
            code: 'bad-tag',
            message: `Line ${n}: tags can only use letters, digits, - and _.`,
          });
        } else {
          cur.tags = tags;
        }
        field = null;
      } else if (key === 'Source') {
        cur.source = val.trim();
        field = null;
      } else if (key === 'ID') {
        const trimmedId = val.trim();
        if (!ID_RE.test(trimmedId)) {
          errors.push({
            severity: 'error',
            line: n,
            code: 'bad-id',
            message: `Line ${n}: ID must be 1–80 characters (letters, digits, _, ., :, -).`,
          });
        } else {
          cur.id = trimmedId;
        }
        field = null;
      }
      continue;
    }

    if (cur && (field === 'q' || field === 'a')) {
      const unknownMatch = line.match(UNKNOWN_LABEL_RE);
      if (unknownMatch) {
        warnings.push({
          severity: 'warning',
          line: n,
          code: 'unknown-label',
          message: `Line ${n}: “${unknownMatch[1]}:” isn’t a card field, so it was kept in the ${field === 'q' ? 'question' : 'answer'}.`,
        });
      }
      if (field === 'q') cur.q.push(line);
      else cur.a!.push(line);
      continue;
    }

    if (trimmed.length > 0) {
      errors.push({
        severity: 'error',
        line: n,
        code: 'unexpected-line',
        message: `Line ${n}: unexpected text outside a card.`,
      });
    }
  }

  if (!sawAnyHeader) {
    errors.push({
      severity: 'error',
      code: 'no-header',
      message: 'This doesn’t look like Flipwise cards. Copy the whole code block from your AI.',
    });
  } else if (inBlock) {
    // Reached EOF inside an unclosed block (truncated AI reply).
    const openCur = cur;
    const openHadAnswer = Boolean(openCur && openCur.a && openCur.a.join('\n').trim());
    finishCard(true);
    truncated = true;
    const lastNonEmptyLine = (() => {
      for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].trim()) return i + 1;
      }
      return lines.length;
    })();
    errors.push({
      severity: 'error',
      line: lastNonEmptyLine,
      code: 'truncated',
      message: `Line ${lastNonEmptyLine}: the cards stop mid-way. Your AI’s reply was probably cut off. Ask it: “continue from the last card”.`,
    });
    // Drop the last card of the truncated block because it may have been cut off mid-answer/tags.
    // (If openCur had no answer, finishCard(true) already dropped it, so currentBlockCards already
    // excludes it; otherwise drop the trailing card from currentBlockCards.)
    const completeInUnclosed = openCur && !openHadAnswer
      ? currentBlockCards
      : currentBlockCards.slice(0, Math.max(0, currentBlockCards.length - 1));
    recoverablePool.push(...completeInUnclosed);
  }

  if (longAnswerLines.length > 0) {
    const count = longAnswerLines.length;
    warnings.push({
      severity: 'warning',
      line: longAnswerLines[0],
      code: 'long-answer',
      message: `${count} long ${count === 1 ? 'answer' : 'answers'}. Long cards are hard to rate honestly.`,
    });
  }

  if (hasDoubleEscapedMath) {
    warnings.push({
      severity: 'warning',
      code: 'double-escaped-math',
      message: 'Looks like the math was double-escaped (e.g. \\\\frac instead of \\frac).',
    });
  }

  const warningStrings = warnings.map((w) => w.message);
  const data = errors.length === 0 && allParsed.length > 0
    ? buildImportedData(allParsed, packageName, warningStrings)
    : null;

  // Recoverable data is offered when the ONLY blocking error is truncation and ≥1 complete card exists.
  const nonTruncationErrors = errors.filter((e) => e.code !== 'truncated');
  const recoverableData =
    truncated && nonTruncationErrors.length === 0 && recoverablePool.length > 0
      ? buildImportedData(recoverablePool, packageName, warningStrings)
      : null;

  const deckCount = new Set(
    (data ? allParsed : recoverablePool.length ? recoverablePool : allParsed).map((c) => c.deck),
  ).size;

  return {
    data,
    recoverableData,
    recoverableCount: recoverableData ? recoverablePool.length : 0,
    truncated,
    hasDoubleEscapedMath,
    subjectMatches: [...matchedSuggestions.values()],
    errors,
    warnings,
    cardCount: data ? allParsed.length : recoverablePool.length || allParsed.length,
    deckCount,
  };
}
