import { State, type Card } from 'ts-fsrs';
import { subjects as demoSubjects, type Subject } from '../demoSubjects';
import { stableCardId } from '../anki/types';
import { mastery } from '../mastery';
import type { Rating, ReviewEvent } from '../reviewLog';
import type { CardStatus } from "../cardStatus";
import { isStudyEligible, isLeech, schedule, studyDay } from '../scheduler';
import { formatSubjectDisplay } from '../ui';
import {
  aggregateByDay,
  formatDateKey,
  parseDateKey,
  shiftDateKey,
  streak,
  toStudyDateKey,
} from '../calendar/dailyStats';

export type RangeKey = '7d' | '30d' | '90d' | '1y';
export type SubjectFilter = 'all' | string;
export type ChartId =
  | 'heatmap'
  | 'reviews'
  | 'time'
  | 'retention'
  | 'forecast'
  | 'states'
  | 'distributions'
  | 'hourly'
  | 'subjects'
  | 'streaks'
  | 'leeches'
  | 'answer-time';

export interface CatalogItem extends CardStatus {
  cardId: string;
  subjectId: string;
  lessonId: string;
  front: string;
}

export interface InsightsFilter {
  range: RangeKey;
  subjectId: SubjectFilter;
  targetRetention: number;
  today?: Date;
  timeZone?: string;
}

export interface HeatmapCell {
  dateKey: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  weekIndex: number;
  dayOfWeek: number; // 0 = Mon .. 6 = Sun
}

export interface StackedBucket {
  key: string;
  label: string;
  again: number;
  hard: number;
  good: number;
  easy: number;
  total: number;
}

export interface TimeBucket {
  key: string;
  label: string;
  durationMs: number;
  minutes: number;
}

export interface RetentionPoint {
  key: string;
  label: string;
  passed: number;
  total: number;
  rate: number; // 0..100
}

export interface ForecastDay {
  dayOffset: number;
  dateKey: string;
  label: string;
  count: number;
  cumulative: number;
}

export interface CardStateSlice {
  id: 'new' | 'learning' | 'young' | 'mature' | 'leech';
  label: string;
  count: number;
  percent: number;
}

export interface HistogramBin {
  label: string;
  count: number;
  isMedian?: boolean;
}

export interface HourBucket {
  hour: number;
  label: string;
  reviews: number;
  correct: number;
  accuracy: number; // 0..100
  isBest: boolean;
}

export interface LessonAccuracyRow {
  lessonId: string;
  title: string;
  reviews: number;
  accuracy: number | null;
  masteryLabel: string;
  cardCount: number;
}

export interface SubjectAccuracyRow {
  subjectId: string;
  name: string;
  collectionLabel?: string;
  reviews: number;
  accuracy: number | null;
  lessons: LessonAccuracyRow[];
}

export interface HardCardItem {
  cardId: string;
  subjectId: string;
  subjectName: string;
  collectionLabel?: string;
  lessonId: string;
  lessonTitle: string;
  front: string;
  lapses: number;
  difficulty: number;
  isLeech: boolean;
}

export interface InsightsData {
  todayKey: string;
  rangeDays: number;
  totalReviewsInRange: number;
  heatmap: {
    cells: HeatmapCell[];
    weeks: number;
    monthLabels: Array<{ weekIndex: number; label: string }>;
    totalYearReviews: number;
    activeYearDays: number;
  };
  reviews: {
    buckets: StackedBucket[];
    total: number;
    avgPerDay: number;
    totalsByRating: Record<Rating, number>;
  };
  time: {
    buckets: TimeBucket[];
    totalMs: number;
    avgMsPerActiveDay: number;
  };
  retention: {
    points: RetentionPoint[];
    overallRate: number | null; // 0..100
    reviewTotal: number;
    reviewPassed: number;
    targetPercent: number;
  };
  forecast: {
    days: ForecastDay[];
    dueToday: number;
    dueNext7: number;
    dueNext30: number;
  };
  states: {
    slices: CardStateSlice[];
    total: number;
    matureCount: number;
    maturePercent: number;
    leechCount: number;
  };
  distributions: {
    interval: HistogramBin[];
    difficulty: HistogramBin[];
    stability: HistogramBin[];
    medianIntervalDays: number;
    avgDifficulty: number;
    medianStabilityDays: number;
  };
  hourly: {
    buckets: HourBucket[];
    bestHour: HourBucket | null;
  };
  subjects: SubjectAccuracyRow[];
  streaks: {
    current: number;
    longest: number;
    activeToday: boolean;
    daysInRange: number;
    rangeDays: number;
    recentDays: Array<{ dateKey: string; count: number; level: 0 | 1 | 2 | 3 | 4 }>;
  };
  leeches: {
    items: HardCardItem[];
    leechCount: number;
  };
  answerTime: {
    bins: HistogramBin[];
    medianSec: number | null;
    avgSec: number | null;
    sampleCount: number;
  };
}

export const RANGE_DAYS: Record<RangeKey, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '1y': 365,
};

const shortMonthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const SHORT_MONTHS = Array.from({ length: 12 }, (_, m) =>
  shortMonthFmt.format(new Date(2026, m, 1, 12, 0, 0)),
);
const localHourFmtCache = new Map<string, Intl.DateTimeFormat>();

function shortDayLabel(dateKey: string): string {
  const { monthIndex, day } = parseDateKey(dateKey);
  return `${day} ${SHORT_MONTHS[monthIndex]}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function heatmapBucketLevel(count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  const scale = Math.max(20, maxCount);
  const ratio = count / scale;
  if (ratio < 0.25) return 1;
  if (ratio < 0.5) return 2;
  if (ratio < 0.78) return 3;
  return 4;
}

function getLocalHour(iso: string, timeZone?: string): number {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 12;
  if (!timeZone) return date.getHours();
  let fmt = localHourFmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    localHourFmtCache.set(timeZone, fmt);
  }
  return Number(fmt.format(date)) % 24;
}

interface ReplayEntry {
  event: ReviewEvent;
  dateKey: string;
  stateBefore: State;
}

interface ReplaySnapshot {
  id: string;
  cardId: string;
  subjectId: string;
  lessonId: string;
  rating: Rating;
  at: string;
  durationMs: number;
  retention: number | undefined;
  fuzz: boolean | undefined;
}

interface ReplayHistoryCache {
  timeZone: string | undefined;
  snapshots: ReplaySnapshot[];
  states: Map<string, Card>;
  entries: ReplayEntry[];
}

const replayCacheSlots: ReplayHistoryCache[] = [];
const MAX_REPLAY_CACHE_SLOTS = 2;

function toSnapshot(e: ReviewEvent): ReplaySnapshot {
  return {
    id: e.id,
    cardId: e.cardId,
    subjectId: e.subjectId,
    lessonId: e.lessonId,
    rating: e.rating,
    at: e.at,
    durationMs: e.durationMs,
    retention: e.retention,
    fuzz: e.fuzz,
  };
}

function prefixMatches(events: readonly ReviewEvent[], snapshots: readonly ReplaySnapshot[]): boolean {
  const m = snapshots.length;
  if (events.length < m) return false;
  for (let i = 0; i < m; i++) {
    const e = events[i];
    const s = snapshots[i];
    if (
      e.id !== s.id ||
      e.cardId !== s.cardId ||
      e.rating !== s.rating ||
      e.at !== s.at ||
      e.retention !== s.retention ||
      e.fuzz !== s.fuzz ||
      e.subjectId !== s.subjectId ||
      e.lessonId !== s.lessonId ||
      e.durationMs !== s.durationMs
    ) {
      return false;
    }
  }
  return true;
}

function replayHistory(
  events: readonly ReviewEvent[],
  timeZone?: string,
): { states: Map<string, Card>; entries: ReplayEntry[] } {
  const n = events.length;
  let prevMs = -Infinity;
  let sorted = true;
  const timestamps = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ms = Date.parse(events[i].at);
    timestamps[i] = ms;
    if (!Number.isFinite(ms) || ms < prevMs) {
      sorted = false;
      break;
    }
    prevMs = ms;
  }

  if (sorted) {
    let bestSlotIdx = -1;
    let bestLen = -1;
    for (let s = 0; s < replayCacheSlots.length; s++) {
      const slot = replayCacheSlots[s];
      if (slot.timeZone === timeZone && slot.snapshots.length > bestLen && prefixMatches(events, slot.snapshots)) {
        bestSlotIdx = s;
        bestLen = slot.snapshots.length;
      }
    }

    if (bestSlotIdx >= 0) {
      const slot = replayCacheSlots[bestSlotIdx];
      if (bestLen === n) {
        return { states: slot.states, entries: slot.entries };
      }
      const states = new Map(slot.states);
      const entries = slot.entries.slice();
      const snapshots = slot.snapshots.slice();
      for (let i = bestLen; i < n; i++) {
        const event = events[i];
        const at = new Date(timestamps[i]);
        const prev = states.get(event.cardId);
        const stateBefore = prev ? prev.state : State.New;
        const next = schedule(prev, event.rating, at, event.retention ?? 0.9, event.fuzz ?? true);
        states.set(event.cardId, next);
        entries.push({
          event,
          dateKey: toStudyDateKey(at, timeZone),
          stateBefore,
        });
        snapshots.push(toSnapshot(event));
      }
      replayCacheSlots[bestSlotIdx] = { timeZone, snapshots, states, entries };
      return { states, entries };
    }

    const states = new Map<string, Card>();
    const entries: ReplayEntry[] = [];
    const snapshots: ReplaySnapshot[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const event = events[i];
      const at = new Date(timestamps[i]);
      const prev = states.get(event.cardId);
      const stateBefore = prev ? prev.state : State.New;
      const next = schedule(prev, event.rating, at, event.retention ?? 0.9, event.fuzz ?? true);
      states.set(event.cardId, next);
      entries.push({
        event,
        dateKey: toStudyDateKey(at, timeZone),
        stateBefore,
      });
      snapshots[i] = toSnapshot(event);
    }
    if (n > 0) {
      if (replayCacheSlots.length >= MAX_REPLAY_CACHE_SLOTS) replayCacheSlots.shift();
      replayCacheSlots.push({ timeZone, snapshots, states, entries });
    }
    return { states, entries };
  }

  const states = new Map<string, Card>();
  const entries: ReplayEntry[] = [];
  const ordered: Array<{ event: ReviewEvent; ms: number; idx: number }> = [];
  for (let i = 0; i < n; i++) {
    const ms = Date.parse(events[i].at);
    if (Number.isFinite(ms)) ordered.push({ event: events[i], ms, idx: i });
  }
  ordered.sort((a, b) => a.ms - b.ms || a.idx - b.idx);

  for (const { event, ms } of ordered) {
    const at = new Date(ms);
    const prev = states.get(event.cardId);
    const stateBefore = prev ? prev.state : State.New;
    const next = schedule(prev, event.rating, at, event.retention ?? 0.9, event.fuzz ?? true);
    states.set(event.cardId, next);
    entries.push({
      event,
      dateKey: toStudyDateKey(at, timeZone),
      stateBefore,
    });
  }

  return { states, entries };
}

function buildBuckets(todayKey: string, rangeDays: number): Array<{ keys: string[]; key: string; label: string }> {
  const bucketSize = rangeDays <= 30 ? 1 : rangeDays <= 90 ? 3 : 14;
  const startKey = shiftDateKey(todayKey, -(rangeDays - 1));
  const buckets: Array<{ keys: string[]; key: string; label: string }> = [];

  for (let offset = 0; offset < rangeDays; offset += bucketSize) {
    const size = Math.min(bucketSize, rangeDays - offset);
    const keys: string[] = [];
    for (let i = 0; i < size; i++) {
      keys.push(shiftDateKey(startKey, offset + i));
    }
    const first = keys[0];
    const last = keys[keys.length - 1];
    buckets.push({
      keys,
      key: first,
      label: size === 1 ? shortDayLabel(first) : `${shortDayLabel(first)}–${shortDayLabel(last)}`,
    });
  }
  return buckets;
}

export function buildDefaultCatalog(subjects: Subject[] = demoSubjects): CatalogItem[] {
  return subjects.flatMap((s) =>
    s.lectures.flatMap((l) =>
      l.cards.map((c) => ({
        cardId: stableCardId(s.id,l.id,c),
        subjectId: s.id,
        lessonId: l.id,
        front: c.front,
      })),
    ),
  );
}

interface InsightsCacheEntry {
  allEvents: readonly ReviewEvent[];
  catalog: readonly CatalogItem[];
  subjects: readonly Subject[];
  range: RangeKey;
  subjectId: SubjectFilter;
  targetRetention: number;
  todayKey: string;
  timeZone: string | undefined;
  result: InsightsData;
}
const insightsCache: InsightsCacheEntry[] = [];
const MAX_INSIGHTS_CACHE = 4;

/**
 * Pure aggregation engine powering all 12 Insights charts and detail views.
 */
export function computeInsights(
  allEvents: readonly ReviewEvent[],
  catalog: readonly CatalogItem[],
  filter: InsightsFilter,
  subjects: readonly Subject[] = demoSubjects,
): InsightsData {
  const today = filter.today ?? new Date();
  const todayKey = toStudyDateKey(today, filter.timeZone);
  for (let i = 0; i < insightsCache.length; i++) {
    const c = insightsCache[i];
    if (
      c.allEvents === allEvents &&
      c.catalog === catalog &&
      c.subjects === subjects &&
      c.range === filter.range &&
      c.subjectId === filter.subjectId &&
      c.targetRetention === filter.targetRetention &&
      c.todayKey === todayKey &&
      c.timeZone === filter.timeZone
    ) {
      return c.result;
    }
  }
  const rangeDays = RANGE_DAYS[filter.range];
  const rangeStartKey = shiftDateKey(todayKey, -(rangeDays - 1));

  // Subject-filtered datasets
  const subjectEvents =
    filter.subjectId === 'all'
      ? allEvents
      : allEvents.filter((e) => e.subjectId === filter.subjectId);
  const subjectCatalog =
    filter.subjectId === 'all'
      ? catalog
      : catalog.filter((c) => c.subjectId === filter.subjectId);

  // Single-pass chronological FSRS replay on subject-filtered history
  const { states, entries } = replayHistory(subjectEvents, filter.timeZone);

  // Range-filtered entries
  const rangeEntries = entries.filter(
    (entry) => entry.dateKey >= rangeStartKey && entry.dateKey <= todayKey,
  );
  const rangeEvents = rangeEntries.map((e) => e.event);

  const byDayAll = aggregateByDay(subjectEvents, filter.timeZone);

  // 1. Year heatmap (52 weeks ending on the Sunday of today's week, or ending today aligned to Mon..Sun)
  const { year: ty, monthIndex: tm, day: td } = parseDateKey(todayKey);
  const todayUtcMs = Date.UTC(ty, tm, td);
  const todayDow = (new Date(todayUtcMs).getUTCDay() + 6) % 7; // 0=Mon..6=Sun
  const totalHeatmapDays = 51 * 7 + (todayDow + 1);

  let maxHeat = 0;
  const rawHeat: Array<{ dateKey: string; count: number; weekIndex: number; dayOfWeek: number }> = [];
  let totalYearReviews = 0;
  let activeYearDays = 0;
  const monthLabels: Array<{ weekIndex: number; label: string }> = [];
  let lastMonthSeen = -1;

  const heatmapCursor = new Date(Date.UTC(ty, tm, td - (totalHeatmapDays - 1)));
  for (let i = 0; i < totalHeatmapDays; i++) {
    const monthIndex = heatmapCursor.getUTCMonth();
    const dateKey = formatDateKey(
      heatmapCursor.getUTCFullYear(),
      monthIndex,
      heatmapCursor.getUTCDate(),
    );
    const count = byDayAll.get(dateKey)?.cardsStudied ?? 0;
    const weekIndex = Math.floor(i / 7);
    const dayOfWeek = i % 7;
    if (count > maxHeat) maxHeat = count;
    if (count > 0) {
      totalYearReviews += count;
      activeYearDays++;
    }
    if (dayOfWeek === 0 && monthIndex !== lastMonthSeen) {
      monthLabels.push({ weekIndex, label: SHORT_MONTHS[monthIndex] });
      lastMonthSeen = monthIndex;
    }
    rawHeat.push({ dateKey, count, weekIndex, dayOfWeek });
    heatmapCursor.setUTCDate(heatmapCursor.getUTCDate() + 1);
  }

  const heatmapCells: HeatmapCell[] = rawHeat.map((c) => ({
    ...c,
    level: heatmapBucketLevel(c.count, maxHeat),
  }));

  // Index range entries by day for fast bucket construction
  const rangeByDay = new Map<string, ReplayEntry[]>();
  for (const entry of rangeEntries) {
    const list = rangeByDay.get(entry.dateKey);
    if (list) list.push(entry);
    else rangeByDay.set(entry.dateKey, [entry]);
  }

  const bucketDefs = buildBuckets(todayKey, rangeDays);

  // 2. Daily reviews stacked by rating & 3. Time studied & 4. True retention
  const reviewBuckets: StackedBucket[] = [];
  const timeBuckets: TimeBucket[] = [];
  const retentionPoints: RetentionPoint[] = [];

  const totalsByRating: Record<Rating, number> = { again: 0, hard: 0, good: 0, easy: 0 };
  let totalRangeDurationMs = 0;
  let activeRangeDays = 0;
  let totalReviewAnswers = 0;
  let totalReviewPassed = 0;

  for (const b of bucketDefs) {
    let again = 0;
    let hard = 0;
    let good = 0;
    let easy = 0;
    let durationMs = 0;
    let revTotal = 0;
    let revPassed = 0;

    for (const dk of b.keys) {
      const list = rangeByDay.get(dk);
      if (!list || list.length === 0) continue;
      activeRangeDays++;
      for (const item of list) {
        const r = item.event.rating;
        if (r === 'again') again++;
        else if (r === 'hard') hard++;
        else if (r === 'good') good++;
        else easy++;

        totalsByRating[r]++;
        const dur = Math.max(0, Number.isFinite(item.event.durationMs) ? item.event.durationMs : 0);
        durationMs += dur;
        totalRangeDurationMs += dur;

        if (item.stateBefore === State.Review) {
          revTotal++;
          totalReviewAnswers++;
          if (r !== 'again') {
            revPassed++;
            totalReviewPassed++;
          }
        }
      }
    }

    const total = again + hard + good + easy;
    reviewBuckets.push({ key: b.key, label: b.label, again, hard, good, easy, total });
    timeBuckets.push({
      key: b.key,
      label: b.label,
      durationMs,
      minutes: Math.round((durationMs / 60000) * 10) / 10,
    });
    if (revTotal > 0) {
      retentionPoints.push({
        key: b.key,
        label: b.label,
        passed: revPassed,
        total: revTotal,
        rate: Math.round((revPassed / revTotal) * 100),
      });
    }
  }

  const totalReviewsInRange = rangeEntries.length;

  // 5. Forecast of due cards for next 30 days
  const forecastCounts = new Array<number>(30).fill(0);
  for (const item of subjectCatalog) {
    if (!isStudyEligible(item, todayKey)) continue;
    const card = states.get(item.cardId);
    if (!card) continue;
    const dueKey = studyDay(card.due);
    if (dueKey <= todayKey) {
      forecastCounts[0]++;
    } else {
      // Compute offset from todayKey
      const b = parseDateKey(dueKey);
      const diffDays = Math.round(
        (Date.UTC(b.year, b.monthIndex, b.day) - todayUtcMs) / 86400000,
      );
      if (diffDays >= 0 && diffDays < 30) {
        forecastCounts[diffDays]++;
      }
    }
  }

  let runningDue = 0;
  const forecastDays: ForecastDay[] = forecastCounts.map((count, dayOffset) => {
    const dateKey = shiftDateKey(todayKey, dayOffset);
    runningDue += count;
    return {
      dayOffset,
      dateKey,
      label: dayOffset === 0 ? 'Today' : dayOffset === 1 ? 'Tomorrow' : shortDayLabel(dateKey),
      count,
      cumulative: runningDue,
    };
  });

  // 6. Card states donut (New / Learning / Young / Mature / Leech)
  let newCount = 0;
  let learningCount = 0;
  let youngCount = 0;
  let matureCount = 0;
  let leechCount = 0;

  const intervals: number[] = [];
  const difficulties: number[] = [];
  const stabilities: number[] = [];

  for (const item of subjectCatalog) {
    const card = states.get(item.cardId);
    if (!card || card.state === State.New) {
      newCount++;
      continue;
    }

    if (card.scheduled_days > 0 || card.state === State.Review) {
      intervals.push(Math.max(0, card.scheduled_days));
    }
    if (Number.isFinite(card.difficulty) && card.difficulty > 0) {
      difficulties.push(card.difficulty);
    }
    if (Number.isFinite(card.stability) && card.stability > 0) {
      stabilities.push(card.stability);
    }

    if (isLeech(card)) {
      leechCount++;
    } else if (card.state === State.Learning || card.state === State.Relearning) {
      learningCount++;
    } else if (card.scheduled_days < 21) {
      youngCount++;
    } else {
      matureCount++;
    }
  }

  const totalCatalog = subjectCatalog.length;
  const pct = (n: number) => (totalCatalog > 0 ? Math.round((n / totalCatalog) * 100) : 0);
  const stateSlices: CardStateSlice[] = [
    { id: 'mature', label: 'Mature', count: matureCount, percent: pct(matureCount) },
    { id: 'young', label: 'Young', count: youngCount, percent: pct(youngCount) },
    { id: 'learning', label: 'Learning', count: learningCount, percent: pct(learningCount) },
    { id: 'new', label: 'New', count: newCount, percent: pct(newCount) },
    ...(leechCount > 0
      ? [{ id: 'leech' as const, label: 'Leech', count: leechCount, percent: pct(leechCount) }]
      : []),
  ];

  // 7. Distributions: interval, difficulty, stability histograms
  const intervalRanges: Array<{ label: string; min: number; max: number }> = [
    { label: '<1d', min: 0, max: 1 },
    { label: '1–3d', min: 1, max: 4 },
    { label: '4–7d', min: 4, max: 8 },
    { label: '8–21d', min: 8, max: 21 },
    { label: '21–60d', min: 21, max: 60 },
    { label: '60d+', min: 60, max: Infinity },
  ];
  const medianInt = median(intervals);
  const intervalBins: HistogramBin[] = intervalRanges.map((r) => ({
    label: r.label,
    count: intervals.filter((v) => v >= r.min && v < r.max).length,
    isMedian: intervals.length > 0 && medianInt >= r.min && medianInt < r.max,
  }));

  const avgDifficulty =
    difficulties.length > 0
      ? Math.round((difficulties.reduce((s, v) => s + v, 0) / difficulties.length) * 10) / 10
      : 0;
  const difficultyBins: HistogramBin[] = Array.from({ length: 10 }, (_, idx) => {
    const low = idx + 1;
    const high = idx === 9 ? 11 : idx + 2;
    return {
      label: String(low),
      count: difficulties.filter((v) => v >= low && v < high).length,
      isMedian: difficulties.length > 0 && Math.round(avgDifficulty) === low,
    };
  });

  const stabilityRanges: Array<{ label: string; min: number; max: number }> = [
    { label: '<2d', min: 0, max: 2 },
    { label: '2–7d', min: 2, max: 7 },
    { label: '7–21d', min: 7, max: 21 },
    { label: '21–60d', min: 21, max: 60 },
    { label: '60d+', min: 60, max: Infinity },
  ];
  const medianStab = median(stabilities);
  const stabilityBins: HistogramBin[] = stabilityRanges.map((r) => ({
    label: r.label,
    count: stabilities.filter((v) => v >= r.min && v < r.max).length,
    isMedian: stabilities.length > 0 && medianStab >= r.min && medianStab < r.max,
  }));

  // 8. Hourly breakdown
  const hourAccum = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    reviews: 0,
    correct: 0,
  }));
  for (const event of rangeEvents) {
    const h = getLocalHour(event.at, filter.timeZone);
    hourAccum[h].reviews++;
    if (event.rating === 'good' || event.rating === 'easy') {
      hourAccum[h].correct++;
    }
  }

  const eligibleHours = hourAccum.filter((h) => h.reviews >= 5);
  const candidatePool = eligibleHours.length > 0 ? eligibleHours : hourAccum.filter((h) => h.reviews > 0);
  let bestHourNum: number | null = null;
  let bestScore = -1;
  for (const h of candidatePool) {
    const acc = h.correct / h.reviews;
    if (acc > bestScore || (acc === bestScore && bestHourNum !== null && h.reviews > hourAccum[bestHourNum].reviews)) {
      bestScore = acc;
      bestHourNum = h.hour;
    }
  }

  const hourlyBuckets: HourBucket[] = hourAccum.map((h) => ({
    hour: h.hour,
    label: h.label,
    reviews: h.reviews,
    correct: h.correct,
    accuracy: h.reviews > 0 ? Math.round((h.correct / h.reviews) * 100) : 0,
    isBest: h.hour === bestHourNum,
  }));

  // 9. Per-subject and per-lesson accuracy table + mastery (pre-indexed in O(events))
  const visibleSubjects =
    filter.subjectId === 'all'
      ? subjects
      : subjects.filter((s) => s.id === filter.subjectId);

  const rangeBySubject = new Map<string, { total: number; correct: number }>();
  const rangeByLesson = new Map<string, { total: number; correct: number }>();
  for (const e of rangeEvents) {
    const ok = e.rating === 'good' || e.rating === 'easy' ? 1 : 0;
    const sb = rangeBySubject.get(e.subjectId);
    if (sb) { sb.total++; sb.correct += ok; } else rangeBySubject.set(e.subjectId, { total: 1, correct: ok });
    const lk = `${e.subjectId}/${e.lessonId}`;
    const lb = rangeByLesson.get(lk);
    if (lb) { lb.total++; lb.correct += ok; } else rangeByLesson.set(lk, { total: 1, correct: ok });
  }
  const allByLesson = new Map<string, ReviewEvent[]>();
  for (const e of subjectEvents) {
    const lk = `${e.subjectId}/${e.lessonId}`;
    let list = allByLesson.get(lk);
    if (!list) { list = []; allByLesson.set(lk, list); }
    list.push(e);
  }

  const subjectRows: SubjectAccuracyRow[] = visibleSubjects.map((s) => {
    const sStat = rangeBySubject.get(s.id);
    const sCount = sStat?.total ?? 0;
    const sCorrect = sStat?.correct ?? 0;
    const lessons: LessonAccuracyRow[] = s.lectures.map((l) => {
      const lk = `${s.id}/${l.id}`;
      const lStat = rangeByLesson.get(lk);
      const lCount = lStat?.total ?? 0;
      const lCorrect = lStat?.correct ?? 0;
      const m = mastery(
        allByLesson.get(lk) ?? [],
        s.id,
        l.id,
        l.cards.map((c) => stableCardId(s.id, l.id, c)),
      );
      return {
        lessonId: l.id,
        title: l.title,
        reviews: lCount,
        accuracy: lCount > 0 ? Math.round((lCorrect / lCount) * 100) : null,
        masteryLabel: m.label,
        cardCount: l.cards.length,
      };
    });
    return {
      subjectId: s.id,
      name: s.name,
      collectionLabel: s.collectionLabel,
      reviews: sCount,
      accuracy: sCount > 0 ? Math.round((sCorrect / sCount) * 100) : null,
      lessons,
    };
  });

  // 10. Streaks
  const streakStats = streak(byDayAll, todayKey);
  const recentDays = Array.from({ length: 14 }, (_, idx) => {
    const dateKey = shiftDateKey(todayKey, -(13 - idx));
    const count = byDayAll.get(dateKey)?.cardsStudied ?? 0;
    return { dateKey, count, level: heatmapBucketLevel(count, maxHeat) };
  });

  // 11. Leeches & hardest cards (top 10)
  const lessonTitleMap = new Map(
    subjects.flatMap((s) => s.lectures.map((l) => [`${s.id}/${l.id}`, l.title] as const)),
  );

  const hardCandidates: HardCardItem[] = [];
  for (const item of subjectCatalog) {
    const card = states.get(item.cardId);
    if (!card || card.reps === 0) continue;
    const display = formatSubjectDisplay(item.subjectId, subjects);
    hardCandidates.push({
      cardId: item.cardId,
      subjectId: item.subjectId,
      subjectName: display.name,
      collectionLabel: display.subtitle,
      lessonId: item.lessonId,
      lessonTitle: lessonTitleMap.get(`${item.subjectId}/${item.lessonId}`) ?? item.lessonId,
      front: item.front,
      lapses: card.lapses,
      difficulty: Math.round(card.difficulty * 10) / 10,
      isLeech: isLeech(card),
    });
  }

  hardCandidates.sort(
    (a, b) =>
      Number(b.isLeech) - Number(a.isLeech) ||
      b.lapses - a.lapses ||
      b.difficulty - a.difficulty ||
      a.cardId.localeCompare(b.cardId),
  );

  // 12. Answer time distribution
  const durationsSec = rangeEvents
    .map((e) => e.durationMs / 1000)
    .filter((sec) => Number.isFinite(sec) && sec > 0 && sec < 600);

  const answerRanges: Array<{ label: string; min: number; max: number }> = [
    { label: '<5s', min: 0, max: 5 },
    { label: '5–10s', min: 5, max: 10 },
    { label: '10–15s', min: 10, max: 15 },
    { label: '15–20s', min: 15, max: 20 },
    { label: '20–30s', min: 20, max: 30 },
    { label: '30s+', min: 30, max: Infinity },
  ];
  const medianSec = durationsSec.length > 0 ? Math.round(median(durationsSec) * 10) / 10 : null;
  const avgSec =
    durationsSec.length > 0
      ? Math.round((durationsSec.reduce((s, v) => s + v, 0) / durationsSec.length) * 10) / 10
      : null;
  const answerBins: HistogramBin[] = answerRanges.map((r) => ({
    label: r.label,
    count: durationsSec.filter((v) => v >= r.min && v < r.max).length,
    isMedian: medianSec !== null && medianSec >= r.min && medianSec < r.max,
  }));

  const result: InsightsData = {
    todayKey,
    rangeDays,
    totalReviewsInRange,
    heatmap: {
      cells: heatmapCells,
      weeks: Math.ceil(totalHeatmapDays / 7),
      monthLabels,
      totalYearReviews,
      activeYearDays,
    },
    reviews: {
      buckets: reviewBuckets,
      total: totalReviewsInRange,
      avgPerDay: Math.round((totalReviewsInRange / rangeDays) * 10) / 10,
      totalsByRating,
    },
    time: {
      buckets: timeBuckets,
      totalMs: totalRangeDurationMs,
      avgMsPerActiveDay: activeRangeDays > 0 ? Math.round(totalRangeDurationMs / activeRangeDays) : 0,
    },
    retention: {
      points: retentionPoints,
      overallRate:
        totalReviewAnswers > 0 ? Math.round((totalReviewPassed / totalReviewAnswers) * 100) : null,
      reviewTotal: totalReviewAnswers,
      reviewPassed: totalReviewPassed,
      targetPercent: Math.round(filter.targetRetention * 100),
    },
    forecast: {
      days: forecastDays,
      dueToday: forecastDays[0]?.count ?? 0,
      dueNext7: forecastDays.slice(0, 7).reduce((s, d) => s + d.count, 0),
      dueNext30: runningDue,
    },
    states: {
      slices: stateSlices,
      total: totalCatalog,
      matureCount,
      maturePercent: pct(matureCount),
      leechCount,
    },
    distributions: {
      interval: intervalBins,
      difficulty: difficultyBins,
      stability: stabilityBins,
      medianIntervalDays: Math.round(medianInt * 10) / 10,
      avgDifficulty,
      medianStabilityDays: Math.round(medianStab * 10) / 10,
    },
    hourly: {
      buckets: hourlyBuckets,
      bestHour: bestHourNum !== null ? hourlyBuckets[bestHourNum] : null,
    },
    subjects: subjectRows,
    streaks: {
      current: streakStats.current,
      longest: streakStats.longest,
      activeToday: streakStats.activeToday,
      daysInRange: activeRangeDays,
      rangeDays,
      recentDays,
    },
    leeches: {
      items: hardCandidates.slice(0, 10),
      leechCount,
    },
    answerTime: {
      bins: answerBins,
      medianSec,
      avgSec,
      sampleCount: durationsSec.length,
    },
  };
  if (insightsCache.length >= MAX_INSIGHTS_CACHE) insightsCache.shift();
  insightsCache.push({
    allEvents,
    catalog,
    subjects,
    range: filter.range,
    subjectId: filter.subjectId,
    targetRetention: filter.targetRetention,
    todayKey,
    timeZone: filter.timeZone,
    result,
  });
  return result;
}

export interface WeakLesson {
  subjectId: string;
  subjectName: string;
  lessonId: string;
  title: string;
  reviews: number;
  accuracy: number; // 0..100
}

export interface WeakSpots {
  lessons: WeakLesson[];
  leeches: HardCardItem[];
}

/**
 * Progress › Weak spots: the lessons answered worst lately and the worst leeches. One pass over the
 * recent log plus one over the cards, using already-replayed FSRS states (no replay here).
 */
export function weakSpots(
  events: readonly ReviewEvent[],
  subjects: readonly Subject[],
  states: ReadonlyMap<string, Card>,
  today: Date = new Date(),
  { days = 30, minReviews = 5, maxAccuracy = 85, lessonCount = 5, leechCount = 3 } = {},
): WeakSpots {
  const since = today.getTime() - days * 86_400_000;
  const byLesson = new Map<string, { total: number; correct: number }>();
  for (const e of events) {
    if (Date.parse(e.at) < since) continue;
    const key = `${e.subjectId}/${e.lessonId}`;
    const ok = e.rating === 'good' || e.rating === 'easy' ? 1 : 0;
    const b = byLesson.get(key);
    if (b) { b.total++; b.correct += ok; } else byLesson.set(key, { total: 1, correct: ok });
  }

  const lessons: WeakLesson[] = [];
  const leeches: HardCardItem[] = [];
  for (const s of subjects) {
    for (const l of s.lectures) {
      const stat = byLesson.get(`${s.id}/${l.id}`);
      if (stat && stat.total >= minReviews) {
        const accuracy = Math.round((stat.correct / stat.total) * 100);
        if (accuracy < maxAccuracy) {
          lessons.push({ subjectId: s.id, subjectName: s.name, lessonId: l.id, title: l.title, reviews: stat.total, accuracy });
        }
      }
      for (const c of l.cards) {
        const cardId = stableCardId(s.id, l.id, c);
        const card = states.get(cardId);
        if (!card || !isLeech(card)) continue;
        leeches.push({
          cardId,
          subjectId: s.id,
          subjectName: s.name,
          collectionLabel: s.collectionLabel,
          lessonId: l.id,
          lessonTitle: l.title,
          front: c.front,
          lapses: card.lapses,
          difficulty: Math.round(card.difficulty * 10) / 10,
          isLeech: true,
        });
      }
    }
  }
  lessons.sort((a, b) => a.accuracy - b.accuracy || b.reviews - a.reviews || a.title.localeCompare(b.title));
  leeches.sort((a, b) => b.lapses - a.lapses || b.difficulty - a.difficulty || a.cardId.localeCompare(b.cardId));
  return { lessons: lessons.slice(0, lessonCount), leeches: leeches.slice(0, leechCount) };
}
