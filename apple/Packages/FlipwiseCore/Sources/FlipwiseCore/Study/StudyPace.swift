import Foundation

/// Study pace (port of `src/studyOptions.ts`): per-course and per-lecture limits, presets, the
/// exam solver and the resolution into scheduler `QueueLimits`.
public enum StudyPace {
    public static let maxNew = 200
    public static let maxReviews = 1000
    public static let realisticNew = 60

    public enum Preset: String, CaseIterable, Sendable, Codable {
        case slow, medium, aggressive, exam, custom

        public var label: String {
            switch self {
            case .slow: "Slow"
            case .medium: "Medium"
            case .aggressive: "Aggressive"
            case .exam: "Exam date"
            case .custom: "Custom"
            }
        }
    }

    public enum LimitSource: String, Sendable, Codable {
        case lecture, course, exam, `default`, global, none

        public var label: String {
            switch self {
            case .lecture: "Set for this lecture"
            case .course: "Set for this course"
            case .exam: "From exam date"
            case .default: "Course default"
            case .global: "All courses"
            case .none: "No limit"
            }
        }
    }

    public struct Resolved: Sendable, Hashable {
        public var value: Int?
        public var source: LimitSource
    }

    public struct ExamSolution: Sendable, Hashable {
        public enum Reason: String, Sendable { case past, tooClose = "too-close", tooMany = "too-many" }
        public var days: Int
        public var buffer: Int
        public var newPerDay: Int
        public var realistic: Bool
        public var reason: Reason?
    }

    public struct CourseResolved: Sendable, Hashable {
        public var newPerDay: Resolved
        public var reviewsPerDay: Resolved
        public var preset: Preset
        public var targetDate: String?
        public var exam: ExamSolution?
        public var unseen: Int
    }

    public struct LectureResolved: Sendable, Hashable {
        public var newPerDay: Resolved
        public var reviewsPerDay: Resolved
    }

    static let courseDefaultsByName: [String: Int] = [
        "analysis 1": 6, "introduction to robotics": 11, "robotics": 11, "physics 1": 18, "programming 1": 5,
    ]

    /// `courseDefaultNew`: import-time dailyNew, demo id, demo name, else 20.
    public static func courseDefaultNew(_ subject: Subject) -> Int {
        subject.dailyNew
            ?? FSRSScheduler.courseNew[subject.id]
            ?? courseDefaultsByName[subject.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()]
            ?? FSRSScheduler.defaultNewPerCourse
    }

    /// Whole calendar days from today's study day to `target` (`daysBetween`).
    public static func daysBetween(today: Date, target: String, calendar: StudyCalendar) -> Int {
        StudyCalendar.daysBetweenKeys(calendar.studyDay(today), target)
    }

    static func clamp(_ x: Int, _ lo: Int, _ hi: Int) -> Int { min(hi, max(lo, x)) }

    /// `presetLimits`
    public static func presetLimits(_ preset: Preset, unseen: Int) -> (newPerDay: Int, reviewsPerDay: Int) {
        let spec: (Double, Int, Int, Int)
        switch preset {
        case .slow: spec = (90, 5, 10, 300)
        case .aggressive: spec = (21, 30, 40, 500)
        default: spec = (45, 15, 20, 400)
        }
        let n = min(max(0, unseen), clamp(Int((Double(unseen) / spec.0).rounded(.up)), spec.1, spec.2))
        return (n, preset == .aggressive ? spec.3 : min(spec.3, max(10, 10 * n)))
    }

    /// `solveExam`
    public static func solveExam(unseen: Int, today: Date, target: String, calendar: StudyCalendar) -> ExamSolution {
        let days = daysBetween(today: today, target: target, calendar: calendar)
        let buffer = clamp(Int(JS.round(Double(days) * 0.15)), 2, 7)
        if days <= 0 { return ExamSolution(days: days, buffer: buffer, newPerDay: 0, realistic: false, reason: .past) }
        if unseen <= 0 { return ExamSolution(days: days, buffer: buffer, newPerDay: 0, realistic: true) }
        let learnDays = days - buffer
        if learnDays <= 0 { return ExamSolution(days: days, buffer: buffer, newPerDay: unseen, realistic: false, reason: .tooClose) }
        let need = Int((Double(unseen) / Double(learnDays)).rounded(.up))
        return need > realisticNew
            ? ExamSolution(days: days, buffer: buffer, newPerDay: need, realistic: false, reason: .tooMany)
            : ExamSolution(days: days, buffer: buffer, newPerDay: need, realistic: true)
    }

    /// `applyPreset`
    public static func applyPreset(_ current: StudyLimits?, preset: Preset, unseen: Int, today: Date, calendar: StudyCalendar) -> StudyLimits {
        precondition(preset != .custom)
        if preset == .exam {
            let target = current?.targetDate.flatMap { StudyCalendar.isValidDateKey($0) ? $0 : nil }
                ?? StudyCalendar.shiftDateKey(calendar.localDateKey(today), 42)
            let sol = solveExam(unseen: unseen, today: today, target: target, calendar: calendar)
            return StudyLimits(newPerDay: sol.newPerDay, reviewsPerDay: min(500, max(10, 10 * sol.newPerDay)), targetDate: target, preset: "exam")
        }
        let l = presetLimits(preset, unseen: unseen)
        return StudyLimits(newPerDay: l.newPerDay, reviewsPerDay: l.reviewsPerDay, targetDate: current?.targetDate, preset: preset.rawValue)
    }

    /// `setExamDate`
    public static func setExamDate(_ current: StudyLimits?, targetDate: String, unseen: Int, today: Date, calendar: StudyCalendar) -> StudyLimits {
        guard StudyCalendar.isValidDateKey(targetDate) else {
            var next = editLimits(current)
            next.targetDate = nil
            return next
        }
        let sol = solveExam(unseen: unseen, today: today, target: targetDate, calendar: calendar)
        return StudyLimits(newPerDay: sol.newPerDay, reviewsPerDay: min(500, max(10, 10 * sol.newPerDay)), targetDate: targetDate, preset: "exam")
    }

    /// `editLimits`: a hand edit makes the course Custom.
    public static func editLimits(_ current: StudyLimits?, newPerDay: Int?? = nil, reviewsPerDay: Int?? = nil, targetDate: String?? = nil) -> StudyLimits {
        var next = current ?? StudyLimits()
        if let newPerDay { next.newPerDay = newPerDay }
        if let reviewsPerDay { next.reviewsPerDay = reviewsPerDay }
        if let targetDate { next.targetDate = targetDate }
        next.preset = "custom"
        return next
    }

    public enum LimitField: Sendable { case newPerDay, reviewsPerDay, targetDate }

    /// `resetLimits`
    public static func resetLimits(_ current: StudyLimits?, field: LimitField?) -> StudyLimits? {
        guard var next = current, let field else { return nil }
        switch field {
        case .newPerDay: next.newPerDay = nil
        case .reviewsPerDay: next.reviewsPerDay = nil
        case .targetDate:
            next.targetDate = nil
            if next.preset == "exam" { next.preset = nil }
        }
        let meaningful = next.newPerDay != nil || next.reviewsPerDay != nil || next.targetDate != nil
        return meaningful ? next : nil
    }

    /// Smallest active cap; nil if every level is uncapped.
    public static func effectiveCap(_ caps: Int?...) -> Int? { caps.compactMap { $0 }.min() }

    /// `resolveCourse`
    public static func resolveCourse(_ subject: Subject, settings: UserSettings, unseen: Int, today: Date, calendar: StudyCalendar) -> CourseResolved {
        let s = subject.study
        let exam = s?.targetDate.flatMap { StudyCalendar.isValidDateKey($0) ? solveExam(unseen: unseen, today: today, target: $0, calendar: calendar) : nil }
        let newPerDay: Resolved
        if s?.preset == "exam", let exam {
            newPerDay = Resolved(value: min(maxNew, exam.newPerDay), source: .exam)
        } else if let n = s?.newPerDay {
            newPerDay = Resolved(value: n, source: .course)
        } else {
            newPerDay = Resolved(value: courseDefaultNew(subject), source: .default)
        }
        let reviewsPerDay = s?.reviewsPerDay.map { Resolved(value: $0, source: .course) }
            ?? Resolved(value: settings.dailyReviewLimit, source: settings.dailyReviewLimit == nil ? .none : .global)
        return CourseResolved(newPerDay: newPerDay, reviewsPerDay: reviewsPerDay, preset: s?.preset.flatMap(Preset.init(rawValue:)) ?? .custom,
                              targetDate: s?.targetDate, exam: exam, unseen: unseen)
    }

    /// `resolveLecture`
    public static func resolveLecture(_ deck: Deck, course: CourseResolved) -> LectureResolved {
        LectureResolved(
            newPerDay: deck.newCardsPerDay.map { Resolved(value: $0, source: .lecture) } ?? Resolved(value: course.newPerDay.value, source: .course),
            reviewsPerDay: deck.maxReviewsPerDay.map { Resolved(value: $0, source: .lecture) } ?? Resolved(value: course.reviewsPerDay.value, source: .course)
        )
    }

    /// `isLectureNewGated`
    public static func isLectureNewGated(subject: Subject, deck: Deck) -> Bool { subject.requireLectureRead && !deck.read }

    /// `queueLimits`
    public static func queueLimits(subjects: [Subject], decks: [Deck], settings: UserSettings, unseenBySubject: [String: Int],
                                   today: Date, calendar: StudyCalendar) -> QueueLimits {
        var courses: [String: (newPerDay: Int, reviewsPerDay: Int?)] = [:]
        var lectures: [String: (newPerDay: Int?, reviewsPerDay: Int?)] = [:]
        let subjectById = Dictionary(subjects.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        for s in subjects {
            let c = resolveCourse(s, settings: settings, unseen: unseenBySubject[s.id] ?? 0, today: today, calendar: calendar)
            courses[s.id] = (c.newPerDay.value ?? FSRSScheduler.defaultNewPerCourse, c.reviewsPerDay.value)
        }
        for d in decks {
            guard let sid = d.subjectId, let s = subjectById[sid] else { continue }
            let gated = isLectureNewGated(subject: s, deck: d)
            if d.study != nil || gated {
                lectures[d.id] = (gated ? 0 : d.newCardsPerDay, d.maxReviewsPerDay)
            }
        }
        let courseMap = courses, lectureMap = lectures
        return QueueLimits(
            globalNew: settings.dailyNewLimit,
            globalReviews: settings.dailyReviewLimit,
            course: { courseMap[$0] },
            lecture: { lectureMap["\($0)/\($1)"] }
        )
    }
}
