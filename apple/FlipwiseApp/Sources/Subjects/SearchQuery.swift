import Foundation
import FlipwiseCore

/// App-side card filter powered by `FlipwiseCore.SearchParser`, with a tolerant fallback while
/// the user is mid-typing an incomplete token (e.g. `tag:` or an unclosed quote).
///
/// Named `CardFilterQuery` to avoid shadowing `FlipwiseCore.SearchQuery`.
struct CardFilterQuery: Equatable, Sendable {
    enum Term: Equatable, Sendable {
        case text(String)
        case tag(String)
        case deck(String)
        case isDue, isNew, isSuspended, isBuried, isLearning, isReview, isFlagged, isLeech
        case flag(CardFlag)
    }

    struct Clause: Equatable, Sendable {
        var term: Term
        var negated: Bool
    }

    let raw: String
    let coreQuery: FlipwiseCore.SearchQuery?
    let fallbackClauses: [Clause]

    var isEmpty: Bool {
        raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    init(_ raw: String) {
        self.raw = raw
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            coreQuery = nil
            fallbackClauses = []
        } else if let parsed = try? SearchParser.parse(trimmed), parsed.root != nil {
            coreQuery = parsed
            fallbackClauses = []
        } else {
            coreQuery = nil
            fallbackClauses = Self.tokenize(trimmed).compactMap(Self.clause(from:))
        }
    }

    // MARK: Tokenizing (for chip toggles and partial-query fallback)

    /// Splits on whitespace while keeping quoted phrases (also after `key:`) together.
    static func tokenize(_ raw: String) -> [String] {
        var tokens: [String] = []
        var current = ""
        var inQuotes = false
        for ch in raw {
            if ch == "\"" {
                inQuotes.toggle()
                current.append(ch)
            } else if ch.isWhitespace && !inQuotes {
                if !current.isEmpty { tokens.append(current); current = "" }
            } else {
                current.append(ch)
            }
        }
        if !current.isEmpty { tokens.append(current) }
        return tokens
    }

    private static func unquote(_ s: Substring) -> String {
        var value = String(s)
        if value.hasPrefix("\"") { value.removeFirst() }
        if value.hasSuffix("\"") { value.removeLast() }
        return value
    }

    private static func clause(from token: String) -> Clause? {
        var body = Substring(token)
        var negated = false
        if body.hasPrefix("-"), body.count > 1 {
            negated = true
            body = body.dropFirst()
        }
        if let colon = body.firstIndex(of: ":"), !body.hasPrefix("\"") {
            let key = body[..<colon].lowercased()
            let value = unquote(body[body.index(after: colon)...])
            guard !value.isEmpty else { return nil }
            switch key {
            case "tag": return Clause(term: .tag(value.lowercased()), negated: negated)
            case "deck": return Clause(term: .deck(value.lowercased()), negated: negated)
            case "is":
                switch value.lowercased() {
                case "due": return Clause(term: .isDue, negated: negated)
                case "new": return Clause(term: .isNew, negated: negated)
                case "suspended": return Clause(term: .isSuspended, negated: negated)
                case "buried": return Clause(term: .isBuried, negated: negated)
                case "learning": return Clause(term: .isLearning, negated: negated)
                case "review": return Clause(term: .isReview, negated: negated)
                case "flagged": return Clause(term: .isFlagged, negated: negated)
                case "leech": return Clause(term: .isLeech, negated: negated)
                default: return nil
                }
            case "flag":
                return CardFlag(searchValue: value).map { Clause(term: .flag($0), negated: negated) }
            default:
                break
            }
        }
        let text = unquote(body)
        guard !text.isEmpty else { return nil }
        return Clause(term: .text(text.lowercased()), negated: negated)
    }

    // MARK: Matching

    func matches(_ card: Card, deck: Deck?, isDue: Bool, now: Date = .now) -> Bool {
        if let coreQuery {
            let deckPath = card.deckPath ?? deck?.name ?? ""
            var states = Set<SearchState>()
            if card.state == .new { states.insert(.new) }
            if card.state == .review || card.state == .relearning { states.insert(.review) }
            if card.state == .learning || card.state == .relearning { states.insert(.learning) }
            if card.suspended { states.insert(.suspended) }
            if card.flag != .none { states.insert(.flagged) }
            if (card.buriedUntil ?? .distantPast) > now { states.insert(.buried) }
            if card.isLeech { states.insert(.leech) }
            if isDue && card.state != .new { states.insert(.due) }
            var text = [card.front, card.back]
            if let source = card.source { text.append(source) }
            let target = SearchTarget(text: text, deck: deckPath, tags: card.tags, states: states, flag: card.flag)
            return coreQuery.matches(target)
        }

        return fallbackClauses.allSatisfy { clause in
            let hit: Bool
            switch clause.term {
            case .text(let needle):
                hit = card.front.localizedCaseInsensitiveContains(needle)
                    || card.back.localizedCaseInsensitiveContains(needle)
                    || card.tags.contains { $0.localizedCaseInsensitiveContains(needle) }
            case .tag(let tag):
                hit = card.tags.contains { $0.lowercased() == tag || $0.lowercased().hasPrefix(tag + "::") }
            case .deck(let name):
                hit = deck.map { $0.name.lowercased() == name || $0.name.lowercased().hasPrefix(name) } ?? false
            case .isDue: hit = isDue && card.state != .new
            case .isNew: hit = card.state == .new
            case .isSuspended: hit = card.suspended
            case .isBuried: hit = (card.buriedUntil ?? .distantPast) > now
            case .isLearning: hit = card.state == .learning || card.state == .relearning
            case .isReview: hit = card.state == .review
            case .isFlagged: hit = card.flag != .none
            case .isLeech: hit = card.isLeech
            case .flag(let flag): hit = card.flag == flag
            }
            return clause.negated ? !hit : hit
        }
    }

    /// Syntax chips offered under the search field.
    static let suggestions: [(label: String, token: String)] = [
        ("Due", "is:due"),
        ("New", "is:new"),
        ("Suspended", "is:suspended"),
        ("Buried", "is:buried"),
        ("Flagged red", "flag:red"),
        ("Tag…", "tag:"),
        ("Deck…", "deck:"),
        ("Exclude…", "-"),
    ]
}

/// Plain-text preview of rich card text for list rows.
func plainPreview(_ text: String, limit: Int = 140) -> String {
    var s = text
    s = s.replacingOccurrences(of: #"\{\{c\d+::([^:}]*)(::[^}]*)?\}\}"#, with: "$1", options: .regularExpression)
    s = s.replacingOccurrences(of: #"```[\s\S]*?```"#, with: "[code]", options: .regularExpression)
    s = s.replacingOccurrences(of: #"[#*_`>]"#, with: "", options: .regularExpression)
    s = s.replacingOccurrences(of: "\n", with: " ")
    s = s.trimmingCharacters(in: .whitespacesAndNewlines)
    return s.count > limit ? String(s.prefix(limit)) + "…" : s
}
