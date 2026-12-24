import Foundation

/// Pure statistics over the review log (ports of `src/calendar/dailyStats.ts`, `src/mastery.ts`
/// and the Insights aggregates).
public enum InsightsEngine {
    /// One study day of answers (`DayStats`).
    public struct DayStats: Sendable, Hashable {
        public var dateKey: String
        public var cardsStudied = 0
        public var newCardsLearned = 0
        public var durationMs = 0
        public var mistakes = 0
        public var hard = 0
        public var good = 0
        public var easy = 0
        public var correct = 0
        /// Per course: answers that day.
        public var bySubject: [String: Int] = [:]

        public var accuracy: Double { cardsStudied > 0 ? Double(correct) / Double(cardsStudied) : 0 }

        public var activity: DailyActivity {
            DailyActivity(dateKey: dateKey, reviewCount: cardsStudied, newCount: newCardsLearned, againCount: mistakes, durationMs: durationMs)
        }
    }

    public struct StreakStats: Sendable, Hashable {
        public var current: Int
        public var longest: Int
        public var activeToday: Bool
    }

    public struct Mastery: Sendable, Hashable {
        public var score: Double
        /// `Not started`, `Shaky`, `Solid` or `Aced`.
        public var label: String
    }

    /// One study day isn't a streak yet: the UI shows streaks from the second day in a row.
    public static let minStreak = 2

    /// `aggregateByDay`
    public static func aggregateByDay(_ events: [ReviewEvent], calendar: StudyCalendar) -> [String: DayStats] {
        var out: [String: DayStats] = [:]
        for e in events {
            guard let date = e.date else { continue }
            let key = calendar.studyDay(date)
            var day = out[key] ?? DayStats(dateKey: key)
            day.cardsStudied += 1
            if e.isNew { day.newCardsLearned += 1 }
            day.durationMs += max(0, e.durationMs)
            switch e.rating {
            case .again: day.mistakes += 1
            case .hard: day.hard += 1
            case .good: day.good += 1; day.correct += 1
            case .easy: day.easy += 1; day.correct += 1
            }
            day.bySubject[e.subjectId, default: 0] += 1
            out[key] = day
        }
        return out
    }

    /// `streak`: the current streak stays alive until a whole study day passes without reviews.
    public static func streak(_ byDay: [String: DayStats], todayKey: String) -> StreakStats {
        func active(_ k: String) -> Bool { (byDay[k]?.cardsStudied ?? 0) > 0 }
        let activeToday = active(todayKey)
        var current = 0
        var cursor = activeToday ? todayKey : StudyCalendar.shiftDateKey(todayKey, -1)
        while active(cursor) {
            current += 1
            cursor = StudyCalendar.shiftDateKey(cursor, -1)
        }
        var longest = 0, run = 0
        var prev: String?
        for key in byDay.filter({ $0.value.cardsStudied > 0 }).keys.sorted() {
            run = (prev.map { StudyCalendar.shiftDateKey($0, 1) == key } ?? false) ? run + 1 : 1
            longest = max(longest, run)
            prev = key
        }
        return StreakStats(current: current, longest: longest, activeToday: activeToday)
    }

    /// `heatmapLevel` (0…4)
    public static func heatmapLevel(_ cardsStudied: Int) -> Int {
        if cardsStudied <= 0 { return 0 }
        if cardsStudied < 15 { return 1 }
        if cardsStudied < 30 { return 2 }
        if cardsStudied < 45 { return 3 }
        return 4
    }

    /// `mastery`: latest answer per card, easy = 1, good = 0.75, else 0, averaged over all cards.
    public static func mastery(_ events: [ReviewEvent], cardIds: Set<String>, deckId: String? = nil) -> Mastery {
        guard !cardIds.isEmpty, !events.isEmpty else { return Mastery(score: 0, label: "Not started") }
        var latest: [String: ReviewEvent] = [:]
        for e in events where cardIds.contains(e.cardId) && (deckId == nil || e.deckId == deckId) {
            if let prev = latest[e.cardId], !(e.at >= prev.at) { continue }
            latest[e.cardId] = e
        }
        let total = latest.values.reduce(0.0) { $0 + ($1.rating == .easy ? 1 : $1.rating == .good ? 0.75 : 0) }
        let score = total / Double(cardIds.count)
        let label = latest.isEmpty ? "Not started" : score >= 0.9 ? "Aced" : score >= 0.6 ? "Solid" : "Shaky"
        return Mastery(score: score, label: label)
    }

    /// True retention: share of answers given in the Review state that were not "again".
    public static func retention(_ logs: [ReviewLog], sinceKey: String? = nil, calendar: StudyCalendar) -> Double {
        var total = 0, passed = 0
        for log in logs where log.state == .review {
            if let sinceKey, calendar.studyDay(log.reviewDate) < sinceKey { continue }
            total += 1
            if log.rating != .again { passed += 1 }
        }
        return total > 0 ? Double(passed) / Double(total) : 0
    }

    /// Cards falling due on each of the next `days` study days (day 0 includes overdue cards).
    public static func forecast(cards: [Card], states: [String: FSRSCard], todayKey: String, days: Int = 7, calendar: StudyCalendar) -> [DailyActivity] {
        var counts = [Int](repeating: 0, count: max(0, days))
        for c in cards where c.deletedAt == nil && c.isStudyEligible(onStudyDay: todayKey) {
            guard let s = states[c.id] else { continue }
            let dueKey = calendar.studyDay(s.due)
            if dueKey <= todayKey {
                if !counts.isEmpty { counts[0] += 1 }
            } else {
                let diff = StudyCalendar.daysBetweenKeys(todayKey, dueKey)
                if diff >= 0 && diff < days { counts[diff] += 1 }
            }
        }
        return counts.enumerated().map { DailyActivity(dateKey: StudyCalendar.shiftDateKey(todayKey, $0.offset), reviewCount: $0.element) }
    }

    /// Live cards with ≥ 8 lapses, most lapses first.
    public static func leeches(_ cards: [Card]) -> [String] {
        cards.filter { $0.deletedAt == nil && $0.isLeech }
            .sorted { $0.lapses != $1.lapses ? $0.lapses > $1.lapses : JS.utf16Less($0.id, $1.id) }
            .map(\.id)
    }

    /// The last `days` study days (oldest first), zero-filled.
    public static func activity(_ byDay: [String: DayStats], todayKey: String, days: Int) -> [DailyActivity] {
        (0..<days).reversed().map { offset in
            let key = StudyCalendar.shiftDateKey(todayKey, -offset)
            return byDay[key]?.activity ?? DailyActivity(dateKey: key)
        }
    }

    /// Everything the Insights screen and widgets need.
    public static func metrics(events: [ReviewEvent], logs: [ReviewLog], cards: [Card], states: [String: FSRSCard],
                               dueToday: Int, now: Date, calendar: StudyCalendar, retentionWindowDays: Int = 30) -> InsightMetrics {
        let today = calendar.studyDay(now)
        let byDay = aggregateByDay(events, calendar: calendar)
        let s = streak(byDay, todayKey: today)
        return InsightMetrics(
            currentStreak: s.current,
            longestStreak: s.longest,
            totalReviewedToday: byDay[today]?.cardsStudied ?? 0,
            dueToday: dueToday,
            retentionRate: retention(logs, sinceKey: StudyCalendar.shiftDateKey(today, -(retentionWindowDays - 1)), calendar: calendar),
            dailyActivity: activity(byDay, todayKey: today, days: 14),
            leechCardIds: leeches(cards),
            forecastNext7Days: forecast(cards: cards, states: states, todayKey: today, days: 7, calendar: calendar)
        )
    }

    /// Course rows: due/new counts from the study queue, totals and mastery.
    public static func subjectSummaries(subjects: [Subject], decks: [Deck], cards: [Card], events: [ReviewEvent],
                                        states: [String: FSRSCard], queue: [QueueCard]) -> [SubjectSummary] {
        var decksBySubject: [String: [Deck]] = [:]
        for d in decks where d.deletedAt == nil { decksBySubject[d.subjectId ?? "", default: []].append(d) }
        var cardsBySubject: [String: Set<String>] = [:]
        for c in cards where c.deletedAt == nil { cardsBySubject[c.subjectId, default: []].insert(c.id) }
        var due: [String: Int] = [:], new: [String: Int] = [:]
        for q in queue {
            if states[q.cardId] == nil { new[q.subjectId, default: 0] += 1 } else { due[q.subjectId, default: 0] += 1 }
        }
        var eventsBySubject: [String: [ReviewEvent]] = [:]
        for e in events { eventsBySubject[e.subjectId, default: []].append(e) }
        return subjects.filter { $0.deletedAt == nil }.map { s in
            let ids = cardsBySubject[s.id] ?? []
            return SubjectSummary(
                id: s.id, name: s.name, dueCount: due[s.id] ?? 0, newCount: new[s.id] ?? 0, totalCount: ids.count,
                masteryRatio: mastery(eventsBySubject[s.id] ?? [], cardIds: ids).score,
                decks: (decksBySubject[s.id] ?? []).sorted { $0.sortOrder != $1.sortOrder ? $0.sortOrder < $1.sortOrder : JS.utf16Less($0.id, $1.id) }
            )
        }
    }
}
