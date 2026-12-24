import SwiftUI
import WidgetKit

/// Home Screen, Lock Screen and desktop widgets for Flipwise.
@main
struct FlipwiseWidgetsBundle: WidgetBundle {
    var body: some Widget {
        DueStreakWidget()
        PuppyCompanionWidget()
    }
}

// MARK: - Timeline

struct FlipwiseEntry: TimelineEntry, Sendable {
    let date: Date
    let snapshot: WidgetSnapshot
}

/// Both widgets read the same App Group snapshot. The app reloads timelines whenever it
/// writes; the half-hourly refresh only catches cards that fall due during the day.
struct FlipwiseTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> FlipwiseEntry {
        FlipwiseEntry(date: .now, snapshot: .placeholder)
    }

    func getSnapshot(in context: Context, completion: @escaping @Sendable (FlipwiseEntry) -> Void) {
        completion(FlipwiseEntry(date: .now, snapshot: context.isPreview ? .placeholder : currentSnapshot()))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<FlipwiseEntry>) -> Void) {
        let now = Date.now
        let entry = FlipwiseEntry(date: now, snapshot: currentSnapshot())
        let halfHour = now.addingTimeInterval(30 * 60)
        let refresh = min(halfHour, Self.nextStudyDay(after: now))
        completion(Timeline(entries: [entry], policy: .after(refresh)))
    }

    private func currentSnapshot() -> WidgetSnapshot {
        WidgetSnapshotStore.shared.load() ?? .empty
    }

    /// Study days begin at 4 a.m., as in `docs/game-mode.md`.
    static func nextStudyDay(after date: Date, calendar: Calendar = .current) -> Date {
        let fourToday = calendar.date(bySettingHour: 4, minute: 0, second: 0, of: date) ?? date
        if fourToday > date { return fourToday }
        return calendar.date(byAdding: .day, value: 1, to: fourToday) ?? date.addingTimeInterval(24 * 60 * 60)
    }
}

// MARK: - Shared styling

enum WidgetPalette {
    static let accent = Color(red: 0.74, green: 0.45, blue: 0.22)
    static let flame = Color(red: 0.95, green: 0.47, blue: 0.16)
    static let lightWall = Color(red: 0.98, green: 0.92, blue: 0.85)
    static let darkWall = Color(red: 0.16, green: 0.11, blue: 0.08)
}

/// The warm clay wall colour behind system-family widgets. WidgetKit removes it when the
/// Home Screen is tinted or uses clear Liquid Glass.
struct WidgetWallBackground: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        colorScheme == .dark ? WidgetPalette.darkWall : WidgetPalette.lightWall
    }
}

extension View {
    /// Full colour on a normal Home Screen; the system accent when tinted or on clear glass.
    @ViewBuilder
    func widgetTint(_ color: Color, mode: WidgetRenderingMode) -> some View {
        if mode == .fullColor {
            foregroundStyle(color)
        } else {
            widgetAccentable()
        }
    }
}

func pluralized(_ count: Int, _ singular: String, _ plural: String) -> String {
    count == 1 ? singular : plural
}
