import Foundation

/// A library in the web's `ImportedData` shape: courses (`subjects`) containing lectures
/// containing cards, all kept as raw JSON objects so every field survives (Anki `fields`,
/// `extra`, `ankiSchedule`, `template`, unknown future fields…).
public struct ImportPackage: Sendable, Hashable {
    public var subjects: [[String: JSONValue]]
    public var media: [String: Data]
    public var packageName: String
    public var revlog: [ReviewEvent]
    public var warnings: [String]

    public init(subjects: [[String: JSONValue]], media: [String: Data] = [:], packageName: String = "Synced",
                revlog: [ReviewEvent] = [], warnings: [String] = []) {
        self.subjects = subjects
        self.media = media
        self.packageName = packageName
        self.revlog = revlog
        self.warnings = warnings
    }

    /// `notes`: distinct note ids (guid, else card id).
    public var noteCount: Int {
        var ids = Set<String>()
        for s in subjects {
            for l in s["lectures"]?.arrayValue ?? [] {
                for c in l["cards"]?.arrayValue ?? [] {
                    if let id = c["guid"]?.stringValue ?? c["id"]?.stringValue { ids.insert(id) }
                }
            }
        }
        return ids.count
    }

    public var cardCount: Int {
        subjects.reduce(0) { n, s in n + (s["lectures"]?.arrayValue ?? []).reduce(0) { $0 + ($1["cards"]?.arrayValue?.count ?? 0) } }
    }

    /// `stableCardId`
    public static func stableCardId(subjectId: String, lectureId: String, card: [String: JSONValue]) -> String {
        card.string("stableId") ?? "\(subjectId)/\(lectureId)/\(card.string("id") ?? "")"
    }

    /// `decompose`: one record payload per subject, lecture and card (placeholders excluded).
    public func decompose() -> [RecordKey: [String: JSONValue]] {
        var out: [RecordKey: [String: JSONValue]] = [:]
        for (si, subject) in subjects.enumerated() {
            guard let sid = subject.string("id") else { continue }
            if subject.bool("syncPlaceholder") != true {
                var d = subject
                d["lectures"] = nil
                d["total"] = nil
                d["pos"] = JSONValue(si)
                out[RecordKey(.subject, sid)] = d
            }
            for (li, lectureValue) in (subject["lectures"]?.arrayValue ?? []).enumerated() {
                guard var lecture = lectureValue.objectValue, let lid = lecture.string("id") else { continue }
                let deckId = Deck.makeId(subjectId: sid, lectureId: lid)
                let cards = lecture["cards"]?.arrayValue ?? []
                if lecture.bool("syncPlaceholder") != true {
                    lecture["cards"] = nil
                    lecture["subjectId"] = .string(sid)
                    lecture["pos"] = JSONValue(li)
                    out[RecordKey(.deck, deckId)] = lecture
                }
                for (ci, cardValue) in cards.enumerated() {
                    guard var card = cardValue.objectValue else { continue }
                    let id = Self.stableCardId(subjectId: sid, lectureId: lid, card: card)
                    card["subjectId"] = .string(sid)
                    card["lessonId"] = .string(lid)
                    card["pos"] = JSONValue(ci)
                    out[RecordKey(.card, id)] = card
                }
            }
        }
        return out
    }

    /// `materialize`: live records back into the nested library (placeholders for orphans).
    public static func materialize(records: [RecordKey: [String: JSONValue]], packageName: String = "Synced",
                                   media: [String: Data] = [:]) -> ImportPackage {
        func pos(_ d: [String: JSONValue]) -> Double { d.double("pos") ?? 0 }
        func byPos(_ a: (RecordKey, [String: JSONValue]), _ b: (RecordKey, [String: JSONValue])) -> Bool {
            let pa = pos(a.1), pb = pos(b.1)
            return pa != pb ? pa < pb : JS.utf16Less(a.0.id, b.0.id)
        }
        let subjects = records.filter { $0.key.collection == .subject }.map { ($0.key, $0.value) }.sorted(by: byPos)
        let decks = records.filter { $0.key.collection == .deck }.map { ($0.key, $0.value) }.sorted(by: byPos)
        let cards = records.filter { $0.key.collection == .card }.map { ($0.key, $0.value) }.sorted(by: byPos)

        var subjectOrder: [String] = []
        var subjectMap: [String: [String: JSONValue]] = [:]
        var lectureOrder: [String: [String]] = [:]
        var lectureMap: [String: [String: JSONValue]] = [:]
        var cardLists: [String: [JSONValue]] = [:]

        func ensureSubject(_ id: String) {
            if subjectMap[id] == nil {
                subjectMap[id] = ["id": .string(id), "name": .string(id), "syncPlaceholder": true]
                subjectOrder.append(id)
            }
        }
        func ensureLecture(_ sid: String, _ lid: String) {
            let key = Deck.makeId(subjectId: sid, lectureId: lid)
            if lectureMap[key] == nil {
                lectureMap[key] = ["id": .string(lid), "title": .string(lid), "syncPlaceholder": true]
                ensureSubject(sid)
                lectureOrder[sid, default: []].append(key)
            }
        }
        for (key, d) in subjects {
            var s = d
            s["pos"] = nil
            s["id"] = .string(key.id)
            subjectMap[key.id] = s
            subjectOrder.append(key.id)
        }
        for (key, d) in decks {
            let sid = d.string("subjectId") ?? Deck.split(key.id).subjectId
            var l = d
            l["pos"] = nil
            l["subjectId"] = nil
            let lid = l.string("id") ?? Deck.split(key.id).lectureId
            let lkey = Deck.makeId(subjectId: sid, lectureId: lid)
            lectureMap[lkey] = l
            ensureSubject(sid)
            lectureOrder[sid, default: []].append(lkey)
        }
        for (key, d) in cards {
            let sid = d.string("subjectId") ?? "", lid = d.string("lessonId") ?? ""
            ensureLecture(sid, lid)
            var c = d
            c["pos"] = nil
            c["subjectId"] = nil
            c["lessonId"] = nil
            if c["stableId"] == nil, key.id != "\(sid)/\(lid)/\(c.string("id") ?? "")" {
                c["stableId"] = .string(key.id)
            }
            cardLists[Deck.makeId(subjectId: sid, lectureId: lid), default: []].append(.object(c))
        }
        // Real subjects in pos order first, then placeholders.
        let real = subjectOrder.filter { subjectMap[$0]?.bool("syncPlaceholder") != true }
        let placeholders = subjectOrder.filter { subjectMap[$0]?.bool("syncPlaceholder") == true }
        var seen = Set<String>()
        let ordered: [[String: JSONValue]] = (real + placeholders).compactMap { sid in
            guard seen.insert(sid).inserted, var s = subjectMap[sid] else { return nil }
            var total = 0
            var lectureSeen = Set<String>()
            let lectures: [JSONValue] = (lectureOrder[sid] ?? []).compactMap { lkey in
                guard lectureSeen.insert(lkey).inserted, var l = lectureMap[lkey] else { return nil }
                let list = cardLists[lkey] ?? []
                total += list.count
                l["cards"] = .array(list)
                return .object(l)
            }
            s["lectures"] = .array(lectures)
            s["total"] = JSONValue(total)
            return s
        }
        return ImportPackage(subjects: ordered, media: media, packageName: packageName)
    }

    /// `mergeImport`: notes are upserted by stable id; cards the package no longer has are kept;
    /// study limits and lecture read state stay the user's. Returns the next record payloads for
    /// every touched record plus an import report.
    public static func mergeImport(existing: [RecordKey: [String: JSONValue]], incoming: ImportPackage,
                                   learnedCardIds: Set<String>, includeProgress: Bool) -> (records: [RecordKey: [String: JSONValue]], report: ImportReport) {
        var report = ImportReport()
        func signature(_ c: [String: JSONValue]) -> String {
            JSONValue.object(["fields": c["fields"] ?? .null, "tags": c["tags"] ?? .null, "deckPath": c["deckPath"] ?? .null]).jsonString()
        }
        var oldNotes: [String: String] = [:]
        for (key, d) in existing where key.collection == .card {
            if let guid = d.string("guid") { oldNotes[guid] = signature(d) }
        }
        var newNotes: [String: String] = [:]
        let incomingRecords = incoming.decompose()
        for (key, d) in incomingRecords where key.collection == .card {
            if let guid = d.string("guid") { newNotes[guid] = signature(d) }
        }
        for (guid, sig) in newNotes {
            if let old = oldNotes[guid] { if old == sig { report.unchanged += 1 } else { report.updated += 1 } } else { report.new += 1 }
        }
        report.missing = oldNotes.keys.filter { newNotes[$0] == nil }.count

        let maxSubjectPos = existing.filter { $0.key.collection == .subject }.compactMap { $0.value.double("pos") }.max() ?? -1
        var nextSubjectPos = maxSubjectPos + 1
        var out: [RecordKey: [String: JSONValue]] = [:]
        for (key, d) in incomingRecords {
            let prev = existing[key]
            var next = (prev ?? [:]).merging(d) { _, new in new }
            switch key.collection {
            case .subject:
                if let prev {
                    next["study"] = prev["study"] ?? d["study"]
                    let gate = prev.bool("requireLectureRead") ?? d.bool("requireLectureRead") ?? false
                    next["requireLectureRead"] = gate ? .bool(true) : nil
                    next["pos"] = prev["pos"]
                } else {
                    next["pos"] = JSONValue(nextSubjectPos)
                    nextSubjectPos += 1
                }
            case .deck:
                if let prev {
                    next["study"] = prev["study"] ?? d["study"]
                    let read = prev.bool("read") ?? d.bool("read") ?? false
                    next["read"] = read ? .bool(true) : nil
                }
            case .card:
                let learned = learnedCardIds.contains(key.id)
                if learned || !includeProgress { next["ankiSchedule"] = prev?["ankiSchedule"] } else { next["ankiSchedule"] = d["ankiSchedule"] }
                if learned, let qp = prev?["queuePosition"] { next["queuePosition"] = qp }
            default: break
            }
            if next != prev { out[key] = next }
        }
        return (out, report)
    }
}

/// `ImportReport`
public struct ImportReport: Sendable, Hashable, Codable {
    public var new = 0
    public var updated = 0
    public var unchanged = 0
    public var missing = 0
    public var reviewsAdded = 0
    public var mediaAdded = 0
    public var warnings: [String] = []

    public init() {}
}

// MARK: - Starter pack

/// The bundled "AI & Robotics starter set" (`public/starter/ai-robotics.json`, format
/// `flipwise-starter` v1), imported through the normal import path so it is real, syncing data.
public enum StarterPack {
    public static let format = "flipwise-starter"
    public static let version = 1

    public struct Info: Sendable, Hashable {
        public var title: String
        public var description: String
        public var source: String
        public var subjects: [(id: String, name: String, cards: Int)]

        public static func == (a: Info, b: Info) -> Bool {
            a.title == b.title && a.description == b.description && a.source == b.source && a.subjects.map(\.id) == b.subjects.map(\.id)
        }

        public func hash(into h: inout Hasher) {
            h.combine(title)
            h.combine(subjects.map(\.id))
        }
    }

    public static var bundledURL: URL? {
        Bundle.module.url(forResource: "ai-robotics", withExtension: "json", subdirectory: "Starter")
            ?? Bundle.module.url(forResource: "ai-robotics", withExtension: "json")
    }

    /// Parses a starter pack, optionally only some subjects (`starterImport`).
    public static func load(data: Data, subjectIds: Set<String>? = nil) throws -> (info: Info, package: ImportPackage) {
        guard let o = try JSONValue.parse(data).objectValue, o.string("format") == format, o.int("version") == version,
              let subjects = o["subjects"]?.arrayValue else {
            throw BackupError.invalid("The starter set file is not valid.")
        }
        let objects = subjects.compactMap(\.objectValue)
        let picked = objects.filter { s in subjectIds.map { $0.contains(s.string("id") ?? "") } ?? true }
        let info = Info(title: o.string("title") ?? "Starter set", description: o.string("description") ?? "", source: o.string("source") ?? "",
                        subjects: objects.map { s in
                            (s.string("id") ?? "", s.string("name") ?? "",
                             (s["lectures"]?.arrayValue ?? []).reduce(0) { $0 + ($1["cards"]?.arrayValue?.count ?? 0) })
                        })
        return (info, ImportPackage(subjects: picked, packageName: info.title))
    }

    public static func loadBundled(subjectIds: Set<String>? = nil) throws -> (info: Info, package: ImportPackage) {
        guard let url = bundledURL else { throw BackupError.invalid("The starter set is missing from the app bundle.") }
        return try load(data: try Data(contentsOf: url), subjectIds: subjectIds)
    }
}
