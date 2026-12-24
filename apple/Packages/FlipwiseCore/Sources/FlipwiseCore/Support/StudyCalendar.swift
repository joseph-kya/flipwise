import Foundation

/// Study-day arithmetic shared with the web app: a study day starts at 04:00 local time
/// (`STUDY_DAY_START_HOUR`), and day keys are `YYYY-MM-DD` strings.
public struct StudyCalendar: Sendable, Hashable {
    public static let rolloverHour = 4
    public var timeZone: TimeZone

    public init(timeZone: TimeZone = .current) {
        self.timeZone = timeZone
    }

    public static var current: StudyCalendar { StudyCalendar() }

    var calendar: Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        return cal
    }

    /// Local calendar date key (no rollover).
    public func localDateKey(_ date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return Self.formatDateKey(c.year ?? 1970, c.month ?? 1, c.day ?? 1)
    }

    /// `studyDay` / `toStudyDateKey`: local date, minus one day before 04:00.
    public func studyDay(_ date: Date) -> String {
        let cal = calendar
        let c = cal.dateComponents([.year, .month, .day, .hour], from: date)
        let key = Self.formatDateKey(c.year ?? 1970, c.month ?? 1, c.day ?? 1)
        return (c.hour ?? 0) < Self.rolloverHour ? Self.shiftDateKey(key, -1) : key
    }

    /// Weekday (Mon…Sun) of the study day containing `date`.
    public func studyWeekday(_ date: Date) -> Weekday {
        Self.weekday(ofKey: studyDay(date))
    }

    /// The next 04:00 rollover strictly after the current study day began.
    public func nextRollover(after date: Date) -> Date {
        let cal = calendar
        var comps = cal.dateComponents([.year, .month, .day, .hour], from: date)
        let hour = comps.hour ?? 0
        comps.hour = Self.rolloverHour
        comps.minute = 0
        comps.second = 0
        comps.nanosecond = 0
        var base = cal.date(from: comps) ?? date
        if hour >= Self.rolloverHour { base = cal.date(byAdding: .day, value: 1, to: base) ?? base }
        return base
    }

    /// 04:00 local time on the given day key.
    public func startOfStudyDay(_ key: String) -> Date {
        let (y, m, d) = Self.parseDateKey(key)
        var comps = DateComponents()
        comps.year = y; comps.month = m; comps.day = d; comps.hour = Self.rolloverHour
        return calendar.date(from: comps) ?? Date(timeIntervalSince1970: 0)
    }

    /// Noon local time on the given day key (stable for DST).
    public func noon(_ key: String) -> Date {
        let (y, m, d) = Self.parseDateKey(key)
        var comps = DateComponents()
        comps.year = y; comps.month = m; comps.day = d; comps.hour = 12
        return calendar.date(from: comps) ?? Date(timeIntervalSince1970: 0)
    }

    // MARK: Pure key arithmetic

    public static func formatDateKey(_ year: Int, _ month: Int, _ day: Int) -> String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// (year, month 1-12, day)
    public static func parseDateKey(_ key: String) -> (Int, Int, Int) {
        let parts = key.split(separator: "-").map { Int($0) ?? 0 }
        guard parts.count == 3 else { return (1970, 1, 1) }
        return (parts[0], parts[1], parts[2])
    }

    public static func isValidDateKey(_ key: String) -> Bool {
        let u = Array(key.utf8)
        guard u.count == 10, u[4] == 45, u[7] == 45 else { return false }
        let (_, m, d) = parseDateKey(key)
        return (1...12).contains(m) && (1...31).contains(d)
    }

    /// `shiftDateKey`: calendar arithmetic on keys, immune to DST.
    public static func shiftDateKey(_ key: String, _ delta: Int) -> String {
        let (y, m, d) = parseDateKey(key)
        let days = JS.daysFromCivil(Int64(y), Int64(m), Int64(d)) + Int64(delta)
        let (ny, nm, nd) = JS.civilFromDays(days)
        return formatDateKey(Int(ny), Int(nm), Int(nd))
    }

    /// Whole days from key `a` to key `b`.
    public static func daysBetweenKeys(_ a: String, _ b: String) -> Int {
        let (y1, m1, d1) = parseDateKey(a), (y2, m2, d2) = parseDateKey(b)
        return Int(JS.daysFromCivil(Int64(y2), Int64(m2), Int64(d2)) - JS.daysFromCivil(Int64(y1), Int64(m1), Int64(d1)))
    }

    /// Days since 1970-01-01 for a key (`Date.parse(key) / DAY_MS`).
    public static func dayNumber(_ key: String) -> Int {
        let (y, m, d) = parseDateKey(key)
        return Int(JS.daysFromCivil(Int64(y), Int64(m), Int64(d)))
    }

    public static func weekday(ofKey key: String) -> Weekday {
        let days = dayNumber(key) // 1970-01-01 was a Thursday
        let mondayFirst = ((days % 7) + 7 + 3) % 7
        return Weekday.allCases[mondayFirst]
    }

    /// ts-fsrs `dateDiffInDays`: difference between UTC calendar dates.
    public static func utcDayDiff(_ last: Date, _ cur: Date) -> Int {
        let l = floorDiv(Int64((last.timeIntervalSince1970 * 1000).rounded()), 86_400_000)
        let c = floorDiv(Int64((cur.timeIntervalSince1970 * 1000).rounded()), 86_400_000)
        return Int(c - l)
    }

    /// UTC calendar day of an instant (`toISOString().slice(0, 10)`), used for review buckets.
    public static func utcDateKey(_ date: Date) -> String {
        String(JS.isoString(date).prefix(10))
    }

    static func floorDiv(_ a: Int64, _ b: Int64) -> Int64 {
        a >= 0 ? a / b : (a - b + 1) / b
    }
}

/// Weekdays, Monday first (matches the web app's `WEEKDAYS`).
public enum Weekday: String, Codable, CaseIterable, Sendable, Hashable {
    case mon, tue, wed, thu, fri, sat, sun
}

extension Date {
    /// Milliseconds since the epoch, as JavaScript `Date#getTime()` reports it.
    public var millis: Double { (timeIntervalSince1970 * 1000).rounded() }

    public init(millis: Double) {
        self.init(timeIntervalSince1970: millis / 1000)
    }
}
