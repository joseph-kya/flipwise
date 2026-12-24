import Foundation

/// Port of ts-fsrs 6.0.1's legacy `FSRS` facade with the `BasicScheduler` (short-term learning
/// steps enabled), which is what the web app instantiates via `fsrs({...})`.
public struct FSRSEngine: Sendable, Hashable {
    public let parameters: FSRSParameters
    public let algorithm: FSRSAlgorithm

    public init(parameters: FSRSParameters = FSRSParameters()) {
        self.parameters = parameters
        self.algorithm = FSRSAlgorithm(weights: parameters.weights, enableShortTerm: parameters.enableShortTerm)
    }

    /// `fsrs.next(card, now, grade).card`
    public func next(_ card: FSRSCard, now: Date, rating: Rating) -> FSRSCard {
        var s = Session(engine: self, card: card, now: now)
        return s.review(rating)
    }

    /// `fsrs.repeat(card, now)`: all four outcomes.
    public func repeatAll(_ card: FSRSCard, now: Date) -> [Rating: FSRSCard] {
        var s = Session(engine: self, card: card, now: now)
        var out: [Rating: FSRSCard] = [:]
        for r in Rating.allCases { out[r] = s.review(r) }
        return out
    }

    /// Unfuzzed optimal interval for a memory state.
    public func nextInterval(stability: Double, retention: Double) -> Double {
        algorithm.nextInterval(stability, retention)
    }

    /// `AbstractScheduler` + `BasicScheduler` for one card at one instant.
    struct Session {
        let engine: FSRSEngine
        let last: FSRSCard
        var current: FSRSCard
        let reviewTime: Date
        let elapsedDays: Int
        let seed: String
        var cache: [Rating: FSRSCard] = [:]
        var stepsCache: [Rating: (minutes: Double, next: Int)]?

        init(engine: FSRSEngine, card: FSRSCard, now: Date) {
            self.engine = engine
            self.last = card
            var cur = card
            var interval = 0
            if card.state != .new, let lr = card.lastReview { interval = StudyCalendar.utcDayDiff(lr, now) }
            cur.lastReview = now
            cur.reps += 1
            self.current = cur
            self.reviewTime = now
            self.elapsedDays = interval
            self.seed = "\(JS.numberToString(now.millis))_\(cur.reps)_\(JS.numberToString(cur.difficulty * cur.stability))"
        }

        mutating func review(_ rating: Rating) -> FSRSCard {
            if let hit = cache[rating] { return hit }
            switch last.state {
            case .new:
                var next = nextDS(Double(elapsedDays), rating.rawValue, nil)
                applyLearningSteps(&next, rating, toState: .learning)
                cache[rating] = next
            case .learning, .relearning:
                var next = nextDS(Double(elapsedDays), rating.rawValue, nil)
                applyLearningSteps(&next, rating, toState: last.state)
                cache[rating] = next
            case .review:
                reviewState()
            }
            return cache[rating]!
        }

        func nextDS(_ t: Double, _ g: Int, _ r: Double?) -> FSRSCard {
            let state = engine.algorithm.nextState(difficulty: current.difficulty, stability: current.stability,
                                                   elapsedDays: t, grade: g, retrievability: r)
            var card = current
            card.difficulty = state.difficulty
            card.stability = state.stability
            return card
        }

        mutating func learningInfo(_ rating: Rating) -> (minutes: Double, next: Int) {
            let steps: [Rating: (minutes: Double, next: Int)]
            if let cached = stepsCache {
                steps = cached
            } else {
                steps = FSRSEngine.learningSteps(engine.parameters, state: current.state, step: current.learningSteps)
                stepsCache = steps
            }
            let entry = steps[rating]
            let minutes = JS.round(Swift.max(0, entry?.minutes ?? 0) * 60) / 60
            return (minutes, Swift.max(0, entry?.next ?? 0))
        }

        mutating func applyLearningSteps(_ next: inout FSRSCard, _ rating: Rating, toState: CardState) {
            let (minutes, nextStep) = learningInfo(rating)
            if minutes > 0 && minutes < 1440 {
                next.learningSteps = nextStep
                next.scheduledDays = 0
                next.state = toState
                next.due = Date(millis: reviewTime.millis + minutes * 60_000)
            } else {
                next.state = .review
                if minutes >= 1440 {
                    next.learningSteps = nextStep
                    next.due = Date(millis: reviewTime.millis + minutes * 60_000)
                    next.scheduledDays = Int((minutes / 1440).rounded(.down))
                } else {
                    next.learningSteps = 0
                    let interval = schedulerNextInterval(next)
                    next.scheduledDays = interval
                    next.due = Date(millis: reviewTime.millis + Double(interval) * 86_400_000)
                }
            }
        }

        func schedulerNextInterval(_ card: FSRSCard) -> Int {
            let p = engine.parameters
            let base = engine.algorithm.nextInterval(card.stability, p.requestRetention)
            return FSRSFuzz.apply(base, elapsedDays: elapsedDays, enableFuzz: p.enableFuzz, maximumInterval: p.maximumInterval, seed: seed)
        }

        mutating func reviewState() {
            let interval = Double(elapsedDays)
            let r = engine.algorithm.forgettingCurve(interval, current.stability)
            var again = nextDS(interval, 1, r)
            var hard = nextDS(interval, 2, r)
            var good = nextDS(interval, 3, r)
            var easy = nextDS(interval, 4, r)
            let days = FSRSFuzz.monotonic([schedulerNextInterval(hard), schedulerNextInterval(good), schedulerNextInterval(easy)],
                                          maximumInterval: engine.parameters.maximumInterval)
            func settle(_ card: inout FSRSCard, _ d: Int) {
                card.scheduledDays = d
                card.due = Date(millis: reviewTime.millis + Double(d) * 86_400_000)
                card.state = .review
                card.learningSteps = 0
            }
            settle(&hard, days[0])
            settle(&good, days[1])
            settle(&easy, days[2])
            applyLearningSteps(&again, .again, toState: .relearning)
            again.lapses += 1
            cache[.again] = again
            cache[.hard] = hard
            cache[.good] = good
            cache[.easy] = easy
        }
    }

    /// `calculateLearningSteps`: per-grade (minutes, next step) for the current state and step.
    static func learningSteps(_ p: FSRSParameters, state: CardState, step: Int) -> [Rating: (minutes: Double, next: Int)] {
        let steps = (state == .relearning || state == .review) ? p.relearningSteps : p.learningSteps
        if steps.isEmpty || step >= steps.count { return [:] }
        if state == .review {
            return [.again: (steps[Swift.max(0, step)], 0)]
        }
        let first = steps[0]
        let second: Double? = steps.count > 1 ? steps[1] : nil
        let hard = second.map { (first + $0) / 2 } ?? first * 1.5
        var result: [Rating: (minutes: Double, next: Int)] = [
            .again: (first, 0),
            .hard: (hard, step),
        ]
        if step + 1 < steps.count {
            let nextMinutes = (step == 0 && second != nil) ? second! : steps[step + 1]
            if nextMinutes > 0 { result[.good] = (nextMinutes, step + 1) }
        }
        return result
    }
}
