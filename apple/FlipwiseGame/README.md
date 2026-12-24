# FlipwiseGame

The Game mode puppy for the native Flipwise app: a local Swift package that depends on `FlipwiseCore` and targets iOS 18, iPadOS 18 and macOS 15, with Liquid Glass on 26. See [3D_PUPPY_VERDICT.md](3D_PUPPY_VERDICT.md) for why the puppy is 2.5D clay.

## Public views

| View | Use |
| --- | --- |
| `PuppyHomeStageView` | The room on Today: day or night to match the colour scheme, tap or stroke to pet, free treats, parallax, and Liquid Glass Pet, Treat and Style pills with a coat switcher and paws badge |
| `PuppyStyleSheetView` | Wardrobe: free preview on the live puppy, **Unlock and wear** with paws, wear or take off owned items, coat switcher |
| `PuppySettingsSectionView` | A `Form` section that turns Game mode on or off, renames the puppy and switches coat |
| `PuppyCompanionPreview` | A static puppy for settings, onboarding and widgets |

## Wiring to FlipwiseStore

The views never write to the ledger themselves. The host passes values in and handles callbacks:

```swift
let actions = PuppyActions(
    rename: { store.updatePuppy(name: $0) },
    selectBreed: { store.updatePuppy(breed: $0) },
    unlockAndWear: { try store.buyAndEquip($0.id) },   // purchase + equip events
    wear: { try store.equip($0.id) },
    takeOff: { try store.unequip(slot: $0.slot.coreSlot) } // equip with a null item ID
)

PuppyHomeStageView(
    state: store.puppy,
    pawsEarnedToday: store.pawsEarnedToday,
    actions: actions,
    hapticsEnabled: store.settings.hapticsEnabled,
    reduceMotionOverride: store.settings.reduceMotionOverride
)
```

The store method names above are illustrative. `PuppyStageModel(state:)` reads the `PuppyState` fields from the shared contract. It resolves retired accessory IDs (`party-hat` becomes `beret`, for example) and ignores legacy food items such as `bag` and `bath`. To set the model once for a whole subtree, use `.puppyGame(model, actions:)` and the no-argument initializers.

Petting and treats are free and write nothing. `didPet` and `didGiveTreat` are only for optional local counters.

## Assets

The 22 soft-clay WebP renders from `src/game/art/clay/` are in `Sources/FlipwiseGame/Resources/Clay/`: 9 puppy poses, 6 accessories, 3 items and 4 rooms. `ClayImageLoader` decodes them with ImageIO (`CGImageSourceCreateWithURL`), can downsample them for widgets, and caches the bitmaps in an `NSCache`. It uses only CoreGraphics and SwiftUI, so the same code runs on iOS, macOS and in WidgetKit.

## Tests

`swift test` on macOS 15 checks that every asset decodes, that the catalog prices and slots match the web, that retired IDs resolve, that names are sanitized, and that the stage layout follows the web CSS.
