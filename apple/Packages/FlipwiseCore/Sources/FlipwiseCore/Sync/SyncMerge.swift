import Foundation

// MARK: - Cloud wire types

/// Cloud collections under `users/{uid}/…`.
public enum CloudCollection: String, Codable, Sendable, Hashable, CaseIterable {
    case records, reviews, puppy
}

/// A pulled document. `srv` is the server write time in ms (the pull cursor).
public struct CloudDoc: Sendable, Hashable {
    public var id: String
    public var data: [String: JSONValue]
    public var srv: Double

    public init(id: String, data: [String: JSONValue], srv: Double) {
        self.id = id
        self.data = data
        self.srv = srv
    }
}

/// One document write. The adapter adds the server timestamp `srv` to every write.
public struct CloudWrite: Sendable, Hashable {
    public var collection: CloudCollection
    public var id: String
    public var data: [String: JSONValue]
    /// `true` = deep merge (`set(…, { merge: true })`), `false` = replace the whole document.
    public var merge: Bool

    public init(collection: CloudCollection, id: String, data: [String: JSONValue], merge: Bool) {
        self.collection = collection
        self.id = id
        self.data = data
        self.merge = merge
    }
}

/// Per-account pull cursors (`UidMeta`).
public struct UidMeta: Codable, Hashable, Sendable {
    public var initialized: Bool
    public var cursorRecords: Double
    public var cursorReviews: Double
    public var cursorPuppy: Double
    public var lastSyncedAt: Double?

    public init(initialized: Bool = false, cursorRecords: Double = 0, cursorReviews: Double = 0, cursorPuppy: Double = 0, lastSyncedAt: Double? = nil) {
        self.initialized = initialized
        self.cursorRecords = cursorRecords
        self.cursorReviews = cursorReviews
        self.cursorPuppy = cursorPuppy
        self.lastSyncedAt = lastSyncedAt
    }
}

// MARK: - Local sync state

/// Device-level sync bookkeeping (the web's `SyncMeta` minus the per-record map, which lives on
/// each `StoredRecord`).
public struct SyncLedger: Codable, Hashable, Sendable {
    public var deviceId: String
    /// Has this device's data been bound to an account? Unbound devices stamp new records
    /// `LEGACY_U` and do not queue reviews (the first full merge uploads everything).
    public var bound: Bool
    /// Review tombstones: event id → its `at` (grow-only).
    public var tombs: [String: String]
    public var pendingReviews: [String]
    public var pendingTombs: [String]
    /// Content hashes confirmed present in Cloud Storage for the bound account.
    public var uploadedMediaHashes: Set<String>

    public init(deviceId: String, bound: Bool = false, tombs: [String: String] = [:], pendingReviews: [String] = [],
                pendingTombs: [String] = [], uploadedMediaHashes: Set<String> = []) {
        self.deviceId = deviceId
        self.bound = bound
        self.tombs = tombs
        self.pendingReviews = pendingReviews
        self.pendingTombs = pendingTombs
        self.uploadedMediaHashes = uploadedMediaHashes
    }
}

/// Everything the merge needs: records (with metadata), the review log, settings and the ledger.
public struct SyncSnapshot: Sendable, Hashable {
    public var ledger: SyncLedger
    public var records: [RecordKey: StoredRecord]
    /// Canonical review log (deduped, sorted by `(at, id)`).
    public var events: [ReviewEvent]
    /// Synced settings (nil until the user or a pull provides any).
    public var settings: UserSettings?

    public init(ledger: SyncLedger, records: [RecordKey: StoredRecord] = [:], events: [ReviewEvent] = [], settings: UserSettings? = nil) {
        self.ledger = ledger
        self.records = records
        self.events = events
        self.settings = settings
    }

    /// Live media manifests by filename.
    public var mediaManifests: [String: MediaManifest] {
        var out: [String: MediaManifest] = [:]
        for (key, r) in records where key.collection == .media && r.isLive {
            if let m = MediaManifest(web: r.data.map(JSONValue.object)) { out[key.id] = m }
        }
        return out
    }
}

public struct SyncChanges: Sendable, Hashable {
    public var data = false
    public var events = false
    public var settings = false
    public init(data: Bool = false, events: Bool = false, settings: Bool = false) {
        self.data = data
        self.events = events
        self.settings = settings
    }
    public var any: Bool { data || events || settings }
}

public struct MergeOutcome: Sendable {
    public var snapshot: SyncSnapshot
    public var changed: SyncChanges
    /// Records whose data or metadata changed (to persist).
    public var touchedKeys: Set<RecordKey>
    /// Media filenames whose deletion won (local blobs to remove).
    public var removedMedia: Set<String>
}

public enum PushItem: Sendable, Hashable {
    case record(key: RecordKey, u: Double, dev: String, write: CloudWrite, bytes: Int)
    case bucket(reviewIds: [String], tombIds: [String], write: CloudWrite, bytes: Int)

    public var write: CloudWrite {
        switch self {
        case .record(_, _, _, let w, _), .bucket(_, _, let w, _): w
        }
    }

    public var bytes: Int {
        switch self {
        case .record(_, _, _, _, let b), .bucket(_, _, _, let b): b
        }
    }
}

public struct PushPlan: Sendable {
    public var items: [PushItem]
    /// Pending review ids that no longer need uploading.
    public var stale: [String]
    /// Dirty records with nothing to send; their flag is cleared.
    public var staleRecords: [RecordKey]
    /// Records too large for a Firestore document; left dirty and reported.
    public var oversize: [RecordKey]
}

public typealias ReviewSyncFilter = @Sendable (ReviewEvent) -> Bool

// MARK: - Merge core (port of src/sync/merge.ts)

/// Pure sync rules: change stamping, pull merge and push planning, identical to the web app's
/// `src/sync/merge.ts` so native and web devices converge on the same state.
public enum SyncMerge {
    static func nextU(_ now: Double, _ prev: RecordMeta?) -> Double { max(now, (prev?.u ?? 0) + 1) }

    static func hash(_ d: [String: JSONValue]) -> String { StableHash.hash(.object(d)) }

    // MARK: Stamping local changes

    /// Stamp a local create/update (`data`) or delete (`nil`) of one record. Returns false if
    /// nothing changed. Deleted records keep their last data locally (for restore).
    @discardableResult
    public static func stamp(_ snap: inout SyncSnapshot, key: RecordKey, data: [String: JSONValue]?, now: Double) -> Bool {
        let existing = snap.records[key]
        let m = existing?.meta
        let dev = snap.ledger.deviceId
        let fresh = snap.ledger.bound ? nextU(now, m) : SyncConstants.legacyU
        if let data {
            let h = hash(data)
            if let m, !m.del, m.h == h {
                if existing?.data != data { snap.records[key]?.data = data }
                return false
            }
            let u = (m == nil || m!.del) ? fresh : nextU(now, m)
            snap.records[key] = StoredRecord(key: key, data: data, meta: RecordMeta(u: u, dev: dev, h: h, dirty: true),
                                             createdAt: existing?.createdAt ?? now)
            return true
        }
        guard let existing, !existing.meta.del else { return false }
        snap.records[key] = StoredRecord(key: key, data: existing.data, meta: RecordMeta(u: fresh, dev: dev, h: "", del: true, dirty: true),
                                         createdAt: existing.createdAt)
        return true
    }

    /// Every settings field stamped with one version.
    static func uniformStamps(_ web: [String: JSONValue], u: Double, dev: String) -> [String: FieldStamp] {
        web.mapValues { FieldStamp(u: u, dev: dev, h: StableHash.hash($0)) }
    }

    /// `stampSettings`: only fields whose value changed get the new version.
    @discardableResult
    public static func stampSettings(_ snap: inout SyncSnapshot, _ settings: UserSettings, now: Double) -> Bool {
        let web = settings.webValue.objectValue ?? [:]
        let h = hash(web)
        let key = RecordKey.settings
        let dev = snap.ledger.deviceId
        let existing = snap.records[key]
        let m = existing?.meta
        snap.settings = settings
        if let m, m.h == h, !m.del, m.f != nil { return false }
        guard let m else {
            snap.records[key] = StoredRecord(key: key, data: web,
                                             meta: RecordMeta(u: SyncConstants.legacyU, dev: dev, h: h, f: uniformStamps(web, u: SyncConstants.legacyU, dev: dev)),
                                             createdAt: now)
            return true
        }
        if m.h == h, !m.del {
            var meta = m
            meta.f = uniformStamps(web, u: m.u, dev: m.dev)
            snap.records[key] = StoredRecord(key: key, data: web, meta: meta, createdAt: existing?.createdAt ?? now)
            return true
        }
        let u = nextU(now, m)
        let defaults = UserSettings.default.webValue.objectValue ?? [:]
        var f: [String: FieldStamp] = [:]
        var anyChanged = false
        for (k, v) in web {
            let fh = StableHash.hash(v)
            if let prev = m.f?[k], prev.h == fh {
                f[k] = prev
            } else if m.f?[k] == nil, m.f != nil, let def = defaults[k], fh == StableHash.hash(def) {
                f[k] = FieldStamp(u: SyncConstants.baselineU, dev: "", h: fh)
            } else {
                f[k] = FieldStamp(u: u, dev: dev, h: fh)
                anyChanged = true
            }
        }
        var meta = m
        if anyChanged {
            meta = RecordMeta(u: u, dev: dev, h: h, dirty: true, f: f)
        } else {
            meta.h = h
            meta.f = f
        }
        snap.records[key] = StoredRecord(key: key, data: web, meta: meta, createdAt: existing?.createdAt ?? now)
        return true
    }

    /// `stampEvents`: queue added reviews (while bound) and tombstone removed ones.
    public static func stampEvents(_ ledger: inout SyncLedger, added: [ReviewEvent], removed: [ReviewEvent], isSyncable: ReviewSyncFilter) {
        let add = added.filter(isSyncable), rem = removed.filter(isSyncable)
        if add.isEmpty && rem.isEmpty { return }
        var pending = OrderedIDs(ledger.pendingReviews), pendingTombs = OrderedIDs(ledger.pendingTombs)
        if ledger.bound { for e in add where ledger.tombs[e.id] == nil { pending.insert(e.id) } }
        for e in rem {
            ledger.tombs[e.id] = e.at
            pending.remove(e.id)
            if ledger.bound { pendingTombs.insert(e.id) }
        }
        ledger.pendingReviews = pending.items
        ledger.pendingTombs = pendingTombs.items
    }

    // MARK: Settings merge

    static func readFieldStamps(_ raw: JSONValue?) -> [String: FieldStamp]? {
        guard let o = raw?.objectValue else { return nil }
        var out: [String: FieldStamp] = [:]
        for (k, v) in o {
            if let u = v["u"]?.doubleValue, u.isFinite, let dev = v["dev"]?.stringValue { out[k] = FieldStamp(u: u, dev: dev, h: "") }
        }
        return out
    }

    /// Per-field last-writer-wins merge of the settings record (`mergeSettings`).
    public static func mergeSettings(
        local: (settings: UserSettings?, meta: RecordMeta?),
        remote: (u: Double, dev: String, d: [String: JSONValue], f: [String: FieldStamp]?),
        deviceId: String,
        device: UserSettings = .default
    ) -> (settings: UserSettings, meta: RecordMeta, changed: Bool) {
        let base = local.settings ?? UserSettings(web: .object(remote.d), device: device)
        let baseWeb = base.webValue.objectValue ?? [:]
        let localF = local.meta?.f ?? uniformStamps(baseWeb, u: local.meta?.u ?? -1, dev: local.meta?.dev ?? "")
        var values = baseWeb
        var f: [String: FieldStamp] = [:]
        var remoteMissing = false
        for k in baseWeb.keys {
            let mine = localF[k] ?? FieldStamp(u: -1, dev: "", h: StableHash.hash(values[k] ?? .null))
            guard let rv = remote.d[k] else {
                f[k] = mine
                if mine.u > SyncConstants.baselineU { remoteMissing = true }
                continue
            }
            var tmp = baseWeb
            tmp[k] = rv
            let v = UserSettings(web: .object(tmp), device: base).webValue[k] ?? .null
            let rs = remote.f?[k] ?? FieldStamp(u: remote.u, dev: remote.dev, h: "")
            let theirs = FieldStamp(u: rs.u, dev: rs.dev, h: StableHash.hash(v))
            let cmp = RecordMeta.compare((theirs.u, theirs.dev, theirs.h), (mine.u, mine.dev, mine.h))
            if cmp > 0 {
                values[k] = v
                f[k] = theirs
            } else {
                f[k] = mine
                if cmp < 0 && mine.u > SyncConstants.baselineU { remoteMissing = true }
            }
        }
        let settings = UserSettings(web: .object(values), device: base)
        let h = hash(settings.webValue.objectValue ?? [:])
        var top = (u: remote.u, dev: remote.dev, h: "")
        if let lm = local.meta, RecordMeta.compare(lm.version, top) >= 0 { top = lm.version }
        let fieldMax = f.values.reduce(0.0) { max($0, $1.u) }
        let meta = remoteMissing
            ? RecordMeta(u: max(top.u, fieldMax) + 1, dev: deviceId, h: h, dirty: true, f: f)
            : RecordMeta(u: max(top.u, fieldMax), dev: top.dev, h: h, f: f)
        let changed = local.settings.map { hash($0.webValue.objectValue ?? [:]) != h } ?? true
        return (settings, meta, changed)
    }

    // MARK: Review log

    /// Dedupe by id (first wins), sort by `(at, id)`, recompute `isNew` (`canonicalLog`).
    public static func canonicalLog(_ events: [ReviewEvent]) -> [ReviewEvent] {
        var seenIds = Set<String>()
        var keyed: [(e: ReviewEvent, ms: Double)] = []
        keyed.reserveCapacity(events.count)
        for e in events where seenIds.insert(e.id).inserted { keyed.append((e, e.atMillis ?? .infinity)) }
        keyed.sort { a, b in a.ms != b.ms ? a.ms < b.ms : JS.utf16Less(a.e.id, b.e.id) }
        var seenCards = Set<String>()
        return keyed.map { item in
            var e = item.e
            e.isNew = seenCards.insert(e.cardId).inserted
            return e
        }
    }

    /// UTC day of a review (`reviewBucket`).
    public static func reviewBucket(_ at: String) -> String {
        guard let t = JS.parseDate(at) else { return "unknown" }
        return String(JS.isoString(fromMillis: t).prefix(10))
    }

    /// Compact JSON exactly as the web writes it (`encodeReview`, keys in insertion order).
    public static func encodeReview(_ e: ReviewEvent) -> String {
        var out = "{\"c\":"
        JS.appendQuoted(e.cardId, to: &out)
        out += ",\"s\":"
        JS.appendQuoted(e.subjectId, to: &out)
        out += ",\"l\":"
        JS.appendQuoted(e.lessonId, to: &out)
        out += ",\"r\":"
        JS.appendQuoted(e.rating.webValue, to: &out)
        out += ",\"t\":"
        JS.appendQuoted(e.at, to: &out)
        out += ",\"ms\":" + JS.numberToString(Double(e.durationMs))
        if let r = e.retention { out += ",\"ret\":" + JS.numberToString(r) }
        if let fz = e.fuzz { out += ",\"fz\":" + (fz ? "true" : "false") }
        if let sd = e.scheduledDays { out += ",\"sd\":" + JS.numberToString(Double(sd)) }
        if let anki = e.anki, anki.objectValue != nil || anki.arrayValue != nil || (anki.boolValue ?? false) || anki.stringValue.map({ !$0.isEmpty }) == true || (anki.doubleValue.map { $0 != 0 } ?? false) {
            out += ",\"anki\":" + orderedAnki(anki)
        }
        if let src = e.source, !src.isEmpty {
            out += ",\"src\":"
            JS.appendQuoted(src, to: &out)
        }
        return out + "}"
    }

    /// Anki revlog objects are written `{ivl,lastIvl,factor,type}` like the importer creates them.
    static func orderedAnki(_ v: JSONValue) -> String {
        guard let o = v.objectValue else { return v.jsonString() }
        let order = ["ivl", "lastIvl", "factor", "type"]
        var out = "{"
        var first = true
        for k in order + o.keys.filter({ !order.contains($0) }).sorted(by: JS.utf16Less) {
            guard let value = o[k] else { continue }
            if !first { out += "," }
            first = false
            JS.appendQuoted(k, to: &out)
            out += ":" + value.jsonString()
        }
        return out + "}"
    }

    /// `decodeReview`
    public static func decodeReview(id: String, raw: JSONValue?) -> ReviewEvent? {
        guard let s = raw?.stringValue, let parsed = try? JSONValue.parse(s), let o = parsed.objectValue,
              let c = o.string("c"), let sId = o.string("s"), let l = o.string("l"),
              let rs = o.string("r"), let rating = Rating(webValue: rs),
              let t = o.string("t"), JS.parseDate(t) != nil else { return nil }
        let ms = o["ms"]?.doubleValue.flatMap { $0.isFinite ? $0 : nil } ?? 0
        var e = ReviewEvent(id: id, cardId: c, subjectId: sId, lessonId: l, rating: rating, at: t, durationMs: Int(ms), isNew: false)
        if let ret = o["ret"]?.doubleValue { e.retention = ret }
        if let fz = o["fz"]?.boolValue { e.fuzz = fz }
        if let sd = o["sd"]?.intValue, sd >= 1 { e.scheduledDays = sd }
        if let anki = o["anki"], ["ivl", "lastIvl", "factor", "type"].allSatisfy({ anki[$0]?.intValue != nil }) { e.anki = anki }
        if o.string("src") == "anki" { e.source = "anki" }
        return e
    }

    // MARK: Pull merge

    struct PulledRecord {
        var key: RecordKey
        var u: Double
        var dev: String
        var h: String
        var del: Bool
        var d: [String: JSONValue]?
    }

    static func readRecordDoc(_ doc: CloudDoc) -> PulledRecord? {
        guard let key = RecordKey(rawValue: doc.id), let u = doc.data["u"]?.doubleValue,
              let dev = doc.data["dev"]?.stringValue, let h = doc.data["h"]?.stringValue else { return nil }
        let del = doc.data["del"]?.boolValue == true
        let d = doc.data["d"]?.objectValue
        if !del && d == nil { return nil }
        return PulledRecord(key: key, u: u, dev: dev, h: h, del: del, d: del ? nil : d)
    }

    /// Merge pulled docs (`mergePulled`). `full` = the pull covered the whole cloud state (first
    /// sync of this account on this device): anything local the cloud lacks is queued for upload.
    public static func mergePulled(
        _ state: SyncSnapshot,
        records pulledRecords: [CloudDoc],
        reviews pulledReviews: [CloudDoc],
        full: Bool,
        isSyncable: ReviewSyncFilter,
        now: Double = Date().millis
    ) -> MergeOutcome {
        var snap = state
        var changed = SyncChanges()
        var touched = Set<RecordKey>()
        var removedMedia = Set<String>()
        var seen = Set<RecordKey>()
        let deviceId = snap.ledger.deviceId

        func joining(_ r: PulledRecord, _ local: RecordMeta?) -> Bool {
            guard full, let local else { return false }
            return local.u <= SyncConstants.legacyU && r.u >= SyncConstants.legacyU && (r.dev != local.dev || r.h != local.h)
        }

        for doc in pulledRecords {
            guard let r = readRecordDoc(doc) else { continue }
            seen.insert(r.key)
            let existing = snap.records[r.key]
            let local = existing?.meta
            let createdAt = existing?.createdAt ?? now

            if r.key.collection == .settings {
                guard r.key == .settings, let d = r.d else { continue }
                let merged = mergeSettings(local: (snap.settings, local), remote: (r.u, r.dev, d, readFieldStamps(doc.data["f"])),
                                           deviceId: deviceId, device: snap.settings ?? .default)
                snap.records[r.key] = StoredRecord(key: r.key, data: merged.settings.webValue.objectValue, meta: merged.meta, createdAt: createdAt)
                touched.insert(r.key)
                if merged.changed {
                    snap.settings = merged.settings
                    changed.settings = true
                }
                continue
            }

            if r.key.collection == .media {
                let manifest = r.del ? nil : MediaManifest(web: r.d.map(JSONValue.object))
                if !r.del && manifest == nil { continue }
                let cmp = (local == nil || joining(r, local)) ? 1 : RecordMeta.compare((r.u, r.dev, r.h), local!.version)
                if cmp > 0 {
                    let data = manifest?.webValue.objectValue ?? existing?.data
                    snap.records[r.key] = StoredRecord(
                        key: r.key, data: data,
                        meta: RecordMeta(u: r.u, dev: r.dev, h: manifest.map { StableHash.hash($0.webValue) } ?? "", del: r.del),
                        createdAt: createdAt)
                    touched.insert(r.key)
                    if r.del, existing?.isLive == true {
                        removedMedia.insert(r.key.id)
                        changed.data = true
                    } else if !r.del {
                        changed.data = true
                    }
                } else if cmp < 0 {
                    if local!.u > SyncConstants.baselineU, !local!.dirty {
                        snap.records[r.key]?.meta.dirty = true
                        touched.insert(r.key)
                    }
                } else if local!.dirty {
                    snap.records[r.key]?.meta.dirty = false
                    touched.insert(r.key)
                }
                continue
            }

            let cmp = (local == nil || joining(r, local)) ? 1 : RecordMeta.compare((r.u, r.dev, r.h), local!.version)
            if cmp > 0 {
                let prevLive = existing?.isLive == true ? existing?.data : nil
                if r.del {
                    snap.records[r.key] = StoredRecord(key: r.key, data: existing?.data,
                                                       meta: RecordMeta(u: r.u, dev: r.dev, h: "", del: true), createdAt: createdAt)
                    if prevLive != nil { changed.data = true }
                } else {
                    var payload = r.d!
                    var meta = RecordMeta(u: r.u, dev: r.dev, h: hash(payload))
                    if r.key.collection == .card, let prev = prevLive {
                        // A legacy replacement can omit status. Explicit false, zero and null still win.
                        var carried = false
                        for field in ["suspended", "flag", "buriedUntil"] where payload[field] == nil {
                            if let v = prev[field] {
                                payload[field] = v
                                carried = true
                            }
                        }
                        if carried {
                            meta = RecordMeta(u: nextU(r.u, meta), dev: deviceId, h: hash(payload), dirty: true)
                        }
                    }
                    if prevLive == nil || hash(prevLive!) != hash(payload) { changed.data = true }
                    snap.records[r.key] = StoredRecord(key: r.key, data: payload, meta: meta, createdAt: createdAt)
                }
                touched.insert(r.key)
            } else if cmp < 0 {
                if local!.u > SyncConstants.baselineU, !local!.dirty {
                    snap.records[r.key]?.meta.dirty = true // repair a stale cloud doc
                    touched.insert(r.key)
                }
            } else if local!.dirty {
                snap.records[r.key]?.meta.dirty = false // the cloud already holds exactly this version
                touched.insert(r.key)
            }
        }

        if full {
            for (key, rec) in snap.records where !seen.contains(key) && rec.meta.u > SyncConstants.baselineU && !rec.meta.dirty {
                snap.records[key]?.meta.dirty = true
                touched.insert(key)
            }
        }

        // Reviews: grow-only union minus grow-only tombstones.
        var byId: [String: ReviewEvent] = [:]
        for e in snap.events where byId[e.id] == nil { byId[e.id] = e }
        var cloudE = Set<String>(), cloudD = Set<String>()
        for doc in pulledReviews {
            let e = doc.data["e"]?.objectValue ?? [:]
            let d = doc.data["d"]?.objectValue ?? [:]
            for (id, flag) in d where flag.boolValue == true {
                cloudD.insert(id)
                if (snap.ledger.tombs[id] ?? "").isEmpty {
                    snap.ledger.tombs[id] = byId[id]?.at ?? decodeReview(id: id, raw: e[id])?.at ?? doc.id
                }
                if byId.removeValue(forKey: id) != nil { changed.events = true }
            }
            for (id, raw) in e {
                cloudE.insert(id)
                if !(snap.ledger.tombs[id] ?? "").isEmpty || byId[id] != nil { continue }
                if let ev = decodeReview(id: id, raw: raw) {
                    byId[id] = ev
                    changed.events = true
                }
            }
        }
        var pending = OrderedIDs(snap.ledger.pendingReviews.filter { !cloudE.contains($0) && (snap.ledger.tombs[$0] ?? "").isEmpty })
        var pendingTombs = OrderedIDs(snap.ledger.pendingTombs.filter { !cloudD.contains($0) })
        if full {
            for ev in snap.events where byId[ev.id] != nil && !cloudE.contains(ev.id) && isSyncable(ev) { pending.insert(ev.id) }
            for id in snap.ledger.tombs.keys.sorted(by: JS.utf16Less) where !cloudD.contains(id) { pendingTombs.insert(id) }
        }
        snap.ledger.pendingReviews = pending.items
        snap.ledger.pendingTombs = pendingTombs.items
        if changed.events { snap.events = canonicalLog(Array(byId.values)) }

        return MergeOutcome(snapshot: snap, changed: changed, touchedKeys: touched, removedMedia: removedMedia)
    }

    // MARK: Push planning

    /// `planPush`
    public static func planPush(_ state: SyncSnapshot, isSyncable: ReviewSyncFilter, readyMediaHashes: Set<String>? = nil, onlyMedia: Bool = false) -> PushPlan {
        var records: [(rank: Int, key: RecordKey, item: PushItem)] = []
        var oversize: [RecordKey] = [], staleRecords: [RecordKey] = []
        for (key, rec) in state.records {
            let m = rec.meta
            guard m.dirty, m.u > SyncConstants.baselineU else { continue }
            if onlyMedia && key.collection != .media { continue }
            var d: JSONValue = .null
            if !m.del {
                switch key.collection {
                case .settings:
                    guard let s = state.settings else { staleRecords.append(key); continue }
                    d = s.webValue
                case .media:
                    guard let manifest = MediaManifest(web: rec.data.map(JSONValue.object)) else { staleRecords.append(key); continue }
                    if let ready = readyMediaHashes, !ready.contains(manifest.hash) { continue }
                    d = manifest.webValue
                default:
                    guard let data = rec.data else { staleRecords.append(key); continue }
                    d = .object(data)
                }
            }
            var data: [String: JSONValue] = [
                "c": .string(key.collection.rawValue), "id": .string(key.id), "u": .number(m.u), "dev": .string(m.dev), "h": .string(m.h), "d": d,
            ]
            if m.del { data["del"] = .bool(true) }
            if key.collection == .settings, let f = m.f {
                data["f"] = .object(f.mapValues { .object(["u": .number($0.u), "dev": .string($0.dev)]) })
            }
            let bytes = JSONValue.object(data).jsonString().utf16.count
            if bytes > SyncConstants.maxRecordBytes { oversize.append(key); continue }
            let write = CloudWrite(collection: .records, id: key.rawValue, data: data, merge: false)
            records.append((key.collection.rank, key, .record(key: key, u: m.u, dev: m.dev, write: write, bytes: bytes)))
        }
        records.sort { a, b in a.rank != b.rank ? a.rank < b.rank : a.key < b.key }
        let recordItems = records.map(\.item)
        if onlyMedia { return PushPlan(items: recordItems, stale: [], staleRecords: staleRecords, oversize: oversize) }

        var byId: [String: ReviewEvent] = [:]
        for e in state.events where byId[e.id] == nil { byId[e.id] = e }
        struct Bucket { var e: [String: JSONValue] = [:]; var d: [String: JSONValue] = [:]; var reviewIds: [String] = []; var tombIds: [String] = [] }
        var buckets: [String: Bucket] = [:]
        var stale: [String] = []
        for id in state.ledger.pendingReviews {
            guard let ev = byId[id], isSyncable(ev), (state.ledger.tombs[id] ?? "").isEmpty else { stale.append(id); continue }
            let day = reviewBucket(ev.at)
            buckets[day, default: Bucket()].e[id] = .string(encodeReview(ev))
            buckets[day, default: Bucket()].reviewIds.append(id)
        }
        for id in state.ledger.pendingTombs {
            let day = reviewBucket(state.ledger.tombs[id] ?? "")
            buckets[day, default: Bucket()].d[id] = .bool(true)
            buckets[day, default: Bucket()].tombIds.append(id)
        }
        let reviewItems: [PushItem] = buckets.keys.sorted(by: JS.utf16Less).map { day in
            let b = buckets[day]!
            var data: [String: JSONValue] = [:]
            if !b.reviewIds.isEmpty { data["e"] = .object(b.e) }
            if !b.tombIds.isEmpty { data["d"] = .object(b.d) }
            let bytes = JSONValue.object(data).jsonString().utf16.count
            return .bucket(reviewIds: b.reviewIds, tombIds: b.tombIds, write: CloudWrite(collection: .reviews, id: day, data: data, merge: true), bytes: bytes)
        }
        return PushPlan(items: recordItems + reviewItems, stale: stale, staleRecords: staleRecords, oversize: oversize)
    }

    /// Split into batches of at most 500 writes and ~8 MB (`chunk`).
    public static func chunk(_ items: [PushItem], maxWrites: Int = SyncConstants.maxBatchWrites, maxBytes: Int = SyncConstants.maxBatchBytes) -> [[PushItem]] {
        var out: [[PushItem]] = []
        var cur: [PushItem] = []
        var size = 0
        for item in items {
            if !cur.isEmpty && (cur.count >= maxWrites || size + item.bytes > maxBytes) {
                out.append(cur)
                cur = []
                size = 0
            }
            cur.append(item)
            size += item.bytes
        }
        if !cur.isEmpty { out.append(cur) }
        return out
    }

    /// Clear exactly what a committed batch confirmed, and only if unchanged since it was sent.
    /// Returns the record keys whose metadata changed.
    @discardableResult
    public static func markPushed(_ snap: inout SyncSnapshot, items: [PushItem], stale: [String] = [], staleRecords: [RecordKey] = []) -> Set<RecordKey> {
        var touched = Set<RecordKey>()
        for key in staleRecords where snap.records[key]?.meta.dirty == true {
            snap.records[key]?.meta.dirty = false
            touched.insert(key)
        }
        var doneReviews = Set(stale), doneTombs = Set<String>()
        for item in items {
            switch item {
            case .record(let key, let u, let dev, _, _):
                if let m = snap.records[key]?.meta, m.dirty, m.u == u, m.dev == dev {
                    snap.records[key]?.meta.dirty = false
                    touched.insert(key)
                }
            case .bucket(let reviewIds, let tombIds, _, _):
                doneReviews.formUnion(reviewIds)
                doneTombs.formUnion(tombIds)
            }
        }
        snap.ledger.pendingReviews.removeAll { doneReviews.contains($0) }
        snap.ledger.pendingTombs.removeAll { doneTombs.contains($0) }
        return touched
    }

    /// Number of changes waiting for upload (`pendingCount`).
    public static func pendingCount(_ snap: SyncSnapshot, includeMedia: Bool = true) -> Int {
        var n = snap.ledger.pendingReviews.count + snap.ledger.pendingTombs.count
        for (key, r) in snap.records where r.meta.dirty && r.meta.u > SyncConstants.baselineU {
            if !includeMedia && !r.meta.del && key.collection == .media { continue }
            n += 1
        }
        return n
    }
}

/// Insertion-ordered id set (JS `Set` semantics).
struct OrderedIDs {
    private(set) var items: [String] = []
    private var set: Set<String> = []

    init(_ ids: [String]) {
        for id in ids { insert(id) }
    }

    mutating func insert(_ id: String) {
        if set.insert(id).inserted { items.append(id) }
    }

    mutating func remove(_ id: String) {
        if set.remove(id) != nil { items.removeAll { $0 == id } }
    }
}
