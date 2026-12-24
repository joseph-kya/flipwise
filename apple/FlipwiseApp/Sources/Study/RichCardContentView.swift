import SwiftUI
import FlipwiseCore

/// Renders card and note text using `FlipwiseCore.MarkdownLatexTokenizer`: Markdown (headings,
/// lists, quotes, emphasis, links, inline code), fenced code blocks, inline `$…$` / `\(...\)` and
/// display `$$…$$` / `\[...\]` LaTeX, and Anki cloze deletions (`{{c1::answer::hint}}`).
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
        let blocks = MarkdownLatexTokenizer.tokenize(text)
        VStack(alignment: alignment, spacing: 12) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                blockView(block)
            }
        }
        .textSelection(.enabled)
    }

    private func blockView(_ block: MarkdownBlock) -> AnyView {
        switch block {
        case .heading(let level, let inlines):
            return AnyView(
                Text(renderInlines(inlines))
                    .font(level == 1 ? .title.weight(.bold) : level == 2 ? .title2.weight(.semibold) : .title3.weight(.semibold))
                    .foregroundStyle(color)
                    .accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: .infinity, alignment: frameAlignment)
            )

        case .paragraph(let inlines):
            return AnyView(
                Text(renderInlines(inlines))
                    .font(baseFont)
                    .foregroundStyle(color)
                    .lineSpacing(4)
                    .multilineTextAlignment(textAlignment)
                    .frame(maxWidth: .infinity, alignment: frameAlignment)
            )

        case .bulletList(let items):
            return AnyView(
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("•")
                                .font(baseFont.monospacedDigit())
                                .foregroundStyle(FW.labelSecondary)
                            Text(renderInlines(item))
                                .font(baseFont)
                                .foregroundStyle(color)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            )

        case .orderedList(let start, let items):
            return AnyView(
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("\(start + index).")
                                .font(baseFont.monospacedDigit())
                                .foregroundStyle(FW.labelSecondary)
                            Text(renderInlines(item))
                                .font(baseFont)
                                .foregroundStyle(color)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            )

        case .blockquote(let innerBlocks):
            return AnyView(
                HStack(alignment: .top, spacing: 10) {
                    RoundedRectangle(cornerRadius: 2).fill(FW.accent.opacity(0.5)).frame(width: 3)
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(innerBlocks.enumerated()), id: \.offset) { _, nested in
                            blockView(nested)
                        }
                    }
                    .foregroundStyle(FW.labelSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            )

        case .codeBlock(let language, let source):
            return AnyView(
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
            )

        case .blockMath(let latex):
            return AnyView(
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(LatexRenderer.render(latex))
                        .font(.system(.title3, design: .serif).italic())
                        .foregroundStyle(FW.label)
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.vertical, 6)
                }
                .frame(maxWidth: .infinity, alignment: .center)
                .accessibilityLabel(Text(latex))
            )

        case .thematicBreak:
            return AnyView(Rectangle().fill(FW.separator).frame(height: 1))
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

    // MARK: Inline rendering

    private func renderInlines(_ nodes: [MarkdownInline]) -> AttributedString {
        var output = AttributedString()
        for node in nodes {
            output += renderInline(node)
        }
        return output
    }

    private func renderInline(_ node: MarkdownInline) -> AttributedString {
        switch node {
        case .text(let raw):
            return AttributedString(raw)

        case .lineBreak:
            return AttributedString("\n")

        case .bold(let children):
            var run = renderInlines(children)
            run.inlinePresentationIntent = .stronglyEmphasized
            return run

        case .italic(let children):
            var run = renderInlines(children)
            run.inlinePresentationIntent = .emphasized
            return run

        case .boldItalic(let children):
            var run = renderInlines(children)
            run.inlinePresentationIntent = [.stronglyEmphasized, .emphasized]
            return run

        case .inlineCode(let code):
            var run = AttributedString(code)
            run.inlinePresentationIntent = .code
            run.swiftUI.backgroundColor = FW.surfaceSubtle
            return run

        case .inlineMath(let latex):
            var run = AttributedString(LatexRenderer.render(latex))
            run.inlinePresentationIntent = .emphasized
            return run

        case .link(let label, let urlString):
            var run = renderInlines(label)
            if let url = URL(string: urlString) {
                run.link = url
            }
            run.swiftUI.foregroundColor = FW.accent
            return run

        case .cloze(let deletion):
            switch cloze {
            case .question:
                var run = AttributedString(deletion.hint.map { "[\($0)]" } ?? "[ … ]")
                run.swiftUI.foregroundColor = FW.accent
                run.inlinePresentationIntent = .stronglyEmphasized
                return run
            case .answer:
                var run = renderInlines(MarkdownLatexTokenizer.tokenizeInline(deletion.answer))
                run.swiftUI.foregroundColor = FW.accent
                run.swiftUI.backgroundColor = FW.accentTint
                run.inlinePresentationIntent = .stronglyEmphasized
                return run
            case .none:
                return renderInlines(MarkdownLatexTokenizer.tokenizeInline(deletion.answer))
            }
        }
    }
}

// MARK: - Cloze helper

enum RichTextParser {
    /// Whether a card uses cloze deletions (powered by `FlipwiseCore.MarkdownLatexTokenizer`).
    static func containsCloze(_ text: String) -> Bool {
        !MarkdownLatexTokenizer().extractClozes(text).isEmpty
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
