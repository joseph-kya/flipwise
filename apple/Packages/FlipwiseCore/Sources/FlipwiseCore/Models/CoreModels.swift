import Foundation

// MARK: - Enumerations

/// FSRS card state. Raw values are the native names; `fsrsValue` is ts-fsrs' numeric `State`.
public enum CardState: String, Codable, CaseIterable, Sendable, Hashable {
    case new, learning, review, relearning

    public var fsrsValue: Int {
        switch self {
        case .new: 0
        case .learning: 1
        case .review: 2
        case .relearning: 3
        }
    }

    public init?(fsrsValue: Int) {
        switch fsrsValue {
        case 0: self = .new
        case 1: self = .learning
        case 2: self = .review
        case 3: self = .relearning
        default: return nil
        }
    }

    public var isLearningPhase: Bool { self == .learning || self == .relearning }
}

/// Anki/web card flag. Raw values are exactly what the web app syncs (`flag: 0…7`).
///
/// Note: the native contract names flag `5` `.purple`; on the web (and in Anki) flag 5 is labelled
/// "Pink". Flags 6 (Turquoise) and 7 (Purple) exist on the web too and are kept as `.turquoise` and
/// `.violet` so no flag value is ever lost. `displayName` always matches the web label.
public enum CardFlag: Int, Codable, CaseIterable, Sendable, Hashable {
    case none = 0
    case red = 1
    case orange = 2
    case green = 3
    case blue = 4
    case purple = 5
    case turquoise = 6
    case violet = 7

    public var displayName: String {
        ["None", "Red", "Orange", "Green", "Blue", "Pink", "Turquoise", "Purple"][rawValue]
    }

    /// Lenient decoding of web values (out-of-range values fall back to `.none`).
    public init(webValue: Int?) {
        self = CardFlag(rawValue: webValue ?? 0) ?? .none
    }

    /// Parses `flag:` search values: a number (`flag:1`) or a colour name (`flag:red`).
    public init?(searchValue: String) {
        let v = searchValue.lowercased()
        if let n = Int(v), let flag = CardFlag(rawValue: n) { self = flag; return }
        switch v {
        case "none": self = .none
        case "red": self = .red
        case "orange": self = .orange
        case "green": self = .green
        case "blue": self = .blue
        case "pink", "purple5": self = .purple
        case "turquoise": self = .turquoise
        case "purple", "violet": self = .violet
        default: return nil
        }
    }
}

/// Review answer. Raw values are FSRS grades; `webValue` is the string the web log stores.
public enum Rating: Int, Codable, CaseIterable, Sendable, Hashable {
    case again = 1
    case hard = 2
    case good = 3
    case easy = 4

    public var webValue: String {
        switch self {
        case .again: "again"
        case .hard: "hard"
        case .good: "good"
        case .easy: "easy"
        }
    }

    public init?(webValue: String) {
        switch webValue {
        case "again": self = .again
        case "hard": self = .hard
        case "good": self = .good
        case "easy": self = .easy
        default: return nil
        }
    }
}

// MARK: - Study limits

/// Per-course / per-lecture study pace (`StudyLimits` in `src/studyOptions.ts`).
public struct StudyLimits: Codable, Hashable, Sendable {
    public var newPerDay: Int?
    public var reviewsPerDay: Int?
    /// Exam date `YYYY-MM-DD`.
    public var targetDate: String?
    /// `slow | medium | aggressive | exam | custom`
    public var preset: String?

    public init(newPerDay: Int? = nil, reviewsPerDay: Int? = nil, targetDate: String? = nil, preset: String? = nil) {
        self.newPerDay = newPerDay
        self.reviewsPerDay = reviewsPerDay
        self.targetDate = targetDate
        self.preset = preset
    }

    public var isEmpty: Bool { newPerDay == nil && reviewsPerDay == nil && targetDate == nil && preset == nil }

    static let presets: Set<String> = ["slow", "medium", "aggressive", "exam", "custom"]

    /// Sanitised like the web's `sanitizeLimits`; nil when nothing meaningful remains.
    public init?(web: JSONValue?) {
        guard let o = web?.objectValue else { return nil }
        if let n = o.double("newPerDay"), n >= 0, n <= 500 { newPerDay = Int(JS.round(n)) }
        if let r = o.double("reviewsPerDay"), r >= 1, r <= 5000 { reviewsPerDay = Int(JS.round(r)) }
        if let t = o.string("targetDate"), StudyCalendar.isValidDateKey(t) { targetDate = t }
        if let p = o.string("preset"), Self.presets.contains(p) { preset = p }
        if isEmpty { return nil }
    }

    public var webValue: JSONValue {
        var o: [String: JSONValue] = [:]
        if let newPerDay { o["newPerDay"] = JSONValue(newPerDay) }
        if let reviewsPerDay { o["reviewsPerDay"] = JSONValue(reviewsPerDay) }
        if let targetDate { o["targetDate"] = .string(targetDate) }
        if let preset { o["preset"] = .string(preset) }
        return .object(o)
    }
}

// MARK: - Subject (course)

/// A course (`Subject` record on the web: `users/{uid}/records/subject~<id>`).
public struct Subject: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var name: String
    /// The Anki collection root a course was imported under ("Semester 1").
    public var collectionLabel: String?
    /// Import-time default new cards per day.
    public var dailyNew: Int?
    public var study: StudyLimits?
    public var requireLectureRead: Bool
    public var sortOrder: Int
    public var createdAt: Date
    public var updatedAt: Date
    public var deletedAt: Date?
    /// Every other web field, preserved verbatim.
    public var additionalFields: [String: JSONValue]

    public init(
        id: String,
        name: String,
        collectionLabel: String? = nil,
        dailyNew: Int? = nil,
        study: StudyLimits? = nil,
        requireLectureRead: Bool = false,
        sortOrder: Int = 0,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        deletedAt: Date? = nil,
        additionalFields: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.name = name
        self.collectionLabel = collectionLabel
        self.dailyNew = dailyNew
        self.study = study
        self.requireLectureRead = requireLectureRead
        self.sortOrder = sortOrder
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.additionalFields = additionalFields
    }

    /// The web's subject id scheme for user-created courses (`subjectIdFor`).
    public static func makeId(name: String, collectionLabel: String? = nil) -> String {
        let key = collectionLabel.map { "\($0)::\(name)" } ?? name
        return "anki-\(JS.encodeURIComponent(key))"
    }
}

// MARK: - Deck (lecture)

/// A deck (a web `Lecture`, synced as `records/deck~<subjectId>/<lectureId>`).
///
/// `id` is the sync record id `"<subjectId>/<lectureId>"`, which is also every card's `deckId`.
public struct Deck: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var name: String
    public var subjectId: String?
    public var parentDeckId: String?
    public var description: String?
    public var createdAt: Date
    public var updatedAt: Date
    public var deletedAt: Date?
    public var newCardsPerDay: Int?
    public var maxReviewsPerDay: Int?
    public var sortOrder: Int

    /// The lecture id inside its subject (the part after the `/`).
    public var lectureId: String
    /// `study.preset` / `study.targetDate` of the lecture's limits.
    public var studyPreset: String?
    public var targetDate: String?
    /// Lecture read-gate state (`read: true`).
    public var read: Bool
    public var additionalFields: [String: JSONValue]

    public init(
        id: String,
        name: String,
        subjectId: String? = nil,
        parentDeckId: String? = nil,
        description: String? = nil,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        deletedAt: Date? = nil,
        newCardsPerDay: Int? = nil,
        maxReviewsPerDay: Int? = nil,
        sortOrder: Int = 0,
        lectureId: String? = nil,
        studyPreset: String? = nil,
        targetDate: String? = nil,
        read: Bool = false,
        additionalFields: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.name = name
        self.subjectId = subjectId ?? Deck.split(id).subjectId
        self.parentDeckId = parentDeckId
        self.description = description
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.newCardsPerDay = newCardsPerDay
        self.maxReviewsPerDay = maxReviewsPerDay
        self.sortOrder = sortOrder
        self.lectureId = lectureId ?? Deck.split(id).lectureId
        self.studyPreset = studyPreset
        self.targetDate = targetDate
        self.read = read
        self.additionalFields = additionalFields
    }

    /// The deck's study limits in web form.
    public var study: StudyLimits? {
        get {
            let s = StudyLimits(newPerDay: newCardsPerDay, reviewsPerDay: maxReviewsPerDay, targetDate: targetDate, preset: studyPreset)
            return s.isEmpty ? nil : s
        }
        set {
            newCardsPerDay = newValue?.newPerDay
            maxReviewsPerDay = newValue?.reviewsPerDay
            targetDate = newValue?.targetDate
            studyPreset = newValue?.preset
        }
    }

    public static func makeId(subjectId: String, lectureId: String) -> String { "\(subjectId)/\(lectureId)" }

    /// The web's lecture id scheme for user-created decks (`lessonIdFor`).
    public static func makeLectureId(title: String) -> String { JS.encodeURIComponent(title) }

    static func split(_ id: String) -> (subjectId: String, lectureId: String) {
        guard let slash = id.firstIndex(of: "/") else { return (id, id) }
        return (String(id[..<slash]), String(id[id.index(after: slash)...]))
    }
}

// MARK: - Card

/// A flashcard. Content fields are synced (`records/card~<id>`); scheduling fields (`state`, `due`,
/// `stability`, …) are **derived** by replaying the review log (`docs/sync-model.md`: "FSRS state is
/// re-derived from the merged log") and are never written to the cloud.
public struct Card: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var deckId: String
    public var front: String
    public var back: String
    public var tags: [String]
    public var state: CardState
    public var due: Date
    public var stability: Double
    public var difficulty: Double
    public var elapsedDays: Int
    public var scheduledDays: Int
    public var reps: Int
    public var lapses: Int
    public var lastReview: Date?
    public var flag: CardFlag
    public var suspended: Bool
    public var buriedUntil: Date?
    public var createdAt: Date
    public var updatedAt: Date
    public var deletedAt: Date?

    // Web fields beyond the shared contract.
    /// FSRS short-term learning step index (ts-fsrs `learning_steps`).
    public var learningSteps: Int
    /// Anki note id: cards sharing it are siblings (forward/reverse) and bury each other.
    public var guid: String?
    /// Template ordinal (0 = forward, 1 = reverse).
    public var ord: Int?
    /// New-card order inside its course.
    public var queuePosition: Int?
    /// Citation (HTML) of the slide the card was made from.
    public var source: String?
    /// Anki deck path `Collection::Course::Lecture`.
    public var deckPath: String?
    /// The web card's inner `id` field (equal to `id` for imported/created cards).
    public var localId: String
    public var sortOrder: Int
    /// Study-day key of `buriedUntil` exactly as synced (`YYYY-MM-DD`).
    public var buriedUntilDay: String?
    /// Every other web field (`fields`, `extra`, `template`, `format`, `ankiSchedule`, …).
    public var additionalFields: [String: JSONValue]

    public init(
        id: String,
        deckId: String,
        front: String,
        back: String,
        tags: [String] = [],
        state: CardState = .new,
        due: Date = Date(),
        stability: Double = 0,
        difficulty: Double = 0,
        elapsedDays: Int = 0,
        scheduledDays: Int = 0,
        reps: Int = 0,
        lapses: Int = 0,
        lastReview: Date? = nil,
        flag: CardFlag = .none,
        suspended: Bool = false,
        buriedUntil: Date? = nil,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        deletedAt: Date? = nil,
        learningSteps: Int = 0,
        guid: String? = nil,
        ord: Int? = nil,
        queuePosition: Int? = nil,
        source: String? = nil,
        deckPath: String? = nil,
        localId: String? = nil,
        sortOrder: Int = 0,
        buriedUntilDay: String? = nil,
        additionalFields: [String: JSONValue] = [:]
    ) {
        self.id = id
        self.deckId = deckId
        self.front = front
        self.back = back
        self.tags = tags
        self.state = state
        self.due = due
        self.stability = stability
        self.difficulty = difficulty
        self.elapsedDays = elapsedDays
        self.scheduledDays = scheduledDays
        self.reps = reps
        self.lapses = lapses
        self.lastReview = lastReview
        self.flag = flag
        self.suspended = suspended
        self.buriedUntil = buriedUntil
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.learningSteps = learningSteps
        self.guid = guid
        self.ord = ord
        self.queuePosition = queuePosition
        self.source = source
        self.deckPath = deckPath
        self.localId = localId ?? id
        self.sortOrder = sortOrder
        self.buriedUntilDay = buriedUntilDay
        self.additionalFields = additionalFields
    }

    public var subjectId: String { Deck.split(deckId).subjectId }
    public var lectureId: String { Deck.split(deckId).lectureId }

    /// Whether the card has never been reviewed.
    public var isNew: Bool { state == .new }

    /// Anki leech threshold used by the web app (`isLeech`: lapses ≥ 8).
    public var isLeech: Bool { lapses >= FSRSScheduler.leechThreshold }

    /// Is the card buried on the given study day?
    public func isBuried(onStudyDay day: String) -> Bool {
        guard let b = buriedUntilDay else { return false }
        return b > day
    }

    /// `isStudyEligible`: not suspended and not buried today.
    public func isStudyEligible(onStudyDay day: String) -> Bool {
        !suspended && !isBuried(onStudyDay: day)
    }

    /// The FSRS memory snapshot of this card.
    public var memory: FSRSCard {
        get {
            FSRSCard(due: due, stability: stability, difficulty: difficulty, scheduledDays: scheduledDays,
                     learningSteps: learningSteps, reps: reps, lapses: lapses, state: state, lastReview: lastReview)
        }
        set {
            due = newValue.due
            stability = newValue.stability
            difficulty = newValue.difficulty
            scheduledDays = newValue.scheduledDays
            learningSteps = newValue.learningSteps
            reps = newValue.reps
            lapses = newValue.lapses
            state = newValue.state
            lastReview = newValue.lastReview
        }
    }

    /// Resets the derived scheduling fields to a brand-new card.
    mutating func resetScheduling(now: Date) {
        memory = FSRSCard.empty(at: now)
        elapsedDays = 0
    }

    /// The id scheme for natively authored cards (identical to the web/MCP `buildNoteCards`).
    public static func makeStableId(guid: String, ord: Int) -> String {
        "anki:\(JS.encodeURIComponent(guid)):\(ord)"
    }

    /// `sha256(JSON.stringify([deckPath, rawFront])).slice(0, 32)`
    public static func makeGuid(deckPath: String, rawFront: String) -> String {
        let json = "[" + JS.quoted(deckPath) + "," + JS.quoted(rawFront) + "]"
        return String(SHA256.hex(Data(json.utf8)).prefix(32))
    }
}

// MARK: - Review log

/// One review, exactly as the web app logs and syncs it (`ReviewEvent` in `src/reviewLogCore.ts`).
/// The union of these events is the source of truth for every card's FSRS state.
public struct ReviewEvent: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var cardId: String
    public var subjectId: String
    public var lessonId: String
    public var rating: Rating
    /// ISO-8601 timestamp, kept verbatim (it is part of the synced encoding and the sort key).
    public var at: String
    public var durationMs: Int
    public var isNew: Bool
    public var retention: Double?
    public var fuzz: Bool?
    /// Interval chosen by load balancing / Easy Days, replayed verbatim.
    public var scheduledDays: Int?
    public var demo: Bool?
    /// `"anki"` for imported Anki history.
    public var source: String?
    /// Anki revlog row (`{ ivl, lastIvl, factor, type }`), preserved verbatim.
    public var anki: JSONValue?

    public init(
        id: String,
        cardId: String,
        subjectId: String,
        lessonId: String,
        rating: Rating,
        at: String,
        durationMs: Int,
        isNew: Bool,
        retention: Double? = nil,
        fuzz: Bool? = nil,
        scheduledDays: Int? = nil,
        demo: Bool? = nil,
        source: String? = nil,
        anki: JSONValue? = nil
    ) {
        self.id = id
        self.cardId = cardId
        self.subjectId = subjectId
        self.lessonId = lessonId
        self.rating = rating
        self.at = at
        self.durationMs = durationMs
        self.isNew = isNew
        self.retention = retention
        self.fuzz = fuzz
        self.scheduledDays = scheduledDays
        self.demo = demo
        self.source = source
        self.anki = anki
    }

    public var deckId: String { Deck.makeId(subjectId: subjectId, lectureId: lessonId) }

    /// Parsed timestamp in ms (nil if unparseable).
    public var atMillis: Double? { JS.parseDate(at) }
    public var date: Date? { atMillis.map { Date(millis: $0) } }

    /// The deterministic id for legacy entries without one (`legacy:<cardId>:<at>:<rating>`).
    public static func legacyId(cardId: String, at: String, rating: Rating) -> String {
        "legacy:\(cardId):\(at):\(rating.webValue)"
    }

    // MARK: Web JSON

    /// Validates like `isReviewEvent` (after `withStableId`).
    public init?(web value: JSONValue) {
        guard let o = value.objectValue,
              let cardId = o.string("cardId"), let subjectId = o.string("subjectId"), let lessonId = o.string("lessonId"),
              let ratingRaw = o.string("rating"), let rating = Rating(webValue: ratingRaw),
              let at = o.string("at"), let duration = o.double("durationMs"), let isNew = o.bool("isNew")
        else { return nil }
        let id = o.string("id").flatMap { $0.isEmpty ? nil : $0 } ?? ReviewEvent.legacyId(cardId: cardId, at: at, rating: rating)
        self.init(id: id, cardId: cardId, subjectId: subjectId, lessonId: lessonId, rating: rating, at: at,
                  durationMs: Int(duration), isNew: isNew,
                  retention: o.double("retention"), fuzz: o.bool("fuzz"),
                  scheduledDays: o.int("scheduledDays"), demo: o.bool("demo"),
                  source: o.string("source"), anki: o["anki"])
    }

    public var webValue: JSONValue {
        var o: [String: JSONValue] = [
            "id": .string(id), "cardId": .string(cardId), "subjectId": .string(subjectId), "lessonId": .string(lessonId),
            "rating": .string(rating.webValue), "at": .string(at), "durationMs": JSONValue(durationMs), "isNew": .bool(isNew),
        ]
        if let retention { o["retention"] = .number(retention) }
        if let fuzz { o["fuzz"] = .bool(fuzz) }
        if let scheduledDays { o["scheduledDays"] = JSONValue(scheduledDays) }
        if let demo { o["demo"] = .bool(demo) }
        if let source { o["source"] = .string(source) }
        if let anki { o["anki"] = anki }
        return .object(o)
    }
}

/// A derived, FSRS-style review log row for UI and analytics (computed while replaying events).
///
/// `state` is the card's state *before* the answer (Anki revlog `type`); `due`, `stability`,
/// `difficulty` and `scheduledDays` describe the card *after* the answer; `elapsedDays` is the
/// UTC-day gap since the previous review and `lastElapsedDays` the gap before that.
public struct ReviewLog: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var cardId: String
    public var deckId: String
    public var rating: Rating
    public var state: CardState
    public var due: Date
    public var stability: Double
    public var difficulty: Double
    public var elapsedDays: Int
    public var lastElapsedDays: Int
    public var scheduledDays: Int
    public var reviewDate: Date
    public var durationMs: Int

    public init(id: String, cardId: String, deckId: String, rating: Rating, state: CardState, due: Date,
                stability: Double, difficulty: Double, elapsedDays: Int, lastElapsedDays: Int,
                scheduledDays: Int, reviewDate: Date, durationMs: Int) {
        self.id = id
        self.cardId = cardId
        self.deckId = deckId
        self.rating = rating
        self.state = state
        self.due = due
        self.stability = stability
        self.difficulty = difficulty
        self.elapsedDays = elapsedDays
        self.lastElapsedDays = lastElapsedDays
        self.scheduledDays = scheduledDays
        self.reviewDate = reviewDate
        self.durationMs = durationMs
    }
}
