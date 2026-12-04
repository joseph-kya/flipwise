/**
 * Property tests for the pure merge: the merged state is a join, so applying the same set of
 * cloud docs in any order, in any grouping, any number of times gives the same result
 * (commutative, associative, idempotent). Seeded, so a failure names its seed.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AppearanceSettings } from '../settings';
import { isSyncableReview } from './demo';
import {
  decompose,
  emptyMeta,
  encodeReview,
  hashValue,
  mergePulled,
  mergeSettings,
  recordKey,
  SETTINGS_KEY,
  type CloudDoc,
  type SyncState,
} from './merge';
import { prng } from './prng';
import { card, review } from './testkit';

const DEVS = ['dev-a', 'dev-b', 'dev-c'];
const ACCENTS = ['blue', 'pink', 'teal', 'orange'] as const;
const THEMES = ['auto', 'light', 'dark'] as const;

function randomDocs(seed: number): CloudDoc[] {
  const r = prng(seed);
  const docs: CloudDoc[] = [];
  for (let i = 0; i < 14; i++) {
    const n = 1 + r.int(4);
    const u = 1 + r.int(40), dev = r.pick(DEVS);
    const id = `anki:g${n}:0`;
    const del = r.chance(0.25);
    const d = del ? null : { ...card(n, `v${u}-${dev}`), subjectId: 'anki-course', lessonId: 'L1', pos: n };
    docs.push({ id: recordKey('card', id), srv: i, data: { c: 'card', id, u, dev, h: d ? hashValue(d) : '', ...(del ? { del: true, d: null } : { d }) } });
  }
  for (let i = 0; i < 5; i++) {
    const d: Partial<AppearanceSettings> = { ...DEFAULT_SETTINGS, accent: r.pick(ACCENTS), theme: r.pick(THEMES), retention: 0.8 + r.int(10) / 100 };
    const u = 1 + r.int(40), dev = r.pick(DEVS);
    // Some docs come from old clients: no per-field versions at all.
    const f = r.chance(0.3) ? undefined : Object.fromEntries(Object.keys(d).map((k) => [k, { u: r.chance(0.5) ? u : 1 + r.int(u), dev: r.pick(DEVS) }]));
    docs.push({ id: SETTINGS_KEY, srv: 100 + i, data: { c: 'settings', id: 'appearance', u, dev, h: 'x', d, ...(f ? { f } : {}) } });
  }
  for (let i = 0; i < 6; i++) {
    const e: Record<string, string> = {}, dl: Record<string, true> = {};
    for (let k = 0; k < 3; k++) {
      // Review ids are immutable: one id always carries the same content.
      const k8 = r.int(8), id = `r${k8}`;
      e[id] = encodeReview(review(id, 1 + (k8 % 4), `2026-11-0${1 + (k8 % 5)}T09:00:00.000Z`));
      if (r.chance(0.2)) dl[id] = true;
    }
    docs.push({ id: '2026-11-01', srv: 200 + i, data: { e, d: dl } });
  }
  return docs;
}

const fresh = (): SyncState => ({ data: null, events: [], settings: { ...DEFAULT_SETTINGS }, meta: emptyMeta('dev-local', true) });

function apply(groups: CloudDoc[][]): SyncState {
  let s = fresh();
  for (const g of groups) {
    s = mergePulled(s, { records: g.filter((d) => d.data.c), reviews: g.filter((d) => !d.data.c) }, { full: false, isSyncable: isSyncableReview }).state;
  }
  return s;
}

/** What must agree: live records, the log, settings values and per-field versions. */
function fingerprint(s: SyncState) {
  // Content per record. Order inside a lecture (`pos`) is re-derived from array position and can
  // differ with arrival order: a known, display-only limitation (docs/sync-audit.md, L3).
  const recs = [...decompose(s.data)].map(([k, v]) => [k, hashValue({ ...v.d, pos: 0 })]).sort();
  const versions = Object.entries(s.meta.records)
    .filter(([k]) => k !== SETTINGS_KEY)
    .map(([k, m]) => [k, m.u, m.dev, m.del ?? false])
    .sort();
  const f = s.meta.records[SETTINGS_KEY]?.f;
  return {
    recs,
    versions,
    events: s.events.map((e) => `${e.id}:${e.isNew}`),
    tombs: Object.keys(s.meta.tombs).sort(),
    settings: s.settings,
    fields: f && Object.fromEntries(Object.entries(f).sort().map(([k, v]) => [k, [v.u, v.dev]])),
  };
}

describe('merge is a join (seeded property tests)', () => {
  for (let seed = 1; seed <= 60; seed++) {
    it(`seed ${seed}: any order, grouping and repetition converge`, () => {
      const docs = randomDocs(seed);
      const r = prng(seed * 7919);
      const once = fingerprint(apply([docs]));
      for (let trial = 0; trial < 4; trial++) {
        // Shuffle, re-deliver some docs (retries, overlap window), split into random pulls.
        const shuffled = r.shuffle([...docs, ...docs.filter(() => r.chance(0.3))]);
        const groups: CloudDoc[][] = [];
        for (let i = 0; i < shuffled.length;) { const n = 1 + r.int(5); groups.push(shuffled.slice(i, i + n)); i += n; }
        expect(fingerprint(apply(groups))).toEqual(once);
      }
      // Idempotent: merging everything again changes nothing.
      expect(fingerprint(apply([docs, docs]))).toEqual(once);
    });
  }
});

describe('settings merge per field', () => {
  const base = { ...DEFAULT_SETTINGS };
  const stamps = (u: number, dev: string) => Object.fromEntries(Object.keys(base).map((k) => [k, { u, dev, h: hashValue((base as Record<string, unknown>)[k]) }]));

  it('commutes: two devices that changed different fields both keep their change', () => {
    const a = { u: 50, dev: 'a', d: { ...base, accent: 'pink' }, f: { ...stamps(10, 'x'), accent: { u: 50, dev: 'a', h: '' } } };
    const b = { u: 40, dev: 'b', d: { ...base, retention: 0.8 }, f: { ...stamps(10, 'x'), retention: { u: 40, dev: 'b', h: '' } } };
    const ab = mergeSettings({ settings: mergeSettings({ settings: null, m: undefined }, a, 'z').settings, m: mergeSettings({ settings: null, m: undefined }, a, 'z').m }, b, 'z');
    const ba0 = mergeSettings({ settings: null, m: undefined }, b, 'z');
    const ba = mergeSettings({ settings: ba0.settings, m: ba0.m }, a, 'z');
    expect(ab.settings).toEqual(ba.settings);
    expect(ab.settings).toMatchObject({ accent: 'pink', retention: 0.8 });
  });

  it('reads an old client doc (no field versions) and never resets a field the doc lacks', () => {
    const local = { ...base, gradientReduced: true, accent: 'teal' as const };
    const m = { u: 30, dev: 'me', h: hashValue(local), f: { ...stamps(5, 'me'), gradientReduced: { u: 30, dev: 'me', h: hashValue(true) } } };
    const { gradientReduced: _missing, ...oldDoc } = { ...base, accent: 'orange' as const };
    const out = mergeSettings({ settings: local, m }, { u: 20, dev: 'old', d: oldDoc, f: null }, 'me');
    expect(out.settings.accent).toBe('orange'); // old doc's version (20) beats the field's 5
    expect(out.settings.gradientReduced).toBe(true); // absent from the old doc: kept
    expect(out.m.dirty).toBe(true); // the cloud lacks our field: publish the merge
  });
});
