import SwiftUI
import WidgetKit

/// Cards due today and the study streak. Every family opens `flipwise://study`.
struct DueStreakWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FlipwiseWidgetKind.dueStreak, provider: FlipwiseTimelineProvider()) { entry in
            DueStreakWidgetView(entry: entry)
        }
        .configurationDisplayName("Due & Streak")
        .description("See how many cards are due and keep your streak going.")
        .supportedFamilies(Self.families)
    }

    private static var families: [WidgetFamily] {
        #if os(iOS)
        return [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular]
        #else
        return [.systemSmall, .systemMedium]
        #endif
    }
}

struct DueStreakWidgetView: View {
    let entry: FlipwiseEntry

    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var renderingMode

    private var snapshot: WidgetSnapshot { entry.snapshot }

    var body: some View {
        content
            .widgetURL(WidgetDeepLink.study)
            .containerBackground(for: .widget) { background }
    }

    @ViewBuilder
    private var content: some View {
        #if os(iOS)
        switch family {
        case .accessoryCircular:
            circular
        case .accessoryRectangular:
            rectangular
        case .systemMedium:
            medium
        default:
            small
        }
        #else
        if family == .systemMedium { medium } else { small }
        #endif
    }

    @ViewBuilder
    private var background: some View {
        if family == .systemSmall || family == .systemMedium {
            WidgetWallBackground()
        } else {
            Color.clear
        }
    }

    // MARK: Home Screen

    private var small: some View {
        VStack(alignment: .leading, spacing: 0) {
            brand
            Spacer(minLength: 4)
            dueNumber(size: 48)
            Text(pluralized(snapshot.dueCount, "card due", "cards due"))
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
            Spacer(minLength: 6)
            streakLabel
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var medium: some View {
        HStack(alignment: .center, spacing: 18) {
            VStack(alignment: .leading, spacing: 0) {
                brand
                Spacer(minLength: 4)
                dueNumber(size: 56)
                Text(pluralized(snapshot.dueCount, "card due today", "cards due today"))
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)

            VStack(alignment: .leading, spacing: 10) {
                streakLabel
                Label {
                    Text("\(snapshot.reviewedToday) reviewed")
                } icon: {
                    Image(systemName: "checkmark.circle.fill").widgetTint(.green, mode: renderingMode)
                }
                .font(.caption.weight(.semibold))
                Spacer(minLength: 0)
                Link(destination: WidgetDeepLink.study) {
                    Label(snapshot.dueCount == 0 ? "Open" : "Study now", systemImage: "play.fill")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .foregroundStyle(renderingMode == .fullColor ? Color.white : Color.primary)
                        .background {
                            Capsule()
                                .fill(renderingMode == .fullColor ? WidgetPalette.accent : Color.primary.opacity(0.18))
                        }
                        .widgetAccentable()
                }
            }
            .frame(maxHeight: .infinity, alignment: .topLeading)
        }
    }

    private var brand: some View {
        HStack(spacing: 5) {
            Image(systemName: "rectangle.stack.fill")
                .widgetTint(WidgetPalette.accent, mode: renderingMode)
            Text("Flipwise")
                .foregroundStyle(.secondary)
        }
        .font(.caption.weight(.semibold))
    }

    private func dueNumber(size: CGFloat) -> some View {
        Text(snapshot.dueCount, format: .number)
            .font(.system(size: size, weight: .bold, design: .rounded))
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .contentTransition(.numericText(value: Double(snapshot.dueCount)))
            .widgetAccentable()
    }

    private var streakLabel: some View {
        Label {
            Text(snapshot.currentStreak == 0 ? "Start a streak" : "\(snapshot.currentStreak)-day streak")
        } icon: {
            Image(systemName: "flame.fill").widgetTint(WidgetPalette.flame, mode: renderingMode)
        }
        .font(.caption.weight(.semibold))
    }

    // MARK: Lock Screen

    #if os(iOS)
    private var circular: some View {
        Gauge(value: snapshot.progress) {
            Image(systemName: "rectangle.stack.fill")
        } currentValueLabel: {
            Text(snapshot.dueCount, format: .number)
                .monospacedDigit()
        }
        .gaugeStyle(.accessoryCircular)
        .widgetAccentable()
        .accessibilityLabel("\(snapshot.dueCount) \(pluralized(snapshot.dueCount, "card", "cards")) due, \(snapshot.currentStreak)-day streak")
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("Flipwise")
                .font(.headline)
                .widgetAccentable()
            Label("\(snapshot.dueCount) due today", systemImage: "rectangle.stack")
            Label(
                snapshot.currentStreak == 0 ? "Start a streak" : "\(snapshot.currentStreak)-day streak",
                systemImage: "flame.fill"
            )
        }
        .font(.caption)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
    #endif
}

#if os(iOS)
#Preview("Small", as: .systemSmall) {
    DueStreakWidget()
} timeline: {
    FlipwiseEntry(date: .now, snapshot: .placeholder)
}

#Preview("Circular", as: .accessoryCircular) {
    DueStreakWidget()
} timeline: {
    FlipwiseEntry(date: .now, snapshot: .placeholder)
}
#endif
