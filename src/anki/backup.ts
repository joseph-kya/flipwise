import { isReviewEvent, type ReviewEvent } from '../reviewLogCore';
import { sanitizeSettings, type AppearanceSettings } from '../settings';
import { loadDemoStudy, type DemoStudyStore } from '../studyOptions';
import { makeSource, type Source } from '../sources/source';
import type { ImportedData } from './types';

export interface LibraryBackup {
  data: ImportedData | null;
  events: ReviewEvent[];
  settings: AppearanceSettings;
  showDemo: boolean | null;
  demoStudy: DemoStudyStore;
  sources: Source[];
}

export function encodeBackup(backup: LibraryBackup): string {
  const { data, events, settings, showDemo, demoStudy, sources } = backup;
  return JSON.stringify({
    format: 'flipwise-backup',
    version: 1,
    data: data && { ...data, media: Object.fromEntries(
      Object.entries(data.media).map(([name, bytes]) => [name, Array.from(bytes)]),
    ) },
    events,
    settings: sanitizeSettings(settings),
    showDemo,
    demoStudy,
    sources,
  });
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validEvents(value: unknown): value is ReviewEvent[] {
  return Array.isArray(value) && value.every(e => isReviewEvent(e) && Number.isFinite(Date.parse(e.at)));
}

function validDecks(value: unknown): boolean {
  return Array.isArray(value) && value.every(subject =>
    object(subject) && typeof subject.id === 'string' && typeof subject.name === 'string' &&
    Array.isArray(subject.lectures) && subject.lectures.every(lecture =>
      object(lecture) && typeof lecture.id === 'string' && typeof lecture.title === 'string' &&
      Array.isArray(lecture.cards) && lecture.cards.every(card =>
        object(card) && typeof card.id === 'string' &&
        typeof card.front === 'string' && typeof card.back === 'string',
      ),
    ),
  );
}

export function decodeBackup(text: string): LibraryBackup {
  const raw: unknown = JSON.parse(text);
  if (!object(raw) || raw.format !== 'flipwise-backup' || raw.version !== 1) {
    throw new Error('Unsupported Flipwise backup format or version.');
  }
  if (!validEvents(raw.events) || new Set(raw.events.map(e => e.id)).size !== raw.events.length ||
      !object(raw.settings) || (raw.showDemo !== null && typeof raw.showDemo !== 'boolean')) {
    throw new Error('The backup contains invalid reviews or settings.');
  }
  const input = raw.data;
  let data: ImportedData | null = null;
  if (input !== null) {
    if (!object(input) || !validDecks(input.subjects) || !validEvents(input.revlog) ||
        typeof input.packageName !== 'string' || !Number.isSafeInteger(input.notes) ||
        !Array.isArray(input.warnings) || !input.warnings.every(w => typeof w === 'string') ||
        !object(input.media)) {
      throw new Error('The backup contains an invalid library.');
    }
    const media = Object.fromEntries(Object.entries(input.media).map(([name, bytes]) => {
      if (!Array.isArray(bytes) || !bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
        throw new Error('The backup contains invalid media.');
      }
      return [name, Uint8Array.from(bytes)];
    }));
    data = { ...input, media } as unknown as ImportedData;
  }
  if (!Array.isArray(raw.sources) || !object(raw.demoStudy)) {
    throw new Error('The backup contains invalid source notes or demo study settings.');
  }
  const sources = raw.sources.map(source => {
    if (!object(source) || typeof source.subjectId !== 'string' || typeof source.title !== 'string' ||
        typeof source.markdown !== 'string' || typeof source.updatedAt !== 'number' ||
        !Number.isFinite(source.updatedAt)) throw new Error('The backup contains an invalid source note.');
    return makeSource(source.subjectId, source.title, source.markdown, source.updatedAt);
  });
  const demoStudy = loadDemoStudy({ getItem: () => JSON.stringify(raw.demoStudy) });
  return { data, events: raw.events, settings: sanitizeSettings(raw.settings), showDemo: raw.showDemo, demoStudy, sources };
}

export function downloadFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
