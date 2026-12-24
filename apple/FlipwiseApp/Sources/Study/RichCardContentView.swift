import SwiftUI

/// Renders card and note text: Markdown (headings, lists, quotes, emphasis, links, inline code),
/// fenced code blocks, inline `$…$` and display `$$…$$` LaTeX, and cloze deletions
/// (`{{c1::answer}}` / `{{c1::answer::hint}}`).
///
/// Reading surfaces stay solid and high-contrast; this view never adds materials.
struct RichCardContentView: View {
    enum ClozeMode: Sendable {
        /// Hide cloze answers behind `[…]` (or the hint).
        case question
        /// Reveal cloze answers, highlighted.
        case answer
        /// Not a cloze card: render `{{c1::x}}` as plain `x`.
        case none
    }

    let text: String
    var cloze: ClozeMode = .none
    var baseFont: Font = .fwCardText
    var alignment: HorizontalAlignment = .leading
    var color: Color = FW.label

    var body: some View {
        let blocks = RichTextParser.blocks(from: text)
        VStack(alignment: alignment, spacing: 12) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                blockView(block)
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func blockView(_ block: RichTextParser.Block) -> some View {
        switch block {
        case .heading(let level, let content):
            Text(inline(content))
                .font(level == 1 ? .title.weight(.bold) : level == 2 ? .title2.weight(.semibold) : .title3.weight(.semibold))
                .foregroundStyle(color)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: frameAlignment)

        case .paragraph(let content):
            Text(inline(content))
                .font(baseFont)
                .foregroundStyle(color)
                .lineSpacing(4)
                .multilineTextAlignment(textAlignment)
                .frame(maxWidth: .infinity, alignment: frameAlignment)

        case .bullet(let items, let ordered):
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(ordered ? "\(index + 1)." : "•")
                            .font(baseFont.monospacedDigit())
                            .foregroundStyle(FW.labelSecondary)
                        Text(inline(item))
                            .font(baseFont)
                            .foregroundStyle(color)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

        case .quote(let content):
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 2).fill(FW.accent.opacity(0.5)).frame(width: 3)
                Text(inline(content))
                    .font(baseFont.italic())
                    .foregroundStyle(FW.labelSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)

        case .code(let language, let source):
            VStack(alignment: .leading, spacing: 6) {
                if let language, !language.isEmpty {
                    Text(language.uppercased())
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(FW.labelTertiary)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(source)
                        .font(.system(.callout, design: .monospaced))
                        .foregroundStyle(FW.label)
                        .fixedSize(horizontal: true, vertical: false)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(FW.surfaceSubtle, in: RoundedRectangle(cornerRadius: FWRadius.xs, style: .continuous))

        case .math(let latex):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(LatexRenderer.render(latex))
                    .font(.system(.title3, design: .serif).italic())
                    .foregroundStyle(FW.label)
                    .fixedSize(horizontal: true, vertical: false)
                    .padding(.vertical, 6)
            }
            .frame(maxWidth: .infinity, alignment: .center)
            .accessibilityLabel(Text(latex))

        case .rule:
            Rectangle().fill(FW.separator).frame(height: 1)
        }
    }

    private var frameAlignment: Alignment {
        switch alignment {
        case .center: .center
        case .trailing: .trailing
        default: .leading
        }
    }

    private var textAlignment: TextAlignment {
        switch alignment {
        case .center: .center
        case .trailing: .trailing
        default: .leading
        }
    }

    // MARK: Inline

    /// Builds an AttributedString: cloze + inline math first, then Markdown emphasis per run.
    private func inline(_ source: String) -> AttributedString {
        var output = AttributedString()
        for segment in RichTextParser.inlineSegments(source) {
            switch segment {
            case .text(let raw):
                output += markdown(raw)
            case .math(let latex):
                var run = AttributedString(LatexRenderer.render(latex))
                run.inlinePresentationIntent = .emphasized
                output += run
            case .cloze(let answer, let hint):
                switch cloze {
                case .question:
                    var run = AttributedString(hint.map { "[\($0)]" } ?? "[ … ]")
                    run.swiftUI.foregroundColor = FW.accent
                    run.inlinePresentationIntent = .stronglyEmphasized
                    output += run
                case .answer:
                    var run = markdown(answer)
                    run.swiftUI.foregroundColor = FW.accent
                    run.swiftUI.backgroundColor = FW.accentTint
                    run.inlinePresentationIntent = .stronglyEmphasized
                    output += run
                case .none:
                    output += markdown(answer)
                }
            }
        }
        return output
    }

    private func markdown(_ raw: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(
            allowsExtendedAttributes: false,
            interpretedSyntax: .inlineOnlyPreservingWhitespace,
            failurePolicy: .returnPartiallyParsedIfPossible
        )
        return (try? AttributedString(markdown: raw, options: options)) ?? AttributedString(raw)
    }
}

// MARK: - Parser

/// A small, pure Markdown + LaTeX + cloze block parser for display.
enum RichTextParser {
    enum Block: Equatable, Sendable {
        case heading(Int, String)
        case paragraph(String)
        case bullet([String], ordered: Bool)
        case quote(String)
        case code(String?, String)
        case math(String)
        case rule
    }

    enum Inline: Equatable, Sendable {
        case text(String)
        case math(String)
        case cloze(answer: String, hint: String?)
    }

    static func blocks(from text: String) -> [Block] {
        var blocks: [Block] = []
        var paragraph: [String] = []
        var list: [String] = []
        var listOrdered = false
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0

        func flushParagraph() {
            if !paragraph.isEmpty {
                blocks.append(.paragraph(paragraph.joined(separator: "\n")))
                paragraph.removeAll()
            }
        }
        func flushList() {
            if !list.isEmpty {
                blocks.append(.bullet(list, ordered: listOrdered))
                list.removeAll()
            }
        }

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            // Fenced code
            if trimmed.hasPrefix("```") {
                flushParagraph(); flushList()
                let language = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var body: [String] = []
                i += 1
                while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                    body.append(lines[i]); i += 1
                }
                blocks.append(.code(language.isEmpty ? nil : language, body.joined(separator: "\n")))
                i += 1
                continue
            }

            // Display math: $$ … $$ (single or multi-line)
            if trimmed.hasPrefix("$$") {
                flushParagraph(); flushList()
                var content = String(trimmed.dropFirst(2))
                if content.hasSuffix("$$"), content.count >= 2 {
                    blocks.append(.math(String(content.dropLast(2)).trimmingCharacters(in: .whitespaces)))
                    i += 1
                    continue
                }
                i += 1
                while i < lines.count {
                    let next = lines[i].trimmingCharacters(in: .whitespaces)
                    if next.hasSuffix("$$") {
                        content += "\n" + next.dropLast(2)
                        i += 1
                        break
                    }
                    content += "\n" + next
                    i += 1
                }
                blocks.append(.math(content.trimmingCharacters(in: .whitespacesAndNewlines)))
                continue
            }

            if trimmed.isEmpty {
                flushParagraph(); flushList()
                i += 1
                continue
            }

            if trimmed == "---" || trimmed == "***" {
                flushParagraph(); flushList()
                blocks.append(.rule)
                i += 1
                continue
            }

            if let level = headingLevel(trimmed) {
                flushParagraph(); flushList()
                blocks.append(.heading(level, String(trimmed.dropFirst(level + 1))))
                i += 1
                continue
            }

            if trimmed.hasPrefix("> ") || trimmed == ">" {
                flushParagraph(); flushList()
                var quote: [String] = []
                while i < lines.count {
                    let q = lines[i].trimmingCharacters(in: .whitespaces)
                    guard q.hasPrefix(">") else { break }
                    quote.append(String(q.dropFirst()).trimmingCharacters(in: .whitespaces))
                    i += 1
                }
                blocks.append(.quote(quote.joined(separator: "\n")))
                continue
            }

            if let item = bulletItem(trimmed) {
                flushParagraph()
                if !list.isEmpty && listOrdered != item.ordered { flushList() }
                listOrdered = item.ordered
                list.append(item.text)
                i += 1
                continue
            }

            flushList()
            paragraph.append(line)
            i += 1
        }
        flushParagraph(); flushList()
        return blocks
    }

    private static func headingLevel(_ line: String) -> Int? {
        var level = 0
        for ch in line {
            if ch == "#" { level += 1 } else { break }
        }
        guard (1...6).contains(level), line.count > level,
              line[line.index(line.startIndex, offsetBy: level)] == " " else { return nil }
        return level
    }

    private static func bulletItem(_ line: String) -> (text: String, ordered: Bool)? {
        if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("+ ") {
            return (String(line.dropFirst(2)), false)
        }
        let digits = line.prefix { $0.isNumber }
        if !digits.isEmpty, digits.count <= 3 {
            let rest = line.dropFirst(digits.count)
            if rest.hasPrefix(". ") || rest.hasPrefix(") ") {
                return (String(rest.dropFirst(2)), true)
            }
        }
        return nil
    }

    /// Splits a line into text, `$math$` and `{{cN::answer::hint}}` runs. `\$` stays literal.
    static func inlineSegments(_ source: String) -> [Inline] {
        var segments: [Inline] = []
        var buffer = ""
        var index = source.startIndex

        func flush() {
            if !buffer.isEmpty { segments.append(.text(buffer)); buffer = "" }
        }

        while index < source.endIndex {
            let rest = source[index...]

            if rest.hasPrefix("\\$") {
                buffer += "$"
                index = source.index(index, offsetBy: 2)
                continue
            }

            if rest.hasPrefix("{{c"), let close = rest.range(of: "}}") {
                let inner = rest[rest.index(rest.startIndex, offsetBy: 2)..<close.lowerBound]
                let parts = inner.components(separatedBy: "::")
                if parts.count >= 2, parts[0].dropFirst().allSatisfy(\.isNumber) {
                    flush()
                    let hint = parts.count >= 3 ? parts[2] : nil
                    segments.append(.cloze(answer: parts[1], hint: hint))
                    index = close.upperBound
                    continue
                }
            }

            if rest.hasPrefix("$"), !rest.hasPrefix("$$") {
                let afterOpen = source.index(after: index)
                if let end = source[afterOpen...].firstIndex(of: "$"), end > afterOpen {
                    let latex = String(source[afterOpen..<end])
                    // "$5 and $10" is prose, not math: require no leading/trailing space.
                    if latex.first != " ", latex.last != " " {
                        flush()
                        segments.append(.math(latex))
                        index = source.index(after: end)
                        continue
                    }
                }
            }

            buffer.append(source[index])
            index = source.index(after: index)
        }
        flush()
        return segments
    }

    /// Whether a card uses cloze deletions.
    static func containsCloze(_ text: String) -> Bool {
        text.range(of: #"\{\{c\d+::"#, options: .regularExpression) != nil
    }
}

// MARK: - LaTeX → Unicode

/// Lightweight LaTeX display: Greek letters, operators, relations, arrows, fractions,
/// roots and super/subscripts mapped to Unicode. Covers the notation flashcards use most.
enum LatexRenderer {
    private static let symbols: [String: String] = [
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε",
        "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ",
        "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "rho": "ρ", "sigma": "σ",
        "tau": "τ", "upsilon": "υ", "phi": "φ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω",
        "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π",
        "Sigma": "Σ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
        "sum": "∑", "prod": "∏", "int": "∫", "iint": "∬", "oint": "∮", "partial": "∂",
        "nabla": "∇", "infty": "∞", "pm": "±", "mp": "∓", "times": "×", "cdot": "·", "div": "÷",
        "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "neq": "≠", "ne": "≠", "approx": "≈",
        "equiv": "≡", "sim": "∼", "propto": "∝", "ll": "≪", "gg": "≫",
        "in": "∈", "notin": "∉", "subset": "⊂", "subseteq": "⊆", "supset": "⊃", "cup": "∪",
        "cap": "∩", "emptyset": "∅", "forall": "∀", "exists": "∃", "neg": "¬", "land": "∧", "lor": "∨",
        "to": "→", "rightarrow": "→", "leftarrow": "←", "Rightarrow": "⇒", "Leftarrow": "⇐",
        "leftrightarrow": "↔", "Leftrightarrow": "⇔", "iff": "⇔", "implies": "⇒", "mapsto": "↦",
        "ldots": "…", "cdots": "⋯", "dots": "…", "circ": "∘", "degree": "°", "angle": "∠",
        "mathbb{R}": "ℝ", "mathbb{N}": "ℕ", "mathbb{Z}": "ℤ", "mathbb{Q}": "ℚ", "mathbb{C}": "ℂ",
        "quad": "  ", "qquad": "    ", ",": " ", ";": " ", "!": "", "left": "", "right": "",
        "lim": "lim", "sin": "sin", "cos": "cos", "tan": "tan", "log": "log", "ln": "ln", "exp": "exp",
        "max": "max", "min": "min", "det": "det", "hbar": "ħ", "ell": "ℓ", "prime": "′",
    ]

    private static let superscripts: [Character: Character] = [
        "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
        "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", "n": "ⁿ", "i": "ⁱ", "x": "ˣ", "T": "ᵀ", "k": "ᵏ",
    ]

    private static let subscripts: [Character: Character] = [
        "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
        "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎", "a": "ₐ", "e": "ₑ", "i": "ᵢ", "j": "ⱼ",
        "k": "ₖ", "n": "ₙ", "o": "ₒ", "x": "ₓ", "t": "ₜ", "m": "ₘ", "p": "ₚ", "r": "ᵣ", "s": "ₛ",
    ]

    static func render(_ latex: String) -> String {
        var s = latex
        // \frac{a}{b} → (a)/(b), simplified when atomic.
        while let range = s.range(of: #"\\frac\{([^{}]*)\}\{([^{}]*)\}"#, options: .regularExpression) {
            let match = String(s[range])
            let parts = match.dropFirst(6).dropLast().components(separatedBy: "}{")
            let num = parts.first ?? ""
            let den = parts.count > 1 ? parts[1] : ""
            let wrap: (String) -> String = { $0.count > 1 ? "(\($0))" : $0 }
            s.replaceSubrange(range, with: "\(wrap(num))⁄\(wrap(den))")
        }
        while let range = s.range(of: #"\\sqrt\{([^{}]*)\}"#, options: .regularExpression) {
            let inner = String(s[range].dropFirst(6).dropLast())
            s.replaceSubrange(range, with: "√(\(inner))")
        }
        // mathbb before generic commands
        for key in ["mathbb{R}", "mathbb{N}", "mathbb{Z}", "mathbb{Q}", "mathbb{C}"] {
            s = s.replacingOccurrences(of: "\\" + key, with: symbols[key] ?? "")
        }
        for wrapper in ["text", "mathrm", "mathbf", "mathit", "operatorname", "vec", "hat", "bar"] {
            while let range = s.range(of: "\\\\\(wrapper)\\{([^{}]*)\\}", options: .regularExpression) {
                let inner = String(s[range].dropFirst(wrapper.count + 2).dropLast())
                let suffix = wrapper == "vec" ? "\u{20D7}" : wrapper == "hat" ? "\u{0302}" : wrapper == "bar" ? "\u{0304}" : ""
                s.replaceSubrange(range, with: inner + suffix)
            }
        }
        // \command → symbol (longest first so \leq wins over \le)
        for key in symbols.keys.sorted(by: { $0.count > $1.count }) where !key.hasPrefix("mathbb") {
            s = s.replacingOccurrences(of: "\\" + key, with: symbols[key] ?? "")
        }
        s = scripts(in: s, marker: "^", table: superscripts)
        s = scripts(in: s, marker: "_", table: subscripts)
        return s.replacingOccurrences(of: "{", with: "").replacingOccurrences(of: "}", with: "")
    }

    /// x^2 → x², x^{10} → x¹⁰; falls back to ^(…) when a glyph is missing.
    private static func scripts(in input: String, marker: Character, table: [Character: Character]) -> String {
        var out = ""
        var index = input.startIndex
        while index < input.endIndex {
            let ch = input[index]
            guard ch == marker else { out.append(ch); index = input.index(after: index); continue }
            var next = input.index(after: index)
            guard next < input.endIndex else { out.append(ch); break }
            var body = ""
            if input[next] == "{" {
                next = input.index(after: next)
                while next < input.endIndex, input[next] != "}" {
                    body.append(input[next]); next = input.index(after: next)
                }
                if next < input.endIndex { next = input.index(after: next) }
            } else {
                body.append(input[next]); next = input.index(after: next)
            }
            let mapped = body.map { table[$0] }
            if mapped.allSatisfy({ $0 != nil }) {
                out += String(mapped.compactMap { $0 })
            } else {
                out += marker == "^" ? "^(\(body))" : "_(\(body))"
            }
            index = next
        }
        return out
    }
}
