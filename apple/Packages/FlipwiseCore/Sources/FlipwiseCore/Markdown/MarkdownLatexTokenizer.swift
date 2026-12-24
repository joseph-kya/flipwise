import Foundation

/// An Anki cloze deletion (`{{c1::answer}}` or `{{c1::answer::hint}}`).
public struct ClozeDeletion: Sendable, Hashable, Codable {
    public var index: Int
    public var answer: String
    public var hint: String?

    public init(index: Int, answer: String, hint: String? = nil) {
        self.index = index
        self.answer = answer
        self.hint = hint
    }
}

/// Inline tokens inside paragraphs, headings, and list items.
public indirect enum MarkdownInline: Sendable, Hashable, Codable {
    case text(String)
    case bold([MarkdownInline])
    case italic([MarkdownInline])
    case boldItalic([MarkdownInline])
    case inlineCode(String)
    case inlineMath(String)
    case link(label: [MarkdownInline], url: String)
    case cloze(ClozeDeletion)
    case lineBreak
}

/// Block-level tokens produced by `MarkdownLatexTokenizer`.
public indirect enum MarkdownBlock: Sendable, Hashable, Codable {
    case heading(level: Int, inlines: [MarkdownInline])
    case paragraph([MarkdownInline])
    case codeBlock(language: String?, code: String)
    case blockMath(String)
    case bulletList([[MarkdownInline]])
    case orderedList(start: Int, items: [[MarkdownInline]])
    case blockquote([MarkdownBlock])
    case thematicBreak
}

/// Pure-Swift tokenizer for Markdown, inline/block LaTeX (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`),
/// fenced code blocks, and Anki cloze deletions (`{{c1::answer::hint}}`).
public struct MarkdownLatexTokenizer: Sendable, Hashable {
    public init() {}

    /// Convenience static entry point for block tokenization.
    public static func tokenize(_ input: String) -> [MarkdownBlock] {
        MarkdownLatexTokenizer().tokenize(input)
    }

    /// Convenience static entry point for inline tokenization.
    public static func tokenizeInline(_ input: String) -> [MarkdownInline] {
        MarkdownLatexTokenizer().tokenizeInline(input)
    }

    /// Extracts all Anki cloze deletions appearing in `input` (ignoring code blocks and inline code).
    public func extractClozes(_ input: String) -> [ClozeDeletion] {
        var out: [ClozeDeletion] = []
        func walkInline(_ nodes: [MarkdownInline]) {
            for node in nodes {
                switch node {
                case .cloze(let c): out.append(c)
                case .bold(let children), .italic(let children), .boldItalic(let children), .link(let children, _):
                    walkInline(children)
                default: break
                }
            }
        }
        func walkBlocks(_ blocks: [MarkdownBlock]) {
            for block in blocks {
                switch block {
                case .heading(_, let inlines), .paragraph(let inlines):
                    walkInline(inlines)
                case .bulletList(let items), .orderedList(_, let items):
                    for item in items { walkInline(item) }
                case .blockquote(let inner):
                    walkBlocks(inner)
                case .codeBlock, .blockMath, .thematicBreak:
                    break
                }
            }
        }
        walkBlocks(tokenize(input))
        return out
    }

    // MARK: Block tokenization

    public func tokenize(_ input: String) -> [MarkdownBlock] {
        let normalized = input
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        let lines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var blocks: [MarkdownBlock] = []
        var i = 0

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty {
                i += 1
                continue
            }

            // 1. Fenced code block (``` or ~~~)
            if let fence = parseCodeFenceOpen(line) {
                i += 1
                var codeLines: [String] = []
                while i < lines.count {
                    if isCodeFenceClose(lines[i], char: fence.char, minLength: fence.length) {
                        i += 1
                        break
                    }
                    codeLines.append(lines[i])
                    i += 1
                }
                blocks.append(.codeBlock(language: fence.language, code: codeLines.joined(separator: "\n")))
                continue
            }

            // 2. Block math: $$ ... $$ or \[ ... \]
            if let mathResult = parseBlockMath(lines: lines, start: i) {
                blocks.append(.blockMath(mathResult.latex))
                i = mathResult.nextIndex
                continue
            }

            // 3. ATX Heading (# ... ######)
            if let heading = parseHeading(line) {
                blocks.append(.heading(level: heading.level, inlines: tokenizeInline(heading.text)))
                i += 1
                continue
            }

            // 4. Thematic break (---, ***, ___)
            if isThematicBreak(trimmed) {
                blocks.append(.thematicBreak)
                i += 1
                continue
            }

            // 5. Blockquote (> ...)
            if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while i < lines.count {
                    let qt = lines[i].trimmingCharacters(in: .whitespaces)
                    guard qt.hasPrefix(">") else { break }
                    var body = String(qt.dropFirst())
                    if body.hasPrefix(" ") { body.removeFirst() }
                    quoteLines.append(body)
                    i += 1
                }
                blocks.append(.blockquote(tokenize(quoteLines.joined(separator: "\n"))))
                continue
            }

            // 6. Unordered list (- / * / +)
            if parseBulletItem(line) != nil {
                var items: [[MarkdownInline]] = []
                while i < lines.count, let itemText = parseBulletItem(lines[i]) {
                    items.append(tokenizeInline(itemText))
                    i += 1
                }
                blocks.append(.bulletList(items))
                continue
            }

            // 7. Ordered list (1. / 1) )
            if let first = parseOrderedItem(line) {
                var items: [[MarkdownInline]] = [tokenizeInline(first.text)]
                i += 1
                while i < lines.count, let next = parseOrderedItem(lines[i]) {
                    items.append(tokenizeInline(next.text))
                    i += 1
                }
                blocks.append(.orderedList(start: first.number, items: items))
                continue
            }

            // 8. Paragraph: collect until blank line or next block opener
            var paraLines: [String] = [line]
            i += 1
            while i < lines.count {
                let nextLine = lines[i]
                let nextTrimmed = nextLine.trimmingCharacters(in: .whitespaces)
                if nextTrimmed.isEmpty
                    || parseCodeFenceOpen(nextLine) != nil
                    || startsBlockMath(nextTrimmed)
                    || parseHeading(nextLine) != nil
                    || isThematicBreak(nextTrimmed)
                    || nextTrimmed.hasPrefix(">")
                    || parseBulletItem(nextLine) != nil
                    || parseOrderedItem(nextLine) != nil
                {
                    break
                }
                paraLines.append(nextLine)
                i += 1
            }
            blocks.append(.paragraph(tokenizeInline(paraLines.joined(separator: "\n"))))
        }

        return blocks
    }

    // MARK: Inline tokenization

    public func tokenizeInline(_ input: String) -> [MarkdownInline] {
        let chars = Array(input)
        var tokens: [MarkdownInline] = []
        var buffer = ""
        var i = 0

        func flushText() {
            guard !buffer.isEmpty else { return }
            if case .text(let prev)? = tokens.last {
                tokens[tokens.count - 1] = .text(prev + buffer)
            } else {
                tokens.append(.text(buffer))
            }
            buffer = ""
        }

        while i < chars.count {
            let c = chars[i]

            // Line break inside paragraph
            if c == "\n" {
                flushText()
                tokens.append(.lineBreak)
                i += 1
                continue
            }

            // Backslash: \( ... \) inline math, \[ ... \] math, or escaped character
            if c == "\\", i + 1 < chars.count {
                let next = chars[i + 1]
                if next == "(" {
                    if let (latex, endIdx) = scanDelimitedMath(chars, from: i + 2, closeFirst: "\\", closeSecond: ")") {
                        flushText()
                        tokens.append(.inlineMath(latex))
                        i = endIdx
                        continue
                    }
                } else if next == "[" {
                    if let (latex, endIdx) = scanDelimitedMath(chars, from: i + 2, closeFirst: "\\", closeSecond: "]") {
                        flushText()
                        tokens.append(.inlineMath(latex))
                        i = endIdx
                        continue
                    }
                } else if Self.escapablePunctuation.contains(next) {
                    buffer.append(next)
                    i += 2
                    continue
                }
            }

            // Inline code (`...` or ``...``)
            if c == "`" {
                if let (code, endIdx) = scanInlineCode(chars, from: i) {
                    flushText()
                    tokens.append(.inlineCode(code))
                    i = endIdx
                    continue
                }
            }

            // Anki cloze deletion: {{c1::answer}} or {{c1::answer::hint}}
            if c == "{", i + 1 < chars.count, chars[i + 1] == "{" {
                if let (cloze, endIdx) = scanCloze(chars, from: i) {
                    flushText()
                    tokens.append(.cloze(cloze))
                    i = endIdx
                    continue
                }
            }

            // Dollar math: $$...$$ or $...$
            if c == "$" {
                if i + 1 < chars.count && chars[i + 1] == "$" {
                    if let (latex, endIdx) = scanDollarDisplayInline(chars, from: i + 2) {
                        flushText()
                        tokens.append(.inlineMath(latex))
                        i = endIdx
                        continue
                    }
                } else {
                    if let (latex, endIdx) = scanInlineDollarMath(chars, from: i) {
                        flushText()
                        tokens.append(.inlineMath(latex))
                        i = endIdx
                        continue
                    }
                }
            }

            // Link: [label](url)
            if c == "[" {
                if let (label, url, endIdx) = scanLink(chars, from: i) {
                    flushText()
                    tokens.append(.link(label: tokenizeInline(label), url: url))
                    i = endIdx
                    continue
                }
            }

            // Emphasis: *** / ** / * and ___ / __ / _
            if c == "*" || c == "_" {
                if let (token, endIdx) = scanEmphasis(chars, from: i) {
                    flushText()
                    tokens.append(token)
                    i = endIdx
                    continue
                }
            }

            buffer.append(c)
            i += 1
        }

        flushText()
        return tokens
    }

    // MARK: Block helpers

    private func parseCodeFenceOpen(_ line: String) -> (char: Character, length: Int, language: String?)? {
        let leadingSpaces = line.prefix(while: { $0 == " " }).count
        guard leadingSpaces <= 3 else { return nil }
        let rest = line.dropFirst(leadingSpaces)
        guard let first = rest.first, first == "`" || first == "~" else { return nil }
        let fenceLen = rest.prefix(while: { $0 == first }).count
        guard fenceLen >= 3 else { return nil }
        let info = rest.dropFirst(fenceLen).trimmingCharacters(in: .whitespaces)
        // Backtick info strings cannot contain backticks per CommonMark.
        if first == "`" && info.contains("`") { return nil }
        let lang = info.isEmpty ? nil : String(info.split(whereSeparator: { $0.isWhitespace }).first ?? Substring(info))
        return (first, fenceLen, lang)
    }

    private func isCodeFenceClose(_ line: String, char: Character, minLength: Int) -> Bool {
        let leadingSpaces = line.prefix(while: { $0 == " " }).count
        guard leadingSpaces <= 3 else { return false }
        let rest = line.dropFirst(leadingSpaces)
        let count = rest.prefix(while: { $0 == char }).count
        guard count >= minLength else { return false }
        return rest.dropFirst(count).trimmingCharacters(in: .whitespaces).isEmpty
    }

    private func startsBlockMath(_ trimmed: String) -> Bool {
        trimmed.hasPrefix("$$") || trimmed.hasPrefix("\\[")
    }

    private func parseBlockMath(lines: [String], start: Int) -> (latex: String, nextIndex: Int)? {
        let trimmed = lines[start].trimmingCharacters(in: .whitespaces)

        if trimmed.hasPrefix("$$") {
            let afterOpen = String(trimmed.dropFirst(2))
            // Single-line $$...$$
            if let closeRange = afterOpen.range(of: "$$") {
                let trailing = afterOpen[closeRange.upperBound...].trimmingCharacters(in: .whitespaces)
                if trailing.isEmpty {
                    let body = afterOpen[..<closeRange.lowerBound].trimmingCharacters(in: .whitespaces)
                    return (body, start + 1)
                }
                return nil
            }
            // Multi-line $$ ... $$
            var bodyLines: [String] = []
            if !afterOpen.isEmpty { bodyLines.append(afterOpen) }
            var i = start + 1
            while i < lines.count {
                let t = lines[i].trimmingCharacters(in: .whitespaces)
                if let closeRange = t.range(of: "$$") {
                    let before = String(t[..<closeRange.lowerBound]).trimmingCharacters(in: .whitespaces)
                    if !before.isEmpty { bodyLines.append(before) }
                    return (bodyLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines), i + 1)
                }
                bodyLines.append(lines[i])
                i += 1
            }
            return nil
        }

        if trimmed.hasPrefix("\\[") {
            let afterOpen = String(trimmed.dropFirst(2))
            if let closeRange = afterOpen.range(of: "\\]") {
                let trailing = afterOpen[closeRange.upperBound...].trimmingCharacters(in: .whitespaces)
                if trailing.isEmpty {
                    let body = afterOpen[..<closeRange.lowerBound].trimmingCharacters(in: .whitespaces)
                    return (body, start + 1)
                }
                return nil
            }
            var bodyLines: [String] = []
            if !afterOpen.isEmpty { bodyLines.append(afterOpen) }
            var i = start + 1
            while i < lines.count {
                let t = lines[i].trimmingCharacters(in: .whitespaces)
                if let closeRange = t.range(of: "\\]") {
                    let before = String(t[..<closeRange.lowerBound]).trimmingCharacters(in: .whitespaces)
                    if !before.isEmpty { bodyLines.append(before) }
                    return (bodyLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines), i + 1)
                }
                bodyLines.append(lines[i])
                i += 1
            }
            return nil
        }

        return nil
    }

    private func parseHeading(_ line: String) -> (level: Int, text: String)? {
        let leadingSpaces = line.prefix(while: { $0 == " " }).count
        guard leadingSpaces <= 3 else { return nil }
        let rest = line.dropFirst(leadingSpaces)
        let hashes = rest.prefix(while: { $0 == "#" }).count
        guard (1...6).contains(hashes) else { return nil }
        let after = rest.dropFirst(hashes)
        guard after.isEmpty || after.first == " " || after.first == "\t" else { return nil }
        var text = after.trimmingCharacters(in: .whitespaces)
        // Strip optional closing ATX hashes preceded by space
        while text.hasSuffix("#") {
            let stripped = text.dropLast(text.reversed().prefix(while: { $0 == "#" }).count)
            if stripped.isEmpty || stripped.last == " " || stripped.last == "\t" {
                text = stripped.trimmingCharacters(in: .whitespaces)
            } else {
                break
            }
        }
        return (hashes, text)
    }

    private func isThematicBreak(_ trimmed: String) -> Bool {
        guard trimmed.count >= 3 else { return false }
        let stripped = trimmed.filter { !$0.isWhitespace }
        guard stripped.count >= 3, let ch = stripped.first, ch == "-" || ch == "*" || ch == "_" else { return false }
        return stripped.allSatisfy { $0 == ch }
    }

    private func parseBulletItem(_ line: String) -> String? {
        let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
        guard let marker = trimmed.first, marker == "-" || marker == "*" || marker == "+" else { return nil }
        let after = trimmed.dropFirst()
        guard let sep = after.first, sep == " " || sep == "\t" else { return nil }
        return String(after.dropFirst()).trimmingCharacters(in: .whitespaces)
    }

    private func parseOrderedItem(_ line: String) -> (number: Int, text: String)? {
        let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
        let digits = trimmed.prefix(while: { $0.isNumber })
        guard !digits.isEmpty, digits.count <= 9, let num = Int(digits) else { return nil }
        let afterDigits = trimmed.dropFirst(digits.count)
        guard let delim = afterDigits.first, delim == "." || delim == ")" else { return nil }
        let afterDelim = afterDigits.dropFirst()
        guard let sep = afterDelim.first, sep == " " || sep == "\t" else { return nil }
        return (num, String(afterDelim.dropFirst()).trimmingCharacters(in: .whitespaces))
    }

    // MARK: Inline scanning helpers

    private static let escapablePunctuation: Set<Character> = [
        "\\", "`", "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", "-", ".", "!", "$", "~",
    ]

    private func scanInlineCode(_ chars: [Character], from start: Int) -> (String, Int)? {
        var tickCount = 0
        while start + tickCount < chars.count && chars[start + tickCount] == "`" { tickCount += 1 }
        var i = start + tickCount
        while i < chars.count {
            if chars[i] == "`" {
                var closeCount = 0
                while i + closeCount < chars.count && chars[i + closeCount] == "`" { closeCount += 1 }
                if closeCount == tickCount {
                    var content = String(chars[(start + tickCount)..<i])
                    if content.count >= 2, content.hasPrefix(" "), content.hasSuffix(" "), !content.allSatisfy({ $0 == " " }) {
                        content = String(content.dropFirst().dropLast())
                    }
                    return (content, i + closeCount)
                }
                i += closeCount
                continue
            }
            i += 1
        }
        return nil
    }

    private func scanDelimitedMath(_ chars: [Character], from start: Int, closeFirst: Character, closeSecond: Character) -> (String, Int)? {
        var i = start
        while i + 1 < chars.count {
            if chars[i] == closeFirst && chars[i + 1] == closeSecond {
                let latex = String(chars[start..<i]).trimmingCharacters(in: .whitespaces)
                return (latex, i + 2)
            }
            i += 1
        }
        return nil
    }

    private func scanDollarDisplayInline(_ chars: [Character], from start: Int) -> (String, Int)? {
        var i = start
        while i + 1 < chars.count {
            if chars[i] == "\\", i + 1 < chars.count {
                i += 2
                continue
            }
            if chars[i] == "$" && chars[i + 1] == "$" {
                let latex = String(chars[start..<i]).trimmingCharacters(in: .whitespaces)
                if !latex.isEmpty { return (latex, i + 2) }
                return nil
            }
            i += 1
        }
        return nil
    }

    private func scanInlineDollarMath(_ chars: [Character], from start: Int) -> (String, Int)? {
        let nextIdx = start + 1
        guard nextIdx < chars.count, !chars[nextIdx].isWhitespace, chars[nextIdx] != "$" else { return nil }
        var i = nextIdx
        while i < chars.count {
            let ch = chars[i]
            if ch == "\n" { return nil }
            if ch == "\\", i + 1 < chars.count {
                i += 2
                continue
            }
            if ch == "$" {
                // Closing $ must not be preceded by whitespace and not followed by an ASCII digit ($5-$10 guard).
                guard !chars[i - 1].isWhitespace else { return nil }
                if i + 1 < chars.count && chars[i + 1].isNumber { return nil }
                let latex = String(chars[nextIdx..<i])
                return (latex, i + 1)
            }
            i += 1
        }
        return nil
    }

    private func scanCloze(_ chars: [Character], from start: Int) -> (ClozeDeletion, Int)? {
        // Expect {{c<digits>::...}}
        var i = start + 2
        guard i < chars.count, chars[i] == "c" || chars[i] == "C" else { return nil }
        i += 1
        let numStart = i
        while i < chars.count && chars[i].isNumber { i += 1 }
        guard i > numStart, let index = Int(String(chars[numStart..<i])), index >= 1 else { return nil }
        guard i + 1 < chars.count, chars[i] == ":", chars[i + 1] == ":" else { return nil }
        i += 2

        let bodyStart = i
        var braceDepth = 0
        var hintSplit: Int?
        while i + 1 < chars.count {
            let ch = chars[i]
            if ch == "{" {
                braceDepth += 1
                i += 1
                continue
            }
            if ch == "}" {
                if braceDepth > 0 {
                    braceDepth -= 1
                    i += 1
                    continue
                }
                if chars[i + 1] == "}" {
                    let answer: String
                    let hint: String?
                    if let split = hintSplit {
                        answer = String(chars[bodyStart..<split])
                        let rawHint = String(chars[(split + 2)..<i])
                        hint = rawHint.isEmpty ? nil : rawHint
                    } else {
                        answer = String(chars[bodyStart..<i])
                        hint = nil
                    }
                    return (ClozeDeletion(index: index, answer: answer, hint: hint), i + 2)
                }
            }
            if braceDepth == 0, hintSplit == nil, ch == ":", chars[i + 1] == ":" {
                hintSplit = i
                i += 2
                continue
            }
            i += 1
        }
        return nil
    }

    private func scanLink(_ chars: [Character], from start: Int) -> (label: String, url: String, end: Int)? {
        var i = start + 1
        var bracketDepth = 1
        while i < chars.count && bracketDepth > 0 {
            if chars[i] == "\\", i + 1 < chars.count { i += 2; continue }
            if chars[i] == "[" { bracketDepth += 1 }
            else if chars[i] == "]" { bracketDepth -= 1 }
            i += 1
        }
        guard bracketDepth == 0 else { return nil }
        let labelEnd = i - 1
        guard i < chars.count && chars[i] == "(" else { return nil }
        let urlStart = i + 1
        i = urlStart
        var parenDepth = 1
        while i < chars.count && parenDepth > 0 {
            if chars[i] == "\\", i + 1 < chars.count { i += 2; continue }
            if chars[i] == "(" { parenDepth += 1 }
            else if chars[i] == ")" { parenDepth -= 1 }
            else if chars[i] == "\n" { return nil }
            i += 1
        }
        guard parenDepth == 0 else { return nil }
        let label = String(chars[(start + 1)..<labelEnd])
        let url = String(chars[urlStart..<(i - 1)]).trimmingCharacters(in: .whitespaces)
        return (label, url, i)
    }

    private func scanEmphasis(_ chars: [Character], from start: Int) -> (MarkdownInline, Int)? {
        let marker = chars[start]
        var count = 0
        while start + count < chars.count && chars[start + count] == marker && count < 3 { count += 1 }

        // Avoid intraword underscore emphasis (e.g. snake_case_identifier).
        if marker == "_", start > 0 {
            let prev = chars[start - 1]
            if prev.isLetter || prev.isNumber { return nil }
        }

        // Try longest delimiter first (3 -> 2 -> 1).
        for run in stride(from: count, through: 1, by: -1) {
            let openEnd = start + run
            guard openEnd < chars.count, !chars[openEnd].isWhitespace else { continue }
            var i = openEnd
            while i < chars.count {
                if chars[i] == "\n" { break }
                if chars[i] == "\\", i + 1 < chars.count { i += 2; continue }
                if chars[i] == "`", let (_, endCode) = scanInlineCode(chars, from: i) { i = endCode; continue }
                if chars[i] == marker {
                    var closeRun = 0
                    while i + closeRun < chars.count && chars[i + closeRun] == marker { closeRun += 1 }
                    if closeRun >= run, i > openEnd, !chars[i - 1].isWhitespace {
                        let afterClose = i + run
                        if marker == "_", afterClose < chars.count, (chars[afterClose].isLetter || chars[afterClose].isNumber) {
                            i += closeRun
                            continue
                        }
                        let inner = String(chars[openEnd..<i])
                        let children = tokenizeInline(inner)
                        switch run {
                        case 3: return (.boldItalic(children), afterClose)
                        case 2: return (.bold(children), afterClose)
                        default: return (.italic(children), afterClose)
                        }
                    }
                    i += closeRun
                    continue
                }
                i += 1
            }
        }
        return nil
    }
}
