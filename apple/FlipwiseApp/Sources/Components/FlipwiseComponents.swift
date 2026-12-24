import SwiftUI

// MARK: - Section header

/// Sentence-case section title with an optional trailing action (12pt to content below).
struct SectionHeader<Action: View>: View {
    let title: String
    @ViewBuilder var action: () -> Action

    init(_ title: String, @ViewBuilder action: @escaping () -> Action) {
        self.title = title
        self.action = action
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.fwSectionLabel)
                .foregroundStyle(FW.label)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            action()
        }
        .padding(.horizontal, 4)
    }
}

extension SectionHeader where Action == EmptyView {
    init(_ title: String) {
        self.init(title) { EmptyView() }
    }
}

// MARK: - Page header

/// One large page title with tight tracking (32–38pt).
struct PageTitle: View {
    let title: String
    var subtitle: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.fwPageTitle)
                .tracking(-0.6)
                .foregroundStyle(FW.label)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle)
                    .font(.fwSupporting)
                    .foregroundStyle(FW.labelSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Subject tile

/// A subject's identity: its stable hue and initials on a 12pt-radius tile.
struct SubjectTile: View {
    let id: String?
    let name: String
    var size: CGFloat = 36

    var body: some View {
        let hue = FW.hue(for: id)
        Text(initials)
            .font(.system(size: size * 0.38, weight: .semibold, design: .rounded))
            .foregroundStyle(hue)
            .frame(width: size, height: size)
            .background(hue.opacity(0.14), in: RoundedRectangle(cornerRadius: size * 0.33, style: .continuous))
            .accessibilityHidden(true)
    }

    private var initials: String {
        let words = name.split(whereSeparator: { $0 == " " || $0 == "-" || $0 == "_" })
        let letters = words.prefix(2).compactMap { $0.first.map(String.init) }
        let joined = letters.joined().uppercased()
        if joined.isEmpty { return "•" }
        // Keep a trailing number ("Physics 1" → "P1").
        if let last = words.last, last.allSatisfy(\.isNumber), words.count > 1 {
            return (String(words[0].prefix(1)) + last).uppercased()
        }
        return joined
    }
}

// MARK: - Grouped rows

/// A solid group of rows with inset dividers (the `Group` + `NavRow` pattern).
struct RowGroup<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            content()
        }
        .fwSurface(radius: FWRadius.md)
    }
}

/// A navigational row: leading tile, title, trailing value and chevron. 44pt+ tall.
struct NavRow<Leading: View>: View {
    let title: String
    var subtitle: String?
    var value: String?
    var showsDivider: Bool = true
    var showsChevron: Bool = true
    @ViewBuilder var leading: () -> Leading

    var body: some View {
        HStack(spacing: FWSpace.s3) {
            leading()
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.fwBody.weight(.medium))
                    .foregroundStyle(FW.label)
                    .lineLimit(2)
                if let subtitle {
                    Text(subtitle)
                        .font(.fwMeta)
                        .foregroundStyle(FW.labelSecondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            if let value {
                Text(value)
                    .font(.fwSupporting)
                    .monospacedDigit()
                    .foregroundStyle(FW.labelSecondary)
            }
            if showsChevron {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(FW.labelTertiary)
            }
        }
        .padding(.horizontal, FWSpace.s4)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .overlay(alignment: .bottom) {
            if showsDivider {
                Rectangle()
                    .fill(FW.separator)
                    .frame(height: 1)
                    .padding(.leading, FWSpace.s4 + 36 + FWSpace.s3)
            }
        }
    }
}

// MARK: - Progress ring

/// A live circular progress ring with numeric content transition.
struct ProgressRing: View {
    var progress: Double
    var lineWidth: CGFloat = 4
    var tint: Color = FW.accent
    var track: Color = FW.fill

    var body: some View {
        ZStack {
            Circle().stroke(track, lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: max(0.001, min(1, progress)))
                .stroke(tint, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(FWMotion.settle, value: progress)
        }
        .accessibilityElement()
        .accessibilityLabel("Progress")
        .accessibilityValue(Text(progress, format: .percent.precision(.fractionLength(0))))
    }
}

// MARK: - Pills

/// A short filter / status pill (solid, not glass: it sits on content).
struct Pill: View {
    let text: String
    var systemImage: String?
    var tint: Color = FW.accent
    var isSelected: Bool = false

    var body: some View {
        HStack(spacing: 5) {
            if let systemImage {
                Image(systemName: systemImage).font(.caption.weight(.semibold))
            }
            Text(text).font(.footnote.weight(.semibold))
        }
        .foregroundStyle(isSelected ? FW.accentInk : tint)
        .padding(.horizontal, 12)
        .frame(minHeight: 30)
        .background(isSelected ? tint : tint.opacity(0.12), in: Capsule(style: .continuous))
    }
}

// MARK: - Empty state

struct EmptyStateView: View {
    let symbol: String
    let title: String
    let message: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(spacing: FWSpace.s3) {
            Image(systemName: symbol)
                .font(.system(size: 34, weight: .regular))
                .foregroundStyle(FW.accent)
                .frame(width: 64, height: 64)
                .background(FW.accentTint, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            Text(title)
                .font(.fwProminent)
                .foregroundStyle(FW.label)
            Text(message)
                .font(.fwSupporting)
                .foregroundStyle(FW.labelSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 340)
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(.fwTinted)
                    .padding(.top, 4)
            }
        }
        .padding(FWSpace.s8)
        .frame(maxWidth: .infinity)
    }
}

// MARK: - Toast & error banner (floating overlays → glass)

struct FeedbackOverlay: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 8) {
            if let message = model.errorMessage {
                HStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(FW.Rate.hardDot)
                    Text(message)
                        .font(.subheadline)
                        .foregroundStyle(FW.label)
                        .lineLimit(3)
                    Spacer(minLength: 0)
                    Button {
                        model.errorMessage = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.footnote.weight(.bold))
                            .frame(width: 32, height: 32)
                    }
                    .buttonStyle(.fwPressable)
                    .accessibilityLabel("Dismiss")
                }
                .padding(.leading, 16)
                .padding(.trailing, 6)
                .padding(.vertical, 6)
                .fwGlass(in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .transition(.move(edge: .top).combined(with: .opacity))
            }
            if let toast = model.toast {
                GlassBadge(toast, systemImage: "checkmark.circle.fill", tint: FW.Rate.easyDot)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .frame(maxWidth: 520)
        .padding(.horizontal, FWSpace.gutterCompact)
        .padding(.top, 8)
        .animation(FWMotion.settle, value: model.errorMessage)
        .animation(FWMotion.settle, value: model.toast)
    }
}

// MARK: - Readable width

extension View {
    /// Centres content in the 1008pt container with phone/regular gutters.
    func fwReadableContainer(compact: Bool) -> some View {
        frame(maxWidth: FWSpace.containerMax - 2 * FWSpace.gutterRegular)
            .padding(.horizontal, compact ? FWSpace.gutterCompact : FWSpace.gutterRegular)
            .frame(maxWidth: .infinity)
    }
}

// MARK: - Plurals

func plural(_ count: Int, _ noun: String, _ pluralNoun: String? = nil) -> String {
    "\(count.formatted()) \(count == 1 ? noun : (pluralNoun ?? noun + "s"))"
}

func formatDuration(ms: Int) -> String {
    let minutes = ms / 60_000
    if minutes < 1 { return ms > 0 ? "<1 min" : "0 min" }
    if minutes < 60 { return "\(minutes) min" }
    let hours = minutes / 60
    let rest = minutes % 60
    return rest == 0 ? "\(hours) h" : "\(hours) h \(rest) min"
}
