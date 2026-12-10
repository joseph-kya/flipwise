import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allCards, mergeImport } from '../anki/types';
import { DEMO_CARD_IDS } from '../sync/demo';
import { MemoryCloud } from '../sync/memoryCloud';
import { makeDevice } from '../sync/testkit';
import { isStarterPack, loadStarterPack, starterImport, type StarterPack } from './starterPack';

const pack = JSON.parse(readFileSync('public/starter/ai-robotics.json', 'utf8')) as StarterPack;

async function addStarter(dev: Awaited<ReturnType<typeof makeDevice>>, ids?: string[]) {
  const existing = await dev.storage.readDecks();
  const events = await dev.storage.read();
  const { data } = mergeImport(existing, starterImport(pack, ids), events);
  await dev.storage.importDecks(data, events);
  return dev.storage.readDecks();
}

describe('AI & Robotics starter set', () => {
  it('is a valid pack with the four courses, stable GUIDs and no scheduling or media', () => {
    expect(isStarterPack(pack)).toBe(true);
    expect(pack.subjects.map((s) => [s.name, s.dailyNew, s.lectures.length, s.total])).toEqual([
      ['Analysis 1', 6, 12, 1046],
      ['Introduction to Robotics', 11, 17, 1126],
      ['Physics 1', 18, 15, 813],
      ['Programming 1', 5, 12, 277],
    ]);
    const cards = allCards(pack);
    expect(cards.length).toBe(3262);
    expect(new Set(cards.map((c) => c.stableId)).size).toBe(cards.length);
    expect(cards.every((c) => c.guid && c.stableId === `anki:${encodeURIComponent(c.guid)}:${c.ord}`)).toBe(true);
    expect(JSON.stringify(pack)).not.toMatch(/"(revlog|ankiSchedule|ivl|due|factor|lapses|reps|suspended|flag|buriedUntil)"/);
    const data = starterImport(pack);
    expect(data.revlog).toEqual([]);
    expect(data.media).toEqual({});
  });

  it('orders lectures by unit number, with subunits after their unit and unnumbered titles last', () => {
    const units = pack.subjects.map((subject) =>
      subject.lectures.map((lecture) => lecture.title.match(/^\d+(?:\.\d+)?(?=\s)/)?.[0] ?? null),
    );
    expect(units).toEqual([
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
      ['1', '2', '3', '3', '4', '4', '5', '5', '6', '6', '7', '7', '8', '9', '9', '10', '11'],
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15'],
      ['1', '2', '3', '4', '5', '5.1', '5.2', '6', '7', '8', '9', null],
    ]);
    const robotics = pack.subjects.find((subject) => subject.name === 'Introduction to Robotics')!;
    expect(robotics.lectures.slice(2, 6).map((lecture) => lecture.title)).toEqual([
      '3 Actuators',
      '3 Actuators (26W)',
      '4 Operation, Simulation and Communication of Robots',
      '4 Measurement Algorithms',
    ]);
  });

  it('adding the pack twice upserts: same card count, no duplicates', async () => {
    const dev = await makeDevice('starter-twice');
    const once = await addStarter(dev);
    const twice = await addStarter(dev);
    expect(allCards(once!).length).toBe(3262);
    expect(allCards(twice!).length).toBe(3262);
    expect(twice!.subjects.map((s) => s.total)).toEqual(once!.subjects.map((s) => s.total));
  });

  it('can add a subset of subjects and later the rest', async () => {
    const dev = await makeDevice('starter-subset');
    const physics = pack.subjects.find((s) => s.name === 'Physics 1')!.id;
    const robotics = pack.subjects.find((s) => s.name === 'Introduction to Robotics')!.id;
    const partial = await addStarter(dev, [physics, robotics]);
    expect(partial!.subjects.map((s) => s.name).sort()).toEqual(['Introduction to Robotics', 'Physics 1']);
    expect(allCards(partial!).length).toBe(813 + 1126);
    const all = await addStarter(dev);
    expect(all!.subjects.length).toBe(4);
    expect(allCards(all!).length).toBe(3262);
  });

  it('is real data: none of it is demo, and it syncs to the cloud', async () => {
    expect(allCards(pack).some((c) => DEMO_CARD_IDS.has(c.stableId))).toBe(false);
    const cloud = new MemoryCloud();
    const dev = await makeDevice('starter-sync');
    const programming = pack.subjects.find((s) => s.name === 'Programming 1')!;
    await addStarter(dev, [programming.id]);
    const s = await dev.signIn('uid-new-student', cloud.as('uid-new-student'));
    await s.engine.sync();
    const ids = cloud.list('uid-new-student', 'records').map((d) => d.id);
    expect(ids.filter((id) => id.startsWith('card~')).length).toBe(277);
    expect(ids.filter((id) => id.startsWith('deck~')).length).toBe(programming.lectures.length);
    expect(ids).toContain(`subject~${encodeURIComponent(programming.id)}`);
  });

  it('is fetched lazily from the static path and cached', async () => {
    let calls = 0;
    const fake = (async (url: string) => {
      calls++;
      expect(url).toBe('/base/starter/ai-robotics.json');
      return new Response(JSON.stringify(pack));
    }) as unknown as typeof fetch;
    const a = await loadStarterPack(fake, '/base/');
    const b = await loadStarterPack(fake, '/base/');
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });
});
