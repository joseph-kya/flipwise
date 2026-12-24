import Foundation

/// A card's FSRS memory snapshot (ts-fsrs `Card`).
public struct FSRSCard: Codable, Hashable, Sendable {
    public var due: Date
    public var stability: Double
    public var difficulty: Double
    public var scheduledDays: Int
    public var learningSteps: Int
    public var reps: Int
    public var lapses: Int
    public var state: CardState
    public var lastReview: Date?

    public init(due: Date, stability: Double, difficulty: Double, scheduledDays: Int, learningSteps: Int,
                reps: Int, lapses: Int, state: CardState, lastReview: Date?) {
        self.due = due
        self.stability = stability
        self.difficulty = difficulty
        self.scheduledDays = scheduledDays
        self.learningSteps = learningSteps
        self.reps = reps
        self.lapses = lapses
        self.state = state
        self.lastReview = lastReview
    }

    /// ts-fsrs `createEmptyCard(now)`.
    public static func empty(at now: Date) -> FSRSCard {
        FSRSCard(due: now, stability: 0, difficulty: 0, scheduledDays: 0, learningSteps: 0, reps: 0, lapses: 0, state: .new, lastReview: nil)
    }
}

/// FSRS-6 parameters. Defaults are exactly the web app's `engine()` configuration.
public struct FSRSParameters: Codable, Hashable, Sendable {
    /// ts-fsrs 6.0.1 `FSRS6_DEFAULT_WEIGHTS` (w0…w20).
    public static let defaultWeights: [Double] = [
        0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
        1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
    ]
    public static let defaultMaximumInterval = 36500

    public var weights: [Double]
    public var requestRetention: Double
    public var maximumInterval: Int
    public var enableFuzz: Bool
    public var enableShortTerm: Bool
    /// Learning steps in minutes (web: `['1m', '10m']`).
    public var learningSteps: [Double]
    /// Relearning steps in minutes (web: `['10m']`).
    public var relearningSteps: [Double]

    public init(weights: [Double] = FSRSParameters.defaultWeights, requestRetention: Double = 0.9,
                maximumInterval: Int = FSRSParameters.defaultMaximumInterval, enableFuzz: Bool = true,
                enableShortTerm: Bool = true, learningSteps: [Double] = [1, 10], relearningSteps: [Double] = [10]) {
        self.weights = FSRSParameters.clip(weights.count == 21 ? weights : FSRSParameters.defaultWeights,
                                           numRelearningSteps: relearningSteps.count, enableShortTerm: enableShortTerm)
        self.requestRetention = requestRetention
        self.maximumInterval = maximumInterval
        self.enableFuzz = enableFuzz
        self.enableShortTerm = enableShortTerm
        self.learningSteps = learningSteps
        self.relearningSteps = relearningSteps
    }

    /// `clipFSRS6Parameters`.
    static func clip(_ w: [Double], numRelearningSteps: Int, enableShortTerm: Bool) -> [Double] {
        var bounds: [(Double, Double)] = [
            (0.001, 100), (0.001, 100), (0.001, 100), (0.001, 100), (1, 10), (0.001, 4), (0.001, 4), (0.001, 0.75),
            (0, 4.5), (0, 0.8), (0.001, 3.5), (0.001, 5), (0.001, 0.25), (0.001, 0.9), (0, 4), (0, 1), (1, 6),
            (0, 2), (0, 2), (enableShortTerm ? 0.01 : 0, 0.8), (0.1, 0.8),
        ]
        func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { Swift.min(Swift.max(v, lo), hi) }
        if numRelearningSteps > 1 {
            let w11 = clamp(w[11], bounds[11].0, bounds[11].1)
            let w13 = clamp(w[13], bounds[13].0, bounds[13].1)
            let w14 = clamp(w[14], bounds[14].0, bounds[14].1)
            let value = -(log(w11) + log(pow(2, w13) - 1) + w14 * 0.3) / Double(numRelearningSteps)
            let ceiling = clamp(JS.roundTo(sqrt(Swift.max(value, 0)), 8), 0.01, 2)
            bounds[17] = (bounds[17].0, ceiling)
            bounds[18] = (bounds[18].0, ceiling)
        }
        return w.enumerated().map { i, v in clamp(v.isFinite ? v : 0, bounds[i].0, bounds[i].1) }
    }
}

/// FSRS-6 memory model (`FSRS6Algorithm` in ts-fsrs 6.0.1), reproduced operation-for-operation so
/// intermediate rounding (`roundTo(…, 8)`) matches the web app bit-for-bit.
public struct FSRSAlgorithm: Sendable, Hashable {
    public static let sMin = 0.001
    public static let sMax = 36500.0

    public let w: [Double]
    public let enableShortTerm: Bool
    public let decay: Double
    public let factor: Double

    public init(weights: [Double], enableShortTerm: Bool = true) {
        precondition(weights.count == 21, "FSRS-6 requires 21 weights")
        self.w = weights
        self.enableShortTerm = enableShortTerm
        let decay = -weights[20]
        self.decay = decay
        self.factor = JS.roundTo(exp(pow(decay, -1) * log(0.9)) - 1, 8)
    }

    @inline(__always) static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { Swift.min(Swift.max(v, lo), hi) }

    /// Probability of recall after `elapsedDays` (rounded to 8 decimals like ts-fsrs).
    public func forgettingCurve(_ elapsedDays: Double, _ stability: Double) -> Double {
        JS.roundTo(pow(1 + factor * elapsedDays / stability, decay), 8)
    }

    func initStability(_ g: Int) -> Double { Self.clamp(w[g - 1], Self.sMin, Self.sMax) }

    func initDifficulty(_ g: Int) -> Double { JS.roundTo(w[4] - exp(Double(g - 1) * w[5]) + 1, 8) }

    /// Optimal interval in days for `desiredRetention` (unfuzzed, ≥ 1).
    public func nextInterval(_ s: Double, _ desiredRetention: Double) -> Double {
        Swift.max(JS.round(s / factor * (pow(desiredRetention, 1 / decay) - 1)), 1)
    }

    func linearDamping(_ deltaD: Double, _ oldD: Double) -> Double { JS.roundTo(deltaD * (10 - oldD) / 9, 8) }

    func meanReversion(_ initial: Double, _ current: Double) -> Double { JS.roundTo(w[7] * initial + (1 - w[7]) * current, 8) }

    func nextDifficulty(_ d: Double, _ g: Int) -> Double {
        let deltaD = -w[6] * Double(g - 3)
        let nextD = d + linearDamping(deltaD, d)
        return Self.clamp(meanReversion(initDifficulty(4), nextD), 1, 10)
    }

    func nextRecallStability(_ d: Double, _ s: Double, _ r: Double, _ g: Int) -> Double {
        let hardPenalty = g == 2 ? w[15] : 1
        let easyBound = g == 4 ? w[16] : 1
        let inner = 1 + exp(w[8]) * (11 - d) * pow(s, -w[9]) * (exp((1 - r) * w[10]) - 1) * hardPenalty * easyBound
        return JS.roundTo(Self.clamp(s * inner, Self.sMin, Self.sMax), 8)
    }

    func nextForgetStability(_ d: Double, _ s: Double, _ r: Double) -> Double {
        JS.roundTo(Self.clamp(w[11] * pow(d, -w[12]) * (pow(s + 1, w[13]) - 1) * exp((1 - r) * w[14]), Self.sMin, Self.sMax), 8)
    }

    func nextShortTermStability(_ s: Double, _ g: Int) -> Double {
        let sinc = pow(s, -w[19]) * exp(w[17] * (Double(g) - 3 + w[18]))
        let masked = g >= 2 ? Swift.max(sinc, 1) : sinc
        return JS.roundTo(Self.clamp(s * masked, Self.sMin, Self.sMax), 8)
    }

    /// `next_state`: the memory state after answering `g` with `t` elapsed (UTC) days.
    public func nextState(difficulty d: Double, stability s: Double, elapsedDays t: Double, grade g: Int, retrievability: Double? = nil) -> (difficulty: Double, stability: Double) {
        if d == 0 && s == 0 {
            return (Self.clamp(initDifficulty(g), 1, 10), initStability(g))
        }
        guard d >= 1, s >= Self.sMin, t >= 0 else {
            // ts-fsrs throws here; the web scheduler then keeps the card unchanged.
            return (d, s)
        }
        let r = retrievability ?? forgettingCurve(t, s)
        let newS: Double
        if t == 0 && enableShortTerm {
            newS = nextShortTermStability(s, g)
        } else if g == 1 {
            let afterFail = nextForgetStability(d, s, r)
            let w17 = enableShortTerm ? w[17] : 0
            let w18 = enableShortTerm ? w[18] : 0
            let nextSMin = s / exp(w17 * w18)
            newS = Self.clamp(JS.roundTo(nextSMin, 8), Self.sMin, afterFail)
        } else {
            newS = nextRecallStability(d, s, r, g)
        }
        return (nextDifficulty(d, g), newS)
    }
}

// MARK: - Fuzz (ts-fsrs `middlewares/fuzzing/core.ts`)

enum FSRSFuzz {
    struct Range { let start: Double; let end: Double; let factor: Double }
    static let ranges: [Range] = [
        Range(start: 2.5, end: 7, factor: 0.15),
        Range(start: 7, end: 20, factor: 0.1),
        Range(start: 20, end: .infinity, factor: 0.05),
    ]

    /// `getFuzzRange`.
    static func range(interval: Double, elapsedDays: Int, maximumInterval: Int) -> (min: Int, max: Int) {
        var delta = 1.0
        for r in ranges { delta += r.factor * Swift.max(Swift.min(interval, r.end) - r.start, 0) }
        let capped = Swift.min(interval, Double(maximumInterval))
        var minI = Swift.max(2, Int(JS.round(capped - delta)))
        let maxI = Swift.min(Int(JS.round(capped + delta)), maximumInterval)
        if capped > Double(elapsedDays) { minI = Swift.max(minI, elapsedDays + 1) }
        minI = Swift.min(minI, maxI)
        return (minI, maxI)
    }

    /// `fnv1a32` over UTF-16 code units.
    static func fnv1a32(_ s: String) -> UInt32 {
        var hash: UInt32 = 2_166_136_261
        for unit in s.utf16 {
            hash ^= UInt32(unit)
            hash = hash &* 16_777_619
        }
        return hash
    }

    /// `mulberry32(fnv1a32(seed))`.
    struct Rng {
        var a: UInt32
        init(seed: String) { a = FSRSFuzz.fnv1a32(seed) }
        mutating func next() -> Double {
            a = a &+ 1_831_565_813
            var t = a
            t = (t ^ (t >> 15)) &* (t | 1)
            t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
            return Double(t ^ (t >> 14)) / 4_294_967_296
        }
    }

    /// `withFuzzing` (non-fractional days).
    static func apply(_ interval: Double, elapsedDays: Int, enableFuzz: Bool, maximumInterval: Int, seed: String) -> Int {
        if !enableFuzz || interval < 2.5 { return Int(JS.round(interval)) }
        let (minI, maxI) = range(interval: interval, elapsedDays: elapsedDays, maximumInterval: maximumInterval)
        var rng = Rng(seed: seed)
        let f = rng.next()
        return Int((f * Double(maxI - minI + 1) + Double(minI)).rounded(.down))
    }

    /// `calculateScheduleDays`: keeps Hard < Good < Easy after rounding/fuzz.
    static func monotonic(_ c: [Int], maximumInterval m: Int) -> [Int] {
        var out: [Int] = []
        for (i, v) in c.enumerated() {
            if i == 0 { out.append(Swift.min(v, m)); continue }
            let prev = out[i - 1]
            out.append(Swift.min(Swift.max(v, prev == 0 ? 0 : prev + 1), m))
        }
        return out
    }
}
