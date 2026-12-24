import AppIntents
import Foundation

// Compiled into both the app and the widget extension. Siri phrases come from
// `FlipwiseShortcutsProvider`, which only the app target compiles (the widget extension
// defines WIDGET_EXTENSION).

/// Opens Flipwise straight into today's study session.
public struct StartStudyIntent: AppIntent {
    public static let title: LocalizedStringResource = "Start Studying"
    public static let description: IntentDescription? = IntentDescription("Opens Flipwise straight into today's study session.")
    public static let openAppWhenRun: Bool = true

    public init() {}

    public func perform() async throws -> some IntentResult & OpensIntent {
        // The URL opens the study route. The pending route covers a cold launch that
        // finishes before the URL is delivered.
        WidgetSnapshotStore.shared.setPendingRoute(WidgetDeepLink.study)
        return .result(opensIntent: OpenURLIntent(WidgetDeepLink.study))
    }
}

/// Answers "How many cards are due in Flipwise?" with today's due count and streak.
public struct DueCountIntent: AppIntent {
    public static let title: LocalizedStringResource = "Cards Due Today"
    public static let description: IntentDescription? = IntentDescription("Tells you how many Flipwise cards are due today and your current study streak.")

    public init() {}

    public func perform() async throws -> some IntentResult & ReturnsValue<Int> & ProvidesDialog {
        let snapshot = WidgetSnapshotStore.shared.loadOrEmpty()
        return .result(value: snapshot.dueCount, dialog: IntentDialog(stringLiteral: Self.message(for: snapshot)))
    }

    static func message(for snapshot: WidgetSnapshot) -> String {
        let due = snapshot.dueCount
        let cards = due == 0 ? "No cards are due" : due == 1 ? "1 card is due" : "\(due) cards are due"
        let streak = snapshot.currentStreak
        let streakText = streak == 0
            ? "Review one card to start a streak."
            : "You're on a \(streak)-day streak."
        if due == 0 && snapshot.reviewedToday > 0 {
            return "You're all caught up today. \(streakText)"
        }
        return "\(cards) today. \(streakText)"
    }
}

#if !WIDGET_EXTENSION
/// Siri and Shortcuts phrases. Each phrase must include the app name.
public struct FlipwiseShortcutsProvider: AppShortcutsProvider {
    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartStudyIntent(),
            phrases: [
                "Study \(.applicationName)",
                "Start studying in \(.applicationName)",
                "Review my \(.applicationName) cards",
            ],
            shortTitle: "Study",
            systemImageName: "rectangle.stack.fill"
        )
        AppShortcut(
            intent: DueCountIntent(),
            phrases: [
                "How many cards are due in \(.applicationName)",
                "What's due in \(.applicationName)",
                "Check my \(.applicationName) cards",
            ],
            shortTitle: "Cards Due",
            systemImageName: "calendar.badge.clock"
        )
    }

    public static var shortcutTileColor: ShortcutTileColor { .orange }
}
#endif
