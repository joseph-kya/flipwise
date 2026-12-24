import Foundation
import SwiftUI
import FlipwiseCore
import FlipwiseGame

// ─────────────────────────────────────────────────────────────────────────────
// CoreBridge — the ONLY file in the app that calls FlipwiseCore / FlipwiseGame /
// FlipwiseWidgets APIs beyond the shared-contract value types and their fields.
//
// Verified against the sibling worktrees (feat/apple-core-engine, feat/apple-game-widgets):
//   • Card / Deck public inits, CardState, CardFlag, Rating, ThemeMode, Weekday, EasyDayLevel,
//     UserSettings (dailyReviewLimit: Int?, reduceMotionOverride: Bool?, easyDays: [Weekday: EasyDayLevel])
//   • FSRSScheduler.preview(_:at:retention:fuzz:) → RatingPreview.labels
//   • PuppyEvent factories, PuppyState, PuppyActions, PuppyStageModel, ClayAccessory
//   • WidgetSnapshotStore / WidgetSnapshot (FlipwiseWidgets/Shared, compiled into this target)
//
// `FlipwiseStore` was still being written when this file was authored, so its calls follow the
// shared contract ("reactive state for decks/cards/notes/settings/puppy/insights/syncState")
// and are marked `INTEGRATION(store):`. A signature change there is a one-line fix here.
//
// Store mutations are written `try await` so they compile whether the method is sync or async,
// throwing or not (the compiler only warns about a redundant `try` / `await`).
// ─────────────────────────────────────────────────────────────────────────────

extension AppModel {
    // MARK: - Store construction

    /// INTEGRATION(store): `FlipwiseStore` opens its offline-first SQLite database on init.
    static func makeLive() -> AppModel {
        AppModel(store: FlipwiseStore())
    }

    // MARK: - Reactive state

    /// INTEGRATION(store): observable collections and values on `FlipwiseStore`.
    var rawDecks: [Deck] { store.decks }
    var rawCards: [Card] { store.cards }
    var rawNotes: [NoteDocument] { store.notes }
    var settings: UserSettings { store.settings }
    var puppy: PuppyState { store.puppy }
    var insights: InsightMetrics { store.insights }
    var syncState: SyncState { store.syncState }
    /// INTEGRATION(store): subject summaries (names come from Core's `Subject` records).
    var rawSubjects: [SubjectSummary] { store.subjects }

    // MARK: - Settings accessors (verified UserSettings fields)

    var dailyNewLimit: Int { settings.dailyNewLimit }
    /// `nil` in Core means "no review cap".
    var dailyReviewLimit: Int { settings.dailyReviewLimit ?? 9_999 }
    var gameModeEnabled: Bool { settings.gameModeEnabled }
    var hapticsEnabled: Bool { settings.hapticsEnabled }
    var reduceMotionOverride: Bool { settings.reduceMotionOverride == true }

    /// Optional review cap for the Settings form.
    var reviewCap: Int? {
        get { settings.dailyReviewLimit }
        set { updateSettings { $0.dailyReviewLimit = newValue } }
    }

    var preferredColorScheme: ColorScheme? {
        switch settings.themeMode {
        case .system: nil
        case .light: .light
        case .dark, .black: .dark
        }
    }

    var themeChoice: ThemeChoice {
        switch settings.themeMode {
        case .system: .system
        case .light: .light
        case .dark: .dark
        case .black: .black
        }
    }

    func setTheme(_ choice: ThemeChoice) {
        updateSettings { s in
            switch choice {
            case .system: s.themeMode = .system
            case .light: s.themeMode = .light
            case .dark: s.themeMode = .dark
            case .black: s.themeMode = .black
            }
        }
    }

    /// Easy Days weight for a Calendar weekday index (0 = Sunday … 6 = Saturday).
    func easyDayWeight(weekday index: Int) -> Double {
        (settings.easyDays[Self.weekday(index)] ?? .normal).weight
    }

    func setEasyDayWeight(_ weight: Double, weekday index: Int) {
        let level: EasyDayLevel = weight >= 0.99 ? .normal : weight >= 0.49 ? .reduced : .minimum
        updateSettings { $0.easyDays[Self.weekday(index)] = level }
    }

    private static func weekday(_ calendarIndex: Int) -> Weekday {
        switch calendarIndex {
        case 0: .sun
        case 1: .mon
        case 2: .tue
        case 3: .wed
        case 4: .thu
        case 5: .fri
        default: .sat
        }
    }

    /// INTEGRATION(store): persists + syncs the whole settings value.
    func updateSettings(_ mutate: (inout UserSettings) -> Void) {
        var copy = store.settings
        mutate(&copy)
        let next = copy
        Task {
            do {
                try await store.updateSettings(next)
                publishWidgetSnapshot()
            } catch {
                show(error: error)
            }
        }
    }

    /// Typed binding into a settings field for forms.
    func settingBinding<Value>(_ keyPath: WritableKeyPath<UserSettings, Value>) -> Binding<Value> {
        Binding(
            get: { self.store.settings[keyPath: keyPath] },
            set: { newValue in self.updateSettings { $0[keyPath: keyPath] = newValue } }
        )
    }

    // MARK: - Subject summary construction

    /// INTEGRATION(store): `SubjectSummary` public init in contract field order.
    func makeSubjectSummary(
        id: String, name: String, dueCount: Int, newCount: Int,
        totalCount: Int, masteryRatio: Double, decks: [Deck]
    ) -> SubjectSummary {
        SubjectSummary(
            id: id, name: name, dueCount: dueCount, newCount: newCount,
            totalCount: totalCount, masteryRatio: masteryRatio, decks: decks
        )
    }

    // MARK: - Reviews

    /// Live interval labels for all four ratings from Core's FSRS v6 scheduler (ts-fsrs labels).
    func intervalPreviews(for card: Card) -> [Rating: String] {
        let scheduler = FSRSScheduler(maximumInterval: settings.maximumInterval)
        return scheduler.preview(
            card.memory,
            at: now,
            retention: settings.requestRetention,
            fuzz: settings.enableFuzz
        ).labels
    }

    /// INTEGRATION(store): records a review (FSRS step + ReviewLog + paws) through the store.
    func review(_ card: Card, rating: Rating, durationMs: Int) async {
        do {
            try await store.review(cardId: card.id, rating: rating, durationMs: durationMs)
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    /// INTEGRATION(store): reverts the most recent review log entry.
    func undoLastReview() async {
        do {
            try await store.undoLastReview()
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    // MARK: - Cards

    /// A natively authored card (Core's public `Card` init; scheduling fields start fresh).
    func newCard(deckId: String, front: String, back: String, tags: [String]) -> Card {
        let stamp = Date.now
        return Card(
            id: UUID().uuidString.lowercased(),
            deckId: deckId,
            front: front,
            back: back,
            tags: tags,
            state: .new,
            due: stamp,
            stability: 0,
            difficulty: 0,
            elapsedDays: 0,
            scheduledDays: 0,
            reps: 0,
            lapses: 0,
            lastReview: nil,
            flag: .none,
            suspended: false,
            buriedUntil: nil,
            createdAt: stamp,
            updatedAt: stamp,
            deletedAt: nil
        )
    }

    /// INTEGRATION(store): LWW upsert (tombstone when `deletedAt` is set).
    func save(_ card: Card) async {
        var next = card
        next.updatedAt = .now
        do {
            try await store.upsertCard(next)
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    func save(cards list: [Card]) async {
        for card in list { await save(card) }
    }

    // MARK: - Decks

    /// A new deck with Core's `subjectId/lectureId` id scheme (shared with the web and MCP).
    func newDeck(name: String, subjectId: String?, parentDeckId: String? = nil) -> Deck {
        let stamp = Date.now
        let subject = subjectId ?? "unsorted"
        return Deck(
            id: Deck.makeId(subjectId: subject, lectureId: Deck.makeLectureId(title: name)),
            name: name,
            subjectId: subject,
            parentDeckId: parentDeckId,
            description: nil,
            createdAt: stamp,
            updatedAt: stamp,
            deletedAt: nil,
            newCardsPerDay: nil,
            maxReviewsPerDay: nil,
            sortOrder: (decks.map(\.sortOrder).max() ?? 0) + 1
        )
    }

    /// INTEGRATION(store): LWW upsert.
    func save(_ deck: Deck) async {
        var next = deck
        next.updatedAt = .now
        do { try await store.upsertDeck(next) } catch { show(error: error) }
    }

    // MARK: - Notes

    /// INTEGRATION(store): `NoteDocument` public init in contract field order.
    func newNote(title: String, subject: String?, markdown: String = "", linkedDeckId: String? = nil) -> NoteDocument {
        let stamp = Date.now
        return NoteDocument(
            id: UUID().uuidString.lowercased(),
            title: title,
            subject: subject,
            markdown: markdown,
            sourceName: nil,
            linkedDeckId: linkedDeckId,
            createdAt: stamp,
            updatedAt: stamp,
            deletedAt: nil
        )
    }

    /// INTEGRATION(store): LWW upsert.
    func save(_ note: NoteDocument) async {
        var next = note
        next.updatedAt = .now
        do { try await store.upsertNote(next) } catch { show(error: error) }
    }

    // MARK: - Backup & import (contract: BackupService)

    /// INTEGRATION(store): lossless JSON export of the whole library.
    func exportBackup() async -> Data? {
        do { return try await BackupService.exportJSON(from: store) } catch { show(error: error); return nil }
    }

    /// INTEGRATION(store): lossless JSON import (LWW merge with tombstones).
    func importBackup(_ data: Data) async {
        do {
            try await BackupService.importJSON(data, into: store)
            publishWidgetSnapshot()
            flash("Backup imported")
        } catch { show(error: error) }
    }

    /// INTEGRATION(store): Anki `.apkg` import.
    func importAnkiPackage(at url: URL) async {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            try await BackupService.importAnkiPackage(at: url, into: store)
            publishWidgetSnapshot()
            flash("Anki deck imported")
        } catch { show(error: error) }
    }

    // MARK: - Sync (contract: SyncEngine)

    /// INTEGRATION(store): one sync pass (LWW + tombstones + puppy ledger).
    func syncNow() async {
        do {
            try await store.syncNow()
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    /// Whether Firebase is configured in this build (GoogleService-Info.plist bundled).
    var isFirebaseConfigured: Bool {
        Bundle.main.url(forResource: "GoogleService-Info", withExtension: "plist") != nil
    }

    // MARK: - Puppy ledger (append-only users/{uid}/puppy/{eventId})

    /// INTEGRATION(store): appends one ledger event; the store replays it into `puppy`.
    func appendPuppyEvent(_ event: PuppyEvent) async throws {
        try await store.appendPuppyEvent(event)
        publishWidgetSnapshot()
    }

    private static func ledgerEventId() -> String { UUID().uuidString.lowercased() }
    private static var ledgerNow: Int { Int(Date.now.millis) }

    /// Wires FlipwiseGame's callbacks to ledger writes. Petting and treats stay local and free.
    var puppyActions: PuppyActions {
        PuppyActions(
            rename: { [weak self] name in
                guard let self else { return }
                let event = PuppyEvent.adopt(id: Self.ledgerEventId(), at: Self.ledgerNow, breed: self.puppy.breed, name: name)
                Task { do { try await self.appendPuppyEvent(event) } catch { self.show(error: error) } }
            },
            selectBreed: { [weak self] breed in
                guard let self else { return }
                let event = PuppyEvent.adopt(id: Self.ledgerEventId(), at: Self.ledgerNow, breed: breed, name: self.puppy.name)
                self.updateSettings { $0.selectedPuppyBreed = breed }
                Task { do { try await self.appendPuppyEvent(event) } catch { self.show(error: error) } }
            },
            unlockAndWear: { [weak self] accessory in
                guard let self else { return }
                guard let slot = accessory.slot.coreSlot else { throw PuppyWardrobeError.unavailable("This accessory can't be worn yet.") }
                guard self.puppy.pawsBalance >= accessory.price else {
                    throw PuppyWardrobeError.insufficientPaws(needed: accessory.price - self.puppy.pawsBalance)
                }
                let at = Self.ledgerNow
                let purchase = PuppyEvent.purchase(id: Self.ledgerEventId(), at: at, itemId: accessory.id, itemKind: .cosmetic, price: accessory.price)
                let equip = PuppyEvent.equip(id: Self.ledgerEventId(), at: at + 1, slot: slot, itemId: accessory.id)
                Task {
                    do {
                        try await self.appendPuppyEvent(purchase)
                        try await self.appendPuppyEvent(equip)
                    } catch { self.show(error: error) }
                }
            },
            wear: { [weak self] accessory in
                guard let self else { return }
                guard self.puppy.ownedAccessoryIds.contains(accessory.id) else { throw PuppyWardrobeError.notOwned }
                guard let slot = accessory.slot.coreSlot else { throw PuppyWardrobeError.unavailable("This accessory can't be worn yet.") }
                let event = PuppyEvent.equip(id: Self.ledgerEventId(), at: Self.ledgerNow, slot: slot, itemId: accessory.id)
                Task { do { try await self.appendPuppyEvent(event) } catch { self.show(error: error) } }
            },
            takeOff: { [weak self] accessory in
                guard let self else { return }
                guard let slot = accessory.slot.coreSlot else { return }
                let event = PuppyEvent.equip(id: Self.ledgerEventId(), at: Self.ledgerNow, slot: slot, itemId: nil)
                Task { do { try await self.appendPuppyEvent(event) } catch { self.show(error: error) } }
            }
        )
    }

    /// The stage model FlipwiseGame renders.
    var puppyStageModel: PuppyStageModel {
        PuppyStageModel(state: puppy)
    }

    // MARK: - Widgets (FlipwiseWidgets/Shared is compiled into the app target)

    /// Writes the App Group snapshot; `save` only reloads timelines when something visible changed.
    func publishWidgetSnapshot() {
        try? WidgetSnapshotStore.shared.save(WidgetSnapshot(
            dueCount: dueTodayCount,
            currentStreak: insights.currentStreak,
            reviewedToday: insights.totalReviewedToday,
            puppyBreed: WidgetPuppyBreed(id: puppy.breed.rawValue),
            puppyName: puppy.name,
            pawsBalance: puppy.pawsBalance,
            gameModeEnabled: settings.gameModeEnabled,
            equippedAccessoryIDs: Array(puppy.equippedAccessories.values)
        ))
    }

    /// A route a widget / App Intent stored before the app could receive the URL (cold launch).
    func consumePendingWidgetRoute() -> URL? {
        WidgetSnapshotStore.shared.consumePendingRoute()
    }
}

// MARK: - Theme choice (app-side mirror of UserSettings.themeMode)

enum ThemeChoice: String, CaseIterable, Identifiable, Sendable {
    case system, light, dark, black
    var id: String { rawValue }
    var label: String {
        switch self {
        case .system: "Auto"
        case .light: "Light"
        case .dark: "Dark"
        case .black: "Black"
        }
    }
}

// MARK: - FlipwiseGame views

/// FlipwiseGame views read `.puppyGame(_:actions:)` from the environment (injected once in
/// `FlipwiseApp`). Wrapped here so signature changes stay local.
enum GameBridge {
    @MainActor
    static func homeStage(model: AppModel) -> some View {
        PuppyHomeStageView(hapticsEnabled: model.hapticsEnabled, reduceMotionOverride: model.reduceMotionOverride)
    }

    @MainActor
    static func styleSheet(model: AppModel) -> some View {
        PuppyStyleSheetView(hapticsEnabled: model.hapticsEnabled)
    }

    /// Includes its own "Game mode" toggle, breed picker and name field.
    @MainActor
    static func settingsSection(model: AppModel) -> some View {
        PuppySettingsSectionView(
            gameModeEnabled: model.settingBinding(\.gameModeEnabled),
            puppyName: Binding(
                get: { model.puppy.name },
                set: { model.puppyActions.rename($0) }
            ),
            breed: Binding(
                get: { model.puppy.breed },
                set: { model.puppyActions.selectBreed($0) }
            ),
            equipped: model.puppy.equippedAccessories
        )
    }

    @MainActor
    static func companionPreview(model: AppModel, size: CGFloat? = nil) -> some View {
        PuppyCompanionPreview(state: model.puppy, showsName: true, size: size)
    }

    /// Preview of a breed the user hasn't adopted yet (onboarding).
    @MainActor
    static func breedPreview(_ breed: PuppyBreed, size: CGFloat? = nil) -> some View {
        PuppyCompanionPreview(breed: breed, size: size)
    }
}

extension View {
    /// Supplies the puppy + ledger actions to every FlipwiseGame view below.
    @MainActor
    func flipwisePuppyEnvironment(_ model: AppModel) -> some View {
        puppyGame(model.puppyStageModel, actions: model.puppyActions)
    }
}
