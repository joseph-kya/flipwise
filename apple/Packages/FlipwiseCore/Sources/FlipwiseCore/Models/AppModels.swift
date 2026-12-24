import Foundation

// MARK: - Sync state

/// What the UI shows about cloud sync.
public enum SyncState: Codable, Hashable, Sendable {
    case idle
    case syncing
    case synced(Date)
    case offline
    case error(String)

    public var isSyncing: Bool { self == .syncing }

    public var lastSyncedAt: Date? { if case .synced(let d) = self { return d }; return nil }
}

// MARK: - Summaries & insights

/// A course with its study counts (the Today/Library rows).
public struct SubjectSummary: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var name: String
    /// Reviews due now (after daily limits).
    public var dueCount: Int
    /// New cards available today (after daily limits).
    public var newCount: Int
    public var totalCount: Int
    /// Share of the course's cards that are mastered (`src/mastery.ts`).
    public var masteryRatio: Double
    public var decks: [Deck]

    public init(id: String, name: String, dueCount: Int, newCount: Int, totalCount: Int, masteryRatio: Double, decks: [Deck]) {
        self.id = id
        self.name = name
        self.dueCount = dueCount
        self.newCount = newCount
        self.totalCount = totalCount
        self.masteryRatio = masteryRatio
        self.decks = decks
    }
}

/// One study day (`YYYY-MM-DD`, 04:00 rollover) of activity — or, in a forecast, of due cards.
public struct DailyActivity: Identifiable, Codable, Hashable, Sendable {
    public var dateKey: String
    public var reviewCount: Int
    public var newCount: Int
    public var againCount: Int
    public var durationMs: Int

    public var id: String { dateKey }

    public init(dateKey: String, reviewCount: Int = 0, newCount: Int = 0, againCount: Int = 0, durationMs: Int = 0) {
        self.dateKey = dateKey
        self.reviewCount = reviewCount
        self.newCount = newCount
        self.againCount = againCount
        self.durationMs = durationMs
    }
}

public struct InsightMetrics: Codable, Hashable, Sendable {
    public var currentStreak: Int
    public var longestStreak: Int
    public var totalReviewedToday: Int
    public var dueToday: Int
    /// Share of review-state answers that were not "again" (0…1).
    public var retentionRate: Double
    /// The last 14 study days, oldest first (the last 7 are the 7-day view).
    public var dailyActivity: [DailyActivity]
    public var leechCardIds: [String]
    /// Cards falling due on each of the next 7 study days (`reviewCount` = due count).
    public var forecastNext7Days: [DailyActivity]

    public init(currentStreak: Int = 0, longestStreak: Int = 0, totalReviewedToday: Int = 0, dueToday: Int = 0,
                retentionRate: Double = 0, dailyActivity: [DailyActivity] = [], leechCardIds: [String] = [],
                forecastNext7Days: [DailyActivity] = []) {
        self.currentStreak = currentStreak
        self.longestStreak = longestStreak
        self.totalReviewedToday = totalReviewedToday
        self.dueToday = dueToday
        self.retentionRate = retentionRate
        self.dailyActivity = dailyActivity
        self.leechCardIds = leechCardIds
        self.forecastNext7Days = forecastNext7Days
    }

    public static let empty = InsightMetrics()

    /// The last 7 days of `dailyActivity`.
    public var last7Days: [DailyActivity] { Array(dailyActivity.suffix(7)) }
}

// MARK: - Notes

/// A study note (the web's `Source`: a lecture's clean markdown attached to a course). Local to the
/// device like on the web, and included in backups.
public struct NoteDocument: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var title: String
    /// The course (subject id) the note belongs to.
    public var subject: String?
    public var markdown: String
    public var sourceName: String?
    public var linkedDeckId: String?
    public var createdAt: Date
    public var updatedAt: Date
    public var deletedAt: Date?

    public init(id: String, title: String, subject: String?, markdown: String, sourceName: String? = nil,
                linkedDeckId: String? = nil, createdAt: Date = Date(), updatedAt: Date = Date(), deletedAt: Date? = nil) {
        self.id = id
        self.title = title
        self.subject = subject
        self.markdown = markdown
        self.sourceName = sourceName
        self.linkedDeckId = linkedDeckId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
    }

    /// SHA-256 of the normalized markdown (the web's `Source.hash`).
    public var contentHash: String { SHA256.hex(NoteDocument.normalizeMarkdown(markdown)) }

    /// `normalizeMarkdown`: LF line endings, no trailing blanks, trimmed.
    public static func normalizeMarkdown(_ markdown: String) -> String {
        let lf = markdown.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        let lines = lf.split(separator: "\n", omittingEmptySubsequences: false).map { line -> Substring in
            var l = line
            while let last = l.last, last == " " || last == "\t" { l = l.dropLast() }
            return l
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func titleKey(_ title: String) -> String {
        collapseWhitespace(title).lowercased()
    }

    static func collapseWhitespace(_ s: String) -> String {
        s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    /// `sourceId(subjectId, title)`: stable for one course + title.
    public static func makeId(subjectId: String, title: String) -> String {
        "src-" + SHA256.hex("\(subjectId)::\(titleKey(title))").prefix(16)
    }

    /// `makeSource`
    public static func make(subjectId: String, title: String, markdown: String, now: Date = Date()) -> NoteDocument {
        let name = collapseWhitespace(title).isEmpty ? "Notes" : collapseWhitespace(title)
        return NoteDocument(id: makeId(subjectId: subjectId, title: name), title: name, subject: subjectId,
                            markdown: normalizeMarkdown(markdown), createdAt: now, updatedAt: now)
    }

    /// The web `Source` JSON used in backups.
    public var webValue: JSONValue {
        let clean = NoteDocument.normalizeMarkdown(markdown)
        return [
            "id": .string(id), "subjectId": .string(subject ?? ""), "title": .string(title), "markdown": .string(clean),
            "hash": .string(SHA256.hex(clean)), "updatedAt": .number(updatedAt.millis),
        ]
    }

    public init?(web value: JSONValue) {
        guard let o = value.objectValue, let id = o.string("id"), let subjectId = o.string("subjectId"),
              let title = o.string("title"), let markdown = o.string("markdown") else { return nil }
        let updated = o.double("updatedAt").map { Date(millis: $0) } ?? Date()
        self.init(id: id, title: title, subject: subjectId, markdown: markdown, createdAt: updated, updatedAt: updated)
    }
}

// MARK: - Study session

/// Order in which a session serves cards.
public enum StudyOrder: String, Codable, CaseIterable, Sendable, Hashable {
    /// Web default: learning cards first, then due reviews interleaved with new cards.
    case scheduled
    /// Due cards only, most overdue first.
    case dueFirst
    /// Shuffled.
    case random
}

public enum StudyMode: String, Codable, CaseIterable, Sendable, Hashable {
    /// Normal scheduled study: answers are rated and logged.
    case standard
    /// Cram/preview: cards are shown and rated but nothing is logged or rescheduled.
    case cram
}

public struct StudySessionOptions: Codable, Hashable, Sendable {
    public var order: StudyOrder
    public var includeNew: Bool
    public var studyMode: StudyMode
    /// Restrict to one course or deck (nil = everything).
    public var subjectId: String?
    public var deckId: String?
    /// Optional search query further restricting the queue.
    public var query: String?

    public init(order: StudyOrder = .scheduled, includeNew: Bool = true, studyMode: StudyMode = .standard,
                subjectId: String? = nil, deckId: String? = nil, query: String? = nil) {
        self.order = order
        self.includeNew = includeNew
        self.studyMode = studyMode
        self.subjectId = subjectId
        self.deckId = deckId
        self.query = query
    }
}

/// One answer that can be undone.
public struct StudyUndoEntry: Codable, Hashable, Sendable {
    public var cardId: String
    public var eventId: String?
    public var rating: Rating
    /// The queue as it was before the answer.
    public var queueBefore: [String]
    public var completedBefore: Int

    public init(cardId: String, eventId: String?, rating: Rating, queueBefore: [String], completedBefore: Int) {
        self.cardId = cardId
        self.eventId = eventId
        self.rating = rating
        self.queueBefore = queueBefore
        self.completedBefore = completedBefore
    }
}

/// The state of an active study session (pure value; the store drives it).
public struct StudySessionState: Codable, Hashable, Sendable {
    public var options: StudySessionOptions
    /// Card ids still to study, in order; `queue.first` is the current card.
    public var queue: [String]
    public var completedCount: Int
    public var isFlipped: Bool
    public var undoStack: [StudyUndoEntry]
    public var startedAt: Date
    /// When the current card was shown (for `durationMs`).
    public var shownAt: Date

    public init(options: StudySessionOptions = StudySessionOptions(), queue: [String] = [], completedCount: Int = 0,
                isFlipped: Bool = false, undoStack: [StudyUndoEntry] = [], startedAt: Date = Date(), shownAt: Date = Date()) {
        self.options = options
        self.queue = queue
        self.completedCount = completedCount
        self.isFlipped = isFlipped
        self.undoStack = undoStack
        self.startedAt = startedAt
        self.shownAt = shownAt
    }

    public var currentCardId: String? { queue.first }
    public var remainingCount: Int { queue.count }
    public var isFinished: Bool { queue.isEmpty }
    public var canUndo: Bool { !undoStack.isEmpty }

    public mutating func flip() { isFlipped.toggle() }

    /// Record an answer: removes the current card, optionally re-queues it (learning steps that
    /// fall due within the session), and pushes an undo entry.
    public mutating func answer(rating: Rating, eventId: String?, requeueAt position: Int?, now: Date = Date()) {
        guard let current = queue.first else { return }
        undoStack.append(StudyUndoEntry(cardId: current, eventId: eventId, rating: rating, queueBefore: queue, completedBefore: completedCount))
        if undoStack.count > 50 { undoStack.removeFirst(undoStack.count - 50) }
        queue.removeFirst()
        if let position {
            queue.insert(current, at: min(max(0, position), queue.count))
        } else {
            completedCount += 1
        }
        isFlipped = false
        shownAt = now
    }

    /// Pops the last answer, restoring the queue. Returns the undone entry.
    @discardableResult
    public mutating func undo(now: Date = Date()) -> StudyUndoEntry? {
        guard let last = undoStack.popLast() else { return nil }
        queue = last.queueBefore
        completedCount = last.completedBefore
        isFlipped = true
        shownAt = now
        return last
    }

    /// Removes a card from the queue (suspended, buried or deleted mid-session).
    public mutating func remove(cardId: String) {
        let wasCurrent = queue.first == cardId
        queue.removeAll { $0 == cardId }
        if wasCurrent { isFlipped = false }
    }
}
