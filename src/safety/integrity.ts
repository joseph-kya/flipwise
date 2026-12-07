import { stableCardId, type ImportedData } from '../anki/types';
import { plural } from '../plural';
import { isReviewEvent, type ReviewEvent } from '../reviewLogCore';
import { isSyncableReview } from '../sync/syncable';

export type IntegrityIssueKind =
  | 'invalid-decks'
  | 'invalid-events'
  | 'invalid-record'
  | 'orphan-cards'
  | 'duplicate-cards'
  | 'orphan-reviews'
  | 'duplicate-reviews';

export interface IntegrityIssue {
  kind: IntegrityIssueKind;
  count: number;
  severity: 'corrupt' | 'missing';
  summary: string;
}

export interface IntegrityReport {
  ok: boolean;
  hasCorruptRecords: boolean;
  issues: IntegrityIssue[];
  checkedCards: number;
  checkedReviews: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validEventRecord(value: unknown): value is ReviewEvent {
  return (
    isReviewEvent(value) &&
    value.id.length > 0 &&
    value.cardId.length > 0 &&
    Number.isFinite(Date.parse(value.at))
  );
}

/**
 * Cheap, read-only start-up integrity check over decks and review history.
 * Runs in O(cards + reviews), never throws on corrupt shapes, and never mutates data.
 */
export function checkLibraryIntegrity(input: {
  decks: unknown;
  events: unknown;
}): IntegrityReport {
  const issues: IntegrityIssue[] = [];
  const knownCardIds = new Set<string>();

  let invalidRecords = 0;
  let orphanCards = 0;
  let duplicateCards = 0;
  let checkedCards = 0;

  const { decks, events } = input;

  if (decks !== null && decks !== undefined) {
    if (!isObject(decks) || !Array.isArray(decks.subjects)) {
      issues.push({
        kind: 'invalid-decks',
        count: 1,
        severity: 'corrupt',
        summary: 'Deck library storage is unreadable or invalid.',
      });
    } else {
      if (decks.media !== undefined) {
        if (!isObject(decks.media)) {
          invalidRecords++;
        } else {
          for (const bytes of Object.values(decks.media)) {
            if (!(bytes instanceof Uint8Array)) invalidRecords++;
          }
        }
      }

      if (decks.revlog !== undefined) {
        if (!Array.isArray(decks.revlog)) {
          invalidRecords++;
        } else {
          for (const entry of decks.revlog) {
            if (!validEventRecord(entry)) invalidRecords++;
          }
        }
      }

      for (const subject of decks.subjects) {
        if (
          !isObject(subject) ||
          !nonEmptyString(subject.id) ||
          typeof subject.name !== 'string' ||
          !Array.isArray(subject.lectures)
        ) {
          invalidRecords++;
          continue;
        }
        const subjectPlaceholder = subject.syncPlaceholder === true;

        for (const lecture of subject.lectures) {
          if (
            !isObject(lecture) ||
            !nonEmptyString(lecture.id) ||
            typeof lecture.title !== 'string' ||
            !Array.isArray(lecture.cards)
          ) {
            invalidRecords++;
            continue;
          }
          const missingDeck = subjectPlaceholder || lecture.syncPlaceholder === true;

          for (const card of lecture.cards) {
            checkedCards++;
            if (
              !isObject(card) ||
              !nonEmptyString(card.id) ||
              typeof card.front !== 'string' ||
              typeof card.back !== 'string' ||
              (card.stableId !== undefined && !nonEmptyString(card.stableId))
            ) {
              invalidRecords++;
              continue;
            }
            const cardId = stableCardId(subject.id, lecture.id, {
              id: card.id,
              stableId: card.stableId,
              front: card.front,
              back: card.back,
            });
            if (knownCardIds.has(cardId)) duplicateCards++;
            else knownCardIds.add(cardId);

            if (missingDeck) orphanCards++;
          }
        }
      }
    }
  }

  let checkedReviews = 0;
  let duplicateReviews = 0;
  let orphanReviews = 0;
  const missingCardIds = new Set<string>();
  const seenEventIds = new Set<string>();

  if (!Array.isArray(events)) {
    issues.push({
      kind: 'invalid-events',
      count: 1,
      severity: 'corrupt',
      summary: 'Review history storage is unreadable or invalid.',
    });
  } else {
    for (const entry of events) {
      checkedReviews++;
      if (!validEventRecord(entry)) {
        invalidRecords++;
        continue;
      }
      if (seenEventIds.has(entry.id)) duplicateReviews++;
      else seenEventIds.add(entry.id);

      if (isSyncableReview(entry) && !knownCardIds.has(entry.cardId)) {
        orphanReviews++;
        missingCardIds.add(entry.cardId);
      }
    }
  }

  if (invalidRecords > 0) {
    issues.push({
      kind: 'invalid-record',
      count: invalidRecords,
      severity: 'corrupt',
      summary: `${plural(invalidRecords, 'unreadable or invalid record')} found.`,
    });
  }
  if (orphanCards > 0) {
    issues.push({
      kind: 'orphan-cards',
      count: orphanCards,
      severity: 'missing',
      summary: `${plural(orphanCards, 'card')} without a deck.`,
    });
  }
  if (orphanReviews > 0) {
    issues.push({
      kind: 'orphan-reviews',
      count: orphanReviews,
      severity: 'missing',
      summary: `${plural(orphanReviews, 'review')} reference ${plural(missingCardIds.size, 'missing card')}.`,
    });
  }
  if (duplicateCards > 0) {
    issues.push({
      kind: 'duplicate-cards',
      count: duplicateCards,
      severity: 'corrupt',
      summary: `${plural(duplicateCards, 'duplicate card ID')} found.`,
    });
  }
  if (duplicateReviews > 0) {
    issues.push({
      kind: 'duplicate-reviews',
      count: duplicateReviews,
      severity: 'corrupt',
      summary: `${plural(duplicateReviews, 'duplicate review ID')} found.`,
    });
  }

  const hasCorruptRecords = issues.some((issue) => issue.severity === 'corrupt');
  return {
    ok: issues.length === 0,
    hasCorruptRecords,
    issues,
    checkedCards,
    checkedReviews,
  };
}

/**
 * Avoid overwriting or evicting healthy daily backups when storage is corrupt or
 * decks disappeared while real review history remains.
 */
export function shouldSkipAutoBackup(
  report: IntegrityReport,
  decks: ImportedData | null,
): boolean {
  if (report.hasCorruptRecords) return true;
  if (decks === null && report.issues.some((issue) => issue.kind === 'orphan-reviews')) return true;
  return false;
}
