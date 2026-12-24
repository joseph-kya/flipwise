import Foundation

/// Parses Anki `.apkg` packages (`collection.anki2` / `collection.anki21`) into Flipwise's
/// `ImportPackage` shape using the bundled pure-Swift `ZipArchive` and `SQLiteDatabase`.
///
/// Mirrors `src/anki/package.ts` so imported subjects, decks, cards, media and review history
/// share identical stable IDs across the web and Apple apps.
public enum AnkiPackageImporter {
    private static let modernFormatMessage =
        "This package uses Anki's new format. In Anki, export with 'Support older Anki versions' checked."

    /// Parses `.apkg` bytes into an `ImportPackage`.
    public static func parse(data: Data, packageName: String = "Anki Import", calendar: StudyCalendar = .current) throws -> ImportPackage {
        let archive: ZipArchive
        do {
            archive = try ZipArchive(data: data)
        } catch {
            throw BackupError.invalid("The selected file is not a valid Anki package.")
        }

        let dbEntryName = ["collection.anki21b", "collection.anki21", "collection.anki2"].first { archive.contains($0) }
        guard let dbEntryName, let dbBytes = try archive.extract(dbEntryName) else {
            throw BackupError.invalid("No Anki collection database found.")
        }

        // Zstandard magic bytes (0x28 0xB5 0x2F 0xFD) indicate Anki's newer compressed collection.
        if dbBytes.count >= 4,
           dbBytes[dbBytes.startIndex] == 0x28,
           dbBytes[dbBytes.startIndex + 1] == 0xB5,
           dbBytes[dbBytes.startIndex + 2] == 0x2F,
           dbBytes[dbBytes.startIndex + 3] == 0xFD
        {
            throw BackupError.invalid(modernFormatMessage)
        }

        let tempURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("flipwise-apkg-\(UUID().uuidString.lowercased()).sqlite")
        try dbBytes.write(to: tempURL, options: .atomic)
        defer {
            let fm = FileManager.default
            try? fm.removeItem(at: tempURL)
            try? fm.removeItem(atPath: tempURL.path + "-wal")
            try? fm.removeItem(atPath: tempURL.path + "-shm")
        }

        let db: SQLiteDatabase
        do {
            db = try SQLiteDatabase(path: tempURL.path)
        } catch {
            throw BackupError.invalid(modernFormatMessage)
        }

        return try readCollection(db: db, archive: archive, packageName: packageName, calendar: calendar)
    }

    // MARK: - Internal SQLite reading

    private struct DeckMeta {
        var id: String
        var name: String
    }

    private struct ModelMeta {
        var name: String
        var isCloze: Bool
        var fieldNames: [Int: String]
        var templateNames: [Int: String]
    }

    private struct NoteRow {
        var id: Int64
        var guid: String
        var mid: Int64
        var tags: String
        var flds: String
    }

    private struct CardRow {
        var id: Int64
        var nid: Int64
        var did: Int64
        var ord: Int
        var type: Int
        var queue: Int
        var due: Int64
        var ivl: Int64
        var factor: Int64
        var reps: Int64
        var lapses: Int64
        var left: Int64
        var odue: Int64
        var flags: Int
        var data: String
    }

    private static func readCollection(
        db: SQLiteDatabase,
        archive: ZipArchive,
        packageName: String,
        calendar: StudyCalendar
    ) throws -> ImportPackage {
        // Anki schema v18+ uses a custom `unicase` collation that stock SQLite does not register.
        var unicaseRows: [(Int64, String)] = []
        try? db.query("SELECT rowid, sql FROM sqlite_master WHERE lower(sql) LIKE '%collate unicase%'") { row in
            if let sql = row.text(1) {
                unicaseRows.append((row.int(0), sql))
            }
        }
        if !unicaseRows.isEmpty {
            try? db.execute("PRAGMA writable_schema = ON")
            for (rowid, sql) in unicaseRows {
                let rewritten = sql.replacingOccurrences(
                    of: #"\bCOLLATE\s+unicase\b"#,
                    with: "COLLATE nocase",
                    options: [.regularExpression, .caseInsensitive]
                )
                try? db.run("UPDATE sqlite_master SET sql = ? WHERE rowid = ?", [.text(rewritten), .integer(rowid)])
            }
            try? db.execute("PRAGMA writable_schema = RESET")
        }

        var tables = Set<String>()
        try db.query("SELECT name FROM sqlite_master WHERE type = 'table'") { row in
            if let name = row.text(0) { tables.insert(name) }
        }
        guard tables.contains("notes"), tables.contains("cards") else {
            throw BackupError.invalid(modernFormatMessage)
        }

        // Collection decks & note types (models).
        var decks: [String: DeckMeta] = [:]
        var models: [String: ModelMeta] = [:]

        if tables.contains("col") {
            let colCols = tableColumns(db, table: "col")
            let hasDecks = colCols.contains("decks")
            let hasModels = colCols.contains("models")
            let sql = "SELECT \(hasDecks ? "decks" : "''"), \(hasModels ? "models" : "''") FROM col LIMIT 1"
            try? db.query(sql) { row in
                if let decksJSON = row.text(0), let parsed = (try? JSONValue.parse(decksJSON))?.objectValue {
                    for (key, value) in parsed {
                        if let name = value["name"]?.stringValue {
                            decks[key] = DeckMeta(id: key, name: name)
                        }
                    }
                }
                if let modelsJSON = row.text(1), let parsed = (try? JSONValue.parse(modelsJSON))?.objectValue {
                    for (key, value) in parsed {
                        guard let obj = value.objectValue else { continue }
                        let name = obj.string("name") ?? ""
                        let isCloze = obj.int("type") == 1 || name.range(of: "cloze", options: .caseInsensitive) != nil
                        var fieldNames: [Int: String] = [:]
                        for (idx, fld) in (obj["flds"]?.arrayValue ?? []).enumerated() {
                            if let fo = fld.objectValue, let fname = fo.string("name") {
                                fieldNames[fo.int("ord") ?? idx] = fname
                            }
                        }
                        var templateNames: [Int: String] = [:]
                        for (idx, tmpl) in (obj["tmpls"]?.arrayValue ?? []).enumerated() {
                            if let to = tmpl.objectValue, let tname = to.string("name") {
                                templateNames[to.int("ord") ?? idx] = tname
                            }
                        }
                        models[key] = ModelMeta(name: name, isCloze: isCloze, fieldNames: fieldNames, templateNames: templateNames)
                    }
                }
            }
        }

        if tables.contains("decks") {
            try? db.query("SELECT id, name FROM decks") { row in
                let id = String(row.int(0))
                let rawName = row.text(1) ?? "Imported"
                decks[id] = DeckMeta(id: id, name: rawName.replacingOccurrences(of: "\u{1F}", with: "::"))
            }
        }

        if tables.contains("notetypes") {
            var ntList: [(Int64, String)] = []
            try? db.query("SELECT id, name FROM notetypes") { row in
                ntList.append((row.int(0), row.text(1) ?? ""))
            }
            for (ntid, name) in ntList {
                var fieldNames: [Int: String] = [:]
                if tables.contains("fields") {
                    try? db.query("SELECT name, ord FROM fields WHERE ntid = ? ORDER BY ord", [.integer(ntid)]) { row in
                        if let fname = row.text(0) { fieldNames[Int(row.int(1))] = fname }
                    }
                }
                var templateNames: [Int: String] = [:]
                if tables.contains("templates") {
                    try? db.query("SELECT name, ord FROM templates WHERE ntid = ? ORDER BY ord", [.integer(ntid)]) { row in
                        if let tname = row.text(0) { templateNames[Int(row.int(1))] = tname }
                    }
                }
                let isCloze = name.range(of: "cloze", options: .caseInsensitive) != nil
                models[String(ntid)] = ModelMeta(name: name, isCloze: isCloze, fieldNames: fieldNames, templateNames: templateNames)
            }
        }

        // Notes.
        var noteMap: [Int64: NoteRow] = [:]
        var hasSound = false
        try db.query("SELECT id, guid, mid, tags, flds FROM notes") { row in
            let flds = row.text(4) ?? ""
            if !hasSound && flds.contains("[sound:") { hasSound = true }
            let note = NoteRow(
                id: row.int(0),
                guid: row.text(1) ?? "",
                mid: row.int(2),
                tags: row.text(3) ?? "",
                flds: flds
            )
            noteMap[note.id] = note
        }

        // Cards.
        let cardCols = tableColumns(db, table: "cards")
        let flagsExpr = cardCols.contains("flags") ? "flags" : "0"
        let dataExpr = cardCols.contains("data") ? "data" : "''"
        let odueExpr = cardCols.contains("odue") ? "odue" : "0"
        let leftExpr = cardCols.contains("left") ? "left" : "0"
        var cardRows: [CardRow] = []
        try db.query(
            "SELECT id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, \(leftExpr), \(odueExpr), \(flagsExpr), \(dataExpr) FROM cards"
        ) { row in
            cardRows.append(CardRow(
                id: row.int(0),
                nid: row.int(1),
                did: row.int(2),
                ord: Int(row.int(3)),
                type: Int(row.int(4)),
                queue: Int(row.int(5)),
                due: row.int(6),
                ivl: row.int(7),
                factor: row.int(8),
                reps: row.int(9),
                lapses: row.int(10),
                left: row.int(11),
                odue: row.int(12),
                flags: Int(row.int(13)),
                data: row.text(14) ?? ""
            ))
        }

        var warnings: [String] = []
        if hasSound {
            warnings.append("Audio files are retained, but audio playback is not supported.")
        }
        if models.values.contains(where: { $0.name.range(of: "image occlusion", options: .caseInsensitive) != nil }) {
            warnings.append("Image occlusion templates are not rendered; raw fields are retained.")
        }

        let roots = Set(decks.values.compactMap { deck -> String? in
            let parts = deck.name.components(separatedBy: "::")
            return parts.count >= 3 ? parts[0] : nil
        })

        var subjectOrder: [String] = []
        var subjectMeta: [String: (name: String, collection: String?, dailyNew: Int)] = [:]
        var lectureOrder: [String: [String]] = [:]
        var lectureTitles: [String: String] = [:]
        var lectureCards: [String: [JSONValue]] = [:]
        var cardIndex: [Int64: (stableId: String, subjectId: String, lessonId: String)] = [:]

        let tomorrowKey = calendar.studyDay(calendar.nextRollover(after: Date()))
        var warnedMultiOrd = false

        for card in cardRows {
            guard let note = noteMap[card.nid] else { continue }
            guard !note.guid.isEmpty else {
                throw BackupError.invalid("A note has no GUID; import stopped to protect existing cards.")
            }

            let model = models[String(note.mid)]
            let rawDeckName = decks[String(card.did)]?.name ?? "Imported"
            let parts = rawDeckName.components(separatedBy: "::").filter { !$0.isEmpty }
            let safeParts = parts.isEmpty ? ["Imported"] : parts
            let inRoot = safeParts.count >= 3 || (safeParts.count == 2 && roots.contains(safeParts[0]))
            let collection: String? = inRoot ? safeParts[0] : nil
            let course = inRoot ? safeParts[1] : safeParts[0]
            let lessonName = safeParts.count >= 3 ? safeParts.dropFirst(2).joined(separator: "::") : "General"

            let subjectId = Subject.makeId(name: course, collectionLabel: collection)
            let lessonId = Deck.makeLectureId(title: lessonName)
            let lectureKey = Deck.makeId(subjectId: subjectId, lectureId: lessonId)

            if subjectMeta[subjectId] == nil {
                subjectOrder.append(subjectId)
                subjectMeta[subjectId] = (course, collection, FSRSScheduler.defaultNewPerCourse)
            }
            if lectureTitles[lectureKey] == nil {
                lectureOrder[subjectId, default: []].append(lectureKey)
                lectureTitles[lectureKey] = lessonName
            }

            let values = note.flds.components(separatedBy: "\u{1F}")
            var fieldsObj: [String: JSONValue] = [:]
            var orderedEntries: [(String, String)] = []
            for (idx, val) in values.enumerated() {
                let fname = model?.fieldNames[idx] ?? "Field \(idx + 1)"
                fieldsObj[fname] = .string(val)
                orderedEntries.append((fname, val))
            }

            func pick(_ key: String, fallback index: Int) -> String {
                orderedEntries.first { $0.0.lowercased() == key }?.1 ?? (index < values.count ? values[index] : "")
            }

            let rawFront = pick("front", fallback: 0)
            let rawBack = pick("back", fallback: 1)
            let source = orderedEntries.first { $0.0.lowercased() == "source" }?.1
            if card.ord > 1 && !warnedMultiOrd {
                warnedMultiOrd = true
                warnings.append("Custom templates are kept by ordinal; display uses the basic Front/Back fields.")
            }

            let stableId = Card.makeStableId(guid: note.guid, ord: card.ord)
            let tags = note.tags
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .split(whereSeparator: { $0.isWhitespace })
                .map(String.init)
            var extraObj: [String: JSONValue] = [:]
            for (k, v) in orderedEntries where !["front", "back", "source"].contains(k.lowercased()) {
                extraObj[k] = .string(v)
            }

            var cardObj: [String: JSONValue] = [
                "id": .string(stableId),
                "stableId": .string(stableId),
                "guid": .string(note.guid),
                "ord": JSONValue(card.ord),
                "template": .string(model?.templateNames[card.ord] ?? "Card \(card.ord + 1)"),
                "front": .string(card.ord == 1 ? rawBack : rawFront),
                "back": .string(card.ord == 1 ? rawFront : rawBack),
                "format": .string("anki"),
                "suspended": .bool(card.queue == -1),
                "flag": JSONValue(card.flags & 7),
                "queuePosition": JSONValue(Int(card.due)),
                "tags": JSONValue(tags),
                "fields": .object(fieldsObj),
                "extra": .object(extraObj),
                "deckPath": .string(safeParts.joined(separator: "::")),
            ]
            if let source, !source.isEmpty {
                cardObj["source"] = .string(source)
            }
            if card.queue == -2 || card.queue == -3 {
                cardObj["buriedUntil"] = .string(tomorrowKey)
            }
            cardObj["ankiSchedule"] = .object([
                "type": JSONValue(card.type),
                "queue": JSONValue(card.queue),
                "due": JSONValue(Int(card.odue != 0 ? card.odue : card.due)),
                "ivl": JSONValue(Int(card.ivl)),
                "factor": JSONValue(Int(card.factor)),
                "reps": JSONValue(Int(card.reps)),
                "lapses": JSONValue(Int(card.lapses)),
                "left": JSONValue(Int(card.left)),
                "data": .string(card.data),
            ])

            lectureCards[lectureKey, default: []].append(.object(cardObj))
            cardIndex[card.id] = (stableId, subjectId, lessonId)
        }

        // Assemble subjects JSON.
        let subjects: [[String: JSONValue]] = subjectOrder.compactMap { sid in
            guard let meta = subjectMeta[sid] else { return nil }
            var total = 0
            let lectures: [JSONValue] = (lectureOrder[sid] ?? []).map { lkey in
                let lid = Deck.split(lkey).lectureId
                let cards = lectureCards[lkey] ?? []
                total += cards.count
                return .object([
                    "id": .string(lid),
                    "title": .string(lectureTitles[lkey] ?? lid),
                    "cards": .array(cards),
                ])
            }
            var s: [String: JSONValue] = [
                "id": .string(sid),
                "name": .string(meta.name),
                "total": JSONValue(total),
                "dailyNew": JSONValue(meta.dailyNew),
                "lectures": .array(lectures),
            ]
            if let col = meta.collection {
                s["collectionLabel"] = .string(col)
            }
            return s
        }

        // Review history (optional).
        var revlog: [ReviewEvent] = []
        if tables.contains("revlog") {
            var seenCards = Set<String>()
            try? db.query("SELECT id, cid, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY id") { row in
                let revId = row.int(0)
                let cid = row.int(1)
                let ease = Int(row.int(2))
                guard let info = cardIndex[cid], let rating = Rating(rawValue: ease) else { return }
                let isNew = seenCards.insert(info.stableId).inserted
                let event = ReviewEvent(
                    id: "anki-review:\(revId):\(info.stableId)",
                    cardId: info.stableId,
                    subjectId: info.subjectId,
                    lessonId: info.lessonId,
                    rating: rating,
                    at: JS.isoString(fromMillis: Double(revId)),
                    durationMs: max(0, Int(row.int(6))),
                    isNew: isNew,
                    source: "anki",
                    anki: .object([
                        "ivl": JSONValue(Int(row.int(3))),
                        "lastIvl": JSONValue(Int(row.int(4))),
                        "factor": JSONValue(Int(row.int(5))),
                        "type": JSONValue(Int(row.int(7))),
                    ])
                )
                revlog.append(event)
            }
        }

        // Media blobs referenced by the `media` JSON map.
        var media: [String: Data] = [:]
        if let mediaMapData = try? archive.extract("media"),
           let mapObj = (try? JSONValue.parse(mediaMapData))?.objectValue
        {
            for (archiveKey, filenameVal) in mapObj {
                guard let filename = filenameVal.stringValue, !filename.isEmpty,
                      let blob = try? archive.extract(archiveKey)
                else { continue }
                media[filename] = blob
            }
        }

        return ImportPackage(
            subjects: subjects,
            media: media,
            packageName: packageName,
            revlog: revlog,
            warnings: warnings
        )
    }

    private static func tableColumns(_ db: SQLiteDatabase, table: String) -> Set<String> {
        var cols = Set<String>()
        try? db.query("PRAGMA table_info(\(table))") { row in
            if let name = row.text(1) { cols.insert(name) }
        }
        return cols
    }
}
