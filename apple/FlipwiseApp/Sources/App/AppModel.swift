import Foundation
import Observation
import SwiftUI
import FlipwiseCore

/// App-side view model over `FlipwiseStore`.
///
/// Views read contract types (`Deck`, `Card`, `NoteDocument`, …) through this model and never touch
/// the store directly; every call into another module lives in `Integration/CoreBridge.swift`,
/// so module API changes are absorbed in one file.
@MainActor
@Observable
final class AppModel {
    let store: FlipwiseStore

    /// Ticks every minute so due counts roll forward without a relaunch.
    var now: Date = .now
    /// The most recent user-facing failure (shown as a dismissible banner).
    var errorMessage: String?
    /// Short-lived confirmation text ("Card saved", "Backup exported").
    var toast: String?

    @ObservationIgnored private var clock: Task<Void, Never>?

    init(store: FlipwiseStore) {
        self.store = store
    }

    func startClock() {
        guard clock == nil else { return }
        clock = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                self?.now = .now
            }
        }
    }

    // MARK: - Live collections (tombstones filtered)

    var decks: [Deck] {
        rawDecks
            .filter { $0.deletedAt == nil }
            .sorted { ($0.sortOrder, $0.name.localizedLowercase) < ($1.sortOrder, $1.name.localizedLowercase) }
    }

    var cards: [Card] { rawCards.filter { $0.deletedAt == nil } }

    var notes: [NoteDocument] {
        rawNotes.filter { $0.deletedAt == nil }.sorted { $0.updatedAt > $1.updatedAt }
    }

    func deck(id: String) -> Deck? { decks.first { $0.id == id } }
    func card(id: String) -> Card? { cards.first { $0.id == id } }
    func note(id: String) -> NoteDocument? { notes.first { $0.id == id } }

    func cards(inDeck deckId: String) -> [Card] {
        cards.filter { $0.deckId == deckId }.sorted { $0.createdAt < $1.createdAt }
    }

    /// Child decks of a parent deck, or top-level decks of a subject.
    func childDecks(of parentId: String) -> [Deck] {
        decks.filter { $0.parentDeckId == parentId }
    }

    // MARK: - Subjects

    /// Subject summaries from the store; decks with no subject fall under "Unsorted".
    var subjectSummaries: [SubjectSummary] {
        let fromStore = rawSubjects
        if !fromStore.isEmpty { return fromStore }
        return derivedSubjects
    }

    func subjectName(for deck: Deck) -> String {
        guard let id = deck.subjectId else { return "Unsorted" }
        return subjectSummaries.first { $0.id == id }?.name ?? Self.humanize(id)
    }

    /// "physics-1" → "Physics 1" for subjects the store has not named.
    nonisolated static func humanize(_ id: String) -> String {
        let words = id.split(whereSeparator: { $0 == "-" || $0 == "_" })
        guard !words.isEmpty else { return id }
        return words.map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
    }

    /// A stable subject id for a typed subject name ("Physics 1" → "physics-1").
    nonisolated static func subjectId(forName name: String) -> String {
        let lowered = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let mapped = lowered.map { $0.isLetter || $0.isNumber ? $0 : "-" }
        return String(mapped).split(separator: "-").joined(separator: "-")
    }

    /// Local fallback when the store does not publish summaries.
    private var derivedSubjects: [SubjectSummary] {
        let grouped = Dictionary(grouping: decks) { $0.subjectId ?? "" }
        return grouped.keys.sorted().map { key in
            let subjectDecks = grouped[key] ?? []
            let ids = Set(subjectDecks.map(\.id))
            let subjectCards = cards.filter { ids.contains($0.deckId) }
            let mature = subjectCards.filter { $0.state == .review && $0.stability >= 21 }.count
            return makeSubjectSummary(
                id: key.isEmpty ? "unsorted" : key,
                name: key.isEmpty ? "Unsorted" : Self.humanize(key),
                dueCount: subjectCards.filter { isDue($0) && $0.state != .new }.count,
                newCount: subjectCards.filter { $0.state == .new && isEligible($0) }.count,
                totalCount: subjectCards.count,
                masteryRatio: subjectCards.isEmpty ? 0 : Double(mature) / Double(subjectCards.count),
                decks: subjectDecks
            )
        }
    }

    // MARK: - Study day (04:00 rollover, shared with Today, Study and Progress)

    nonisolated static let rolloverHour = 4

    /// Start of the current study day.
    var studyDayStart: Date { Self.studyDayStart(for: now) }

    nonisolated static func studyDayStart(for date: Date, calendar: Calendar = .current) -> Date {
        let shifted = calendar.date(byAdding: .hour, value: -rolloverHour, to: date) ?? date
        let day = calendar.startOfDay(for: shifted)
        return calendar.date(byAdding: .hour, value: rolloverHour, to: day) ?? day
    }

    /// YYYY-MM-DD for the study day containing `date`.
    nonisolated static func dayKey(for date: Date, calendar: Calendar = .current) -> String {
        let shifted = calendar.date(byAdding: .hour, value: -rolloverHour, to: date) ?? date
        let c = calendar.dateComponents([.year, .month, .day], from: shifted)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    nonisolated static func date(fromDayKey key: String) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    var todayKey: String { Self.dayKey(for: now) }

    // MARK: - Queue

    /// Not deleted, not suspended, not buried.
    func isEligible(_ card: Card) -> Bool {
        guard card.deletedAt == nil, !card.suspended else { return false }
        if let buried = card.buriedUntil, buried > now { return false }
        return true
    }

    /// Reviewable now. Cards due later today count as due (study-day semantics), except
    /// (re)learning steps, which wait for their exact minute.
    func isDue(_ card: Card) -> Bool {
        guard isEligible(card) else { return false }
        switch card.state {
        case .new: return true
        case .learning, .relearning: return card.due <= now
        case .review:
            let endOfDay = Calendar.current.date(byAdding: .day, value: 1, to: studyDayStart) ?? now
            return card.due < endOfDay
        }
    }

    private var todayActivity: DailyActivity? {
        insights.dailyActivity.first { $0.dateKey == todayKey }
    }

    /// Remaining new-card allowance today across the library.
    var newAllowanceToday: Int {
        max(0, dailyNewLimit - (todayActivity?.newCount ?? 0))
    }

    /// Remaining review allowance today across the library.
    var reviewAllowanceToday: Int {
        max(0, dailyReviewLimit - (todayActivity?.reviewCount ?? 0))
    }

    /// The study queue honouring daily limits, per-deck caps and options.
    func queue(deckIds: Set<String>? = nil, options: StudyOptions = .default) -> [Card] {
        let scoped = cards.filter { card in
            guard let deckIds else { return true }
            return deckIds.contains(card.deckId)
        }

        if options.mode == .catchUp {
            let overdue = scoped.filter { isDue($0) && $0.state != .new }.sorted { $0.due < $1.due }
            return Array(overdue.prefix(StudyOptions.catchUpBacklog))
        }

        if options.mode == .cram {
            return scoped.filter(isEligible).shuffled()
        }

        var reviews = scoped.filter { isDue($0) && $0.state != .new }
        reviews.sort { lhs, rhs in
            // Learning steps first, then most overdue.
            let l = lhs.state == .review ? 1 : 0
            let r = rhs.state == .review ? 1 : 0
            return (l, lhs.due) < (r, rhs.due)
        }
        reviews = capPerDeck(reviews, limit: { $0.maxReviewsPerDay })
        reviews = Array(reviews.prefix(reviewAllowanceToday + reviews.filter { $0.state != .review }.count))

        var fresh: [Card] = []
        if options.includeNew {
            fresh = scoped.filter { $0.state == .new && isEligible($0) }
                .sorted { $0.createdAt < $1.createdAt }
            fresh = capPerDeck(fresh, limit: { $0.newCardsPerDay })
            fresh = Array(fresh.prefix(newAllowanceToday))
        }

        switch options.order {
        case .dueFirst:
            return reviews + fresh
        case .mixed:
            return interleave(reviews, fresh)
        case .random:
            return (reviews + fresh).shuffled()
        case .newFirst:
            return fresh + reviews
        }
    }

    /// Due count shown on Today (reviews + today's new allowance).
    var dueTodayCount: Int { queue().count }

    func dueCount(deckIds: Set<String>) -> Int { queue(deckIds: deckIds).count }

    func deckIds(forSubject subjectId: String) -> Set<String> {
        if let summary = subjectSummaries.first(where: { $0.id == subjectId }), !summary.decks.isEmpty {
            return Set(summary.decks.map(\.id))
        }
        return Set(decks.filter { ($0.subjectId ?? "unsorted") == subjectId }.map(\.id))
    }

    /// The deck and all of its descendants.
    func deckTree(_ deckId: String) -> Set<String> {
        var result: Set<String> = [deckId]
        var frontier = [deckId]
        while let next = frontier.popLast() {
            for child in decks where child.parentDeckId == next && !result.contains(child.id) {
                result.insert(child.id)
                frontier.append(child.id)
            }
        }
        return result
    }

    private func capPerDeck(_ list: [Card], limit: (Deck) -> Int?) -> [Card] {
        var used: [String: Int] = [:]
        var lookup: [String: Deck] = [:]
        for deck in decks { lookup[deck.id] = deck }
        return list.filter { card in
            guard let deck = lookup[card.deckId], let cap = limit(deck) else { return true }
            let count = used[card.deckId, default: 0]
            guard count < cap else { return false }
            used[card.deckId] = count + 1
            return true
        }
    }

    private func interleave(_ a: [Card], _ b: [Card]) -> [Card] {
        guard !b.isEmpty else { return a }
        guard !a.isEmpty else { return b }
        var out: [Card] = []
        out.reserveCapacity(a.count + b.count)
        let ratio = max(1, a.count / max(1, b.count))
        var ai = 0, bi = 0
        while ai < a.count || bi < b.count {
            for _ in 0..<ratio where ai < a.count {
                out.append(a[ai]); ai += 1
            }
            if bi < b.count { out.append(b[bi]); bi += 1 }
        }
        return out
    }

    // MARK: - Interval labels

    /// "<1m", "10m", "3h", "4d", "2.5mo", "1.2y" for an interval in seconds.
    nonisolated static func intervalLabel(_ seconds: TimeInterval) -> String {
        let minutes = seconds / 60
        if minutes < 1 { return "<1m" }
        if minutes < 60 { return "\(Int(minutes.rounded()))m" }
        let hours = minutes / 60
        if hours < 24 { return "\(Int(hours.rounded()))h" }
        let days = hours / 24
        if days < 30 { return "\(Int(days.rounded()))d" }
        let months = days / 30.4375
        if months < 12 { return months < 10 ? String(format: "%.1fmo", months) : "\(Int(months.rounded()))mo" }
        return String(format: "%.1fy", days / 365.25)
    }

    // MARK: - Feedback

    func show(error: Error) {
        errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }

    func flash(_ message: String) {
        toast = message
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            if self?.toast == message { self?.toast = nil }
        }
    }
}

// MARK: - Study options (app-level session configuration)

struct StudyOptions: Hashable, Sendable {
    enum Order: String, CaseIterable, Identifiable, Sendable {
        case dueFirst, mixed, newFirst, random
        var id: String { rawValue }
        var label: String {
            switch self {
            case .dueFirst: "Reviews first"
            case .mixed: "Mixed"
            case .newFirst: "New first"
            case .random: "Random"
            }
        }
    }

    enum Mode: String, CaseIterable, Identifiable, Sendable {
        case standard, catchUp, cram
        var id: String { rawValue }
        var label: String {
            switch self {
            case .standard: "Standard"
            case .catchUp: "Catch-up"
            case .cram: "Practice"
            }
        }
        var detail: String {
            switch self {
            case .standard: "Due reviews and today's new cards, scheduled with FSRS."
            case .catchUp: "One fast pass over your overdue backlog, oldest first. Knew it counts as Good, Didn't know as Again."
            case .cram: "Practise any card. Ratings still update the schedule."
            }
        }
    }

    var order: Order = .dueFirst
    var includeNew: Bool = true
    var mode: Mode = .standard

    static let `default` = StudyOptions()
    static let catchUpBacklog = 50
}
