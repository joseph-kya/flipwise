import Foundation

/// Record collections synced under `users/{uid}/records/{collection}~{encodedId}`.
public enum RecordCollection: String, Codable, CaseIterable, Sendable, Hashable {
    case subject, deck, card, settings, media

    /// Push order: settings → subjects → decks → cards → media.
    var rank: Int {
        switch self {
        case .settings: 0
        case .subject: 1
        case .deck: 2
        case .card: 3
        case .media: 4
        }
    }
}

/// `${collection}~${encodeURIComponent(id)}`, also the Firestore document id.
public struct RecordKey: Hashable, Sendable, Codable, Comparable, CustomStringConvertible {
    public let collection: RecordCollection
    public let id: String

    public init(_ collection: RecordCollection, _ id: String) {
        self.collection = collection
        self.id = id
    }

    public var rawValue: String { "\(collection.rawValue)~\(JS.encodeURIComponent(id))" }
    public var description: String { rawValue }

    /// `parseRecordKey`
    public init?(rawValue: String) {
        guard let tilde = rawValue.firstIndex(of: "~"), tilde != rawValue.startIndex,
              let c = RecordCollection(rawValue: String(rawValue[..<tilde])),
              let id = JS.decodeURIComponent(String(rawValue[rawValue.index(after: tilde)...])) else { return nil }
        self.init(c, id)
    }

    public static let settings = RecordKey(.settings, "appearance")

    public static func < (a: RecordKey, b: RecordKey) -> Bool { JS.utf16Less(a.rawValue, b.rawValue) }
}

/// Version of one settings field.
public struct FieldStamp: Codable, Hashable, Sendable {
    public var u: Double
    public var dev: String
    public var h: String

    public init(u: Double, dev: String, h: String) {
        self.u = u
        self.dev = dev
        self.h = h
    }
}

/// Per-record sync metadata (`RecMeta`).
public struct RecordMeta: Codable, Hashable, Sendable {
    /// Hybrid logical clock (ms): `max(now, previous.u + 1)`.
    public var u: Double
    public var dev: String
    public var h: String
    public var del: Bool
    /// Local version not yet confirmed in the cloud (the durable outbox flag).
    public var dirty: Bool
    /// Settings only: per-field versions.
    public var f: [String: FieldStamp]?

    public init(u: Double, dev: String, h: String, del: Bool = false, dirty: Bool = false, f: [String: FieldStamp]? = nil) {
        self.u = u
        self.dev = dev
        self.h = h
        self.del = del
        self.dirty = dirty
        self.f = f
    }

    /// Total order `(u, dev, h)`.
    static func compare(_ a: (u: Double, dev: String, h: String), _ b: (u: Double, dev: String, h: String)) -> Int {
        if a.u != b.u { return a.u < b.u ? -1 : 1 }
        if a.dev != b.dev { return JS.utf16Less(a.dev, b.dev) ? -1 : 1 }
        if a.h != b.h { return JS.utf16Less(a.h, b.h) ? -1 : 1 }
        return 0
    }

    var version: (u: Double, dev: String, h: String) { (u, dev, h) }
}

/// A locally stored record: data (`d`) plus metadata. Deleted records keep their last data so the
/// native app can offer "restore" (the cloud tombstone itself carries `d: null`).
public struct StoredRecord: Hashable, Sendable {
    public var key: RecordKey
    public var data: [String: JSONValue]?
    public var meta: RecordMeta
    public var createdAt: Double

    public init(key: RecordKey, data: [String: JSONValue]?, meta: RecordMeta, createdAt: Double) {
        self.key = key
        self.data = data
        self.meta = meta
        self.createdAt = createdAt
    }

    public var isLive: Bool { !meta.del && data != nil }
}

/// Sync constants (`src/sync/merge.ts`).
public enum SyncConstants {
    public static let maxBatchWrites = 500
    public static let maxBatchBytes = 8_000_000
    public static let maxRecordBytes = 900_000
    /// Records that existed before sync: lose to any real cloud version.
    public static let legacyU: Double = 1
    /// Never uploaded; loses to anything.
    public static let baselineU: Double = 0
    public static let skewWindowMs: Double = 2 * 60_000
}

// MARK: - Model ⇄ record codec

/// Converts between native models and the web's decomposed record payloads (`d`).
///
/// Encoding is *base-diffed*: the previous payload is the starting point and only fields whose
/// value actually changed are rewritten, so fields the native app does not model (or optional
/// fields the web left absent) survive untouched and unchanged records keep their hash.
public enum RecordCodec {
    // MARK: Subject

    static let subjectKeys: Set<String> = ["id", "name", "collectionLabel", "dailyNew", "study", "requireLectureRead", "pos", "total", "lectures"]

    public static func subject(id: String, data d: [String: JSONValue], meta: RecordMeta?, createdAt: Double) -> Subject {
        Subject(
            id: id,
            name: d.string("name") ?? id,
            collectionLabel: d.string("collectionLabel"),
            dailyNew: d.int("dailyNew"),
            study: StudyLimits(web: d["study"]),
            requireLectureRead: d.bool("requireLectureRead") ?? false,
            sortOrder: d.int("pos") ?? 0,
            createdAt: Date(millis: createdAt),
            updatedAt: updatedAt(meta, createdAt),
            deletedAt: meta?.del == true ? updatedAt(meta, createdAt) : nil,
            additionalFields: d.filter { !subjectKeys.contains($0.key) }
        )
    }

    public static func encode(_ s: Subject, base: [String: JSONValue]?) -> [String: JSONValue] {
        var d = base ?? [:]
        let old = base.map { subject(id: s.id, data: $0, meta: nil, createdAt: 0) }
        d["id"] = .string(s.id)
        if old?.name != s.name || d["name"] == nil { d["name"] = .string(s.name) }
        if old?.collectionLabel != s.collectionLabel { d["collectionLabel"] = s.collectionLabel.map { .string($0) } }
        if old?.dailyNew != s.dailyNew { d["dailyNew"] = s.dailyNew.map { JSONValue($0) } }
        if old?.study != s.study { d["study"] = s.study.map(\.webValue) }
        if old?.requireLectureRead != s.requireLectureRead { d["requireLectureRead"] = s.requireLectureRead ? .bool(true) : nil }
        if old?.sortOrder != s.sortOrder || d["pos"] == nil { d["pos"] = JSONValue(s.sortOrder) }
        applyAdditional(&d, s.additionalFields, known: subjectKeys)
        d["total"] = nil
        d["lectures"] = nil
        return d
    }

    // MARK: Deck

    static let deckKeys: Set<String> = ["id", "title", "subjectId", "pos", "study", "read", "cards", "description", "parentDeckId"]

    public static func deck(id: String, data d: [String: JSONValue], meta: RecordMeta?, createdAt: Double) -> Deck {
        let split = Deck.split(id)
        let study = StudyLimits(web: d["study"])
        return Deck(
            id: id,
            name: d.string("title") ?? d.string("id") ?? split.lectureId,
            subjectId: d.string("subjectId") ?? split.subjectId,
            parentDeckId: d.string("parentDeckId"),
            description: d.string("description"),
            createdAt: Date(millis: createdAt),
            updatedAt: updatedAt(meta, createdAt),
            deletedAt: meta?.del == true ? updatedAt(meta, createdAt) : nil,
            newCardsPerDay: study?.newPerDay,
            maxReviewsPerDay: study?.reviewsPerDay,
            sortOrder: d.int("pos") ?? 0,
            lectureId: d.string("id") ?? split.lectureId,
            studyPreset: study?.preset,
            targetDate: study?.targetDate,
            read: d.bool("read") ?? false,
            additionalFields: d.filter { !deckKeys.contains($0.key) }
        )
    }

    public static func encode(_ deck: Deck, base: [String: JSONValue]?) -> [String: JSONValue] {
        var d = base ?? [:]
        let old = base.map { self.deck(id: deck.id, data: $0, meta: nil, createdAt: 0) }
        d["id"] = .string(deck.lectureId)
        if old?.name != deck.name || d["title"] == nil { d["title"] = .string(deck.name) }
        d["subjectId"] = .string(deck.subjectId ?? Deck.split(deck.id).subjectId)
        if old?.study != deck.study { d["study"] = deck.study.map(\.webValue) }
        if old?.read != deck.read { d["read"] = deck.read ? .bool(true) : nil }
        if old?.description != deck.description { d["description"] = deck.description.map { .string($0) } }
        if old?.parentDeckId != deck.parentDeckId { d["parentDeckId"] = deck.parentDeckId.map { .string($0) } }
        if old?.sortOrder != deck.sortOrder || d["pos"] == nil { d["pos"] = JSONValue(deck.sortOrder) }
        applyAdditional(&d, deck.additionalFields, known: deckKeys)
        d["cards"] = nil
        return d
    }

    // MARK: Card

    static let cardKeys: Set<String> = [
        "id", "stableId", "front", "back", "tags", "flag", "suspended", "buriedUntil", "guid", "ord", "queuePosition",
        "source", "deckPath", "subjectId", "lessonId", "pos",
    ]

    public static func card(id: String, data d: [String: JSONValue], meta: RecordMeta?, createdAt: Double, calendar: StudyCalendar) -> Card {
        let subjectId = d.string("subjectId") ?? ""
        let lessonId = d.string("lessonId") ?? ""
        let ankiQueue = d["ankiSchedule"]?["queue"]?.intValue
        let suspended = d.bool("suspended") ?? (ankiQueue == -1)
        let buriedDay = d.string("buriedUntil")
        let created = Date(millis: createdAt)
        return Card(
            id: id,
            deckId: Deck.makeId(subjectId: subjectId, lectureId: lessonId),
            front: d.string("front") ?? "",
            back: d.string("back") ?? "",
            tags: d.stringArray("tags") ?? [],
            due: created,
            flag: CardFlag(webValue: d.int("flag")),
            suspended: suspended,
            buriedUntil: buriedDay.map { calendar.startOfStudyDay($0) },
            createdAt: created,
            updatedAt: updatedAt(meta, createdAt),
            deletedAt: meta?.del == true ? updatedAt(meta, createdAt) : nil,
            guid: d.string("guid"),
            ord: d.int("ord"),
            queuePosition: d.int("queuePosition"),
            source: d.string("source"),
            deckPath: d.string("deckPath"),
            localId: d.string("id") ?? id,
            sortOrder: d.int("pos") ?? 0,
            buriedUntilDay: buriedDay,
            additionalFields: d.filter { !cardKeys.contains($0.key) }
        )
    }

    public static func encode(_ card: Card, base: [String: JSONValue]?, calendar: StudyCalendar) -> [String: JSONValue] {
        var d = base ?? [:]
        let old = base.map { self.card(id: card.id, data: $0, meta: nil, createdAt: 0, calendar: calendar) }
        if old?.localId != card.localId || d["id"] == nil { d["id"] = .string(card.localId) }
        let compositeId = "\(card.subjectId)/\(card.lectureId)/\(card.localId)"
        if d["stableId"] != nil || card.localId != card.id || (base == nil && card.id != compositeId) {
            d["stableId"] = .string(card.id)
        }
        if old?.front != card.front || d["front"] == nil { d["front"] = .string(card.front) }
        if old?.back != card.back || d["back"] == nil { d["back"] = .string(card.back) }
        if old?.tags != card.tags { d["tags"] = JSONValue(card.tags) }
        if old?.flag != card.flag { d["flag"] = JSONValue(card.flag.rawValue) }
        if old?.suspended != card.suspended { d["suspended"] = .bool(card.suspended) }
        if old?.buriedUntil != card.buriedUntil {
            d["buriedUntil"] = card.buriedUntil.map { .string(calendar.studyDay($0)) } ?? .null
        } else if old?.buriedUntilDay != card.buriedUntilDay {
            d["buriedUntil"] = card.buriedUntilDay.map { .string($0) } ?? .null
        }
        if old?.guid != card.guid { d["guid"] = card.guid.map { .string($0) } }
        if old?.ord != card.ord { d["ord"] = card.ord.map { JSONValue($0) } }
        if old?.queuePosition != card.queuePosition { d["queuePosition"] = card.queuePosition.map { JSONValue($0) } }
        if old?.source != card.source { d["source"] = card.source.map { .string($0) } }
        if old?.deckPath != card.deckPath { d["deckPath"] = card.deckPath.map { .string($0) } }
        d["subjectId"] = .string(card.subjectId)
        d["lessonId"] = .string(card.lectureId)
        if old?.sortOrder != card.sortOrder || d["pos"] == nil { d["pos"] = JSONValue(card.sortOrder) }
        applyAdditional(&d, card.additionalFields, known: cardKeys)
        return d
    }

    // MARK: Helpers

    static func applyAdditional(_ d: inout [String: JSONValue], _ extra: [String: JSONValue], known: Set<String>) {
        for key in Array(d.keys) where !known.contains(key) && extra[key] == nil { d[key] = nil }
        for (k, v) in extra where !known.contains(k) { d[k] = v }
    }

    static func updatedAt(_ meta: RecordMeta?, _ createdAt: Double) -> Date {
        guard let u = meta?.u, u > 1_000_000_000 else { return Date(millis: createdAt) }
        return Date(millis: u)
    }
}

// MARK: - Media manifests

/// `MediaManifest`: `records/media~<filename>` → `{ hash, filename, size, mime, refs }`.
public struct MediaManifest: Codable, Hashable, Sendable {
    public var hash: String
    public var filename: String
    public var size: Int
    public var mime: String
    public var refs: [String]

    public init(hash: String, filename: String, size: Int, mime: String, refs: [String]) {
        self.hash = hash
        self.filename = filename
        self.size = size
        self.mime = mime
        self.refs = Array(Set(refs)).sorted(by: JS.utf16Less)
    }

    public static let maxBytes = 20 * 1024 * 1024

    static let mimeByExtension: [String: String] = [
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
        "svg": "image/svg+xml", "avif": "image/avif", "mp3": "audio/mpeg", "wav": "audio/wav", "ogg": "audio/ogg",
        "oga": "audio/ogg", "m4a": "audio/mp4", "aac": "audio/aac", "flac": "audio/flac", "opus": "audio/opus",
        "webm": "audio/webm",
    ]

    public static func mediaType(_ filename: String) -> String {
        let ext = filename.split(separator: ".").last.map { $0.lowercased() } ?? ""
        return mimeByExtension[ext] ?? "application/octet-stream"
    }

    public static func build(filename: String, bytes: Data, refs: [String]) -> MediaManifest {
        MediaManifest(hash: SHA256.hex(bytes), filename: filename, size: bytes.count, mime: mediaType(filename), refs: refs)
    }

    /// `parseMediaManifest`
    public init?(web value: JSONValue?) {
        guard let o = value?.objectValue, let hash = o.string("hash"), hash.utf8.count == 64,
              hash.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }),
              let filename = o.string("filename"), !filename.isEmpty, let size = o.int("size"), size >= 0,
              let mime = o.string("mime"), !mime.isEmpty else { return nil }
        let refs = o["refs"]?.arrayValue.flatMap { arr in arr.allSatisfy { $0.stringValue != nil } ? arr.compactMap(\.stringValue) : nil } ?? []
        self.init(hash: hash, filename: filename, size: size, mime: mime, refs: refs)
    }

    public var webValue: JSONValue {
        .object(["hash": .string(hash), "filename": .string(filename), "size": JSONValue(size), "mime": .string(mime), "refs": JSONValue(refs)])
    }

    /// Local media file names referenced in card HTML (`extractMediaNames`): `<img src>` and
    /// `[sound:…]`, HTML-entity and URI decoded, external URLs skipped, de-duplicated in order.
    public static func extractNames(_ text: String) -> [String] {
        var out: [String] = []
        var seen = Set<String>()
        let ns = text as NSString
        func add(_ raw: String) {
            guard let name = normalizeRef(raw), seen.insert(name).inserted else { return }
            out.append(name)
        }
        for m in imgRegex.matches(in: text) {
            for i in 1...3 where m.range(at: i).location != NSNotFound {
                add(ns.substring(with: m.range(at: i)))
                break
            }
        }
        for m in soundRegex.matches(in: text) where m.range(at: 1).location != NSNotFound {
            add(ns.substring(with: m.range(at: 1)))
        }
        return out
    }

    /// Card id → referenced media, for the texts of one card (`collectMediaRefs`).
    public static func referencedNames(in texts: [String]) -> [String] {
        var out: [String] = []
        var seen = Set<String>()
        for t in texts where t.contains("<img") || t.contains("<IMG") || t.contains("[sound:") {
            for name in extractNames(t) where seen.insert(name).inserted { out.append(name) }
        }
        return out
    }

    static let imgRegex = PatternMatcher(#"<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))"#, caseInsensitive: true)
    static let soundRegex = PatternMatcher(#"\[sound:([^\]]+)\]"#, caseInsensitive: true)
    static let externalRegex = PatternMatcher(#"^(?:https?:|data:|blob:|mailto:|obsidian:)"#, caseInsensitive: true)

    static func normalizeRef(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "&amp;", with: "&", options: .caseInsensitive)
            .replacingOccurrences(of: "&quot;", with: "\"", options: .caseInsensitive)
            .replacingOccurrences(of: "&#39;", with: "'", options: .caseInsensitive)
            .replacingOccurrences(of: "&apos;", with: "'", options: .caseInsensitive)
        if trimmed.isEmpty { return nil }
        if externalRegex.test(trimmed) { return nil }
        return JS.decodeURIComponent(trimmed) ?? trimmed
    }
}
