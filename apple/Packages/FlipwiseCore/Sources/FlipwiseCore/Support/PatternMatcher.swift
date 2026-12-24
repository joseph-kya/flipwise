import Foundation

/// A compiled regular expression that can be stored in `static let`s on every platform
/// (`NSRegularExpression` is immutable and thread-safe for matching, but not marked `Sendable`
/// in every SDK).
struct PatternMatcher: @unchecked Sendable {
    let regex: NSRegularExpression

    init(_ pattern: String, caseInsensitive: Bool = false, dotAll: Bool = false) {
        var options: NSRegularExpression.Options = []
        if caseInsensitive { options.insert(.caseInsensitive) }
        if dotAll { options.insert(.dotMatchesLineSeparators) }
        // Patterns are compile-time constants; a failure is a programming error.
        regex = try! NSRegularExpression(pattern: pattern, options: options)
    }

    func matches(in text: String) -> [NSTextCheckingResult] {
        regex.matches(in: text, range: NSRange(location: 0, length: (text as NSString).length))
    }

    func firstMatch(in text: String) -> NSTextCheckingResult? {
        regex.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length))
    }

    func test(_ text: String) -> Bool { firstMatch(in: text) != nil }

    /// Replace every match with a template (`$1` references).
    func replace(in text: String, with template: String) -> String {
        regex.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: (text as NSString).length), withTemplate: template)
    }
}
