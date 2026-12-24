import Foundation
import Testing
@testable import FlipwiseCore

@Suite("FSRS v6 scheduler (ts-fsrs 6.0.1 parity)")
struct FSRSSchedulerTests {
    /// Sequences of (seconds offset, grade) replayed in the generator script against ts-fsrs 6.0.1.
    static let sequences: [String: [(Double, Int)]] = [
        "goodChain": [(0, 3), (60, 3), (600, 3), (86400 * 3, 3), (86400 * 10, 3), (86400 * 40, 4)],
        "againLapse": [(0, 1), (60, 3), (660, 3), (86400, 4), (86400 * 8, 1), (86400 * 8 + 600, 3), (86400 * 10, 2)],
        "hardEasy": [(0, 2), (300, 4), (86400 * 20, 2), (86400 * 45, 3)],
    ]

    @Test("Matches ts-fsrs state-by-state, with and without fuzz", arguments: ["nofuzz", "fuzz"])
    func referenceVectors(mode: String) throws {
        let vectors = try Fixtures.json("fsrs-vectors.json")
        for (name, steps) in Self.sequences {
            let expected = try #require(vectors["\(name)_\(mode)"]?.arrayValue)
            let engine = FSRSEngine(parameters: FSRSParameters(enableFuzz: mode == "fuzz"))
            var card = FSRSCard.empty(at: vectorStart)
            for (i, (offset, grade)) in steps.enumerated() {
                let now = Date(millis: vectorStart.millis + offset * 1000)
                card = engine.next(card, now: now, rating: Rating(rawValue: grade)!)
                let row = try #require(expected[i].objectValue)
                #expect(card.due.millis == row.double("due"), "\(name) step \(i) due")
                #expect(card.stability == row.double("s"), "\(name) step \(i) stability")
                #expect(card.difficulty == row.double("d"), "\(name) step \(i) difficulty")
                #expect(card.scheduledDays == row.int("sd"), "\(name) step \(i) scheduled days")
                #expect(card.reps == row.int("reps"))
                #expect(card.lapses == row.int("lapses"))
                #expect(card.learningSteps == row.int("ls"), "\(name) step \(i) learning step")
                #expect(card.state.fsrsValue == row.int("st"), "\(name) step \(i) state")
                #expect(card.lastReview?.millis == row.double("lr"))
            }
        }
    }

    @Test("Previews all four ratings like fsrs.repeat")
    func previewMatchesRepeat() throws {
        let vectors = try Fixtures.json("fsrs-vectors.json")
        let engine = FSRSEngine(parameters: FSRSParameters(enableFuzz: true))
        var card = engine.next(.empty(at: vectorStart), now: vectorStart, rating: .good)
        card = engine.next(card, now: Date(millis: vectorStart.millis + 600_000), rating: .good)
        let base = try #require(vectors["base"]?.objectValue)
        #expect(card.due.millis == base.double("due"))
        let outcomes = engine.repeatAll(card, now: Date(millis: vectorStart.millis + 86_400_000 * 5))
        let expected = try #require(vectors["preview"]?.arrayValue)
        for (i, rating) in Rating.allCases.enumerated() {
            let row = try #require(expected[i].objectValue)
            let got = try #require(outcomes[rating])
            #expect(got.due.millis == row.double("due"))
            #expect(got.scheduledDays == row.int("sd"))
            #expect(got.stability == row.double("s"))
            #expect(got.difficulty == row.double("d"))
            #expect(got.state.fsrsValue == row.int("st"))
        }
    }

    @Test("Default weights are ts-fsrs 6.0.1's 21 FSRS-6 weights")
    func defaultWeights() {
        #expect(FSRSParameters.defaultWeights.count == 21)
        #expect(FSRSParameters().weights == FSRSParameters.defaultWeights)
        #expect(FSRSParameters.defaultWeights[20] == 0.1542)
    }

    @Test("Fuzzed intervals stay inside getFuzzRange")
    func fuzzBounds() {
        for interval in stride(from: 3.0, through: 400, by: 7.3) {
            let (lo, hi) = FSRSFuzz.range(interval: interval.rounded(), elapsedDays: 0, maximumInterval: 36500)
            for seed in 0..<25 {
                let v = FSRSFuzz.apply(interval.rounded(), elapsedDays: 0, enableFuzz: true, maximumInterval: 36500, seed: "seed-\(seed)")
                #expect(v >= lo && v <= hi)
            }
        }
        #expect(FSRSFuzz.apply(2.4, elapsedDays: 0, enableFuzz: true, maximumInterval: 100, seed: "x") == 2)
    }

    @Test("Monotonic schedule days keep Hard < Good < Easy")
    func monotonic() {
        #expect(FSRSFuzz.monotonic([5, 5, 5], maximumInterval: 100) == [5, 6, 7])
        #expect(FSRSFuzz.monotonic([0, 0, 3], maximumInterval: 100) == [0, 0, 3])
        #expect(FSRSFuzz.monotonic([99, 99, 99], maximumInterval: 100) == [99, 100, 100])
    }

    @Test("Interval labels match the web")
    func labels() {
        let at = vectorStart
        func card(minutes: Double) -> FSRSCard {
            var c = FSRSCard.empty(at: at)
            c.due = Date(millis: at.millis + minutes * 60_000)
            return c
        }
        #expect(FSRSScheduler.intervalLabel(card(minutes: 0.5), at: at) == "<1m")
        #expect(FSRSScheduler.intervalLabel(card(minutes: 10), at: at) == "10m")
        #expect(FSRSScheduler.intervalLabel(card(minutes: 90), at: at) == "2h")
        #expect(FSRSScheduler.intervalLabel(card(minutes: 1440 * 3), at: at) == "3d")
        #expect(FSRSScheduler.intervalLabel(card(minutes: 1440 * 45), at: at) == "1.5mo")
        #expect(FSRSScheduler.intervalLabel(card(minutes: 1440 * 60), at: at) == "2mo")
        #expect(FSRSScheduler.intervalLabel(card(minutes: 1440 * 365 * 2), at: at) == "2y")
    }

    @Test("Replay re-derives identical state and logs")
    func replay() {
        let scheduler = FSRSScheduler(calendar: utc)
        let events = [
            makeEvent("e2", rating: .good, at: Date(millis: vectorStart.millis + 60_000)),
            makeEvent("e1", rating: .good, at: vectorStart, isNew: true),
            makeEvent("e3", rating: .good, at: Date(millis: vectorStart.millis + 600_000)),
        ]
        let result = scheduler.replay(events)
        let card = result.states["c1"]
        #expect(card?.state == .review)
        #expect(card?.reps == 3)
        #expect(result.logs.map(\.id) == ["e1", "e2", "e3"])
        #expect(result.logs.first?.state == .new)
        // Order-independent: shuffled input replays identically.
        #expect(scheduler.replay(events.reversed()).states["c1"] == card)
    }

    @Test("Load balancing picks the least-loaded day inside the fuzz window")
    func loadBalancing() {
        let scheduler = FSRSScheduler(calendar: utc)
        let eng = scheduler.engine(retention: 0.9, fuzz: false)
        var card = eng.next(.empty(at: vectorStart), now: vectorStart, rating: .good)
        card = eng.next(card, now: Date(millis: vectorStart.millis + 600_000), rating: .good)
        let at = Date(millis: vectorStart.millis + 86_400_000 * 3)
        let unbalanced = eng.next(card, now: at, rating: .good)
        let (lo, hi) = FSRSFuzz.range(interval: eng.nextInterval(stability: unbalanced.stability, retention: 0.9), elapsedDays: 3, maximumInterval: 36500)
        // Crowd every day in the window except `hi`.
        var counts: [String: Int] = [:]
        for d in lo..<hi { counts[utc.studyDay(Date(millis: at.millis + Double(d) * 86_400_000))] = 50 }
        let balanced = scheduler.schedule(card, rating: .good, at: at, options: ScheduleOptions(balance: BalanceOptions(loadBalance: true), dueCounts: counts))
        #expect(balanced.scheduledDays == hi)
        #expect(balanced.stability == unbalanced.stability)
    }

    @Test("Easy Days avoid minimum days when possible")
    func easyDays() {
        let scheduler = FSRSScheduler(calendar: utc)
        var easy = UserSettings.defaultEasyDays
        easy[.sat] = .minimum
        easy[.sun] = .minimum
        let options = BalanceOptions(loadBalance: true, easyDays: easy)
        let eng = scheduler.engine(fuzz: false)
        var card = eng.next(.empty(at: vectorStart), now: vectorStart, rating: .easy)
        for i in 1...6 {
            let at = Date(millis: card.due.millis + 3_600_000)
            card = scheduler.schedule(card, rating: .good, at: at, options: ScheduleOptions(balance: options))
            let weekday = utc.studyWeekday(card.due)
            if card.scheduledDays >= 7 { #expect(weekday != .sat && weekday != .sun, "review \(i)") }
        }
    }

    @Test("Recorded scheduledDays replay verbatim")
    func scheduledDaysReplay() {
        let scheduler = FSRSScheduler(calendar: utc)
        var e = makeEvent("e1", rating: .easy, at: vectorStart, isNew: true)
        e.scheduledDays = 9
        let result = scheduler.replay([e])
        #expect(result.states["c1"]?.scheduledDays == 9)
        #expect(result.states["c1"]?.due.millis == vectorStart.millis + 9 * 86_400_000)
    }

    @Test("Queue: learning first, then capped reviews, then new cards within limits")
    func queueLimits() {
        let scheduler = FSRSScheduler(calendar: utc)
        let cards = (0..<30).map { QueueCard(cardId: "n\($0)", subjectId: "s1", lessonId: "l1", queuePosition: $0) }
        let now = Date(millis: vectorStart.millis + 3_600_000)
        let q = scheduler.queue(cards, events: [], at: now, limits: QueueLimits(globalNew: 5, globalReviews: nil))
        #expect(q.map(\.cardId) == ["n0", "n1", "n2", "n3", "n4"])
        // Course cap below global.
        let capped = scheduler.queue(cards, events: [], at: now, limits: QueueLimits(globalNew: 40, globalReviews: nil, course: { _ in (3, nil) }))
        #expect(capped.count == 3)
        // A learning card comes first.
        let events = [makeEvent("e1", card: "n9", rating: .again, at: Date(millis: now.millis - 120_000), isNew: true)]
        let withLearning = scheduler.queue(cards, events: events, at: now, limits: QueueLimits(globalNew: 2, globalReviews: nil))
        #expect(withLearning.first?.cardId == "n9")
        #expect(withLearning.count == 2) // n9 counted toward today's new limit of 2, leaving one new card
    }

    @Test("Sibling burying hides the other card of an answered note")
    func siblingBurying() {
        let scheduler = FSRSScheduler(calendar: utc)
        let cards = [
            QueueCard(cardId: "a:0", subjectId: "s", lessonId: "l", queuePosition: 1, guid: "g"),
            QueueCard(cardId: "a:1", subjectId: "s", lessonId: "l", queuePosition: 2, guid: "g"),
        ]
        let now = Date(millis: vectorStart.millis + 3_600_000)
        let events = [makeEvent("e1", card: "a:0", subject: "s", lesson: "l", rating: .easy, at: Date(millis: now.millis - 60_000), isNew: true)]
        let q = scheduler.queue(cards, events: events, at: now)
        #expect(!q.contains { $0.cardId == "a:1" })
    }

    @Test("Device maximum interval is enforced through recorded scheduledDays")
    func maximumInterval() {
        let scheduler = FSRSScheduler(calendar: utc, maximumInterval: 2)
        let qc = QueueCard(cardId: "c1", subjectId: "s1", lessonId: "l1", queuePosition: 0)
        let event = scheduler.makeEvent(id: "x", card: qc, rating: .easy, states: [:], at: vectorStart, durationMs: 1, retention: 0.9)
        #expect(event.scheduledDays == 2)
        #expect(event.isNew)
        let replayed = FSRSScheduler(calendar: utc).replay([event])
        #expect(replayed.states["c1"]?.scheduledDays == 2)
    }
}
