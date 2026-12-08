// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { PracticePage } from '../quiz/PracticePage';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from "vitest";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { zipSync, strToU8, unzipSync } from "fflate";
import { parsePackage, exportPackage } from "./package";
import { allCards, mergeImport, mergeReviews } from "./types";
import { sanitizeAnki, hasMath, sourceUrl, CardContent } from "./content";
import { ratingEvent, queue } from "../scheduler";
let SQL: SqlJsStatic;
beforeAll(async () => {
  SQL = await initSqlJs({
    useOldExtensionFunctions: false,
    locateFile: () => `${process.cwd()}/node_modules/sql.js/dist/sql-wasm.wasm`,
  });
});
function fixture(edit = false, searchable = false) {
  const db = new SQL.Database();
  db.run(
    "CREATE TABLE col (decks text,models text); CREATE TABLE notes (id integer,guid text,mid integer,flds text,tags text); CREATE TABLE cards (id integer,nid integer,did integer,ord integer,due integer); CREATE TABLE revlog (id integer,cid integer,ease integer,time integer);",
  );
  db.run("INSERT INTO col VALUES (?,?)", [
    JSON.stringify({
      1: { name: searchable ? "Semester 1::Analysis 1::Lec1" : "Root::Course::Lec1" },
      2: { name: searchable ? "Semester 1::Analysis 1::Lec2" : "Root::Course::Lec2" },
    }),
    JSON.stringify({
      1: {
        flds: [
          { name: "Front", ord: 0 },
          { name: "Back", ord: 1 },
          { name: "Source", ord: 2 },
          { name: "Other", ord: 3 },
        ],
        tmpls: [
          { name: "Forward", ord: 0 },
          { name: "Reverse", ord: 1 },
        ],
      },
    }),
  ]);
  for (let i = 1; i <= 3; i++)
    db.run("INSERT INTO notes VALUES (?,?,?,?,?)", [
      i,
      `guid-${i}`,
      1,
      [
        i === 1 ? `<b>${edit ? "Edited" : "Math"}</b> \\(x^2\\)` : `Front ${i}`,
        `Back ${i}`,
        i === 1
          ? '<a href="obsidian://open?vault=Uni&file=Test">Source</a>'
          : "",
        `extra ${i}`,
      ].join("\x1f"),
      searchable ? (i === 1 ? " superseded-26W " : " coverage ") : " core definition ",
    ]);
  [
    [1, 1, 1, 0, 20],
    [2, 2, 2, 0, 10],
    [3, 3, 2, 0, 30],
    [4, 3, 2, 1, 31],
  ].forEach((v) => db.run("INSERT INTO cards VALUES (?,?,?,?,?)", v));
  db.run("INSERT INTO revlog VALUES (?,?,?,?)", [1700000000000, 1, 3, 1200]);
  const bytes = zipSync({
    "collection.anki2": db.export(),
    media: strToU8("{}"),
  });
  db.close();
  return bytes;
}
describe("Anki packages", () => {
  it('finds the requested queries in app search after importing an Anki package', async () => {
    const data = parsePackage(fixture(false, true), SQL, 'search.apkg');
    const editableCardIds = new Set(allCards(data).map(card => card.stableId));
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = globals.IS_REACT_ACT_ENVIRONMENT;
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => root.render(createElement(PracticePage, {
        subjects: data.subjects, mode: 'search', editableCardIds, log: data.revlog,
        retention: 0.9, onAppend: async () => undefined,
      })));
      const input = host.querySelector('input[type="search"]') as HTMLInputElement;
      const search = async (value: string) => {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        return Array.from(host.querySelectorAll('.practice-result strong'), element => element.textContent);
      };
      expect(await search('deck:"Semester 1::Analysis 1" tag:coverage is:new -is:suspended'))
        .toEqual(['Front 2', 'Front 3', 'Back 3']);
      expect(await search('tag:superseded-26W')).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
      globals.IS_REACT_ACT_ENVIRONMENT = previous;
      host.remove();
    }
  });

  it("maps hierarchy, fields, source, ord and positions", () => {
    const d = parsePackage(fixture(), SQL, "tiny.apkg");
    expect(d.notes).toBe(3);
    expect(allCards(d)).toHaveLength(4);
    expect(d.subjects[0].name).toBe("Course");
    expect(d.subjects[0].collectionLabel).toBe("Root");
    expect(d.subjects[0].lectures.map((l) => l.title)).toEqual([
      "Lec1",
      "Lec2",
    ]);
    expect(allCards(d)[0].extra.Other).toBe("extra 1");
    expect(allCards(d)[3]).toMatchObject({
      ord: 1,
      template: "Reverse",
      front: "Back 3",
    });
    expect(allCards(d)[0].queuePosition).toBe(20);
    expect(d.revlog[0].source).toBe("anki");
  });
  it("upserts GUIDs without duplicates and preserves progress", () => {
    const d = parsePackage(fixture(), SQL, "tiny.apkg"),
      c = allCards(d)[0];
    const event = ratingEvent(
      {
        ...c,
        cardId: c.stableId,
        subjectId: d.subjects[0].id,
        lessonId: d.subjects[0].lectures[0].id,
      },
      "good",
      [],
      new Date(),
      1000,
      0.9,
      "local",
    );
    const log = [event];
    const merged = mergeImport(
      d,
      parsePackage(fixture(true), SQL, "tiny.apkg"),
      log,
    );
    expect(merged.report).toEqual({
      new: 0,
      updated: 1,
      unchanged: 2,
      missing: 0,
    });
    expect(allCards(merged.data)).toHaveLength(4);
    expect(log).toEqual([event]);
    expect(
      queue(
        allCards(merged.data).map((c) => ({
          ...c,
          cardId: c.stableId,
          subjectId: d.subjects[0].id,
          lessonId: "Lec1",
        })),
        log,
      ).some((c) => c.cardId === event.cardId),
    ).toBe(false);
    expect(mergeReviews(d.revlog, d.revlog)).toHaveLength(1);
  });
  it("retains missing notes and reports them", () => {
    const d = parsePackage(fixture(), SQL, "a");
    const incoming = structuredClone(d);
    incoming.subjects[0].lectures[0].cards = [];
    incoming.notes = 2;
    const m = mergeImport(d, incoming, []);
    expect(m.report.missing).toBe(1);
    expect(allCards(m.data)).toHaveLength(4);
  });
  it("exports an Anki database and round-trips stable cards", () => {
    const d = parsePackage(fixture(), SQL, "tiny.apkg");
    const bytes = exportPackage(d, SQL);
    expect(unzipSync(bytes)["collection.anki2"]).toBeDefined();
    const round = parsePackage(bytes, SQL, "round.apkg");
    expect(round.notes).toBe(3);
    expect(
      allCards(round)
        .map((c) => c.stableId)
        .sort(),
    ).toEqual(
      allCards(d)
        .map((c) => c.stableId)
        .sort(),
    );
    expect(allCards(round)[0].source).toBe(allCards(d)[0].source);
  });
  it("reads normalized schema names and a two-level General lesson", () => {
    const files = unzipSync(fixture());
    const db = new SQL.Database(files["collection.anki2"]);
    db.run(
      "CREATE TABLE decks (id integer,name text); INSERT INTO decks VALUES (1,'Root::Course'),(2,'Root::Course'); CREATE TABLE notetypes (id integer,name text); INSERT INTO notetypes VALUES (1,'Basic'); CREATE TABLE fields (ntid integer,ord integer,name text); INSERT INTO fields VALUES (1,0,'Front'),(1,1,'Back'),(1,2,'Source'); CREATE TABLE templates (ntid integer,ord integer,name text); INSERT INTO templates VALUES (1,0,'Forward'),(1,1,'Reverse');",
    );
    files["collection.anki21"] = new Uint8Array(db.export());
    db.close();
    const d = parsePackage(zipSync(files), SQL, "modern.colpkg");
    expect(d.subjects[0].name).toBe("Root");
    expect(d.subjects[0].lectures[0].title).toBe("General");
  });
  it("sanitizes HTML and allows only mapped image blobs and safe links", () => {
    const result = sanitizeAnki(
      '<script>alert(1)</script><img src="pic.png" onerror="alert(1)"><img src="https://evil.test/x"><a href="javascript:alert(1)">bad</a><b>safe</b>',
      { "pic.png": "blob:local" },
    );
    expect(result).not.toContain("<script");
    expect(result).not.toContain("onerror");
    expect(result).not.toContain("javascript:");
    expect(result).not.toContain("evil.test");
    expect(result).toContain("blob:local");
    expect(result).toContain("<b>safe</b>");
    expect(sourceUrl('<a href="obsidian://open?vault=Uni">link</a>')).toBe(
      "obsidian://open?vault=Uni",
    );
    expect(sourceUrl("javascript:alert(1)")).toBeUndefined();
  });
  it.each(["\\(x\\)", "\\[x\\]", "$x$", "$$x$$"])("detects math %s", (text) =>
    expect(hasMath(text)).toBe(true),
  );
});

function rawZstd(bytes: Uint8Array) {
  const output = new Uint8Array(12 + bytes.length);
  output.set([0x28, 0xb5, 0x2f, 0xfd, 0xa0]);
  new DataView(output.buffer).setUint32(5, bytes.length, true);
  const block = (bytes.length << 3) | 1;
  output.set([block & 255, (block >> 8) & 255, (block >> 16) & 255], 9);
  output.set(bytes, 12);
  return output;
}
it('prefers zstd anki21b and reads compressed protobuf media manifests and media', () => {
  const files = unzipSync(fixture());
  files['collection.anki21b'] = rawZstd(files['collection.anki2']);
  files['collection.anki2'] = strToU8('invalid fallback');
  const name = strToU8('pic.png');
  const entry = new Uint8Array([10, name.length, ...name]);
  files.media = rawZstd(new Uint8Array([10, entry.length, ...entry]));
  files['0'] = rawZstd(new Uint8Array([1, 2, 3]));
  const parsed = parsePackage(zipSync(files), SQL, 'compressed.colpkg');
  expect(parsed.notes).toBe(3);
  expect(parsed.media['pic.png']).toEqual(new Uint8Array([1, 2, 3]));
});
it('puts notes directly in a course deck into General', () => {
  const files = unzipSync(fixture());
  const db = new SQL.Database(files['collection.anki2']);
  const decks = {1: {name: 'Root::Course'}, 2: {name: 'Root::Course::Lec2'}};
  db.run('UPDATE col SET decks=?', [JSON.stringify(decks)]);
  files['collection.anki2'] = new Uint8Array(db.export()); db.close();
  const parsed = parsePackage(zipSync(files), SQL, 'direct.apkg');
  expect(parsed.subjects).toHaveLength(1);
  expect(parsed.subjects[0].name).toBe('Course');
  expect(parsed.subjects[0].lectures.map(l=>l.title)).toEqual(['General','Lec2']);
});

it('renders bundled KaTeX and a quiet source link on imported answers',()=>{
 const card={id:'math',format:'anki' as const,front:'\\(x^2\\)',back:'$$x+1$$',source:'obsidian://open?vault=Uni'};
 const front=renderToStaticMarkup(createElement(CardContent,{card,side:'front'}));
 const back=renderToStaticMarkup(createElement(CardContent,{card,side:'back'}));
 expect(front).toContain('class="katex"');expect(back).toContain('katex-display');
 expect(front).not.toContain('Open source');expect(back).toContain('Open source');
});

it("round-trips Anki review days, intraday seconds, FSRS memory, and revlog intervals", () => {
  const files = unzipSync(fixture());
  const db = new SQL.Database(files["collection.anki2"]);
  db.run(`
    ALTER TABLE col ADD crt integer DEFAULT 1700000000;
    ALTER TABLE col ADD conf text DEFAULT '{"creationOffset":-60}';
    ALTER TABLE cards ADD type integer DEFAULT 0;
    ALTER TABLE cards ADD queue integer DEFAULT 0;
    ALTER TABLE cards ADD ivl integer DEFAULT 0;
    ALTER TABLE cards ADD reps integer DEFAULT 0;
    ALTER TABLE cards ADD lapses integer DEFAULT 0;
    ALTER TABLE cards ADD left integer DEFAULT 0;
    ALTER TABLE cards ADD factor integer DEFAULT 0;
    ALTER TABLE cards ADD data text DEFAULT '';
    UPDATE cards SET type=2, queue=2, due=20, ivl=18, reps=6, lapses=1, data='{"s":20.5,"d":5.3}' WHERE id=1;
    UPDATE cards SET type=1, queue=1, due=1700100001, left=2 WHERE id=2;
    ALTER TABLE revlog ADD ivl integer DEFAULT 18;
    ALTER TABLE revlog ADD lastIvl integer DEFAULT -600;
    ALTER TABLE revlog ADD factor integer DEFAULT 0;
    ALTER TABLE revlog ADD type integer DEFAULT 0;
  `);
  const original = parsePackage(zipSync({ ...files, "collection.anki2": db.export() }), SQL, "source");
  db.close();
  const output = exportPackage(original, SQL);
  const round = parsePackage(output, SQL, "round");
  const content = (data: typeof original) => allCards(data).map(
    ({ stableId, deckPath, front, back, extra, ankiSchedule }) =>
      ({ stableId, deckPath, front, back, extra, ankiSchedule }),
  );
  expect(content(round)).toEqual(content(original));
  expect(round.revlog).toEqual(original.revlog);
});

it("exports locally answered cards as real revlog and FSRS rows", () => {
  const data = parsePackage(fixture(), SQL, "source");
  const sample = data.revlog[0];
  data.revlog = [{ ...sample, source: undefined, rating: "again", durationMs: 2345 }];
  const output = exportPackage(data, SQL);
  const round = parsePackage(output, SQL, "round");
  const first = allCards(round)[0].ankiSchedule!;
  expect(first).toMatchObject({ type: 1, queue: 1, reps: 1, left: 2, due: 1700000060 });
  expect(JSON.parse(first.data)).toEqual({ s: expect.any(Number), d: expect.any(Number) });
  expect(round.revlog[0]).toMatchObject({
    rating: "again", durationMs: 2345, at: sample.at, anki: { ivl: -60, type: 0 },
  });
});

it.each([-2, -3])('round-trips suspend and flags and imports Anki bury queue %s', queue => {
  const files = unzipSync(fixture());
  const db = new SQL.Database(files['collection.anki2']);
  db.run(`
    ALTER TABLE cards ADD type integer DEFAULT 0;
    ALTER TABLE cards ADD queue integer DEFAULT 0;
    ALTER TABLE cards ADD flags integer DEFAULT 0;
    UPDATE cards SET type=2, queue=-1, flags=15, due=20 WHERE id=1;
    UPDATE cards SET queue=${queue}, flags=4 WHERE id=2;
  `);
  const original = parsePackage(zipSync({ ...files, 'collection.anki2': db.export() }), SQL, 'source');
  db.close();
  const [suspended, buried] = allCards(original);
  expect(suspended).toMatchObject({ suspended: true, flag: 7 });
  expect(buried).toMatchObject({ suspended: false, flag: 4, buriedUntil: expect.any(String) });
  const round = allCards(parsePackage(exportPackage(original, SQL), SQL, 'round'));
  expect(round[0]).toMatchObject({ suspended: true, flag: 7, ankiSchedule: { due: suspended.ankiSchedule!.due, queue: -1 } });
  expect(round[1]).toMatchObject({ flag: 4, buriedUntil: buried.buriedUntil, ankiSchedule: { queue: -3 } });
  suspended.suspended = false;
  expect(allCards(parsePackage(exportPackage(original, SQL), SQL, 'unsuspended'))[0].ankiSchedule?.queue).toBe(2);
});

it('parses Anki schema v18 COLLATE unicase WITHOUT ROWID tables and config.creationOffset', () => {
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE col (id integer PRIMARY KEY, crt integer, conf text, models text, decks text);
    CREATE TABLE config (key text NOT NULL PRIMARY KEY, usn integer NOT NULL, mtime_secs integer NOT NULL, val blob NOT NULL) WITHOUT ROWID;
    CREATE TABLE decks (id integer PRIMARY KEY NOT NULL, name text NOT NULL COLLATE nocase, mtime_secs integer NOT NULL, usn integer NOT NULL, common blob NOT NULL, kind blob NOT NULL);
    CREATE UNIQUE INDEX idx_decks_name ON decks (name);
    CREATE TABLE notetypes (id integer NOT NULL PRIMARY KEY, name text NOT NULL COLLATE nocase, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL);
    CREATE UNIQUE INDEX idx_notetypes_name ON notetypes (name);
    CREATE TABLE fields (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL COLLATE nocase, config blob NOT NULL, PRIMARY KEY (ntid, ord)) WITHOUT ROWID;
    CREATE UNIQUE INDEX idx_fields_name_ntid ON fields (name, ntid);
    CREATE TABLE templates (ntid integer NOT NULL, ord integer NOT NULL, name text NOT NULL COLLATE nocase, mtime_secs integer NOT NULL, usn integer NOT NULL, config blob NOT NULL, PRIMARY KEY (ntid, ord)) WITHOUT ROWID;
    CREATE UNIQUE INDEX idx_templates_name_ntid ON templates (name, ntid);
    CREATE TABLE notes (id integer PRIMARY KEY, guid text, mid integer, flds text, tags text);
    CREATE TABLE cards (id integer PRIMARY KEY, nid integer, did integer, ord integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, flags integer, data text);
    CREATE TABLE revlog (id integer PRIMARY KEY, cid integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer);
  `);
  // 2024-10-20T04:00:00+02:00 (02:00Z): in UTC this is before 04:00 (2024-10-19),
  // whereas with config.creationOffset = -120 it is 2024-10-20.
  const crt = Date.parse('2024-10-20T02:00:00Z') / 1000;
  db.run("INSERT INTO col VALUES (1, ?, '', '', '')", [crt]);
  db.run("INSERT INTO config VALUES (?, -1, 0, ?)", ['creationOffset', strToU8('-120')]);
  db.run("INSERT INTO decks VALUES (1, 'Default', 0, 0, X'', X''), (2, ?, 0, 0, X'', X'')", ['Uni\x1fPhysics\x1fLec1']);
  db.run("INSERT INTO notetypes VALUES (10, 'Basic', 0, 0, X'')");
  db.run("INSERT INTO fields VALUES (10, 0, 'Front', X''), (10, 1, 'Back', X'')");
  db.run("INSERT INTO templates VALUES (10, 0, 'Card 1', 0, 0, X'')");
  db.run("INSERT INTO notes VALUES (100, 'v18-guid', 10, ?, ' physics ')", ['Question\x1fAnswer']);
  db.run("INSERT INTO cards VALUES (200, 100, 2, 0, 2, 2, 5, 5, 0, 1, 0, 0, 0, 3, ?)", ['{"s":5.5,"d":4.2}']);
  // Rewrite COLLATE nocase -> COLLATE unicase in sqlite_master to match real Anki 26.09.5 DBs.
  db.run("PRAGMA writable_schema = ON; UPDATE sqlite_master SET sql = replace(sql, 'COLLATE nocase', 'COLLATE unicase') WHERE sql LIKE '%COLLATE nocase%'; PRAGMA writable_schema = RESET;");
  const bytes = zipSync({ 'collection.anki21b': rawZstd(db.export()), media: strToU8('{}') });
  db.close();

  const parsed = parsePackage(bytes, SQL, 'v18.apkg');
  const [card] = allCards(parsed);
  expect(card.deckPath).toBe('Uni::Physics::Lec1');
  expect(card.fields).toEqual({ Front: 'Question', Back: 'Answer' });
  expect(card.template).toBe('Card 1');
  expect(card.flag).toBe(3);
  expect(card.ankiSchedule?.due).toBe(Date.parse('2024-10-25') / 86_400_000);
});

it('chains revlog lastIvl from prior Anki review and honours scheduledDays on export', () => {
  const files = unzipSync(fixture());
  const db = new SQL.Database(files['collection.anki2']);
  db.run(`
    ALTER TABLE revlog ADD ivl integer DEFAULT 12;
    ALTER TABLE revlog ADD lastIvl integer DEFAULT -60;
    ALTER TABLE revlog ADD factor integer DEFAULT 100;
    ALTER TABLE revlog ADD type integer DEFAULT 0;
  `);
  const data = parsePackage(zipSync({ ...files, 'collection.anki2': db.export() }), SQL, 'chain.apkg');
  db.close();
  const card = allCards(data)[0];
  data.revlog.push({
    id: 'local-followup',
    cardId: card.stableId,
    subjectId: data.subjects[0].id,
    lessonId: data.subjects[0].lectures[0].id,
    rating: 'good',
    at: new Date(1700000000000 + 12 * 86_400_000).toISOString(),
    durationMs: 900,
    isNew: false,
    retention: 0.9,
    fuzz: false,
    scheduledDays: 33,
  });
  const round = parsePackage(exportPackage(data, SQL), SQL, 'round.apkg');
  expect(round.revlog).toHaveLength(2);
  expect(round.revlog[1].anki).toMatchObject({ ivl: 33, lastIvl: 12 });
  expect(allCards(round)[0].ankiSchedule?.ivl).toBe(33);
});
