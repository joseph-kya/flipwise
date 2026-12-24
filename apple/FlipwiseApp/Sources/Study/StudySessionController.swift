import Foundation
import Observation
import SwiftUI
import FlipwiseCore

/// Drives one study session: the queue, flip state, ratings, undo and completion.
///
/// Scheduling happens in FlipwiseCore (`FSRSScheduler` via the store); this controller only
/// orders the session and keeps the UI honest about what is left.
@MainActor
@Observable
final class StudySessionController {
    enum ExitDirection: Sendable { case left, right, up }

    struct UndoEntry {
        let token: UUID
        let queue: [Card]
        let completed: Int
        let tally: [Rating: Int]
        let rating: Rating
        var eventId: String?
    }

    private(set) var queue: [Card] = []
    private(set) var completed = 0
    private(set) var isFlipped = false
    private(set) var tally: [Rating: Int] = [:]
    private(set) var exitDirection: ExitDirection = .right
    private(set) var lastRating: Rating?
    /// Bumps on every rating/undo so haptics and animations can key off it.
    private(set) var ratingEvent = 0
    private(set) var undoEvent = 0
    private(set) var startedAt = Date.now
    private(set) var studiedMs = 0

    var options: StudyOptions
    var isEditing = false
    var isShowingOptions = false
    var isConfirmingEnd = false
    var reduceMotion = false

    let title: String
    let deckIds: Set<String>?

    @ObservationIgnored private weak var model: AppModel?
    @ObservationIgnored private var undoStack: [UndoEntry] = []
    @ObservationIgnored private var shownAt = Date.now
    @ObservationIgnored var onDismiss: (() -> Void)?

    init(launch: StudyLaunch, model: AppModel) {
        self.title = launch.title
        self.deckIds = launch.deckIds
        self.options = launch.options
        self.model = model
        rebuildQueue()
    }

    // MARK: - Derived state

    var currentCard: Card? { queue.first }
    var upcoming: [Card] { Array(queue.prefix(3)) }
    var remaining: Int { queue.count }
    var total: Int { completed + remaining }
    var progress: Double { total == 0 ? 1 : Double(completed) / Double(total) }
    var isComplete: Bool { queue.isEmpty }
    var canUndo: Bool { !undoStack.isEmpty }
    var acceptsShortcuts: Bool { !isEditing && !isShowingOptions && !isConfirmingEnd }
    var canRate: Bool { isFlipped && currentCard != nil && acceptsShortcuts }
    var isCatchUp: Bool { options.mode == .catchUp }

    var reviewedCount: Int { tally.values.reduce(0, +) }

    /// Share of answers that were not "Again".
    var recallRate: Double {
        let total = reviewedCount
        guard total > 0 else { return 0 }
        return Double(total - (tally[.again] ?? 0)) / Double(total)
    }

    func intervalLabels() -> [Rating: String] {
        guard let card = currentCard, let model else { return [:] }
        return model.intervalPreviews(for: card)
    }

    func deckName(for card: Card) -> String? {
        model?.deck(id: card.deckId)?.name
    }

    static func title(for rating: Rating) -> String {
        switch rating {
        case .again: "Again"
        case .hard: "Hard"
        case .good: "Good"
        case .easy: "Easy"
        }
    }

    // MARK: - Queue

    func rebuildQueue() {
        guard let model else { return }
        queue = model.queue(deckIds: deckIds, options: options)
        isFlipped = false
        shownAt = .now
    }

    func apply(options newOptions: StudyOptions) {
        options = newOptions
        undoStack.removeAll()
        withAnimation(animation) { rebuildQueue() }
    }

    // MARK: - Actions

    func flip() {
        guard currentCard != nil, acceptsShortcuts else { return }
        withAnimation(reduceMotion ? .easeInOut(duration: 0.18) : .spring(response: 0.5, dampingFraction: 0.82)) {
            isFlipped.toggle()
        }
    }

    func rate(_ rating: Rating) {
        guard let card = currentCard, isFlipped, acceptsShortcuts else { return }
        let elapsed = Date.now.timeIntervalSince(shownAt)
        // Cap idle time so a card left open overnight doesn't skew answer-time stats.
        let durationMs = Int(min(elapsed, 120) * 1000)

        let entryToken = UUID()
        undoStack.append(UndoEntry(token: entryToken, queue: queue, completed: completed, tally: tally, rating: rating, eventId: nil))
        if undoStack.count > 50 { undoStack.removeFirst() }

        exitDirection = switch rating {
        case .again: .left
        case .hard: .up
        case .good, .easy: .right
        }
        lastRating = rating
        ratingEvent += 1

        // Let the exit direction land in a render pass before the card is removed.
        Task { @MainActor [weak self] in
            guard let self else { return }
            withAnimation(self.animation) {
                self.queue.removeFirst()
                self.completed += 1
                self.tally[rating, default: 0] += 1
                self.isFlipped = false
                self.studiedMs += durationMs
            }
            self.shownAt = .now
            let recordedEventId = await self.model?.review(card, rating: rating, durationMs: durationMs)
            if let recordedEventId, let idx = self.undoStack.lastIndex(where: { $0.token == entryToken }) {
                self.undoStack[idx].eventId = recordedEventId
            }
            self.requeueIfLearning(card.id)
        }
    }

    /// Catch-up mode answers: Knew it = Good, Didn't know = Again.
    func answerCatchUp(knew: Bool) {
        if !isFlipped {
            isFlipped = true
        }
        rate(knew ? .good : .again)
    }

    func undo() {
        guard let entry = undoStack.popLast() else { return }
        undoEvent += 1
        withAnimation(animation) {
            queue = entry.queue
            completed = entry.completed
            tally = entry.tally
            isFlipped = true
        }
        shownAt = .now
        let eventId = entry.eventId
        Task { [weak self] in await self?.model?.undoReview(eventId: eventId) }
    }

    /// Short (re)learning steps come back later in the same session.
    private func requeueIfLearning(_ cardId: String) {
        guard options.mode != .catchUp, let model, let updated = model.card(id: cardId) else { return }
        guard updated.state == .learning || updated.state == .relearning else { return }
        guard updated.due.timeIntervalSinceNow < 20 * 60 else { return }
        guard !queue.contains(where: { $0.id == cardId }) else { return }
        withAnimation(animation) { queue.append(updated) }
    }

    // MARK: - Card actions (from the ••• menu)

    func replaceCurrent(with card: Card) {
        guard !queue.isEmpty, queue[0].id == card.id else { return }
        queue[0] = card
    }

    func suspendCurrent() {
        guard var card = currentCard, let model else { return }
        card.suspended = true
        removeCurrent(direction: .up)
        Task { await model.save(card) }
        model.flash("Card suspended")
    }

    func buryCurrent() {
        guard let card = currentCard, let model else { return }
        removeCurrent(direction: .up)
        model.buryCard(id: card.id)
        model.flash("Buried until tomorrow")
    }

    func setFlag(_ flag: CardFlag) {
        guard var card = currentCard, let model else { return }
        card.flag = flag
        queue[0] = card
        Task { await model.save(card) }
    }

    private func removeCurrent(direction: ExitDirection) {
        exitDirection = direction
        Task { @MainActor [weak self] in
            guard let self else { return }
            withAnimation(self.animation) {
                if !self.queue.isEmpty { self.queue.removeFirst() }
                self.isFlipped = false
            }
            self.shownAt = .now
        }
    }

    func requestDismiss() {
        if completed > 0 && !isComplete {
            isConfirmingEnd = true
        } else {
            onDismiss?()
        }
    }

    private var animation: Animation {
        reduceMotion ? .easeOut(duration: 0.2) : .spring(response: 0.42, dampingFraction: 0.8)
    }
}
