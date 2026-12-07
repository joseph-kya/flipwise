/**
 * Regression tests for docs/sync-audit.md, plus a seeded fuzz of three devices (one starts
 * never-signed-in, one has a skewed clock) doing random edits, deletes, ratings, undos, settings
 * changes, stale-tab writes and flaky syncs. After the network settles, all devices must agree,
 * and nothing that nobody deleted may be missing.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { ImportedCard, ImportedData } from '../anki/types';
import { DEFAULT_EASY_DAYS, DEFAULT_SETTINGS, type AppearanceSettings } from '../settings';
import { replay } from '../scheduler';
import { MemoryCloud } from './memoryCloud';
import { BASELINE_U, decompose, emptyMeta, hashValue, planPush, SETTINGS_KEY, stampSettings } from './merge';
import { requestPersistentStorage } from './persist';
import { prng } from './prng';
import { card, cardIds, deck, frontOf, makeDevice, review } from './testkit';

const A = 'uid-alice';
const ids = (events: { id: string }[]) => events.map((e) => e.id).sort();

async function settle(...engines: { sync(): Promise<unknown> }[]) {
  for (let i = 0; i < 4; i++) for (const e of engines) await e.sync();
}

const cardsOf = (data: ImportedData | null) =>
  (data?.subjects ?? []).flatMap((s) => s.lectures.flatMap((l) => l.cards as ImportedCard[]));
const withSubjectStudy = (data: ImportedData, n: number): ImportedData => ({
  ...data,
  subjects: data.subjects.map((s) => ({ ...s, study: { newPerDay: n } }) as typeof s),
});

describe('audit regressions', () => {
  it('H1: a stale tab writing study options never deletes cards that synced in meanwhile', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('h1-mac'), phone = await makeDevice('h1-phone');
    const m = await mac.signIn(A, cloud.as(A)), p = await phone.signIn(A, cloud.as(A));
    await mac.storage.importDecks(deck([card(1)]), []);
    await settle(m.engine, p.engine);
    const staleTab = await phone.openTab();
    const stale = await staleTab.readDecks(); // this tab's in-memory copy: card 1 only
    // Another device adds a card; the phone's other tab syncs it in.
    await mac.storage.importDecks(deck([card(1), card(2)]), [], (await mac.storage.readDecks()));
    await settle(m.engine, p.engine);
    // The stale tab now saves a study option derived from its old copy.
    await staleTab.importDecks(withSubjectStudy(stale!, 7), [], stale);
    await settle(m.engine, p.engine);
    for (const dev of [mac, phone]) {
      const s = await dev.state();
      expect(cardIds(s.data)).toEqual(['anki:g1:0', 'anki:g2:0']);
      expect((s.data!.subjects[0] as { study?: { newPerDay: number } }).study?.newPerDay).toBe(7);
    }
  });

  it('H1: other tabs are told when this tab or its sync changes stored data', async () => {
    const dev = await makeDevice('h1-bc');
    const other = await dev.openTab();
    const told = new Promise<void>((resolve) => other.subscribeExternal(resolve));
    await dev.storage.append(review('r1', 1, '2026-11-20T09:00:00.000Z'));
    await expect(Promise.race([told.then(() => 'told'), new Promise((r) => setTimeout(() => r('silent'), 1000))])).resolves.toBe('told');
  });

  it('H2: a fresh device adding the starter set never undoes edits or deletions on the account', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('h2-mac', 10_000);
    const m = await mac.signIn(A, cloud.as(A));
    await mac.storage.importDecks(deck([card(1), card(2), card(3)]), []);
    await m.engine.sync();
    mac.clock.now = 20_000;
    await mac.storage.importDecks(deck([card(1, 'my fix'), card(2)]), []); // edit 1, delete 3
    await m.engine.sync();
    // Weeks later a new phone (clock far ahead) adds the same pristine set before signing in.
    const phone = await makeDevice('h2-phone', 9_000_000);
    await phone.storage.importDecks(deck([card(1), card(2), card(3), card(4)]), []);
    const p = await phone.signIn(A, cloud.as(A));
    await settle(p.engine, m.engine);
    for (const dev of [mac, phone]) {
      const s = await dev.state();
      expect(frontOf(s.data, 1)).toBe('my fix');
      expect(cardIds(s.data)).toEqual(['anki:g1:0', 'anki:g2:0', 'anki:g4:0']); // 3 stays deleted, 4 is new
    }
  });

  it('H2: a joining device\'s pre-account copy yields to the account even when both are legacy', async () => {
    // Device ids are random, so repeat: without the rule this passes only by a coin flip each time.
    for (let i = 0; i < 8; i++) {
      const cloud = new MemoryCloud();
      const mac = await makeDevice(`h2b-mac-${i}`), phone = await makeDevice(`h2b-phone-${i}`);
      await mac.storage.importDecks(deck([card(1, 'account copy')]), []);
      await phone.storage.importDecks(deck([card(1, 'phone copy')]), []);
      const m = await mac.signIn(A, cloud.as(A));
      await m.engine.sync();
      const p = await phone.signIn(A, cloud.as(A));
      await settle(p.engine, m.engine);
      expect(frontOf((await phone.state()).data, 1)).toBe('account copy');
      expect(frontOf((await mac.state()).data, 1)).toBe('account copy');
    }
  });

  it('M1: settings merge per field: a fresh device\'s accent does not reset retention set elsewhere', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('m1-mac', 10_000);
    const m = await mac.signIn(A, cloud.as(A));
    mac.clock.now = 20_000;
    await mac.setSettings({ retention: 0.85, newPerDay: 12 });
    await m.engine.sync();
    const phone = await makeDevice('m1-phone', 30_000);
    await phone.setSettings({ accent: 'pink' }); // onboarding choice, before sign-in
    const p = await phone.signIn(A, cloud.as(A));
    await settle(p.engine, m.engine);
    for (const dev of [mac, phone]) expect(dev.settings).toMatchObject({ retention: 0.85, newPerDay: 12, accent: 'pink' });
    // Concurrent edits of different fields on two bound devices both survive.
    mac.clock.now = 40_000; phone.clock.now = 41_000;
    await mac.setSettings({ theme: 'dark' });
    await phone.setSettings({ textSize: 'lg' });
    await settle(m.engine, p.engine);
    for (const dev of [mac, phone]) expect(dev.settings).toMatchObject({ theme: 'dark', textSize: 'lg', accent: 'pink' });
  });

  it('M1: reads settings docs written by old clients (no field versions) and old clients can read ours', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('m1-old', 10_000);
    const m = await mac.signIn(A, cloud.as(A));
    await m.engine.sync();
    // An old client blindly writes a whole settings doc, as before this change.
    const d = { ...DEFAULT_SETTINGS, accent: 'teal', retention: 0.8 };
    await cloud.as(A).commit(A, [{ collection: 'records', id: SETTINGS_KEY, merge: false, data: { c: 'settings', id: 'appearance', u: 50_000, dev: 'old', h: hashValue(d), d } }]);
    await m.engine.sync();
    expect(mac.settings).toMatchObject({ accent: 'teal', retention: 0.8 });
    mac.clock.now = 60_000;
    await mac.setSettings({ theme: 'black' });
    await m.engine.sync();
    const doc = cloud.list(A, 'records').find((x) => x.id === SETTINGS_KEY)!;
    // The old-client contract still holds: a whole settings object under d, a newer u.
    expect(doc.data.u as number).toBeGreaterThan(50_000);
    expect(doc.data.d).toMatchObject({ accent: 'teal', retention: 0.8, theme: 'black' });
  });

  it('S1: only whitelisted settings fields are ever uploaded (no secrets ride along)', async () => {
    const dev = await makeDevice('s1');
    await dev.signIn(A, new MemoryCloud().as(A));
    await dev.setSettings({ accent: 'pink' });
    const s = await dev.local.load();
    const leaky = { ...s, settings: { ...s.settings!, apiKey: 'sk-secret', geminiKey: 'AIza-secret' } as AppearanceSettings };
    const item = planPush(leaky, () => true).items.find((i) => i.kind === 'record' && i.key === SETTINGS_KEY)!;
    expect(JSON.stringify(item.write.data)).not.toMatch(/secret|apiKey|geminiKey/);
  });

  it('M2: seeding demo history is a union: it never removes a review another tab stored', async () => {
    const dev = await makeDevice('m2');
    const other = await dev.openTab();
    await other.append(review('real-1', 1, '2026-11-20T09:00:00.000Z'));
    await dev.storage.appendMany([review('demo-1', 2, '2026-11-19T09:00:00.000Z', 'good', { demo: true })]);
    const s = await dev.state();
    expect(ids(s.events)).toEqual(['demo-1', 'real-1']);
    expect(Object.keys(s.meta.tombs)).toEqual([]);
  });

  it('M3: asks for persistent storage once a week at most, and not when already persistent', async () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    let asked = 0;
    const manager = { persisted: async () => false, persist: async () => { asked++; return true; } };
    await requestPersistentStorage(manager, 1_000, store);
    await requestPersistentStorage(manager, 2_000, store);
    expect(asked).toBe(1);
    await requestPersistentStorage(manager, 1_000 + 8 * 24 * 3_600_000, store);
    expect(asked).toBe(2);
    await requestPersistentStorage({ persisted: async () => true, persist: async () => { asked++; return true; } }, 9e12, store);
    expect(asked).toBe(2);
  });

  it('Load balance & Easy days merge per field, survive older clients, never overwrite on upgrade, and sync scheduledDays', async () => {
    const cloud = new MemoryCloud();
    const mac = await makeDevice('lb-mac', 10_000), phone = await makeDevice('lb-phone', 10_000);
    const m = await mac.signIn(A, cloud.as(A)), p = await phone.signIn(A, cloud.as(A));
    await settle(m.engine, p.engine);

    // Concurrent edits: Mac enables loadBalance, Phone sets Sunday Minimum & Saturday Reduced.
    mac.clock.now = 20_000;
    phone.clock.now = 21_000;
    await mac.setSettings({ loadBalance: true });
    await phone.setSettings({ easyDays: { ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' } });
    await settle(m.engine, p.engine);

    const expectedEasyDays = { ...DEFAULT_EASY_DAYS, sat: 'reduced', sun: 'minimum' };
    for (const dev of [mac, phone]) {
      expect(dev.settings.loadBalance).toBe(true);
      expect(dev.settings.easyDays).toEqual(expectedEasyDays);
    }

    // An older client (lacking loadBalance & easyDays) writes a newer settings doc: new fields must NOT be dropped!
    const { loadBalance: _lb, easyDays: _ed, ...oldShape } = DEFAULT_SETTINGS;
    const oldDoc = { ...oldShape, accent: 'orange' };
    await cloud.as(A).commit(A, [{
      collection: 'records',
      id: SETTINGS_KEY,
      merge: false,
      data: { c: 'settings', id: 'appearance', u: 50_000, dev: 'old-client', h: hashValue(oldDoc), d: oldDoc },
    }]);
    await settle(m.engine, p.engine);
    for (const dev of [mac, phone]) {
      expect(dev.settings.accent).toBe('orange');
      expect(dev.settings.loadBalance).toBe(true);
      expect(dev.settings.easyDays).toEqual(expectedEasyDays);
    }
    // Cloud doc was repaired with loadBalance + easyDays intact.
    const repaired = cloud.list(A, 'records').find((x) => x.id === SETTINGS_KEY)!;
    expect(repaired.data.d).toMatchObject({ loadBalance: true, easyDays: expectedEasyDays, accent: 'orange' });

    // Upgrade migration: a pre-feature meta (with `f` lacking loadBalance & easyDays) baselines untouched
    // defaults at BASELINE_U instead of marking dirty or overwriting cloud edits.
    const oldMeta = emptyMeta('upgraded-dev', true);
    const oldF = Object.fromEntries(
      Object.entries(oldShape).map(([k, v]) => [k, { u: 10_000, dev: 'upgraded-dev', h: hashValue(v) }]),
    );
    oldMeta.records[SETTINGS_KEY] = { u: 10_000, dev: 'upgraded-dev', h: hashValue(oldShape), f: oldF };
    const migrated = stampSettings(oldMeta, { ...DEFAULT_SETTINGS }, 99_000);
    expect(migrated.records[SETTINGS_KEY].dirty).toBeUndefined();
    expect(migrated.records[SETTINGS_KEY].u).toBe(10_000);
    expect(migrated.records[SETTINGS_KEY].f?.loadBalance.u).toBe(BASELINE_U);
    expect(migrated.records[SETTINGS_KEY].f?.easyDays.u).toBe(BASELINE_U);

    // Balanced review with scheduledDays syncs losslessly and replays identically on both devices.
    await mac.storage.append(review('bal-1', 1, '2026-11-20T12:00:00.000Z', 'easy', { scheduledDays: 11 }));
    await settle(m.engine, p.engine);
    const macState = await mac.state(), phoneState = await phone.state();
    expect(phoneState.events.find((e) => e.id === 'bal-1')?.scheduledDays).toBe(11);
    expect(replay(macState.events).get('anki:g1:0')?.scheduled_days).toBe(11);
    expect(replay(phoneState.events).get('anki:g1:0')).toEqual(replay(macState.events).get('anki:g1:0'));
  });
});

describe('three-device fuzz (seeded)', () => {
  for (let seed = 1; seed <= 25; seed++) {
    it(`seed ${seed}: devices converge and nothing undeleted is lost`, async () => {
      const r = prng(seed);
      const cloud = new MemoryCloud();
      const names = ['mac', 'phone', 'tablet'];
      const devs = await Promise.all(names.map((n, i) => makeDevice(`fz${seed}-${n}`, i === 2 ? 5_000 : 2_000_000)));
      const engines: ({ sync(): Promise<unknown> } | null)[] = [null, null, null];
      const tabs = await Promise.all(devs.map((d) => d.openTab()));
      const staleCopy: (ImportedData | null)[] = [null, null, null];
      const appended = new Set<string>(), undone = new Set<string>(), created = new Set<string>(), deleted = new Set<string>();
      const signIn = async (i: number) => { engines[i] = (await devs[i].signIn(A, cloud.as(A))).engine; };
      await signIn(0);
      await signIn(1); // the tablet stays never-signed-in for a while
      let k = 0;
      for (let step = 0; step < 45; step++) {
        const i = r.int(3), dev = devs[i];
        dev.clock.now += 1 + r.int(2_000);
        if (i === 2 && !engines[2] && step > 25) await signIn(2);
        const op = r.int(8);
        if (op <= 1) {
          // Edit, add or delete a card, sometimes from a stale tab copy.
          const stale = r.chance(0.35) && staleCopy[i];
          const storage = stale ? tabs[i] : dev.storage;
          const base = stale ? staleCopy[i] : await dev.storage.readDecks();
          const list = cardsOf(base);
          const n = 1 + r.int(5), key = `anki:g${n}:0`;
          const has = list.some((c) => c.id === key);
          let next: ImportedCard[];
          if (has && r.chance(0.3)) { next = list.filter((c) => c.id !== key); deleted.add(key); }
          else { next = [...list.filter((c) => c.id !== key), card(n, `${names[i]}-${++k}`)].sort((a, b) => a.queuePosition - b.queuePosition); created.add(key); }
          if (!next.length) continue;
          await storage.importDecks(deck(next), [], base);
        } else if (op === 2) {
          staleCopy[i] = await dev.storage.readDecks();
        } else if (op === 3) {
          const id = `${names[i]}-r${++k}`;
          appended.add(id);
          await dev.storage.append(review(id, 1 + r.int(5), `2026-11-${String(10 + r.int(9))}T0${r.int(9)}:00:00.000Z`, r.pick(['again', 'hard', 'good', 'easy'] as const)));
        } else if (op === 4) {
          const mine = (await dev.storage.read()).filter((e) => e.id.startsWith(names[i]));
          if (mine.length) { const id = r.pick(mine).id; undone.add(id); await dev.storage.remove([id]); }
        } else if (op === 5) {
          await dev.setSettings(r.pick([{ accent: r.pick(['pink', 'teal', 'orange'] as const) }, { retention: 0.8 + r.int(15) / 100 }, { theme: r.pick(['dark', 'light'] as const) }]));
        } else {
          cloud.online = r.chance(0.8);
          if (r.chance(0.2)) cloud.failOnCommit = cloud.commits + 1;
          await engines[i]?.sync().catch(() => undefined);
          cloud.online = true;
          cloud.failOnCommit = null;
        }
      }
      if (!engines[2]) await signIn(2);
      await settle(...engines.map((e) => e!));
      const states = await Promise.all(devs.map((d) => d.state()));
      const recs = (s: (typeof states)[number]) => [...decompose(s.data)].map(([key, v]) => [key, hashValue({ ...v.d, pos: 0 })]).sort();
      for (const s of states.slice(1)) {
        expect(recs(s)).toEqual(recs(states[0]));
        expect(s.events).toEqual(states[0].events);
      }
      for (const d of devs.slice(1)) expect(d.settings).toEqual(devs[0].settings);
      // Reviews: exactly everything rated minus everything undone, everywhere.
      expect(ids(states[0].events)).toEqual([...appended].filter((id) => !undone.has(id)).sort());
      // Cards: anything created that nobody ever deleted is present.
      const have = new Set(cardIds(states[0].data));
      for (const key of created) if (!deleted.has(key)) expect(have.has(key), key).toBe(true);
      for (const d of devs) expect(await d.local.pending()).toBe(0);
    }, 20_000);
  }
});
