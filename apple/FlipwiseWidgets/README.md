# FlipwiseWidgets

WidgetKit extension sources and App Intents for Flipwise on iOS, iPadOS and macOS.

| Folder | Compile into | Contents |
| --- | --- | --- |
| `Shared/` | the **Flipwise app** and the **widget extension** | `WidgetSnapshotStore` (App Group snapshot), `StartStudyIntent`, `DueCountIntent`, `FlipwiseShortcutsProvider` |
| `Extension/` | the **widget extension only** | `@main FlipwiseWidgetsBundle`, `DueStreakWidget`, `PuppyCompanionWidget` |

## Target setup

- **Widget extension:** sources `Shared/` and `Extension/`, `Info.plist` from this folder, and `SWIFT_ACTIVE_COMPILATION_CONDITIONS: WIDGET_EXTENSION`. That flag keeps the Siri phrases in the app only. Link the `FlipwiseGame` package to show the clay puppy. Without it, the puppy widget shows a symbol.
- **Entitlements:** both targets need the App Group `group.com.flipwise.app`. Use `FlipwiseWidgets.entitlements` on iOS and `FlipwiseWidgets-macOS.entitlements` on macOS, which adds the sandbox that macOS widgets require.
- **Deployment:** iOS 18.0 and macOS 15.0. Liquid Glass tinted and clear rendering works on 26 through `widgetRenderingMode` and `widgetAccentable`, with no 26-only code paths.

An XcodeGen sketch:

```yaml
FlipwiseWidgets:
  type: app-extension
  supportedDestinations: [iOS, macOS]
  sources: [FlipwiseWidgets/Shared, FlipwiseWidgets/Extension]
  info: { path: FlipwiseWidgets/Info.plist }
  entitlements: { path: FlipwiseWidgets/FlipwiseWidgets.entitlements }
  dependencies: [{ package: FlipwiseGame }]
  settings:
    base:
      SWIFT_VERSION: 6.0
      SWIFT_ACTIVE_COMPILATION_CONDITIONS: WIDGET_EXTENSION
```

## Writing the snapshot from the app

Write the snapshot after each review, undo, sync or puppy change. `save` reloads the timelines only when something visible changed.

```swift
try? WidgetSnapshotStore.shared.save(WidgetSnapshot(
    dueCount: insights.dueToday,
    currentStreak: insights.currentStreak,
    reviewedToday: insights.totalReviewedToday,
    puppyBreed: WidgetPuppyBreed(id: puppy.breed.rawValue),
    puppyName: puppy.name,
    pawsBalance: puppy.pawsBalance,
    gameModeEnabled: settings.gameModeEnabled,
    equippedAccessoryIDs: Array(puppy.equippedAccessories.values)
))
```

When the app becomes active, call `WidgetSnapshotStore.shared.consumePendingRoute()` and navigate if it returns a URL. `StartStudyIntent` sets the route and also opens `flipwise://study`.

## Deep links

| Widget | Family | Opens |
| --- | --- | --- |
| Due & Streak | `systemSmall`, `systemMedium`, `accessoryCircular`, `accessoryRectangular` (Lock Screen families on iOS only) | `flipwise://study` |
| Puppy | `systemSmall`, `systemMedium` | `flipwise://puppy`. Its **Study** button opens `flipwise://study`. |
