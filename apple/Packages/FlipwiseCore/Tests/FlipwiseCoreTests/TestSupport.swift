import Foundation
@testable import FlipwiseCore

enum Fixtures {
    static func url(_ name: String) -> URL {
        guard let url = Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "Fixtures") else {
            fatalError("Missing fixture \(name)")
        }
        return url
    }

    static func json(_ name: String) throws -> JSONValue {
        try JSONValue.parse(Data(contentsOf: url(name)))
    }

    static func data(_ name: String) throws -> Data {
        try Data(contentsOf: url(name))
    }
}

/// A fixed UTC calendar so tests are independent of the machine's time zone.
let utc = StudyCalendar(timeZone: TimeZone(identifier: "UTC")!)

/// 2026-01-05 09:30:00 UTC (the epoch used by the ts-fsrs reference vectors).
let vectorStart = Date(millis: 1_767_605_400_000)

func makeEvent(_ id: String, card: String = "c1", subject: String = "s1", lesson: String = "l1", rating: Rating = .good,
               at: Date, duration: Int = 5000, isNew: Bool = false, source: String? = nil) -> ReviewEvent {
    ReviewEvent(id: id, cardId: card, subjectId: subject, lessonId: lesson, rating: rating, at: JS.isoString(at),
                durationMs: duration, isNew: isNew, retention: 0.9, fuzz: true, source: source)
}
