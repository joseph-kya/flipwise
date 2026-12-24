import Foundation

/// Load balancing + Easy Days configuration (`BalanceOptions` in `src/loadBalance.ts`).
public struct BalanceOptions: Codable, Hashable, Sendable {
    public var loadBalance: Bool
    public var easyDays: [Weekday: EasyDayLevel]

    public init(loadBalance: Bool, easyDays: [Weekday: EasyDayLevel] = UserSettings.defaultEasyDays) {
        self.loadBalance = loadBalance
        self.easyDays = easyDays
    }

    /// `isBalanceActive`
    public var isActive: Bool {
        if loadBalance { return true }
        let first = easyDays[.mon] ?? .normal
        return Weekday.allCases.contains { (easyDays[$0] ?? .normal) != first }
    }
}

/// Options for a live scheduling decision (`ScheduleOptions` in `src/scheduler.ts`).
public struct ScheduleOptions: Sendable, Hashable {
    public var balance: BalanceOptions?
    /// Review-state due counts per study day, excluding the card being scheduled.
    public var dueCounts: [String: Int]?
    /// Exact interval recorded on a balanced review event, replayed verbatim.
    public var scheduledDays: Int?

    public init(balance: BalanceOptions? = nil, dueCounts: [String: Int]? = nil, scheduledDays: Int? = nil) {
        self.balance = balance
        self.dueCounts = dueCounts
        self.scheduledDays = scheduledDays
    }
}

/// The four answer outcomes shown on the rating buttons, computed from one frozen timestamp.
public struct RatingPreview: Sendable, Hashable {
    public var at: Date
    public var cards: [Rating: FSRSCard]
    public var labels: [Rating: String]

    public init(at: Date, cards: [Rating: FSRSCard], labels: [Rating: String]) {
        self.at = at
        self.cards = cards
        self.labels = labels
    }
}

/// Result of replaying a review log.
public struct ReplayResult: Sendable {
    /// Memory state per card id (cards never reviewed are absent = new).
    public var states: [String: FSRSCard]
    /// One derived log row per replayed event, in replay order.
    public var logs: [ReviewLog]
    /// UTC elapsed days at the latest review, per card.
    public var elapsedDays: [String: Int]
}

/// Daily limits (`QueueLimits`): `nil` caps mean "no limit at that level".
public struct QueueLimits: Sendable {
    public var globalNew: Int
    public var globalReviews: Int?
    public var course: @Sendable (String) -> (newPerDay: Int, reviewsPerDay: Int?)?
    public var lecture: @Sendable (String, String) -> (newPerDay: Int?, reviewsPerDay: Int?)?

    public init(globalNew: Int, globalReviews: Int?,
                course: @escaping @Sendable (String) -> (newPerDay: Int, reviewsPerDay: Int?)? = { _ in nil },
                lecture: @escaping @Sendable (String, String) -> (newPerDay: Int?, reviewsPerDay: Int?)? = { _, _ in nil }) {
        self.globalNew = globalNew
        self.globalReviews = globalReviews
        self.course = course
        self.lecture = lecture
    }

    /// The pre-settings behaviour: global 40 new, no review caps.
    public static let `default` = QueueLimits(globalNew: FSRSScheduler.globalNewDefault, globalReviews: nil)
}

/// A card as the queue sees it.
public struct QueueCard: Sendable, Hashable, Identifiable {
    public var id: String { cardId }
    public var cardId: String
    public var subjectId: String
    public var lessonId: String
    public var queuePosition: Int
    public var dailyNew: Int?
    public var guid: String?
    public var suspended: Bool
    public var buriedUntilDay: String?

    public init(cardId: String, subjectId: String, lessonId: String, queuePosition: Int, dailyNew: Int? = nil,
                guid: String? = nil, suspended: Bool = false, buriedUntilDay: String? = nil) {
        self.cardId = cardId
        self.subjectId = subjectId
        self.lessonId = lessonId
        self.queuePosition = queuePosition
        self.dailyNew = dailyNew
        self.guid = guid
        self.suspended = suspended
        self.buriedUntilDay = buriedUntilDay
    }

    public init(card: Card, dailyNew: Int? = nil, fallbackPosition: Int = 0) {
        self.init(cardId: card.id, subjectId: card.subjectId, lessonId: card.lectureId,
                  queuePosition: card.queuePosition ?? fallbackPosition, dailyNew: dailyNew, guid: card.guid,
                  suspended: card.suspended, buriedUntilDay: card.buriedUntilDay)
    }

    func isStudyEligible(_ day: String) -> Bool {
        !suspended && (buriedUntilDay == nil || buriedUntilDay! <= day)
    }
}

/// Anki-style live remaining counts.
public struct SessionCounts: Sendable, Hashable {
    public enum Bucket: String, Sendable, Hashable, Codable { case new, learning, review }
    public var new: Int
    public var learning: Int
    public var review: Int
    public var current: Bucket?

    public init(new: Int = 0, learning: Int = 0, review: Int = 0, current: Bucket? = nil) {
        self.new = new
        self.learning = learning
        self.review = review
        self.current = current
    }
}

/// FSRS v6 scheduler with the web app's exact policies: learning steps `1m, 10m`, relearning `10m`,
/// fuzz, Anki-style load balancing and Easy Days, daily new/review limits, sibling burying,
/// learn-ahead, interval previews and labels.
public struct FSRSScheduler: Sendable {
    public static let leechThreshold = 8
    public static let globalNewDefault = 40
    public static let defaultNewPerCourse = 20
    /// The built-in demo course caps (`STUDY_CONFIG.courseNew`).
    public static let courseNew: [String: Int] = ["analysis-1": 6, "robotics": 11, "physics-1": 18, "programming-1": 5]
    /// Anki's learn-ahead limit.
    public static let learnAheadMs: Double = 20 * 60_000
    static let dayMs: Double = 86_400_000

    public var calendar: StudyCalendar
    public var maximumInterval: Int

    public init(calendar: StudyCalendar = .current, maximumInterval: Int = FSRSParameters.defaultMaximumInterval) {
        self.calendar = calendar
        self.maximumInterval = maximumInterval
    }

    /// The web's `engine(retention, fuzz)`.
    public func engine(retention: Double = 0.9, fuzz: Bool = true) -> FSRSEngine {
        FSRSEngine(parameters: FSRSParameters(requestRetention: retention, maximumInterval: FSRSParameters.defaultMaximumInterval, enableFuzz: fuzz))
    }

    // MARK: Scheduling

    /// `effectiveReviewAt`: never schedule before the previous review.
    public static func effectiveReviewAt(_ card: FSRSCard?, _ at: Date) -> Date {
        if let last = card?.lastReview, at < last { return last }
        return at
    }

    /// `schedule()`: the next memory state for `rating`.
    public func schedule(_ card: FSRSCard?, rating: Rating, at: Date, retention: Double = 0.9, fuzz: Bool = true,
                         options: ScheduleOptions? = nil) -> FSRSCard {
        let safeAt = Self.effectiveReviewAt(card, at)
        let safeRetention = retention.isFinite && retention > 0 && retention < 1 ? retention : 0.9
        let base = card ?? FSRSCard.empty(at: safeAt)
        if let sd = options?.scheduledDays, sd >= 1 {
            let eng = engine(retention: safeRetention, fuzz: false)
            var next = eng.next(base, now: safeAt, rating: rating)
            guard next.state == .review else { return next }
            let days = min(sd, eng.parameters.maximumInterval)
            next.scheduledDays = days
            next.due = Date(millis: safeAt.millis + Double(days) * Self.dayMs)
            return next
        }
        if fuzz, let balance = options?.balance, balance.isActive {
            return balanceCard(engine(retention: safeRetention, fuzz: false), base: base, rating: rating, at: safeAt,
                               retention: safeRetention, options: balance, dueCounts: options?.dueCounts)
        }
        return engine(retention: safeRetention, fuzz: fuzz).next(base, now: safeAt, rating: rating)
    }

    /// Replay one stored event (`scheduleEvent`).
    public func schedule(event e: ReviewEvent, previous: FSRSCard?, at: Date) -> FSRSCard {
        schedule(previous, rating: e.rating, at: at, retention: e.retention ?? 0.9, fuzz: e.fuzz ?? true,
                 options: e.scheduledDays.map { ScheduleOptions(scheduledDays: $0) })
    }

    /// `previewRatings`: all four outcomes and their labels from one frozen timestamp.
    public func preview(_ card: FSRSCard?, at: Date, retention: Double = 0.9, fuzz: Bool = true,
                        options: ScheduleOptions? = nil) -> RatingPreview {
        let safeAt = Self.effectiveReviewAt(card, at)
        var cards: [Rating: FSRSCard] = [:]
        var labels: [Rating: String] = [:]
        for r in Rating.allCases {
            var next = schedule(card, rating: r, at: safeAt, retention: retention, fuzz: fuzz, options: options)
            next = clampToMaximum(next, at: safeAt)
            cards[r] = next
            labels[r] = Self.intervalLabel(next, at: safeAt)
        }
        return RatingPreview(at: safeAt, cards: cards, labels: labels)
    }

    /// Applies a device maximum interval below FSRS' 36500 (recorded as `scheduledDays`).
    func clampToMaximum(_ card: FSRSCard, at: Date) -> FSRSCard {
        guard card.state == .review, maximumInterval < FSRSParameters.defaultMaximumInterval, card.scheduledDays > maximumInterval else { return card }
        var c = card
        c.scheduledDays = max(1, maximumInterval)
        c.due = Date(millis: at.millis + Double(c.scheduledDays) * Self.dayMs)
        return c
    }

    /// Builds the review event for a rating (`ratingEvent`), recording `scheduledDays` whenever load
    /// balancing / Easy Days / a device maximum interval picked the interval.
    public func makeEvent(id: String = UUID().uuidString.lowercased(), card: QueueCard, rating: Rating,
                          states: [String: FSRSCard], latestReviewAt: [String: Date] = [:], at: Date,
                          durationMs: Int, retention: Double, fuzz: Bool = true, balance: BalanceOptions? = nil) -> ReviewEvent {
        let prev = states[card.cardId]
        let isNew = prev == nil && latestReviewAt[card.cardId] == nil
        var safeAt = Self.effectiveReviewAt(prev, at)
        if prev == nil, let latest = latestReviewAt[card.cardId], safeAt < latest { safeAt = latest }
        var scheduledDays: Int?
        let active = fuzz && (balance?.isActive ?? false)
        if active || maximumInterval < FSRSParameters.defaultMaximumInterval {
            let counts = (balance?.loadBalance ?? false) ? reviewDueCounts(states, excluding: card.cardId) : nil
            var next = schedule(prev, rating: rating, at: safeAt, retention: retention, fuzz: fuzz,
                                options: active ? ScheduleOptions(balance: balance, dueCounts: counts) : nil)
            let unclamped = next.scheduledDays
            next = clampToMaximum(next, at: safeAt)
            if next.state == .review && (active || next.scheduledDays != unclamped) { scheduledDays = next.scheduledDays }
        }
        return ReviewEvent(id: id, cardId: card.cardId, subjectId: card.subjectId, lessonId: card.lessonId, rating: rating,
                           at: JS.isoString(safeAt), durationMs: durationMs, isNew: isNew, retention: retention, fuzz: fuzz,
                           scheduledDays: scheduledDays)
    }

    // MARK: Load balancing (src/loadBalance.ts)

    /// Study day key and weekday for an instant.
    func studyDateInfo(_ date: Date) -> (day: String, weekday: Weekday) {
        let day = calendar.studyDay(date)
        return (day, StudyCalendar.weekday(ofKey: day))
    }

    /// Review-state cards due per study day, excluding one card (`reviewDueCounts`).
    public func reviewDueCounts(_ states: [String: FSRSCard], excluding: String? = nil) -> [String: Int] {
        var counts: [String: Int] = [:]
        for (id, card) in states where id != excluding && card.state == .review {
            counts[studyDateInfo(card.due).day, default: 0] += 1
        }
        return counts
    }

    /// `chooseBalancedInterval`
    func chooseBalancedInterval(base: Double, elapsedDays: Int, maximumInterval: Int, at: Date, seed: String,
                                options: BalanceOptions, dueCounts: [String: Int]?, minFloor: Int? = nil) -> Int {
        if base < 2.5 { return min(max(1, Int(JS.round(base))), maximumInterval) }
        var (minI, maxI) = FSRSFuzz.range(interval: base, elapsedDays: elapsedDays, maximumInterval: maximumInterval)
        if let floor = minFloor, floor <= maxI { minI = max(minI, floor) }
        if minI >= maxI { return minI }
        var rng = FSRSFuzz.Rng(seed: seed)
        struct Candidate { let ivl: Int; let weight: Double; let count: Int }
        var candidates: [Candidate] = []
        var hasPositive = false
        var total = 0.0
        for ivl in minI...maxI {
            let due = Date(millis: at.millis + Double(ivl) * Self.dayMs)
            let info = studyDateInfo(due)
            let weight = (options.easyDays[info.weekday] ?? .normal).weight
            if weight > 0 { hasPositive = true }
            total += weight
            candidates.append(Candidate(ivl: ivl, weight: weight, count: options.loadBalance ? (dueCounts?[info.day] ?? 0) : 0))
        }
        if options.loadBalance {
            let pool = hasPositive ? candidates.filter { $0.weight > 0 } : candidates
            func score(_ c: Candidate) -> Double { hasPositive ? Double(c.count + 1) / c.weight : Double(c.count + 1) }
            let best = pool.map(score).min() ?? .infinity
            let tied = pool.filter { score($0) <= best + 1e-9 }
            return tied[Int((rng.next() * Double(tied.count)).rounded(.down))].ivl
        }
        if !hasPositive {
            return candidates[Int((rng.next() * Double(candidates.count)).rounded(.down))].ivl
        }
        var roll = rng.next() * total
        for c in candidates where c.weight > 0 {
            roll -= c.weight
            if roll < 0 { return c.ivl }
        }
        return candidates.last(where: { $0.weight > 0 })?.ivl ?? minI
    }

    /// `balanceCard`
    func balanceCard(_ eng: FSRSEngine, base: FSRSCard, rating: Rating, at: Date, retention: Double,
                     options: BalanceOptions, dueCounts: [String: Int]?) -> FSRSCard {
        var elapsed = 0
        if base.state != .new, let lr = base.lastReview { elapsed = StudyCalendar.utcDayDiff(lr, at) }
        let maxI = eng.parameters.maximumInterval
        let seed = "\(JS.numberToString(at.millis))_\(base.reps + 1)_\(JS.numberToString(base.difficulty * base.stability))"
        func apply(_ card: FSRSCard, _ days: Int) -> FSRSCard {
            var c = card
            c.scheduledDays = days
            c.due = Date(millis: at.millis + Double(days) * Self.dayMs)
            return c
        }
        if base.state == .review {
            let preview = eng.repeatAll(base, now: at)
            if rating == .again { return preview[.again]! }
            let hardCard = preview[.hard]!, goodCard = preview[.good]!, easyCard = preview[.easy]!
            let rawHard = chooseBalancedInterval(base: eng.nextInterval(stability: hardCard.stability, retention: retention), elapsedDays: elapsed,
                                                 maximumInterval: maxI, at: at, seed: seed, options: options, dueCounts: dueCounts)
            let rawGood = chooseBalancedInterval(base: eng.nextInterval(stability: goodCard.stability, retention: retention), elapsedDays: elapsed,
                                                 maximumInterval: maxI, at: at, seed: seed, options: options, dueCounts: dueCounts, minFloor: rawHard + 1)
            let rawEasy = chooseBalancedInterval(base: eng.nextInterval(stability: easyCard.stability, retention: retention), elapsedDays: elapsed,
                                                 maximumInterval: maxI, at: at, seed: seed, options: options, dueCounts: dueCounts, minFloor: rawGood + 1)
            let days = FSRSFuzz.monotonic([rawHard, rawGood, rawEasy], maximumInterval: maxI)
            switch rating {
            case .hard: return apply(hardCard, days[0])
            case .good: return apply(goodCard, days[1])
            default: return apply(easyCard, days[2])
            }
        }
        let next = eng.next(base, now: at, rating: rating)
        guard next.state == .review else { return next }
        let ivl = chooseBalancedInterval(base: eng.nextInterval(stability: next.stability, retention: retention), elapsedDays: elapsed,
                                         maximumInterval: maxI, at: at, seed: seed, options: options, dueCounts: dueCounts)
        return apply(next, ivl)
    }

    // MARK: Replay

    /// Events in non-decreasing time order (invalid timestamps dropped; ties keep input order).
    static func chronological(_ events: [ReviewEvent]) -> [(ReviewEvent, Double)] {
        var out: [(ReviewEvent, Double, Int)] = []
        out.reserveCapacity(events.count)
        for (i, e) in events.enumerated() {
            if let ms = e.atMillis { out.append((e, ms, i)) }
        }
        out.sort { $0.1 != $1.1 ? $0.1 < $1.1 : $0.2 < $1.2 }
        return out.map { ($0.0, $0.1) }
    }

    /// `replay(events)`: deterministic memory states for every reviewed card.
    public func replay(_ events: [ReviewEvent]) -> ReplayResult {
        var states: [String: FSRSCard] = [:]
        var elapsed: [String: Int] = [:]
        var logs: [ReviewLog] = []
        logs.reserveCapacity(events.count)
        for (e, ms) in Self.chronological(events) {
            let prev = states[e.cardId]
            let at = Date(millis: ms)
            let next = schedule(event: e, previous: prev, at: at)
            let safeAt = Self.effectiveReviewAt(prev, at)
            let gap = (prev?.state ?? .new) != .new ? (prev?.lastReview.map { StudyCalendar.utcDayDiff($0, safeAt) } ?? 0) : 0
            logs.append(ReviewLog(id: e.id, cardId: e.cardId, deckId: e.deckId, rating: e.rating, state: prev?.state ?? .new,
                                  due: next.due, stability: next.stability, difficulty: next.difficulty, elapsedDays: gap,
                                  lastElapsedDays: elapsed[e.cardId] ?? 0, scheduledDays: next.scheduledDays, reviewDate: safeAt,
                                  durationMs: e.durationMs))
            elapsed[e.cardId] = gap
            states[e.cardId] = next
        }
        return ReplayResult(states: states, logs: logs, elapsedDays: elapsed)
    }

    // MARK: Due logic

    /// Calendar study day a Review card is due, immune to DST around the 04:00 rollover.
    public func reviewDueDay(_ card: FSRSCard) -> String {
        if let lr = card.lastReview, card.scheduledDays > 0 {
            return StudyCalendar.shiftDateKey(calendar.studyDay(lr), card.scheduledDays)
        }
        return calendar.studyDay(card.due)
    }

    /// Reviews are due when their day has come; learning cards when their step time has passed.
    public func isDue(_ card: FSRSCard?, at: Date, today: String? = nil) -> Bool {
        guard let s = card else { return false }
        let day = today ?? calendar.studyDay(at)
        return s.state == .review ? reviewDueDay(s) <= day : s.due <= at
    }

    /// FSRS-6 retrievability with fractional elapsed days (queue ordering, insights).
    public static func retrievability(_ card: FSRSCard, at: Date, weights: [Double] = FSRSParameters.defaultWeights) -> Double {
        guard let lr = card.lastReview, card.state != .new else { return 0 }
        let t = max(0, (at.millis - lr.millis) / dayMs)
        let decay = -weights[20]
        let factor = pow(0.9, 1 / decay) - 1
        return pow(1 + factor * t / max(card.stability, 0.01), decay)
    }

    // MARK: Queue

    struct Usage {
        var newTotal = 0
        var reviewTotal = 0
        var newBy: [String: Int] = [:]
        var reviewBy: [String: Int] = [:]
        var answered: Set<String> = []
    }

    /// Replay plus today's usage (first introductions and review-state answers per course/lecture).
    func usageToday(_ events: [ReviewEvent], at: Date, today: String) -> ([String: FSRSCard], Usage) {
        var states: [String: FSRSCard] = [:]
        var seen: Set<String> = []
        var usage = Usage()
        for (e, ms) in Self.chronological(events) {
            let prev = states[e.cardId]
            let atDate = Date(millis: ms)
            if calendar.studyDay(atDate) == today {
                usage.answered.insert(e.cardId)
                if !seen.contains(e.cardId) {
                    usage.newTotal += 1
                    usage.newBy[e.subjectId, default: 0] += 1
                    usage.newBy["\(e.subjectId)/\(e.lessonId)", default: 0] += 1
                } else if prev?.state == .review {
                    usage.reviewTotal += 1
                    usage.reviewBy[e.subjectId, default: 0] += 1
                    usage.reviewBy["\(e.subjectId)/\(e.lessonId)", default: 0] += 1
                }
            }
            seen.insert(e.cardId)
            states[e.cardId] = schedule(event: e, previous: prev, at: atDate)
        }
        return (states, usage)
    }

    /// `queue()`: due learning cards, then capped reviews (most at-risk first), then new cards in
    /// queue-position order within new limits; when empty, learning cards within the learn-ahead window.
    public func queue(_ cards: [QueueCard], events: [ReviewEvent], at: Date = Date(), limits: QueueLimits = .default) -> [QueueCard] {
        let today = calendar.studyDay(at)
        let (states, usage) = usageToday(events, at: at, today: today)
        func room(_ cap: Int?, _ used: Int) -> Bool { cap == nil || used < cap! }

        var answeredNotes: [String: Set<String>] = [:]
        for c in cards { if let g = c.guid, usage.answered.contains(c.cardId) { answeredNotes[g, default: []].insert(c.cardId) } }
        func buried(_ c: QueueCard) -> Bool {
            guard let g = c.guid, let ids = answeredNotes[g] else { return false }
            return ids.contains { $0 != c.cardId }
        }

        let eligible = cards.filter { $0.isStudyEligible(today) }
        let dueCards = eligible.filter { isDue(states[$0.cardId], at: at, today: today) }
        let learning = dueCards.filter { states[$0.cardId]!.state != .review }
        var reviewsTotal = usage.reviewTotal
        var reviewsBy = usage.reviewBy
        let candidates = dueCards.filter { states[$0.cardId]!.state == .review && !buried($0) }
            .map { ($0, Self.retrievability(states[$0.cardId]!, at: at)) }
            .sorted { $0.1 != $1.1 ? $0.1 < $1.1 : JS.utf16Less($0.0.cardId, $1.0.cardId) }
        var reviews: [QueueCard] = []
        for (c, _) in candidates {
            let lessonKey = "\(c.subjectId)/\(c.lessonId)"
            let courseCap = limits.course(c.subjectId)?.reviewsPerDay
            let lectureCap = limits.lecture(c.subjectId, c.lessonId)?.reviewsPerDay
            if !room(limits.globalReviews, reviewsTotal) || !room(courseCap, reviewsBy[c.subjectId] ?? 0) || !room(lectureCap, reviewsBy[lessonKey] ?? 0) { continue }
            reviewsTotal += 1
            reviewsBy[c.subjectId, default: 0] += 1
            reviewsBy[lessonKey, default: 0] += 1
            reviews.append(c)
        }
        let due = (learning + reviews).sorted { a, b in
            let x = states[a.cardId]!, y = states[b.cardId]!
            let rx = x.state == .review ? 1 : 0, ry = y.state == .review ? 1 : 0
            if rx != ry { return rx < ry }
            if x.due != y.due { return x.due < y.due }
            return JS.utf16Less(a.cardId, b.cardId)
        }

        var total = usage.newTotal
        var used = usage.newBy
        let fresh = eligible.filter { states[$0.cardId] == nil && !buried($0) }
            .sorted { $0.queuePosition != $1.queuePosition ? $0.queuePosition < $1.queuePosition : JS.utf16Less($0.cardId, $1.cardId) }
            .filter { c in
                let lessonKey = "\(c.subjectId)/\(c.lessonId)"
                let cap = limits.course(c.subjectId)?.newPerDay ?? c.dailyNew ?? Self.courseNew[c.subjectId] ?? Self.defaultNewPerCourse
                let lectureCap = limits.lecture(c.subjectId, c.lessonId)?.newPerDay
                if total >= limits.globalNew || (used[c.subjectId] ?? 0) >= cap || !room(lectureCap, used[lessonKey] ?? 0) { return false }
                total += 1
                used[c.subjectId, default: 0] += 1
                used[lessonKey, default: 0] += 1
                return true
            }
        if !due.isEmpty || !fresh.isEmpty { return due + fresh }
        let limit = at.millis + Self.learnAheadMs
        return eligible.filter { c in
            guard let s = states[c.cardId] else { return false }
            return s.state.isLearningPhase && s.due.millis <= limit
        }.sorted { a, b in
            let x = states[a.cardId]!.due, y = states[b.cardId]!.due
            return x != y ? x < y : JS.utf16Less(a.cardId, b.cardId)
        }
    }

    /// Live remaining counts (`sessionCounts`).
    public func sessionCounts(available: [QueueCard], scope: [QueueCard], states: [String: FSRSCard], at: Date) -> SessionCounts {
        func bucket(_ s: FSRSCard?) -> SessionCounts.Bucket {
            guard let s, s.state != .new else { return .new }
            return s.state == .review ? .review : .learning
        }
        var counts = SessionCounts(new: 0, learning: 0, review: 0, current: available.first.map { bucket(states[$0.cardId]) })
        var learning: Set<String> = []
        for c in available {
            switch bucket(states[c.cardId]) {
            case .learning: learning.insert(c.cardId)
            case .new: counts.new += 1
            case .review: counts.review += 1
            }
        }
        let limit = at.millis + Self.learnAheadMs
        let today = calendar.studyDay(at)
        for c in scope where c.isStudyEligible(today) {
            if let s = states[c.cardId], s.state.isLearningPhase, s.due.millis <= limit { learning.insert(c.cardId) }
        }
        counts.learning = learning.count
        return counts
    }

    /// When the next card becomes available (`nextAvailableAt`).
    public func nextAvailableAt(_ cards: [QueueCard], states: [String: FSRSCard], at: Date) -> Date? {
        let today = calendar.studyDay(at)
        let candidates: [Date] = cards.filter { !$0.suspended }.map { c in
            if !c.isStudyEligible(today) { return calendar.nextRollover(after: at) }
            guard let s = states[c.cardId] else { return calendar.nextRollover(after: at) }
            if s.state == .review {
                let start = calendar.startOfStudyDay(reviewDueDay(s))
                return start <= at ? calendar.nextRollover(after: at) : start
            }
            return s.due
        }
        return candidates.filter { $0 > at }.min()
    }

    // MARK: Labels

    /// Anki-style interval label: m, h, d under a month, then mo (30 d) and y (365 d) with one decimal.
    public static func intervalLabel(_ card: FSRSCard, at: Date) -> String {
        let minutes = max(0, (card.due.millis - at.millis) / 60_000)
        let days = minutes / 1440
        func oneDecimal(_ n: Double) -> String {
            let r = JS.round(n * 10) / 10
            let s = String(format: "%.1f", r)
            return s.hasSuffix(".0") ? String(s.dropLast(2)) : s
        }
        if minutes < 1 { return "<1m" }
        if minutes < 60 { return "\(Int(JS.round(minutes)))m" }
        if minutes < 1440 { return "\(Int(JS.round(minutes / 60)))h" }
        if days < 30 { return "\(Int(JS.round(days)))d" }
        if days < 365 { return "\(oneDecimal(days / 30))mo" }
        return "\(oneDecimal(days / 365))y"
    }
}
