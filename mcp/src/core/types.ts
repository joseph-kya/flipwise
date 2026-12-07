/**
 * Transport-agnostic core types for Flipwise MCP.
 * Pure TypeScript — safe for both Node.js and Cloudflare Workers.
 */

export type RecordCollection = 'subject' | 'deck' | 'card' | 'settings';
export type RecordKey = string; // `${collection}~${encodeURIComponent(id)}`

export interface CloudDoc {
  id: string;
  data: Record<string, unknown>;
  /** Server timestamp in ms (0 if absent). */
  srv: number;
}

export interface DecodedRecord {
  key: RecordKey;
  c: RecordCollection;
  id: string;
  u: number;
  dev: string;
  h: string;
  del?: true;
  d: Record<string, unknown> | null;
}

export interface StudyLimits {
  newPerDay?: number;
  reviewsPerDay?: number;
  targetDate?: string;
  preset?: string;
}

export interface MaterializedCard {
  suspended?: boolean;
  buriedUntil?: string;
  flag?: number;
  /** Primary card identifier (sync record id, usually stableId). */
  cardId: string;
  id: string;
  stableId?: string;
  guid?: string;
  ord?: number;
  template?: string;
  format?: string;
  queuePosition?: number;
  subjectId: string;
  lessonId: string;
  deckId: string;
  deckPath?: string;
  front: string;
  back: string;
  tags: string[];
  source?: string;
  fields: Record<string, string>;
  extra?: Record<string, string>;
  pos: number;
  /** Record content hash (`h`) from the Firestore sync envelope. */
  hash: string;
  /** Logical hybrid-clock timestamp (`u`) from the Firestore sync envelope. */
  updatedAt: number;
}

export interface MaterializedDeck {
  id: string;
  deckId: string;
  subjectId: string;
  title: string;
  pos: number;
  syncPlaceholder?: boolean;
  study?: StudyLimits;
  read?: boolean;
  cards: MaterializedCard[];
}

export interface MaterializedSubject {
  id: string;
  name: string;
  collectionLabel?: string;
  dailyNew?: number;
  study?: StudyLimits;
  requireLectureRead?: boolean;
  syncPlaceholder?: boolean;
  pos: number;
  total: number;
  decks: MaterializedDeck[];
}

export interface MaterializedLibrary {
  subjects: MaterializedSubject[];
  cardsById: Map<string, MaterializedCard>;
  subjectsById: Map<string, MaterializedSubject>;
  decksById: Map<string, MaterializedDeck>;
  skippedTombstones: number;
  skippedMalformed: number;
}

export type Rating = 'again' | 'hard' | 'good' | 'easy';

export interface ReviewEvent {
  id: string;
  cardId: string;
  subjectId: string;
  lessonId: string;
  rating: Rating;
  at: string;
  durationMs: number;
  isNew: boolean;
  retention?: number;
  fuzz?: boolean;
  source?: 'anki';
  demo?: boolean;
}

export interface AuthSession {
  idToken: string;
  uid: string;
}

export type TokenProvider = () => Promise<AuthSession>;

export interface FlipwiseDataSource {
  fetchRecords(): Promise<CloudDoc[]>;
  fetchReviews(): Promise<CloudDoc[]>;
}
