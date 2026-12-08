import { collectionDay, dayBased, exportProgress, type AnkiReview } from "./progress";
import { stableCardId } from "./types";
import { isSuspended, type CardFlag } from "../cardStatus";
import { grades, nextRollover, studyDay } from "../scheduler";
import { mediaManifest } from "./media";
import type { SqlJsStatic, Database } from "sql.js";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { decompress } from "fzstd";
import type { Subject } from "../demoSubjects";
import type { ReviewEvent, Rating } from "../reviewLog";
import {
  allCards,
  courseCap,
  type ImportedCard,
  type ImportedData,
} from "./types";
const modernMessage =
  "This package uses Anki's new format. In Anki, export with 'Support older Anki versions' checked.";
const decode = (bytes: Uint8Array) =>
  bytes[0] === 0x28 &&
  bytes[1] === 0xb5 &&
  bytes[2] === 0x2f &&
  bytes[3] === 0xfd
    ? decompress(bytes)
    : bytes;
function rows(db: Database, sql: string): Record<string, any>[] {
  const r = db.exec(sql)[0];
  return r
    ? r.values.map((v) =>
        Object.fromEntries(r.columns.map((k, i) => [k, v[i]])),
      )
    : [];
}
const identity = (s: string) => encodeURIComponent(s);
export function parsePackage(
  bytes: Uint8Array,
  SQL: SqlJsStatic,
  packageName: string,
): ImportedData {
  const files = unzipSync(bytes),
    name = ["collection.anki21b", "collection.anki21", "collection.anki2"].find(
      (n) => files[n],
    );
  if (!name) throw new Error("No Anki collection database found.");
  let db: Database;
  try {
    db = new SQL.Database(decode(files[name]));
  } catch {
    throw new Error(modernMessage);
  }
  try {
    // Anki schema v18+ uses a custom `unicase` collation that sql.js does not register.
    // Rewrite it on this ephemeral in-memory DB so WITHOUT ROWID tables (`fields`, `templates`)
    // and indexed metadata tables (`decks`, `notetypes`) remain queryable.
    const unicaseRows = rows(
      db,
      "SELECT rowid, sql FROM sqlite_master WHERE lower(sql) LIKE '%collate unicase%'",
    );
    if (unicaseRows.length) {
      db.run("PRAGMA writable_schema = ON");
      for (const row of unicaseRows) {
        db.run("UPDATE sqlite_master SET sql = ? WHERE rowid = ?", [
          String(row.sql).replace(/\bCOLLATE\s+unicase\b/gi, "COLLATE nocase"),
          row.rowid,
        ]);
      }
      db.run("PRAGMA writable_schema = RESET");
    }
    const tables = new Set(
      rows(db, "SELECT name FROM sqlite_master WHERE type='table'").map(
        (r) => r.name,
      ),
    );
    const col = rows(db, "SELECT * FROM col LIMIT 1")[0] ?? {};
    let creationOffset: number | undefined;
    try { creationOffset = JSON.parse(col.conf || "{}").creationOffset; } catch { /* legacy */ }
    if (!Number.isFinite(creationOffset) && tables.has("config")) {
      const row = rows(db, "SELECT val FROM config WHERE key='creationOffset' LIMIT 1")[0];
      if (row?.val !== undefined && row?.val !== null) {
        try {
          const raw = row.val instanceof Uint8Array ? strFromU8(row.val) : String(row.val);
          const parsed = JSON.parse(raw);
          if (Number.isFinite(parsed)) creationOffset = parsed;
        } catch { /* legacy */ }
      }
    }
    const epoch = collectionDay(col.crt ?? 0, creationOffset);
    let decks: Record<string, any> = {},
      models: Record<string, any> = {};
    try {
      decks = JSON.parse(col.decks || "{}") ?? {};
      models = JSON.parse(col.models || "{}") ?? {};
    } catch {
      /* normalized schemas below */
    }
    if (tables.has("decks"))
      for (const d of rows(db, "SELECT id,name FROM decks"))
        decks[String(d.id)] = {
          id: d.id,
          name: String(d.name).replace(/\x1f/g, "::"),
        };
    if (tables.has("notetypes"))
      for (const m of rows(db, "SELECT id,name FROM notetypes"))
        models[String(m.id)] = {
          id: m.id,
          name: m.name,
          flds: tables.has("fields")
            ? rows(
                db,
                `SELECT name,ord FROM fields WHERE ntid=${Number(m.id)} ORDER BY ord`,
              )
            : [],
          tmpls: tables.has("templates")
            ? rows(
                db,
                `SELECT name,ord FROM templates WHERE ntid=${Number(m.id)} ORDER BY ord`,
              )
            : [],
        };
    const warnings: string[] = [];
    const subjects: Subject[] = [];
    const notes = rows(db, "SELECT * FROM notes"),
      cardRows = rows(db, "SELECT * FROM cards");
    if (notes.some((n) => String(n.flds).includes("[sound:")))
      warnings.push(
        "Audio files are retained, but audio playback is not supported.",
      );
    if (
      Object.values(models).some((m: any) =>
        /image occlusion/i.test(m.name ?? ""),
      )
    )
      warnings.push(
        "Image occlusion templates are not rendered; raw fields are retained.",
      );
    const noteMap = new Map(notes.map((n) => [String(n.id), n]));
    const cardMap = new Map<
      string,
      { card: ImportedCard; subjectId: string; lessonId: string }
    >();
    const roots = new Set(Object.values(decks)
      .map(d => String(d.name).split("::"))
      .filter(parts => parts.length >= 3)
      .map(parts => parts[0]));
    for (const r of cardRows) {
      const note = noteMap.get(String(r.nid));
      if (!note) continue;
      const model = models[String(note.mid)] ?? {};
      if (
        (model.type === 1 || /cloze/i.test(model.name ?? "")) &&
        !warnings.includes(
          "Cloze templates are preserved as fields but cloze expansion is not supported.",
        )
      )
        warnings.push(
          "Cloze templates are preserved as fields but cloze expansion is not supported.",
        );
      const parts = String(decks[String(r.did)]?.name ?? "Imported").split(
        "::",
      );
      const inRoot =
        parts.length >= 3 || (parts.length === 2 && roots.has(parts[0]));
      const collection = inRoot ? parts[0] : undefined;
      const course = inRoot ? parts[1] : parts[0];
      const lessonName =
        parts.length >= 3 ? parts.slice(2).join("::") : "General";
      const subjectId = `anki-${identity(collection ? collection + "::" + course : course)}`,
        lessonId = identity(lessonName);
      let subject = subjects.find((s) => s.id === subjectId);
      if (!subject) {
        subject = {
          id: subjectId,
          name: course,
          collectionLabel: collection,
          total: 0,
          dailyNew: courseCap(course),
          lectures: [],
        };
        subjects.push(subject);
      }
      let lesson = subject.lectures.find((l) => l.id === lessonId);
      if (!lesson) {
        lesson = { id: lessonId, title: lessonName, cards: [] };
        subject.lectures.push(lesson);
      }
      const values = String(note.flds).split("\x1f"),
        fields: Record<string, string> = Object.create(null);
      values.forEach(
        (v, i) =>
          (fields[
            model.flds?.find((f: any) => Number(f.ord) === i)?.name ??
              model.flds?.[i]?.name ??
              `Field ${i + 1}`
          ] = v),
      );
      const entries = Object.entries(fields);
      const pick = (key: string, index: number) =>
        entries.find(([k]) => k.toLowerCase() === key)?.[1] ??
        values[index] ??
        "";
      const guid = String(note.guid ?? ""),
        ord = Number(r.ord);
      if (!guid)
        throw new Error(
          "A note has no GUID; import stopped to protect existing cards.",
        );
      const front = pick("front", 0),
        back = pick("back", 1),
        source = entries.find(([k]) => k.toLowerCase() === "source")?.[1];
      if (
        ord > 1 &&
        !warnings.includes(
          "Custom templates are kept by ordinal; display uses the basic Front/Back fields.",
        )
      )
        warnings.push(
          "Custom templates are kept by ordinal; display uses the basic Front/Back fields.",
        );
      const stableId = `anki:${identity(guid)}:${ord}`;
      const card: ImportedCard = {
        id: stableId,
        stableId,
        guid,
        ord,
        template:
          model.tmpls?.find((t: any) => Number(t.ord) === ord)?.name ??
          `Card ${ord + 1}`,
        front: ord === 1 ? back : front,
        back: ord === 1 ? front : back,
        source,
        format: "anki",
        suspended: r.queue === -1,
        flag: (Number(r.flags) & 7) as CardFlag,
        buriedUntil: r.queue === -2 || r.queue === -3 ? studyDay(nextRollover(new Date())) : null,
        queuePosition: Number(r.due) + (dayBased(r.type, r.queue, Number(r.odue || r.due)) ? epoch : 0),
        ...(Number.isInteger(r.type) && Number.isInteger(r.queue) ? {
          ankiSchedule: {
            type: r.type, queue: r.queue,
            due: Number(r.odue || r.due) + (dayBased(r.type, r.queue, Number(r.odue || r.due)) ? epoch : 0),
            ivl: r.ivl ?? 0, factor: r.factor ?? 0, reps: r.reps ?? 0,
            lapses: r.lapses ?? 0, left: r.left ?? 0, data: r.data ?? "",
          },
        } : {}),
        tags: String(note.tags ?? "")
          .trim()
          .split(/\s+/)
          .filter(Boolean),
        fields,
        extra: Object.fromEntries(
          entries.filter(
            ([k]) => !["front", "back", "source"].includes(k.toLowerCase()),
          ),
        ),
        deckPath: parts.join("::"),
      };
      lesson.cards.push(card);
      subject.total++;
      cardMap.set(String(r.id), { card, subjectId, lessonId });
    }
    const seen = new Set<string>();
    const revlog: ReviewEvent[] = [];
    if (tables.has("revlog"))
      for (const r of rows(db, "SELECT * FROM revlog ORDER BY id")) {
        const c = cardMap.get(String(r.cid));
        if (!c) continue;
        if (r.ease < 1 || r.ease > 4) {
          if (c.card.ankiSchedule) (c.card.ankiSchedule.administrativeReviews ??= []).push({
            id: r.id, ease: r.ease, time: r.time, ivl: r.ivl,
            lastIvl: r.lastIvl, factor: r.factor, type: r.type,
          });
          continue;
        }
        revlog.push({
          id: `anki-review:${r.id}:${c.card.stableId}`,
          cardId: c.card.stableId,
          subjectId: c.subjectId,
          lessonId: c.lessonId,
          rating: (
            [null, "again", "hard", "good", "easy"] as (Rating | null)[]
          )[Number(r.ease)]!,
          at: new Date(Number(r.id)).toISOString(),
          durationMs: Number(r.time) || 0,
          ...(Number.isInteger(r.ivl) ? { anki: {
            ivl: r.ivl, lastIvl: r.lastIvl, factor: r.factor, type: r.type,
          } } : {}),
          isNew: !seen.has(c.card.stableId),
          source: "anki",
          retention: 0.9,
          fuzz: true,
        });
        seen.add(c.card.stableId);
      }
    const media: Record<string, Uint8Array> = Object.create(null);
    if (files.media) {
      try {
        const map = mediaManifest(decode(files.media));
        for (const [id, filename] of Object.entries(map))
          if (typeof filename === "string" && files[id])
            media[filename] = decode(files[id]);
      } catch {
        warnings.push(
          "The media manifest could not be decoded; media was not imported. " +
            modernMessage,
        );
      }
    }
    return {
      subjects,
      media,
      packageName,
      notes: notes.length,
      revlog,
      warnings,
    };
  } finally {
    db.close();
  }
}
export function exportPackage(
  data: ImportedData,
  SQL: SqlJsStatic,
): Uint8Array {
  const db = new SQL.Database();
  const now = Math.floor(Date.now() / 1000);
  const created = new Date(now * 1000);
  if (created.getHours() < 4) created.setDate(created.getDate() - 1);
  created.setHours(4, 0, 0, 0);
  const crt = +created / 1000;
  const offset = created.getTimezoneOffset();
  const epoch = collectionDay(crt, offset);
  const progress = exportProgress(data.revlog);
  const reviewIds = new Set<number>();
  const nextCollision = new Map<number, number>();
  try {
    db.run(
      "CREATE TABLE col (id integer primary key, crt integer, mod integer, scm integer, ver integer, dty integer, usn integer, ls integer, conf text, models text, decks text, dconf text, tags text); CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld integer, csum integer, flags integer, data text); CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text); CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer); CREATE TABLE graves (usn integer, oid integer, type integer);",
    );
    const cards = allCards(data);
    const fieldNames = [...new Set(["Front", "Back", "Source", ...cards.flatMap(c =>
      Object.keys(c.extra ?? {}).filter(key => !["front", "back", "source"].includes(key.toLowerCase())),
    )])];
    const templateNames = new Map(cards.map(c => [c.ord, c.template]));
    const model = {
      id: 1,
      name: "Flipwise Basic",
      type: 0,
      mod: now,
      usn: -1,
      sortf: 0,
      did: 1,
      css: ".card { font-family: Arial; font-size: 20px; text-align: left; }",
      flds: fieldNames.map((name, ord) => ({
        name,
        ord,
        sticky: false,
        rtl: false,
        font: "Arial",
        size: 20,
      })),
      tmpls: Array.from({
        length: cards.reduce((max, c) => Math.max(max, c.ord ?? 0), 0) + 1,
      }, (_, ord) => ({
        name: templateNames.get(ord) ?? `Card ${ord + 1}`,
        ord,
        qfmt: ord === 1 ? "{{Back}}" : "{{Front}}",
        afmt: ord === 1
          ? "{{FrontSide}}<hr id=answer>{{Front}}<br>{{Source}}"
          : "{{FrontSide}}<hr id=answer>{{Back}}<br>{{Source}}",
        bqfmt: "",
        bafmt: "",
      })),
      req: [] as (number | string | number[])[][],
    };
    model.req = model.tmpls.map((t) => [t.ord, "all", [t.ord === 1 ? 1 : 0]]);
    const decks: Record<string, any> = {};
    let deckId = 2,
      noteId = Date.now(),
      position = 1,
      cardId = Date.now();
    const noteIds = new Map<string, number>();
    const escapeText = (input: string) => input.replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
    const field = (value: string) => value.replace(/\x1f/g, "&#31;");
    const deckIds = new Map<string, number>();
    const addDeck = (name: string) => {
      const existing = deckIds.get(name);
      if (existing !== undefined) return existing;
      const did = name === "Default" ? 1 : deckId++;
      deckIds.set(name, did);
      decks[did] = {
        id: did,
        name,
        mod: now,
        usn: -1,
        desc: "",
        dyn: 0,
        collapsed: false,
        conf: 1,
        extendNew: 0,
        extendRev: 0,
        newToday: [0, 0],
        revToday: [0, 0],
        lrnToday: [0, 0],
        timeToday: [0, 0],
      };
      return did;
    };
    addDeck("Default");
    for (const s of data.subjects)
      for (const l of s.lectures) {
        const fallbackPath = [s.collectionLabel ?? "Flipwise", s.name, l.title].join("::");
        if (!l.cards.length) addDeck(fallbackPath);
        for (const c of l.cards) {
          const imported = c as ImportedCard;
          const path = imported.deckPath || fallbackPath;
          const parts = path.split("::");
          for (let i = 1; i < parts.length; i++) addDeck(parts.slice(0, i).join("::"));
          const did = addDeck(path);
          const guid = imported.guid ?? `${s.id}/${l.id}/${c.id}`;
          let nid = noteIds.get(guid);
          if (nid === undefined) {
            nid = noteId++;
            noteIds.set(guid, nid);
            const fields = imported.fields ?? { Front: c.front, Back: c.back };
            const front =
                Object.entries(fields).find(
                  ([k]) => k.toLowerCase() === "front",
                )?.[1] ?? (imported.ord === 1 ? c.back : c.front),
              back =
                Object.entries(fields).find(
                  ([k]) => k.toLowerCase() === "back",
                )?.[1] ?? (imported.ord === 1 ? c.front : c.back);
            db.run("INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
              nid,
              guid,
              1,
              now,
              -1,
              ` ${(imported.tags ?? []).join(" ")} `,
              [
                imported.format === "anki" ? front : escapeText(front),
                imported.format === "anki" ? back : escapeText(back),
                imported.source ?? "",
                ...fieldNames.slice(3).map(name => imported.extra?.[name] ?? ""),
              ].map(field).join("\x1f"),
              front,
              0,
              0,
              "",
            ]);
          }
          const id = stableCardId(s.id, l.id, c);
          const state = progress.schedule(imported, id, position++);
          const cid = cardId++;
          db.run(
            "INSERT INTO cards VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              cid,
              nid,
              did,
              imported.ord ?? 0,
              now,
              -1,
              state.type,
              isSuspended(imported) ? -1 : c.buriedUntil && c.buriedUntil > studyDay(created) ? -3 : state.queue,
              state.due - (dayBased(state.type, state.queue) ? epoch : 0),
              state.ivl,
              state.factor,
              state.reps,
              state.lapses,
              state.left,
              0,
              0,
              c.flag ?? 0,
              state.data,
            ],
          );
          const insertReview = (timestamp: number, ease: number, time: number, row: AnkiReview) => {
            const requested = timestamp;
            timestamp = nextCollision.get(requested) ?? requested;
            while (reviewIds.has(timestamp)) timestamp++;
            reviewIds.add(timestamp);
            nextCollision.set(requested, timestamp + 1);
            db.run("INSERT INTO revlog VALUES (?,?,?,?,?,?,?,?,?)", [
              timestamp, cid, -1, ease, row.ivl, row.lastIvl,
              row.factor, time, row.type,
            ]);
          };
          for (const row of imported.ankiSchedule?.administrativeReviews ?? []) {
            insertReview(row.id, row.ease, row.time, row);
          }
          for (const { event, row } of progress.reviews.get(id) ?? []) {
            insertReview(Date.parse(event.at), grades[event.rating], event.durationMs, row);
          }
        }
      }
    const dconf = {
      1: {
        id: 1,
        name: "Default",
        mod: now,
        usn: -1,
        maxTaken: 60,
        autoplay: true,
        timer: 0,
        replayq: true,
        new: {
          bury: true,
          delays: [1, 10],
          initialFactor: 2500,
          ints: [1, 4, 0],
          order: 1,
          perDay: 20,
          separate: true,
        },
        rev: {
          bury: true,
          ease4: 1.3,
          fuzz: 0.05,
          ivlFct: 1,
          maxIvl: 36500,
          perDay: 200,
          hardFactor: 1.2,
        },
        lapse: {
          delays: [10],
          leechAction: 1,
          leechFails: 8,
          minInt: 1,
          mult: 0,
        },
      },
    };
    db.run("INSERT INTO col VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", [
      1,
      crt,
      Date.now(),
      Date.now(),
      11,
      0,
      0,
      0,
      JSON.stringify({
        nextPos: position,
        creationOffset: offset,
        schedVer: 2,
        curDeck: 1,
        activeDecks: [1],
        curModel: 1,
      }),
      JSON.stringify({ 1: model }),
      JSON.stringify(decks),
      JSON.stringify(dconf),
      "{}",
    ]);
    const files: Record<string, Uint8Array> = {
      "collection.anki2": db.export(),
    };
    const manifest: Record<string, string> = {};
    Object.entries(data.media ?? {})
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .forEach(([name, bytes], i) => {
        files[String(i)] = bytes;
        manifest[String(i)] = name;
      });
    files.media = strToU8(JSON.stringify(manifest));
    return zipSync(files);
  } finally {
    db.close();
  }
}
