import Foundation

/// Card states a search can test with `is:`. The first five are the web's; `learning`, `buried`
/// and `leech` are native additions (a superset, so every web query means the same here).
public enum SearchState: String, CaseIterable, Sendable, Hashable {
    case new, due, review, suspended, flagged, learning, buried, leech
}

/// What a card exposes to search (`SearchTarget`).
public struct SearchTarget: Sendable, Hashable {
    public var text: [String]
    /// Anki deck path (`Collection::Course::Lecture`).
    public var deck: String
    public var tags: [String]
    public var states: Set<SearchState>
    public var flag: CardFlag

    public init(text: [String], deck: String = "", tags: [String] = [], states: Set<SearchState> = [], flag: CardFlag = .none) {
        self.text = text
        self.deck = deck
        self.tags = tags
        self.states = states
        self.flag = flag
    }
}

public struct SearchError: Error, Sendable, Hashable, LocalizedError {
    public var message: String
    public var errorDescription: String? { message }
}

/// A parsed query. Grammar (identical to the web's `cardSearch.ts`):
/// terms are ANDed by juxtaposition, `or` separates alternatives, `-` negates, `( … )` groups,
/// `deck:`, `tag:`, `is:` (and native `flag:`) prefixes, `"quoted terms"` with `\"` escapes.
/// Matching is case-insensitive on NFC-normalized text; `tag:a` also matches child tags `a::b`,
/// `tag:a*` matches tags starting with `a`, `deck:x` also matches its sub-decks `x::…`.
public struct SearchQuery: Sendable, Hashable {
    public indirect enum Node: Sendable, Hashable {
        case term(field: Field, value: String)
        case not(Node)
        case and([Node])
        case or([Node])
    }

    public enum Field: String, Sendable, Hashable { case text, deck, tag, `is`, flag }

    public let root: Node?
    /// Uses operators, prefixes or quotes (vs. a plain keyword search).
    public let structured: Bool
    /// Needs review history (`is:new`, `is:due`, `is:review`, `is:learning`, `is:leech`).
    public let needsHistory: Bool
    /// Plain text words (for highlighting).
    public let words: [String]

    public func matches(_ target: SearchTarget) -> Bool {
        guard let root else { return false }
        return SearchParser.evaluate(root, target)
    }
}

public enum SearchParser {
    /// `normalizeSearch`
    public static func normalize(_ s: String) -> String { s.precomposedStringWithCanonicalMapping.lowercased() }

    enum Token: Equatable {
        case open, close, minus, or
        case term(SearchQuery.Field, String)
    }

    static func isSpace(_ c: Character) -> Bool { c.isWhitespace }

    static func tokenize(_ query: String) throws -> [Token] {
        let chars = Array(query)
        var tokens: [Token] = []
        var i = 0
        while i < chars.count {
            let c = chars[i]
            if isSpace(c) { i += 1; continue }
            if c == "(" { tokens.append(.open); i += 1; continue }
            if c == ")" { tokens.append(.close); i += 1; continue }
            if c == "-" { tokens.append(.minus); i += 1; continue }
            var field = SearchQuery.Field.text
            for f in [SearchQuery.Field.deck, .tag, .is, .flag] {
                let prefix = Array(f.rawValue + ":")
                if i + prefix.count <= chars.count, String(chars[i..<i + prefix.count]).lowercased() == String(prefix) {
                    field = f
                    i += prefix.count
                    break
                }
            }
            let quoted = i < chars.count && chars[i] == "\""
            var value = ""
            if quoted {
                i += 1
                while i < chars.count && chars[i] != "\"" {
                    if chars[i] == "\\", i + 1 < chars.count, chars[i + 1] == "\"" || chars[i + 1] == "\\" { i += 1 }
                    value.append(chars[i])
                    i += 1
                }
                guard i < chars.count, chars[i] == "\"" else { throw SearchError(message: "Unclosed quote.") }
                i += 1
                if i < chars.count, !(isSpace(chars[i]) || chars[i] == "(" || chars[i] == ")") {
                    throw SearchError(message: "Expected space after quoted term.")
                }
            } else {
                while i < chars.count, !(isSpace(chars[i]) || chars[i] == "(" || chars[i] == ")" || chars[i] == "\"") {
                    value.append(chars[i])
                    i += 1
                }
                if i < chars.count, chars[i] == "\"" { throw SearchError(message: "Start the term with a quote.") }
            }
            value = normalize(value)
            if value.isEmpty { throw SearchError(message: "Expected a search term.") }
            if field == .is, SearchState(rawValue: value) == nil { throw SearchError(message: "Unknown card state “\(value)”.") }
            if field == .flag, CardFlag(searchValue: value) == nil { throw SearchError(message: "Unknown flag “\(value)”.") }
            tokens.append(!quoted && field == .text && value == "or" ? .or : .term(field, value))
        }
        return tokens
    }

    /// Parses a query; throws `SearchError` with the web's messages.
    public static func parse(_ query: String) throws -> SearchQuery {
        let tokens = try tokenize(query)
        var i = 0
        var needsHistory = false
        var words: [String] = []

        func atom(_ depth: Int) throws -> SearchQuery.Node {
            if depth > 64 { throw SearchError(message: "Search is nested too deeply.") }
            guard i < tokens.count else { throw SearchError(message: "Expected a search term.") }
            let token = tokens[i]
            i += 1
            switch token {
            case .minus:
                return .not(try atom(depth + 1))
            case .open:
                let node = try group(depth + 1)
                guard i < tokens.count, tokens[i] == .close else { throw SearchError(message: "Expected closing parenthesis.") }
                i += 1
                return node
            case .term(let field, let value):
                if field == .text { words.append(value) }
                if field == .is, ["new", "due", "review", "learning", "leech"].contains(value) { needsHistory = true }
                return .term(field: field, value: value)
            default:
                throw SearchError(message: "Expected a search term.")
            }
        }
        func and(_ depth: Int) throws -> SearchQuery.Node {
            var children = [try atom(depth)]
            while i < tokens.count, tokens[i] != .or, tokens[i] != .close { children.append(try atom(depth)) }
            return children.count == 1 ? children[0] : .and(children)
        }
        func group(_ depth: Int) throws -> SearchQuery.Node {
            var children = [try and(depth)]
            while i < tokens.count, tokens[i] == .or {
                i += 1
                children.append(try and(depth))
            }
            return children.count == 1 ? children[0] : .or(children)
        }
        let root = tokens.isEmpty ? nil : try group(0)
        if i != tokens.count { throw SearchError(message: "Unexpected closing parenthesis.") }
        let structured = query.contains("\"") || tokens.contains { if case .term(.text, _) = $0 { return false }; return true }
        return SearchQuery(root: root, structured: structured, needsHistory: needsHistory, words: words)
    }

    /// Non-throwing variant returning the error message.
    public static func parseResult(_ query: String) -> Result<SearchQuery, SearchError> {
        do { return .success(try parse(query)) } catch let e as SearchError { return .failure(e) } catch {
            return .failure(SearchError(message: error.localizedDescription))
        }
    }

    static func evaluate(_ node: SearchQuery.Node, _ t: SearchTarget) -> Bool {
        switch node {
        case .not(let child): return !evaluate(child, t)
        case .and(let children): return children.allSatisfy { evaluate($0, t) }
        case .or(let children): return children.contains { evaluate($0, t) }
        case .term(let field, let value):
            switch field {
            case .is:
                return SearchState(rawValue: value).map { t.states.contains($0) } ?? false
            case .flag:
                return CardFlag(searchValue: value).map { $0 == t.flag } ?? false
            case .tag:
                let prefix = String(value.dropLast())
                if value.hasSuffix("*"), !prefix.contains("*"), !prefix.hasSuffix("\\") {
                    return t.tags.contains { normalize($0).hasPrefix(prefix) }
                }
                let descendants = value + "::"
                return t.tags.contains {
                    let n = normalize($0)
                    return n == value || n.hasPrefix(descendants)
                }
            case .deck:
                let deck = normalize(t.deck)
                return deck == value || deck.hasPrefix(value + "::")
            case .text:
                return (t.text + t.tags).contains { normalize($0).contains(value) }
            }
        }
    }

    // MARK: Card targets

    /// Builds the search target of a card (web semantics for every state).
    public static func target(for card: Card, deckPath: String, memory: FSRSCard?, now: Date,
                              scheduler: FSRSScheduler = FSRSScheduler()) -> SearchTarget {
        let today = scheduler.calendar.studyDay(now)
        var states = Set<SearchState>()
        let state = memory?.state ?? .new
        if memory == nil || state == .new { states.insert(.new) }
        if state == .review || state == .relearning { states.insert(.review) }
        if state == .learning || state == .relearning { states.insert(.learning) }
        if card.suspended { states.insert(.suspended) }
        if card.flag != .none { states.insert(.flagged) }
        if card.isBuried(onStudyDay: today) { states.insert(.buried) }
        if (memory?.lapses ?? card.lapses) >= FSRSScheduler.leechThreshold { states.insert(.leech) }
        if card.isStudyEligible(onStudyDay: today), let memory, scheduler.isDue(memory, at: now, today: today) { states.insert(.due) }
        var text = [card.front, card.back]
        if let source = card.source { text.append(source) }
        return SearchTarget(text: text, deck: deckPath, tags: card.tags, states: states, flag: card.flag)
    }
}

// MARK: - Bulk actions (src/search/bulkCards.ts)

public enum BulkAction: Sendable, Hashable {
    case status(suspended: Bool?, flag: CardFlag?)
    case move(deckId: String)
    case tag(String)
    case untag(String)
    case delete
}

public enum BulkError: Error, Sendable, Hashable, LocalizedError {
    case missingDestination
    case invalidTag

    public var errorDescription: String? {
        switch self {
        case .missingDestination: "The destination deck no longer exists."
        case .invalidTag: "Enter one tag without spaces."
        }
    }
}

public enum BulkCards {
    /// The deck path written onto cards moved into `deck` (`deckPath`).
    public static func deckPath(subject: Subject?, deck: Deck, cardsInDeck: [Card]) -> String {
        if let existing = cardsInDeck.compactMap(\.deckPath).first(where: { !$0.isEmpty }) { return existing }
        return [subject?.collectionLabel, subject?.name, deck.name].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "::")
    }

    /// Applies a bulk action to the selected cards, returning the changed cards (deleted cards get
    /// `deletedAt`). Tagging applies to every sibling of a selected note (same `guid`), like the web.
    public static func apply(_ action: BulkAction, to ids: Set<String>, cards: [Card], decks: [Deck], subjects: [Subject], now: Date) throws -> [Card] {
        let byId = Dictionary(cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let noteIds = Set(ids.compactMap { byId[$0]?.guid })
        var destination: (deck: Deck, path: String)?
        if case .move(let deckId) = action {
            guard let deck = decks.first(where: { $0.id == deckId && $0.deletedAt == nil }) else { throw BulkError.missingDestination }
            let subject = subjects.first { $0.id == deck.subjectId }
            destination = (deck, deckPath(subject: subject, deck: deck, cardsInDeck: cards.filter { $0.deckId == deckId && $0.deletedAt == nil }))
        }
        switch action {
        case .tag(let t), .untag(let t):
            if t.isEmpty || t.contains(where: { $0.isWhitespace }) { throw BulkError.invalidTag }
        default: break
        }
        var nextSort = (cards.filter { $0.deckId == destination?.deck.id }.map(\.sortOrder).max() ?? -1) + 1
        var changed: [Card] = []
        for card in cards where card.deletedAt == nil {
            let tagging: Bool
            switch action { case .tag, .untag: tagging = true; default: tagging = false }
            guard ids.contains(card.id) || (tagging && card.guid != nil && noteIds.contains(card.guid!)) else { continue }
            var next = card
            switch action {
            case .status(let suspended, let flag):
                if let suspended { next.suspended = suspended }
                if let flag { next.flag = flag }
            case .tag(let tag):
                let key = SearchParser.normalize(tag)
                if !next.tags.contains(where: { SearchParser.normalize($0) == key }) { next.tags.append(tag) }
            case .untag(let tag):
                let key = SearchParser.normalize(tag)
                next.tags.removeAll { SearchParser.normalize($0) == key }
            case .move:
                guard let destination, card.deckId != destination.deck.id else { continue }
                next.deckId = destination.deck.id
                next.deckPath = destination.path
                next.sortOrder = nextSort
                nextSort += 1
            case .delete:
                next.deletedAt = now
            }
            if next != card {
                next.updatedAt = now
                changed.append(next)
            }
        }
        return changed
    }
}
