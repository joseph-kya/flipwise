import Foundation

public enum BackupError: Error, Sendable, Hashable, LocalizedError {
    case invalid(String)

    public var errorDescription: String? {
        switch self { case .invalid(let m): m }
    }
}

/// Everything a Flipwise backup holds (`LibraryBackup` in `src/anki/backup.ts`).
public struct LibraryBackup: Sendable, Hashable {
    public var data: ImportPackage?
    public var events: [ReviewEvent]
    /// The synced settings (device-only values are not part of a backup).
    public var settings: UserSettings
    public var showDemo: Bool?
    /// Local study limits for the built-in demo courses (sanitized `DemoStudyStore`).
    public var demoStudy: JSONValue
    public var sources: [NoteDocument]
    /// Native extension (ignored by the web): the puppy ledger, so a restore loses nothing.
    public var puppyEvents: [PuppyEvent]

    public init(data: ImportPackage?, events: [ReviewEvent], settings: UserSettings, showDemo: Bool? = nil,
                demoStudy: JSONValue = ["courses": [:], "lectures": [:]], sources: [NoteDocument] = [], puppyEvents: [PuppyEvent] = []) {
        self.data = data
        self.events = events
        self.settings = settings
        self.showDemo = showDemo
        self.demoStudy = demoStudy
        self.sources = sources
        self.puppyEvents = puppyEvents
    }
}

/// Lossless JSON backup in the web app's exact `flipwise-backup` v1 format, so backups move
/// freely between the web and native apps.
public enum BackupService {
    public static let format = "flipwise-backup"
    public static let version = 1

    /// `Flipwise.backup.<YYYY-MM-DD>.json`
    public static func dailyFilename(day: String) -> String { "Flipwise.backup.\(day).json" }

    // MARK: Encode

    public static func encode(_ backup: LibraryBackup) -> Data {
        var root: [String: JSONValue] = [
            "format": .string(format),
            "version": JSONValue(version),
            "events": .array(backup.events.map(\.webValue)),
            "settings": backup.settings.webValue,
            "showDemo": backup.showDemo.map(JSONValue.bool) ?? .null,
            "demoStudy": sanitizeDemoStudy(backup.demoStudy),
            "sources": .array(backup.sources.filter { $0.deletedAt == nil }.map(\.webValue)),
        ]
        if let data = backup.data {
            root["data"] = [
                "subjects": .array(data.subjects.map(JSONValue.object)),
                "media": .object(data.media.mapValues { bytes in .array(bytes.map { JSONValue.number(Double($0)) }) }),
                "packageName": .string(data.packageName),
                "notes": JSONValue(data.noteCount),
                "revlog": .array(data.revlog.map(\.webValue)),
                "warnings": JSONValue(data.warnings),
            ]
        } else {
            root["data"] = .null
        }
        if !backup.puppyEvents.isEmpty { root["puppy"] = .array(backup.puppyEvents.map(\.webValue)) }
        return JSONValue.object(root).jsonData()
    }

    // MARK: Decode

    /// `isReviewEvent` + a parseable `at` (strict: no legacy id fill-in, like the web).
    static func strictEvent(_ v: JSONValue) -> ReviewEvent? {
        guard let o = v.objectValue, o.string("id") != nil, let d = o.double("durationMs"), d.isFinite,
              o.bool("isNew") != nil, let at = o.string("at"), JS.parseDate(at) != nil else { return nil }
        return ReviewEvent(web: v)
    }

    static func events(_ v: JSONValue?) -> [ReviewEvent]? {
        guard let arr = v?.arrayValue else { return nil }
        var out: [ReviewEvent] = []
        out.reserveCapacity(arr.count)
        for item in arr {
            guard let e = strictEvent(item) else { return nil }
            out.append(e)
        }
        return out
    }

    static func validDecks(_ v: JSONValue?) -> Bool {
        guard let subjects = v?.arrayValue else { return false }
        return subjects.allSatisfy { s in
            guard let so = s.objectValue, so.string("id") != nil, so.string("name") != nil, let lectures = so["lectures"]?.arrayValue else { return false }
            return lectures.allSatisfy { l in
                guard let lo = l.objectValue, lo.string("id") != nil, lo.string("title") != nil, let cards = lo["cards"]?.arrayValue else { return false }
                return cards.allSatisfy { c in
                    guard let co = c.objectValue else { return false }
                    return co.string("id") != nil && co.string("front") != nil && co.string("back") != nil
                }
            }
        }
    }

    /// Parses and validates a backup with the web's rules and error messages.
    public static func decode(_ data: Data) throws -> LibraryBackup {
        let raw: JSONValue
        do { raw = try JSONValue.parse(data) } catch { throw BackupError.invalid("Unsupported Flipwise backup format or version.") }
        guard let o = raw.objectValue, o.string("format") == format, o["version"]?.doubleValue == Double(version) else {
            throw BackupError.invalid("Unsupported Flipwise backup format or version.")
        }
        guard let evs = events(o["events"]), Set(evs.map(\.id)).count == evs.count, let settings = o["settings"], settings.objectValue != nil,
              o["showDemo"].map({ $0.isNull || $0.boolValue != nil }) ?? false else {
            throw BackupError.invalid("The backup contains invalid reviews or settings.")
        }
        var package: ImportPackage?
        if let input = o["data"], !input.isNull {
            guard let d = input.objectValue, validDecks(d["subjects"]), let revlog = events(d["revlog"]),
                  let name = d.string("packageName"), d["notes"]?.intValue != nil,
                  let warnings = d["warnings"]?.arrayValue, warnings.allSatisfy({ $0.stringValue != nil }),
                  let mediaObject = d["media"]?.objectValue else {
                throw BackupError.invalid("The backup contains an invalid library.")
            }
            var media: [String: Data] = [:]
            for (filename, bytes) in mediaObject {
                guard let arr = bytes.arrayValue else { throw BackupError.invalid("The backup contains invalid media.") }
                var out = Data(capacity: arr.count)
                for n in arr {
                    guard let i = n.intValue, i >= 0, i <= 255 else { throw BackupError.invalid("The backup contains invalid media.") }
                    out.append(UInt8(i))
                }
                media[filename] = out
            }
            package = ImportPackage(subjects: (d["subjects"]?.arrayValue ?? []).compactMap(\.objectValue), media: media,
                                    packageName: name, revlog: revlog, warnings: warnings.compactMap(\.stringValue))
        }
        guard let sources = o["sources"]?.arrayValue, o["demoStudy"]?.objectValue != nil else {
            throw BackupError.invalid("The backup contains invalid source notes or demo study settings.")
        }
        let notes: [NoteDocument] = try sources.map { s in
            guard let so = s.objectValue, let subjectId = so.string("subjectId"), let title = so.string("title"),
                  let markdown = so.string("markdown"), let updated = so.double("updatedAt"), updated.isFinite else {
                throw BackupError.invalid("The backup contains an invalid source note.")
            }
            return NoteDocument.make(subjectId: subjectId, title: title, markdown: markdown, now: Date(millis: updated))
        }
        let puppy = (o["puppy"]?.arrayValue ?? []).compactMap { PuppyEvent(web: $0) }
        return LibraryBackup(data: package, events: evs, settings: UserSettings(web: settings), showDemo: o["showDemo"]?.boolValue,
                             demoStudy: sanitizeDemoStudy(o["demoStudy"] ?? .null), sources: notes, puppyEvents: puppy)
    }

    /// `loadDemoStudy` sanitization.
    public static func sanitizeDemoStudy(_ v: JSONValue) -> JSONValue {
        let o = v.objectValue ?? [:]
        func limits(_ key: String) -> JSONValue {
            var out: [String: JSONValue] = [:]
            for (k, raw) in o[key]?.objectValue ?? [:] { if let l = StudyLimits(web: raw) { out[k] = l.webValue } }
            return .object(out)
        }
        func bools(_ key: String) -> [String: JSONValue] {
            var out: [String: JSONValue] = [:]
            for (k, raw) in o[key]?.objectValue ?? [:] where raw.boolValue == true { out[k] = true }
            return out
        }
        var result: [String: JSONValue] = ["courses": limits("courses"), "lectures": limits("lectures")]
        let gate = bools("requireLectureRead"), read = bools("readLectures")
        if !gate.isEmpty { result["requireLectureRead"] = .object(gate) }
        if !read.isEmpty { result["readLectures"] = .object(read) }
        return .object(result)
    }
}
