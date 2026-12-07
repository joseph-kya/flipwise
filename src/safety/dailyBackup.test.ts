import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { setKey } from '../ai/storage';
import { decodeBackup, type LibraryBackup } from '../anki/backup';
import { openReviewStorage } from '../reviewStorage';
import { DEFAULT_SETTINGS, type AppearanceSettings } from '../settings';
import { makeSource } from '../sources/source';
import {
  createDailyBackupStore,
  dailyBackupFilename,
  formatBackupSize,
  localDayKey,
} from './dailyBackup';

function sampleBackup(overrides: Partial<LibraryBackup> = {}): LibraryBackup {
  return {
    data: {
      subjects: [
        {
          id: 'analysis-1',
          name: 'Analysis 1',
          total: 1,
          lectures: [
            {
              id: 'l1',
              title: 'Limits',
              cards: [
                {
                  id: 'c1',
                  stableId: 'anki:guid-1:0',
                  front: 'Define convergence',
                  back: 'For every epsilon > 0 ...',
                },
              ],
            },
          ],
        },
      ],
      media: { 'fig.png': Uint8Array.of(1, 2, 3, 4) },
      packageName: 'Course.apkg',
      notes: 1,
      revlog: [],
      warnings: [],
    },
    events: [
      {
        id: 'rev-1',
        cardId: 'anki:guid-1:0',
        subjectId: 'analysis-1',
        lessonId: 'l1',
        rating: 'good',
        at: '2026-12-01T10:00:00.000Z',
        durationMs: 3200,
        isNew: true,
      },
    ],
    settings: { ...DEFAULT_SETTINGS, newPerDay: 25 },
    showDemo: false,
    demoStudy: { courses: {}, lectures: {} },
    sources: [makeSource('analysis-1', 'Lecture 1', '# Limits\nNotes', 1_700_000_000_000)],
    ...overrides,
  };
}

describe('automatic daily local backup', () => {
  it('runs at most once per day and skips re-reading on subsequent startups that day', async () => {
    let clock = new Date(2026, 11, 7, 9, 0, 0).getTime();
    const store = createDailyBackupStore({ dbName: 'daily-once-test', now: () => clock });
    const read = vi.fn(async () => sampleBackup());
    const notified = vi.fn();
    const stop = store.subscribe(notified);

    const first = await store.runIfDue(read);
    expect(first.status).toBe('saved');
    expect(first.day).toBe('2026-12-07');
    expect(read).toHaveBeenCalledTimes(1);
    expect(notified).toHaveBeenCalledTimes(1);

    clock = new Date(2026, 11, 7, 21, 30, 0).getTime();
    const second = await store.runIfDue(read);
    expect(second).toEqual({ status: 'skipped-exists', day: '2026-12-07' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(notified).toHaveBeenCalledTimes(1);
    stop();

    const list = await store.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ day: '2026-12-07', cards: 1, reviews: 1 });
    expect(list[0].bytes).toBeGreaterThan(0);
  });

  it('keeps only the last 7 days and prunes both metadata and payloads', async () => {
    let day = 1;
    const store = createDailyBackupStore({
      dbName: 'daily-prune-test',
      now: () => new Date(2026, 11, day, 12, 0, 0).getTime(),
    });

    for (day = 1; day <= 10; day++) {
      const res = await store.runIfDue(async () => sampleBackup());
      expect(res.status).toBe('saved');
    }

    const list = await store.list();
    expect(list.map((b) => b.day)).toEqual([
      '2026-12-10',
      '2026-12-09',
      '2026-12-08',
      '2026-12-07',
      '2026-12-06',
      '2026-12-05',
      '2026-12-04',
    ]);

    // Oldest 3 payloads must be pruned too.
    for (const pruned of ['2026-12-01', '2026-12-02', '2026-12-03']) {
      expect(await store.readPayload(pruned)).toBeNull();
    }
    // Latest 7 payloads remain readable.
    expect(await store.readPayload('2026-12-04')).toBeTruthy();
    expect(await store.readPayload('2026-12-10')).toBeTruthy();
  });

  it('reuses PR #1 backup format so a stored daily backup restores into a clean database', async () => {
    const store = createDailyBackupStore({
      dbName: 'daily-restore-test',
      now: () => new Date(2026, 11, 7, 14, 0, 0).getTime(),
    });
    const original = sampleBackup();
    const res = await store.runIfDue(async () => original);
    expect(res.status).toBe('saved');

    const payload = await store.readPayload('2026-12-07');
    expect(payload).toBeTruthy();
    const parsed = decodeBackup(payload!);
    expect(parsed).toEqual(original);

    const { storage } = await openReviewStorage({ name: 'daily-restore-target' });
    await storage.restoreBackup(parsed);
    expect(await storage.readDecks()).toEqual(original.data);
    expect(await storage.read()).toEqual(original.events);
  });

  it('never includes AI keys or secret fields, and never enters Firestore sync state', async () => {
    await setKey('gemini', 'SECRET-GEMINI-KEY-123');
    await setKey('openrouter', 'SECRET-OPENROUTER-KEY-456');

    const { storage } = await openReviewStorage({ name: 'daily-nosync-test' });
    const backup = sampleBackup({
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'SECRET-SMUGGLED-KEY-789',
      } as AppearanceSettings,
    });
    await storage.importDecks(backup.data!, backup.events);
    const syncBefore = await storage.sync!.load();
    const pendingBefore = await storage.sync!.pending();

    const store = createDailyBackupStore({
      dbName: 'daily-secret-test',
      now: () => new Date(2026, 11, 7, 15, 0, 0).getTime(),
    });
    const res = await store.runIfDue(async () => backup);
    expect(res.status).toBe('saved');

    const payload = await store.readPayload('2026-12-07');
    expect(payload).toBeTruthy();
    expect(payload).not.toContain('SECRET-GEMINI-KEY-123');
    expect(payload).not.toContain('SECRET-OPENROUTER-KEY-456');
    expect(payload).not.toContain('SECRET-SMUGGLED-KEY-789');

    // Sync database and pending outbox are completely untouched by daily backups.
    expect(await storage.sync!.load()).toEqual(syncBefore);
    expect(await storage.sync!.pending()).toBe(pendingBefore);
  });

  it('skips saving when the user only has empty/demo state', async () => {
    const store = createDailyBackupStore({
      dbName: 'daily-empty-test',
      now: () => new Date(2026, 11, 7, 10, 0, 0).getTime(),
    });
    const demoOnly = sampleBackup({
      data: null,
      events: [
        {
          id: 'demo-1',
          cardId: 'analysis-1/lecture-1/0-0',
          subjectId: 'analysis-1',
          lessonId: 'lecture-1',
          rating: 'good',
          at: '2026-12-01T10:00:00.000Z',
          durationMs: 1000,
          isNew: true,
          demo: true,
        },
      ],
      sources: [],
    });
    expect(await store.runIfDue(async () => demoOnly)).toEqual({
      status: 'skipped-empty',
      day: '2026-12-07',
    });
    expect(await store.list()).toEqual([]);
  });

  it('formats day keys, filenames, and sizes cleanly', () => {
    expect(localDayKey(new Date(2026, 0, 5, 8, 0))).toBe('2026-01-05');
    expect(dailyBackupFilename('2026-12-07')).toBe('Flipwise.backup.2026-12-07.json');
    expect(formatBackupSize(512)).toBe('512 B');
    expect(formatBackupSize(2048)).toBe('2 KB');
    expect(formatBackupSize(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});
