import Foundation

/// Why a puppy action was refused (`GameRejection`).
public enum PuppyRejection: String, Error, Sendable, Hashable, CaseIterable {
    case alreadyAdopted = "already-adopted"
    case noPuppy = "no-puppy"
    case unknownItem = "unknown-item"
    case alreadyOwned = "already-owned"
    case insufficientBalance = "insufficient-balance"
    case notOwned = "not-owned"
    case invalidAction = "invalid-action"

    public var message: String {
        switch self {
        case .alreadyAdopted: "You already have a companion."
        case .noPuppy: "Choose a companion first."
        case .unknownItem: "This item is unavailable."
        case .alreadyOwned: "You already own this accessory."
        case .insufficientBalance: "You need more paws for this."
        case .notOwned: "Unlock this accessory before wearing it."
        case .invalidAction: "The game changed. Try again."
        }
    }
}

/// The replayed ledger (`GameState`).
public struct PuppyLedgerState: Sendable, Hashable {
    public var mode: GameMode = .classic
    public var adopted = false
    public var breed: PuppyBreed = .honey
    public var name: String = PuppyBreed.honey.displayName
    public var adoptedAt: Int?
    public var equipped: [PuppyAccessorySlot: String] = [:]
    public var inventory: [String: Int] = [:]
    public var owned: [String] = []
    public var spent = 0
    /// Deduplicated events sorted by (at, id).
    public var ledger: [PuppyEvent] = []

    public init() {}
}

/// Paws earned from the review log (`earnedPaws` in `src/game/points.ts`).
public struct PawsEarned: Sendable, Hashable {
    public var total: Int
    public var today: Int
    public var byDay: [String: Int]
}

/// Pure, deterministic replay of the append-only puppy ledger, plus the action reducers. Every
/// replica materialises the identical state from the same set of events, in any arrival order.
public enum PuppyLedgerEngine {
    // MARK: Points

    public static let pawsPerRating: [Rating: Int] = [.again: 1, .hard: 2, .good: 3, .easy: 3]
    public static let firstReviewBonus = 1
    public static let dailyGoalCards = 20
    public static let dailyGoalBonus = 12
    public static let streakBonusMax = 0.5
    public static let streakMaxDays = 7
    public static let dailySoftCap = 75.0
    public static let dailyExtraLimit = 45.0
    public static let dailyExtraScale = 60.0

    /// Built-in demo card prefixes: their reviews never earn paws or sync.
    public static let demoCardPrefixes = ["analysis-1/", "robotics/", "physics-1/", "programming-1/"]

    /// `isSyncableReview`
    public static func isSyncableReview(_ e: ReviewEvent) -> Bool {
        if e.demo == true { return false }
        return !demoCardPrefixes.contains { e.cardId.hasPrefix($0) }
    }

    public static func streakMultiplier(_ days: Int) -> Double {
        let extra = min(streakMaxDays - 1, max(0, days - 1))
        return 1 + streakBonusMax * Double(extra) / Double(streakMaxDays - 1)
    }

    /// Lifetime and today's paws from the live (undo-free) review log.
    public static func earnedPaws(_ log: [ReviewEvent], now: Date, calendar: StudyCalendar = .current) -> PawsEarned {
        let cutoff = now.millis
        let todayKey = calendar.studyDay(now)
        struct Day { var bestByCard: [String: Int] = [:]; var firstReviews = 0 }
        var days: [String: Day] = [:]
        var seenIds: Set<String> = []
        var seenCards: Set<String> = []
        let chronological = log.compactMap { e -> (ReviewEvent, Double)? in
            guard let at = e.atMillis, at <= cutoff, isSyncableReview(e) else { return nil }
            return (e, at)
        }.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : JS.utf16Less($0.0.id, $1.0.id) }
        for (e, at) in chronological {
            if seenIds.contains(e.id) { continue }
            seenIds.insert(e.id)
            let first = !seenCards.contains(e.cardId)
            seenCards.insert(e.cardId)
            if e.source == "anki" { continue }
            let key = calendar.studyDay(Date(millis: at))
            var day = days[key] ?? Day()
            if first { day.firstReviews += 1 }
            day.bestByCard[e.cardId] = max(day.bestByCard[e.cardId] ?? 0, pawsPerRating[e.rating] ?? 0)
            days[key] = day
        }
        var total = 0
        var byDay: [String: Int] = [:]
        var previous: String?
        var run = 0
        for key in days.keys.sorted() {
            let day = days[key]!
            run = previous.map { StudyCalendar.shiftDateKey($0, 1) == key } == true ? run + 1 : 1
            previous = key
            var raw = Double(day.firstReviews * firstReviewBonus)
            for base in day.bestByCard.values { raw += Double(base) }
            let overflow = max(0, raw - dailySoftCap)
            let adjusted = min(raw, dailySoftCap) + dailyExtraLimit * overflow / (overflow + dailyExtraScale)
            let goal = day.bestByCard.count >= dailyGoalCards ? Double(dailyGoalBonus) : 0
            let paws = Int(((adjusted + goal) * streakMultiplier(run)).rounded(.down))
            byDay[key] = paws
            total += paws
        }
        return PawsEarned(total: total, today: byDay[todayKey] ?? 0, byDay: byDay)
    }

    /// Marginal paws a prospective review would earn (`pawsForReview`).
    public static func pawsForReview(_ log: [ReviewEvent], review: ReviewEvent, now: Date? = nil, calendar: StudyCalendar = .current) -> Int {
        guard review.source != "anki", isSyncableReview(review), !log.contains(where: { $0.id == review.id }) else { return 0 }
        let at = now ?? review.date ?? Date()
        let before = earnedPaws(log, now: at, calendar: calendar).total
        return max(0, earnedPaws(log + [review], now: at, calendar: calendar).total - before)
    }

    /// Native-only progression: level n needs 50·n·(n−1)/2 lifetime paws (100, 150, 200… per level).
    public static func level(forTotalPaws total: Int) -> (level: Int, xp: Int) {
        var level = 1
        var remaining = max(0, total)
        while remaining >= level * 50 + 50 {
            remaining -= level * 50 + 50
            level += 1
        }
        return (level, remaining)
    }

    // MARK: Replay

    /// `gameStateFromLedger`: dedupe by id (deterministic winner), sort by (at, id), replay.
    public static func replay(_ events: [PuppyEvent]) -> PuppyLedgerState {
        var unique: [String: PuppyEvent] = [:]
        for e in events {
            if let existing = unique[e.id] {
                if JS.utf16Less(e.canonicalJSON, existing.canonicalJSON) { unique[e.id] = e }
            } else {
                unique[e.id] = e
            }
        }
        var state = PuppyLedgerState()
        state.ledger = unique.values.sorted { $0.at != $1.at ? $0.at < $1.at : JS.utf16Less($0.id, $1.id) }
        for e in state.ledger { apply(e, to: &state) }
        return state
    }

    static func apply(_ e: PuppyEvent, to state: inout PuppyLedgerState) {
        switch e.kind {
        case .adopt:
            if !state.adopted { state.adoptedAt = e.at; state.equipped = [:] }
            state.adopted = true
            state.breed = e.breed ?? .honey
            state.name = e.name ?? ""
            state.mode = .game
        case .mode:
            state.mode = e.mode ?? .classic
        case .purchase:
            state.spent += e.price ?? 0
            let item = e.itemId ?? ""
            if e.itemKind == .food {
                state.inventory[item, default: 0] += 1
            } else {
                let canonical = PuppyCatalog.resolveCosmeticId(item)
                if !state.owned.contains(canonical) { state.owned.append(canonical) }
            }
        case .feed:
            // Retain legacy inventory without reviving the old hunger timer.
            if state.adopted, let item = e.itemId, let count = state.inventory[item], count != 0 {
                state.inventory[item] = count - 1
            }
        case .equip:
            guard state.adopted, let slot = e.slot else { return }
            if e.unequip {
                state.equipped[slot] = nil
            } else if let item = e.itemId {
                let canonical = PuppyCatalog.resolveCosmeticId(item)
                if state.owned.contains(canonical) { state.equipped[slot] = canonical }
            }
        }
    }

    /// Full puppy state for the UI.
    public static func materialize(ledger: PuppyLedgerState, reviews: [ReviewEvent], interactions: PuppyInteractions = PuppyInteractions(),
                                   now: Date = Date(), calendar: StudyCalendar = .current) -> PuppyState {
        let paws = earnedPaws(reviews, now: now, calendar: calendar)
        let (level, xp) = level(forTotalPaws: paws.total)
        let today = calendar.studyDay(now)
        let sameDay = interactions.studyDay == today
        return PuppyState(
            breed: ledger.breed, name: ledger.name, pawsBalance: paws.total - ledger.spent, totalPawsEarned: paws.total,
            ownedAccessoryIds: Set(ledger.owned), equippedAccessories: ledger.equipped,
            treatsGivenToday: sameDay ? interactions.treats : 0, petsToday: sameDay ? interactions.pets : 0,
            lastInteractionAt: interactions.lastInteractionAt, level: level, xp: xp, isAdopted: ledger.adopted, mode: ledger.mode,
            adoptedAt: ledger.adoptedAt.map { Date(millis: Double($0)) }, spentPaws: ledger.spent, pawsEarnedToday: paws.today,
            inventory: ledger.inventory, ownedAccessoryOrder: ledger.owned)
    }

    // MARK: Actions (each returns the new events to append)

    /// Stamps events after the latest ledger time so local order is preserved (`recordMany`).
    static func stamp(_ state: PuppyLedgerState, _ items: [(PuppyEvent, String)], now: Int) -> Result<[PuppyEvent], PuppyRejection> {
        var latest = state.ledger.last?.at ?? -1
        var ids = Set(state.ledger.map(\.id))
        var out: [PuppyEvent] = []
        for (template, id) in items {
            guard !id.isEmpty, !id.contains("/"), !ids.contains(id) else { return .failure(.invalidAction) }
            var e = template
            e.id = id
            e.at = max(now >= 0 ? now : 0, latest + 1)
            ids.insert(id)
            out.append(e)
            latest = e.at
        }
        return .success(out)
    }

    static func cleanName(_ name: String, breed: PuppyBreed) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let clipped = String(decoding: Array(trimmed.utf16.prefix(40)), as: UTF16.self) // JS `slice(0, 40)`
        return clipped.isEmpty ? breed.displayName : clipped
    }

    public static func adopt(_ state: PuppyLedgerState, breed: PuppyBreed, name: String, now: Int, id: String) -> Result<[PuppyEvent], PuppyRejection> {
        if state.adopted { return .failure(.alreadyAdopted) }
        return stamp(state, [(.adopt(id: id, at: now, breed: breed, name: cleanName(name, breed: breed)), id)], now: now)
    }

    /// Change breed or name while keeping paws and accessories (an extra `adopt` event).
    public static func updatePuppy(_ state: PuppyLedgerState, breed: PuppyBreed, name: String, now: Int, id: String) -> Result<[PuppyEvent], PuppyRejection> {
        guard state.adopted else { return .failure(.noPuppy) }
        let clean = cleanName(name, breed: breed)
        if state.breed == breed && state.name == clean { return .success([]) }
        return stamp(state, [(.adopt(id: id, at: now, breed: breed, name: clean), id)], now: now)
    }

    public static func setMode(_ state: PuppyLedgerState, mode: GameMode, now: Int, id: String) -> Result<[PuppyEvent], PuppyRejection> {
        if mode == .game && !state.adopted { return .failure(.noPuppy) }
        if state.mode == mode { return .success([]) }
        return stamp(state, [(.mode(id: id, at: now, mode: mode), id)], now: now)
    }

    /// One unlock writes a purchase and an equip event, in order.
    public static func buyAndEquip(_ state: PuppyLedgerState, itemId: String, earnedTotal: Int, now: Int,
                                   purchaseId: String, equipId: String) -> Result<[PuppyEvent], PuppyRejection> {
        guard state.adopted else { return .failure(.noPuppy) }
        guard let item = PuppyCatalog.accessory(id: itemId) else { return .failure(.unknownItem) }
        if state.owned.contains(item.id) { return .failure(.alreadyOwned) }
        if earnedTotal - state.spent < item.costPaws { return .failure(.insufficientBalance) }
        return stamp(state, [
            (.purchase(id: purchaseId, at: now, itemId: item.id, itemKind: .cosmetic, price: item.costPaws), purchaseId),
            (.equip(id: equipId, at: now, slot: item.slot, itemId: item.id), equipId),
        ], now: now)
    }

    public static func equip(_ state: PuppyLedgerState, itemId: String, now: Int, id: String) -> Result<[PuppyEvent], PuppyRejection> {
        guard state.adopted else { return .failure(.noPuppy) }
        guard let item = PuppyCatalog.accessory(id: itemId) else { return .failure(.unknownItem) }
        guard state.owned.contains(item.id) else { return .failure(.notOwned) }
        if state.equipped[item.slot] == item.id { return .success([]) }
        return stamp(state, [(.equip(id: id, at: now, slot: item.slot, itemId: item.id), id)], now: now)
    }

    public static func unequip(_ state: PuppyLedgerState, slot: PuppyAccessorySlot, now: Int, id: String) -> Result<[PuppyEvent], PuppyRejection> {
        guard state.adopted else { return .failure(.noPuppy) }
        if state.equipped[slot] == nil { return .success([]) }
        return stamp(state, [(.equip(id: id, at: now, slot: slot, itemId: nil), id)], now: now)
    }
}
