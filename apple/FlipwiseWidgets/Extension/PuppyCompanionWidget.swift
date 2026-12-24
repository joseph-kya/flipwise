import SwiftUI
import WidgetKit
#if canImport(FlipwiseGame)
import FlipwiseGame
#endif

/// The clay puppy with its paws and today's due count. Opens `flipwise://puppy`.
struct PuppyCompanionWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: FlipwiseWidgetKind.puppy, provider: FlipwiseTimelineProvider()) { entry in
            PuppyCompanionWidgetView(entry: entry)
        }
        .configurationDisplayName("Puppy")
        .description("Your clay puppy, its paws and the cards due today.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct PuppyCompanionWidgetView: View {
    let entry: FlipwiseEntry

    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.colorScheme) private var colorScheme

    private var snapshot: WidgetSnapshot { entry.snapshot }

    var body: some View {
        Group {
            if family == .systemMedium { medium } else { small }
        }
        .widgetURL(WidgetDeepLink.puppy)
        .containerBackground(for: .widget) { WidgetWallBackground() }
    }

    private var small: some View {
        VStack(spacing: 4) {
            WidgetPuppyArt(snapshot: snapshot)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            HStack(spacing: 6) {
                Text(snapshot.puppyName)
                    .font(.caption.weight(.bold))
                    .lineLimit(1)
                Spacer(minLength: 2)
                if snapshot.gameModeEnabled {
                    pawsLabel.font(.caption.weight(.semibold))
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
    }

    private var medium: some View {
        HStack(spacing: 14) {
            WidgetPuppyArt(snapshot: snapshot)
                .frame(maxHeight: .infinity)
                .aspectRatio(1, contentMode: .fit)

            VStack(alignment: .leading, spacing: 8) {
                Text(snapshot.puppyName)
                    .font(.headline)
                    .lineLimit(1)
                if snapshot.gameModeEnabled {
                    pawsLabel.font(.subheadline.weight(.semibold))
                    Label {
                        Text("\(snapshot.dueCount) \(pluralized(snapshot.dueCount, "card", "cards")) due")
                    } icon: {
                        Image(systemName: "rectangle.stack.fill").widgetTint(WidgetPalette.accent, mode: renderingMode)
                    }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                } else {
                    Text("Turn on Game mode to earn paws for accessories.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Link(destination: WidgetDeepLink.study) {
                    Label("Study", systemImage: "play.fill")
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
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    private var pawsLabel: some View {
        Label {
            Text(snapshot.pawsBalance, format: .number).monospacedDigit()
        } icon: {
            Image(systemName: "pawprint.fill").widgetTint(WidgetPalette.accent, mode: renderingMode)
        }
        .labelStyle(.titleAndIcon)
        .accessibilityLabel("\(snapshot.pawsBalance) paws")
    }

    private var accessibilityText: String {
        var parts = ["\(snapshot.puppyName), your \(snapshot.puppyBreed.displayName) puppy"]
        if snapshot.gameModeEnabled { parts.append("\(snapshot.pawsBalance) paws") }
        parts.append("\(snapshot.dueCount) \(pluralized(snapshot.dueCount, "card", "cards")) due")
        return parts.joined(separator: ", ")
    }
}

/// The clay render from FlipwiseGame when the extension links it, otherwise a symbol.
struct WidgetPuppyArt: View {
    let snapshot: WidgetSnapshot

    var body: some View {
        #if canImport(FlipwiseGame)
        PuppyCompanionPreview(
            clayBreed: ClayBreed(id: snapshot.puppyBreed.rawValue) ?? .honey,
            equippedAccessoryIDs: snapshot.equippedAccessoryIDs,
            expression: snapshot.dueCount == 0 && snapshot.reviewedToday > 0 ? .happy : .idle,
            maxPixelSize: 320
        )
        #else
        Image(systemName: "dog.fill")
            .resizable()
            .scaledToFit()
            .padding(12)
            .foregroundStyle(WidgetPalette.accent)
            .widgetAccentable()
            .accessibilityHidden(true)
        #endif
    }
}

#Preview("Puppy", as: .systemMedium) {
    PuppyCompanionWidget()
} timeline: {
    FlipwiseEntry(date: .now, snapshot: .placeholder)
}
