# Flipwise for iPhone, iPad and Mac

A native SwiftUI port of Flipwise: one universal app target for **iOS 18+, iPadOS 18+ and macOS 15+**
(native AppKit on the Mac, not Catalyst), with **Liquid Glass** chrome on iOS 26, iPadOS 26 and
macOS 26 Tahoe, plus Home Screen, Lock Screen and desktop widgets.

## Requirements

- Xcode 26 or later (builds for iOS 18 / macOS 15 and adopts the 26 SDK's Liquid Glass APIs)
- [XcodeGen](https://github.com/yonaskolb/XcodeGen) 2.38+ for `supportedDestinations`

```sh
brew install xcodegen
```

## Build and run

```sh
cd apple
xcodegen generate
open Flipwise.xcodeproj
```

Then pick the **Flipwise** scheme and a run destination:

| Destination | How |
| --- | --- |
| iPhone | Choose an iPhone simulator (e.g. iPhone 17 Pro) and press ⌘R. |
| iPad | Choose an iPad simulator (e.g. iPad Pro 13-inch) and press ⌘R. |
| Mac | Choose **My Mac** and press ⌘R. |
| Device | Set your team under *Signing & Capabilities* for both **Flipwise** and **FlipwiseWidgets** (or set `DEVELOPMENT_TEAM` in `project.yml` and regenerate). |

From the command line:

```sh
# iPhone simulator
xcodebuild -project Flipwise.xcodeproj -scheme Flipwise \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build

# Mac
xcodebuild -project Flipwise.xcodeproj -scheme Flipwise \
  -destination 'platform=macOS' build
```

Simulators need no signing. The Mac and physical devices need a team, because both targets share
the App Group `group.com.flipwise.app` (widget snapshot). If you change the bundle prefix, change the
App Group in `FlipwiseApp/Resources/*.entitlements`, `FlipwiseWidgets/*.entitlements` and
`WidgetSnapshotStore.appGroupIdentifier` together.

### Firebase sync (optional)

The app is offline-first and builds without Firebase. To turn on sync:

1. Add `GoogleService-Info.plist` to `FlipwiseApp/Resources/` (keep it out of git).
2. Optionally uncomment the `Firebase` package and its two products in `project.yml` to use the
   Firebase iOS SDK instead of FlipwiseCore's Firestore REST client.
3. Run `xcodegen generate` again.

Settings › Sync shows whether Firebase is configured, the live sync state and a *Sync now* button.

## Layout

```
apple/
├── project.yml                 XcodeGen spec (Flipwise app + FlipwiseWidgets extension)
├── FlipwiseApp/
│   ├── Resources/              Info.plist (flipwise:// scheme, .apkg type), entitlements, Assets.xcassets
│   └── Sources/
│       ├── App/                FlipwiseApp, AppModel, AppRouter (deep links), RootNavigationView, FlipwiseCommands
│       ├── Integration/        CoreBridge — the only file that calls FlipwiseCore / FlipwiseGame / widget APIs
│       ├── Theme/              FlipwiseTheme tokens, LiquidGlassModifiers, HeroMeshGradientView, HapticsManager
│       ├── Components/         Section headers, subject tiles, rows, progress ring, pills, feedback overlay
│       ├── Today/              Due hero, puppy stage, due by subject, last 7 days, streak
│       ├── Study/              Session, controller, rich card renderer, options, session complete
│       ├── Subjects/           Library, subject + deck detail, card editor, search with bulk actions
│       ├── Progress/           Swift Charts reviews, retention, 14-day strip, forecast, leeches
│       ├── Notes/              Notes list and Markdown editor/reader
│       ├── Settings/           Preferences · Library & App, backups, .apkg import, sync status
│       └── Onboarding/         Four calm first-run steps
├── Packages/FlipwiseCore/      Models, FSRS v6, store, sync, search, backup, ledger, insights
├── FlipwiseGame/               Clay puppy stage, wardrobe, settings section, companion preview
└── FlipwiseWidgets/            Widget extension (Extension/) + sources shared with the app (Shared/)
```

## Navigation

- **iPhone:** a floating Liquid Glass pill (Today · Subjects · Progress · Settings) with a spring
  selection indicator. Notes sit under Subjects. Content scrolls beneath the pill.
- **iPad and Mac:** `NavigationSplitView` with a glass sidebar (all sections plus subjects), a native
  toolbar (Search, New Card) and a sidebar *Study* button.
- **Mac:** a Settings window (⌘,) and menu commands.

### Keyboard shortcuts (Mac and iPad hardware keyboards)

| Keys | Action |
| --- | --- |
| Space | Show answer |
| 1 · 2 · 3 · 4 | Again · Hard · Good · Easy |
| ⌘Z | Undo last rating (in a session) |
| ⌘E | Edit the current card |
| Esc | End the session |
| ⌘↩ | Start studying |
| ⌘K | Quick search |
| ⌘N / ⇧⌘N | New card / new note |
| ⌘1 … ⌘5 | Today, Subjects, Progress, Notes, Settings |

### Deep links

| URL | Opens |
| --- | --- |
| `flipwise://study` | A session over everything due (`?mode=catchup` for catch-up) |
| `flipwise://deck/<id>` | That deck. Ids are `subjectId/lectureId`; append `/study` to start a session |
| `flipwise://puppy` | Today with the puppy's style sheet |

Widgets and App Intents (`StartStudyIntent`, `DueCountIntent`) use the same links. A route stored by a
widget before a cold launch finishes is picked up when the app becomes active.

## Design notes

- **Liquid Glass only on chrome:** the tab pill, toolbars, sidebar, floating controls, study HUD
  badges, rating tray, sheets and overlays (`LiquidGlassModifiers.swift`: `glassEffect`,
  `GlassEffectContainer`, `.glass` / `.glassProminent`). On iOS 18 / macOS 15 these fall back to
  system materials with a hairline edge.
- **Reading surfaces stay solid:** flashcards, deck and card rows, editors and notes use opaque
  Flipwise surfaces with a 1pt edge.
- **One signature gradient:** the animated `MeshGradient` with grain appears only on the Today due
  card and the full-screen study, onboarding and session-complete backdrops. It is static under
  Reduce Motion or the in-app *Reduce motion* setting.
- Colours, radii, spacing and motion follow `docs/DESIGN.md` and `src/style.css` (role tokens in
  `FlipwiseTheme.swift`).

## Integration notes

`Integration/CoreBridge.swift` is the single seam between `FlipwiseApp` and the sibling modules:
- `FlipwiseCore`: `FlipwiseStore` (persistent SQLite database, `recordReview`, `undoReview`,
  `upsertCard`, `upsertDeck`, `upsertNote`, `ensureSubject`, `setSettings`, `adoptPuppy`,
  `setGameMode`, `renamePuppy`, `switchPuppyBreed`, `unlockAndEquipAccessory`, `equipAccessory`,
  `unequipAccessory`, `petPuppy`, `giveFreeTreat`, `exportBackup`, `importBackup`,
  `importAnkiPackage`, `syncNow`), `SearchParser`, and `MarkdownLatexTokenizer`.
- `FlipwiseGame`: `PuppyHomeStageView`, `PuppyStyleSheetView`, `PuppySettingsSectionView`, and
  `PuppyCompanionPreview`.
- `FlipwiseWidgets`: `WidgetSnapshotStore` and `StartStudyIntent` / `DueCountIntent` (compiled into
  both the app and the widget extension).
