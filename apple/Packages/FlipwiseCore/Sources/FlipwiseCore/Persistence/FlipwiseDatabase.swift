import Foundation

/// Everything persisted for one profile (guest or an account), loaded at startup.
public struct PersistedState: Sendable {
    public var ledger: SyncLedger
    /// Account this data is bound to (nil = guest data never signed in).
    public var binding: String?
    public var records: [RecordKey: StoredRecord]
    public var events: [ReviewEvent]
    /// All settings (synced + device-only); `settingsSynced` says whether the synced part exists.
    public var settings: UserSettings
    public var settingsSynced: Bool
    public var notes: [NoteDocument]
    public var puppyEvents: [String: (event: PuppyEvent, confirmed: Bool)]
    public var interactions: PuppyInteractions
    public var uidMeta: [String: UidMeta]
    /// filename → SHA-256 of the local blob.
    public var mediaIndex: [String: String]
    public var demoStudy: JSONValue?
    public var showDemo: Bool?
}

/// The SQLite schema and typed access for Flipwise data. Every mutation the store makes is one
/// transaction, so a crash can never leave half an edit (or an edit without its sync stamp).
///
/// Schema history (`PRAGMA user_version`):
/// 1. records, reviews, review_tombs, media, notes, puppy_events, meta
/// 2. query indexes (reviews by card and time, records by collection, dirty outbox)
public final class FlipwiseDatabase {
    public let sqlite: SQLiteDatabase
    public static let schemaVersion = 2

    static let migrations: [(version: Int, sql: String)] = [
        (1, """
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS records (
            key TEXT PRIMARY KEY NOT NULL,
            collection TEXT NOT NULL,
            data TEXT,
            u REAL NOT NULL,
            dev TEXT NOT NULL,
            h TEXT NOT NULL,
            del INTEGER NOT NULL DEFAULT 0,
            dirty INTEGER NOT NULL DEFAULT 0,
            f TEXT,
            created_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reviews (
            id TEXT PRIMARY KEY NOT NULL,
            card_id TEXT NOT NULL,
            at_ms REAL NOT NULL,
            json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS review_tombs (id TEXT PRIMARY KEY NOT NULL, at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS media (filename TEXT PRIMARY KEY NOT NULL, hash TEXT NOT NULL, bytes BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS puppy_events (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0);
        """),
        (2, """
        CREATE INDEX IF NOT EXISTS reviews_card ON reviews(card_id, at_ms);
        CREATE INDEX IF NOT EXISTS records_collection ON records(collection);
        CREATE INDEX IF NOT EXISTS records_dirty ON records(dirty) WHERE dirty = 1;
        CREATE INDEX IF NOT EXISTS media_hash ON media(hash);
        """),
    ]

    /// Opens a database file (`nil` = in-memory) and migrates it to the current schema.
    public init(path: String?) throws {
        sqlite = try SQLiteDatabase(path: path)
        try migrate()
    }

    public var schemaVersionOnDisk: Int { sqlite.userVersion }

    func migrate() throws {
        let current = sqlite.userVersion
        guard current < Self.schemaVersion else { return }
        try sqlite.transaction {
            for m in Self.migrations where m.version > current {
                try sqlite.execute(m.sql)
            }
            try sqlite.setUserVersion(Self.schemaVersion)
        }
    }

    // MARK: Meta

    public func meta(_ key: String) -> JSONValue? {
        var out: JSONValue?
        try? sqlite.query("SELECT value FROM meta WHERE key = ?", [.text(key)]) { row in
            out = row.text(0).flatMap { try? JSONValue.parse($0) }
        }
        return out
    }

    public func setMeta(_ key: String, _ value: JSONValue?) throws {
        if let value {
            try sqlite.run("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                           [.text(key), .text(value.jsonString())])
        } else {
            try sqlite.run("DELETE FROM meta WHERE key = ?", [.text(key)])
        }
    }

    func metaCodable<T: Decodable>(_ key: String, as type: T.Type) -> T? {
        guard let v = meta(key) else { return nil }
        return try? JSONDecoder().decode(T.self, from: v.jsonData())
    }

    func setMetaCodable<T: Encodable>(_ key: String, _ value: T) throws {
        let data = try JSONEncoder().encode(value)
        try setMeta(key, try JSONValue.parse(data))
    }

    // MARK: Load

    public func load(defaultDeviceId: @autoclosure () -> String) throws -> PersistedState {
        var ledger = metaCodable("ledger", as: SyncLedger.self) ?? SyncLedger(deviceId: defaultDeviceId())
        if meta("ledger") == nil { try setMetaCodable("ledger", ledger) }
        var tombs: [String: String] = [:]
        try sqlite.query("SELECT id, at FROM review_tombs") { tombs[$0.text(0) ?? ""] = $0.text(1) ?? "" }
        ledger.tombs = tombs

        var records: [RecordKey: StoredRecord] = [:]
        try sqlite.query("SELECT key, data, u, dev, h, del, dirty, f, created_at FROM records") { row in
            guard let raw = row.text(0), let key = RecordKey(rawValue: raw) else { return }
            let data = row.text(1).flatMap { try? JSONValue.parse($0) }?.objectValue
            let f = row.text(7).flatMap { try? JSONDecoder().decode([String: FieldStamp].self, from: Data($0.utf8)) }
            let meta = RecordMeta(u: row.double(2), dev: row.text(3) ?? "", h: row.text(4) ?? "", del: row.bool(5), dirty: row.bool(6), f: f)
            records[key] = StoredRecord(key: key, data: data, meta: meta, createdAt: row.double(8))
        }

        var events: [ReviewEvent] = []
        try sqlite.query("SELECT json FROM reviews ORDER BY at_ms, id") { row in
            if let text = row.text(0), let v = try? JSONValue.parse(text), let e = ReviewEvent(web: v) { events.append(e) }
        }

        var notes: [NoteDocument] = []
        try sqlite.query("SELECT json FROM notes") { row in
            if let text = row.text(0), let n = try? JSONDecoder().decode(NoteDocument.self, from: Data(text.utf8)) { notes.append(n) }
        }

        var puppy: [String: (event: PuppyEvent, confirmed: Bool)] = [:]
        try sqlite.query("SELECT json, confirmed FROM puppy_events") { row in
            if let text = row.text(0), let v = try? JSONValue.parse(text), let e = PuppyEvent(web: v) { puppy[e.id] = (e, row.bool(1)) }
        }

        var mediaIndex: [String: String] = [:]
        try sqlite.query("SELECT filename, hash FROM media") { mediaIndex[$0.text(0) ?? ""] = $0.text(1) ?? "" }

        return PersistedState(
            ledger: ledger,
            binding: meta("binding")?.stringValue,
            records: records,
            events: SyncMerge.canonicalLog(events),
            settings: metaCodable("settings", as: UserSettings.self) ?? .default,
            settingsSynced: meta("settingsSynced")?.boolValue ?? false,
            notes: notes,
            puppyEvents: puppy,
            interactions: metaCodable("puppyInteractions", as: PuppyInteractions.self) ?? PuppyInteractions(),
            uidMeta: metaCodable("uidMeta", as: [String: UidMeta].self) ?? [:],
            mediaIndex: mediaIndex,
            demoStudy: meta("demoStudy"),
            showDemo: meta("showDemo")?.boolValue
        )
    }

    // MARK: Writes (call inside `sqlite.transaction`)

    public func saveRecords<S: Sequence>(_ records: S) throws where S.Element == StoredRecord {
        let sql = """
        INSERT INTO records(key, collection, data, u, dev, h, del, dirty, f, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET data = excluded.data, u = excluded.u, dev = excluded.dev, h = excluded.h,
            del = excluded.del, dirty = excluded.dirty, f = excluded.f
        """
        for r in records {
            let f: SQLiteValue = try r.meta.f.map { .text(String(decoding: try JSONEncoder().encode($0), as: UTF8.self)) } ?? .null
            try sqlite.run(sql, [
                .text(r.key.rawValue), .text(r.key.collection.rawValue),
                r.data.map { .text(JSONValue.object($0).jsonString()) } ?? .null,
                .real(r.meta.u), .text(r.meta.dev), .text(r.meta.h),
                .integer(r.meta.del ? 1 : 0), .integer(r.meta.dirty ? 1 : 0), f, .real(r.createdAt),
            ])
        }
    }

    public func saveLedger(_ ledger: SyncLedger) throws {
        var copy = ledger
        let tombs = copy.tombs
        copy.tombs = [:]
        try setMetaCodable("ledger", copy)
        for (id, at) in tombs {
            try sqlite.run("INSERT OR IGNORE INTO review_tombs(id, at) VALUES(?, ?)", [.text(id), .text(at)])
        }
    }

    public func insertEvents<S: Sequence>(_ events: S) throws where S.Element == ReviewEvent {
        for e in events {
            try sqlite.run("INSERT OR REPLACE INTO reviews(id, card_id, at_ms, json) VALUES(?,?,?,?)",
                           [.text(e.id), .text(e.cardId), .real(e.atMillis ?? 0), .text(e.webValue.jsonString())])
        }
    }

    public func deleteEvents<S: Sequence>(ids: S) throws where S.Element == String {
        for id in ids { try sqlite.run("DELETE FROM reviews WHERE id = ?", [.text(id)]) }
    }

    /// Diff-writes the review log: inserts new/changed events and deletes removed ones.
    public func syncEvents(from old: [ReviewEvent], to new: [ReviewEvent]) throws {
        var oldById: [String: ReviewEvent] = [:]
        for e in old { oldById[e.id] = e }
        var newIds = Set<String>()
        var upserts: [ReviewEvent] = []
        for e in new {
            newIds.insert(e.id)
            if oldById[e.id] != e { upserts.append(e) }
        }
        try insertEvents(upserts)
        try deleteEvents(ids: oldById.keys.filter { !newIds.contains($0) })
    }

    public func saveSettings(_ settings: UserSettings, synced: Bool) throws {
        try setMetaCodable("settings", settings)
        try setMeta("settingsSynced", .bool(synced))
    }

    public func saveNote(_ note: NoteDocument) throws {
        let json = String(decoding: try JSONEncoder().encode(note), as: UTF8.self)
        try sqlite.run("INSERT OR REPLACE INTO notes(id, json) VALUES(?, ?)", [.text(note.id), .text(json)])
    }

    public func deleteNotePermanently(id: String) throws {
        try sqlite.run("DELETE FROM notes WHERE id = ?", [.text(id)])
    }

    public func savePuppyEvent(_ event: PuppyEvent, confirmed: Bool) throws {
        try sqlite.run("""
            INSERT INTO puppy_events(id, json, confirmed) VALUES(?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET confirmed = MAX(confirmed, excluded.confirmed)
            """, [.text(event.id), .text(event.webValue.jsonString()), .integer(confirmed ? 1 : 0)])
    }

    // MARK: Media blobs

    public func putMedia(filename: String, hash: String, bytes: Data) throws {
        try sqlite.run("INSERT OR REPLACE INTO media(filename, hash, bytes) VALUES(?, ?, ?)", [.text(filename), .text(hash), .blob(bytes)])
    }

    public func deleteMedia(filename: String) throws {
        try sqlite.run("DELETE FROM media WHERE filename = ?", [.text(filename)])
    }

    public func mediaBytes(filename: String) -> Data? {
        var out: Data?
        try? sqlite.query("SELECT bytes FROM media WHERE filename = ?", [.text(filename)]) { out = $0.blob(0) }
        return out
    }

    public func mediaBytes(hash: String) -> Data? {
        var out: Data?
        try? sqlite.query("SELECT bytes FROM media WHERE hash = ? LIMIT 1", [.text(hash)]) { out = $0.blob(0) }
        return out
    }
}
