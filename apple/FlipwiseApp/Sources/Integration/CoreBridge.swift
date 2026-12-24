import Foundation
import SwiftUI
import FlipwiseCore
import FlipwiseGame

// ─────────────────────────────────────────────────────────────────────────────
// CoreBridge — the single integration seam connecting FlipwiseApp to
// FlipwiseCore (`FlipwiseStore`, `FSRSScheduler`, `BackupService`,
// `AnkiPackageImporter`, `PuppyLedgerEngine`), FlipwiseGame (`PuppyHomeStageView`,
// `PuppyStyleSheetView`, `PuppySettingsSectionView`, `PuppyCompanionPreview`),
// and FlipwiseWidgets (`WidgetSnapshotStore`).
// ─────────────────────────────────────────────────────────────────────────────

extension AppModel {
    // MARK: - Store construction

    /// Opens the persistent offline-first SQLite store in Application Support, falling back to an
    /// in-memory store if disk initialisation ever fails.
    static func makeLive() -> AppModel {
        do {
            let dbURL = try FlipwiseStore.defaultDatabaseURL()
            let store = try FlipwiseStore(databasePath: dbURL.path)
            return AppModel(store: store)
        } catch {
            let fallback = try! FlipwiseStore.inMemory()
            let model = AppModel(store: fallback)
            model.show(error: error)
            return model
        }
    }

    // MARK: - Reactive state

    var rawDecks: [Deck] { store.decks }
    var rawCards: [Card] { store.cards }
    var rawNotes: [NoteDocument] { store.notes }
    var settings: UserSettings { store.settings }
    var puppy: PuppyState { store.puppy }
    var insights: InsightMetrics { store.insights }
    var syncState: SyncState { store.syncState }
    var rawSubjects: [SubjectSummary] { store.subjectSummaries }

    // MARK: - Settings accessors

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

    /// Persists settings atomically and keeps the puppy ledger's game mode in sync when toggled.
    func updateSettings(_ mutate: (inout UserSettings) -> Void) {
        let previousGameMode = store.settings.gameModeEnabled
        var next = store.settings
        mutate(&next)
        do {
            try store.setSettings(next)
            if next.gameModeEnabled != previousGameMode {
                if next.gameModeEnabled {
                    if !store.puppy.isAdopted {
                        try store.adoptPuppy(breed: next.selectedPuppyBreed, name: store.puppy.name)
                    } else if store.puppy.mode != .game {
                        try store.setGameMode(.game)
                    }
                } else if store.puppy.isAdopted, store.puppy.mode != .classic {
                    try store.setGameMode(.classic)
                }
            }
            publishWidgetSnapshot()
        } catch {
            show(error: error)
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

    /// Live interval labels for all four ratings from Core's FSRS v6 scheduler (including load
    /// balancing and Easy Days when enabled).
    func intervalPreviews(for card: Card) -> [Rating: String] {
        store.previewRatings(for: card.id, at: now).labels
    }

    /// Records a review (FSRS step + ReviewEvent + paws) through the store and returns the event ID.
    @discardableResult
    func review(_ card: Card, rating: Rating, durationMs: Int) async -> String? {
        do {
            let result = try store.recordReview(cardId: card.id, rating: rating, durationMs: durationMs)
            publishWidgetSnapshot()
            return result.event.id
        } catch {
            show(error: error)
            return nil
        }
    }

    /// Reverts a specific recorded review event (or the most recent review when `eventId` is nil).
    func undoReview(eventId: String? = nil) async {
        do {
            if let eventId {
                _ = try store.undoReview(eventId: eventId)
            } else {
                _ = try store.undoLastReview()
            }
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    /// Reverts the most recent review log entry.
    func undoLastReview() async {
        await undoReview(eventId: nil)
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

    /// LWW upsert (tombstone when `deletedAt` is set).
    func save(_ card: Card) async {
        var next = card
        next.updatedAt = .now
        do {
            try store.upsertCard(next)
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    func save(cards list: [Card]) async {
        for card in list { await save(card) }
    }

    /// Buries a card until the next 04:00 study day rollover (sets both `buriedUntilDay` and `buriedUntil`).
    func buryCard(id cardId: String) {
        do {
            try store.buryCard(cardId: cardId)
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    // MARK: - Subjects & Decks

    /// Ensures a live Subject exists for `name` (creating one if needed) and returns its ID.
    func ensureSubjectId(named name: String) -> String? {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        do {
            return try store.ensureSubject(named: trimmed).id
        } catch {
            show(error: error)
            return Self.subjectId(forName: trimmed)
        }
    }

    /// A new deck with Core's `subjectId/lectureId` id scheme (shared with the web and MCP).
    func newDeck(name: String, subjectId: String?, parentDeckId: String? = nil) -> Deck {
        let stamp = Date.now
        let subject = subjectId ?? ensureSubjectId(named: "General") ?? Subject.makeId(name: "General")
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

    /// LWW upsert (tombstone when `deletedAt` is set).
    func save(_ deck: Deck) async {
        var next = deck
        next.updatedAt = .now
        do {
            try store.upsertDeck(next)
            publishWidgetSnapshot()
        } catch {
            show(error: error)
        }
    }

    /// Soft-deletes a deck and all of its descendant decks and cards atomically per deck.
    func deleteDeckTree(id deckId: String) {
        let tree = deckTree(deckId)
        do {
            for id in tree where store.deck(id: id) != nil {
                try store.deleteDeck(id: id, cascadeCards: true)
            }
            publishWidgetSnapshot()
            flash("Deck deleted")
        } catch {
            show(error: error)
        }
    }

    // MARK: - Notes

    /// Creates and immediately persists a note so navigation finds it synchronously.
    @discardableResult
    func createNote(title: String, subject: String?, markdown: String = "", linkedDeckId: String? = nil) -> NoteDocument? {
        do {
            return try store.createNote(
                title: title,
                subject: subject,
                markdown: markdown,
                sourceName: nil,
                linkedDeckId: linkedDeckId
            )
        } catch {
            show(error: error)
            return nil
        }
    }

    func newNote(title: String, subject: String?, markdown: String = "", linkedDeckId: String? = nil) -> NoteDocument {
        let stamp = Date.now
        return NoteDocument(
            id: NoteDocument.makeId(subjectId: subject ?? "", title: title),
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

    /// Upserts or soft-deletes a note synchronously on the store.
    func save(_ note: NoteDocument) async {
        var next = note
        next.updatedAt = .now
        do {
            try store.upsertNote(next)
        } catch {
            show(error: error)
        }
    }

    // MARK: - Backup & import

    /// Lossless `flipwise-backup` v1 JSON export of the whole library.
    func exportBackup() async -> Data? {
        store.exportBackup()
    }

    /// Lossless `flipwise-backup` v1 JSON import (merges with existing data).
    func importBackup(_ data: Data) async {
        do {
            _ = try store.importBackup(data, replaceExisting: false)
            publishWidgetSnapshot()
            flash("Backup imported")
        } catch {
            show(error: error)
        }
    }

    /// Anki `.apkg` import via `AnkiPackageImporter` in `FlipwiseCore`.
    func importAnkiPackage(at url: URL) async {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let data = try Data(contentsOf: url)
            let name = url.deletingPathExtension().lastPathComponent
            let report = try store.importAnkiPackage(data: data, packageName: name.isEmpty ? "Anki Import" : name)
            publishWidgetSnapshot()
            let added = report.new + report.updated
            flash(added > 0 ? "Imported \(plural(added, "note"))" : "Anki deck imported")
        } catch {
            show(error: error)
        }
    }

    // MARK: - Sync

    /// Runs one sync pass (LWW + tombstones + puppy ledger) when an account is bound.
    /// Quiet no-op in local/offline mode unless `surfaceUnconfiguredError` is requested.
    func syncNow(surfaceUnconfiguredError: Bool = false) async {
        guard store.isSyncBound else {
            if surfaceUnconfiguredError {
                show(error: CloudError.notConfigured)
            }
            return
        }
        do {
            _ = try await store.syncNow()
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

    private func ensurePuppyAdopted(breed: PuppyBreed? = nil, name: String? = nil) throws {
        guard !store.puppy.isAdopted else { return }
        try store.adoptPuppy(
            breed: breed ?? store.settings.selectedPuppyBreed,
            name: name ?? store.puppy.name
        )
    }

    private func mapPuppyError(_ error: Error, price: Int = 0) -> Error {
        guard let rejection = error as? PuppyRejection else { return error }
        switch rejection {
        case .insufficientBalance:
            return PuppyWardrobeError.insufficientPaws(needed: max(1, price - store.puppy.pawsBalance))
        case .notOwned:
            return PuppyWardrobeError.notOwned
        case .alreadyAdopted, .noPuppy, .unknownItem, .alreadyOwned, .invalidAction:
            return PuppyWardrobeError.unavailable(rejection.message)
        }
    }

    /// Wires FlipwiseGame's callbacks directly to `FlipwiseStore` ledger mutations and local
    /// free interaction counters.
    var puppyActions: PuppyActions {
        PuppyActions(
            rename: { [weak self] name in
                guard let self else { return }
                do {
                    if !self.store.puppy.isAdopted {
                        try self.store.adoptPuppy(breed: self.store.settings.selectedPuppyBreed, name: name)
                    } else {
                        try self.store.renamePuppy(name)
                    }
                    self.publishWidgetSnapshot()
                } catch {
                    self.show(error: error)
                }
            },
            selectBreed: { [weak self] breed in
                guard let self else { return }
                do {
                    if !self.store.puppy.isAdopted {
                        try self.store.adoptPuppy(breed: breed, name: self.store.puppy.name)
                    } else {
                        try self.store.switchPuppyBreed(breed)
                    }
                    self.publishWidgetSnapshot()
                } catch {
                    self.show(error: error)
                }
            },
            unlockAndWear: { [weak self] accessory in
                guard let self else { return }
                do {
                    try self.ensurePuppyAdopted()
                    try self.store.unlockAndEquipAccessory(id: accessory.id)
                    self.publishWidgetSnapshot()
                } catch {
                    throw self.mapPuppyError(error, price: accessory.price)
                }
            },
            wear: { [weak self] accessory in
                guard let self else { return }
                do {
                    try self.ensurePuppyAdopted()
                    try self.store.equipAccessory(id: accessory.id)
                    self.publishWidgetSnapshot()
                } catch {
                    throw self.mapPuppyError(error)
                }
            },
            takeOff: { [weak self] accessory in
                guard let self else { return }
                guard let slot = accessory.slot.coreSlot else { return }
                do {
                    try self.ensurePuppyAdopted()
                    try self.store.unequipAccessory(slot: slot)
                    self.publishWidgetSnapshot()
                } catch {
                    throw self.mapPuppyError(error)
                }
            },
            didPet: { [weak self] in
                guard let self else { return }
                try? self.store.petPuppy()
            },
            didGiveTreat: { [weak self] in
                guard let self else { return }
                try? self.store.giveFreeTreat()
            }
        )
    }

    /// The stage model FlipwiseGame renders.
    var puppyStageModel: PuppyStageModel {
        PuppyStageModel(state: puppy, pawsEarnedToday: puppy.pawsEarnedToday)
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
