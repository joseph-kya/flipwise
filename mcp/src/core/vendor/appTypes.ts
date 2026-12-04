/** Shapes of src/anki/types.ts used by the vendored parser. */
import type { AppCard, AppSubject } from '../syncContract.js';

export interface ImportedCard extends AppCard {
  stableId: string;
  guid: string;
  ord: number;
  template: string;
  queuePosition: number;
  format: 'anki';
  source?: string;
  tags: string[];
  extra: Record<string, string>;
  fields: Record<string, string>;
  deckPath: string;
}

export interface ImportedData {
  subjects: AppSubject[];
  media: Record<string, Uint8Array>;
  packageName: string;
  notes: number;
  revlog: unknown[];
  warnings: string[];
}
