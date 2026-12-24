import Foundation
import Observation

/// Errors raised by `FlipwiseStore` mutations.
public enum StoreError: Error, Sendable, Hashable, LocalizedError {
    case subjectNotFound(String)
    case deckNotFound(String)
    case cardNotFound(String)
    case noteNotFound(String)
    case emptyName
    case invalidOperation(String)

    public var errorDescription: String? {
        switch self {
        case .subjectNotFound(let id): "Subject not found: \(id)"
        case .deckNotFound(let id): "Deck not found: \(id)"
        case .cardNotFound(let id): "Card not found: \(id)"
        case .noteNotFound(let id): "Note not found: \(id)"
        case .emptyName: "Name cannot be empty."
        case .invalidOperation(let m): m
        }
    }
}

/// Main-actor observable store backing Flipwise on iOS, iPadOS, and macOS.
///
/// Owns the local SQLite database (`FlipwiseDatabase`), derives all FSRS scheduling states by
/// replaying the canonical review log (`FSRSScheduler`), replays the append-only puppy ledger
/// (`PuppyLedgerEngine`), computes insights (`InsightsEngine`), drives cloud sync (`SyncEngine`),
/// and exports/imports lossless JSON backups (`BackupService`).
@MainActor
@Observable
public final class FlipwiseStore {
    // MARK: Observable state

    public private(set) var subjects: [Subject] = []
    public private(set) var decks: [Deck] = []
    public private(set) var cards: [Card] = []
    public private(set) var deletedSubjects: [Subject] = []
    public private(set) var deletedDecks: [Deck] = []
    public private(set) var deletedCards: [Card] = []
    public private(set) var reviewEvents: [ReviewEvent] = []
    public private(set) var reviewLogs: [ReviewLog] = []
    public private(set) var notes: [NoteDocument] = []
    public private(set) var settings: UserSettings = .default
    public private(set) var puppy: PuppyState = .empty
    public private(set) var insights: InsightMetrics = .empty
    public private(set) var subjectSummaries: [SubjectSummary] = []
    public private(set) var syncState: SyncState = .idle
    public private(set) var activeSession: StudySessionState?
    public private(set) var boundAccountId: String?
    public private(set) var lastError: String?

    // MARK: Dependencies & internal state

    public let database: FlipwiseDatabase
    public var calendar: StudyCalendar {
        didSet { refreshDerivedState() }
    }

    public var scheduler: FSRSScheduler {
        FSRSScheduler(calendar: calendar, maximumInterval: settings.maximumInterval)
    }

    public var deviceId: String { ledger.deviceId }

    public var pendingSyncCount: Int {
        SyncMerge.pendingCount(currentSyncSnapshot())
    }

    public var isSyncBound: Bool { boundAccountId != nil }

    private var ledger: SyncLedger
    private var records: [RecordKey: StoredRecord]
    private var settingsSynced: Bool
    private var allNotes: [String: NoteDocument]
    private var puppyRecords: [String: (event: PuppyEvent, confirmed: Bool)]
    private var puppyLedger: PuppyLedgerState = PuppyLedgerState()
    private var interactions: PuppyInteractions
    private var uidMetas: [String: UidMeta]
    private var mediaIndex: [String: String]
    private var demoStudy: JSONValue
    private var showDemo: Bool?
    private var fsrsStates: [String: FSRSCard] = [:]
    private var fsrsElapsed: [String: Int] = [:]
    private var revision: Int = 0
    private var syncEngine: SyncEngine?
    private let clock: @Sendable () -> Date

    // MARK: Initialisation

    /// Opens a persistent SQLite database at `databasePath` (or an in-memory database when `nil`).
    public init(
        databasePath: String?,
        calendar: StudyCalendar = .current,
        deviceId: String = UUID().uuidString.lowercased(),
        clock: @escaping @Sendable () -> Date = { Date() }
    ) throws {
        self.database = try FlipwiseDatabase(path: databasePath)
        self.calendar = calendar
        self.clock = clock

        let loaded = try database.load(defaultDeviceId: deviceId)
        self.ledger = loaded.ledger
        self.boundAccountId = loaded.binding
        self.records = loaded.records
        self.reviewEvents = loaded.events
        self.settings = loaded.settings
        self.settingsSynced = loaded.settingsSynced
        self.allNotes = Dictionary(loaded.notes.map { ($0.id, $0) }, uniquingKeysWith: { _, latest in latest })
        self.puppyRecords = loaded.puppyEvents
        self.interactions = loaded.interactions
        self.uidMetas = loaded.uidMeta
        self.mediaIndex = loaded.mediaIndex
        self.demoStudy = loaded.demoStudy ?? ["courses": [:], "lectures": [:]]
        self.showDemo = loaded.showDemo

        rebuildAllDerivedState()
    }

    /// Creates an in-memory store for SwiftUI Previews and unit tests.
    public static func inMemory(
        seedStarter: Bool = false,
        starterSubjectIds: Set<String>? = nil,
        calendar: StudyCalendar = .current,
        deviceId: String = "preview-device",
        clock: @escaping @Sendable () -> Date = { Date() }
    ) throws -> FlipwiseStore {
        let store = try FlipwiseStore(databasePath: nil, calendar: calendar, deviceId: deviceId, clock: clock)
        if seedStarter {
            _ = try store.seedStarterPack(subjectIds: starterSubjectIds)
        }
        return store
    }

    /// The default on-disk SQLite location in Application Support (`Flipwise/flipwise.sqlite`).
    public static func defaultDatabaseURL() throws -> URL {
        let base = try FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )
        let dir = base.appendingPathComponent("Flipwise", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("flipwise.sqlite")
    }

    // MARK: Lookup helpers

    public func subject(id: String) -> Subject? { subjects.first { $0.id == id } }
    public func deck(id: String) -> Deck? { decks.first { $0.id == id } }
    public func card(id: String) -> Card? { cards.first { $0.id == id } }
    public func note(id: String) -> NoteDocument? { notes.first { $0.id == id } }

    public func decks(inSubject subjectId: String) -> [Deck] {
        decks.filter { $0.subjectId == subjectId }
    }

    public func cards(inDeck deckId: String) -> [Card] {
        cards.filter { $0.deckId == deckId }
    }

    public func cards(inSubject subjectId: String) -> [Card] {
        cards.filter { $0.subjectId == subjectId }
    }

    public func mediaData(filename: String) -> Data? {
        database.mediaBytes(filename: filename)
    }

    // MARK: Starter deck seeding & package import

    /// Imports the bundled AI & Robotics starter set (all subjects or a selected subset).
    @discardableResult
    public func seedStarterPack(subjectIds: Set<String>? = nil) throws -> ImportReport {
        let (_, package) = try StarterPack.loadBundled(subjectIds: subjectIds)
        return try importPackage(package, includeProgress: false)
    }

    /// Seeds the starter pack only when the store currently has no live subjects, decks, or cards.
    @discardableResult
    public func seedStarterPackIfEmpty(subjectIds: Set<String>? = nil) throws -> ImportReport? {
        guard subjects.isEmpty && decks.isEmpty && cards.isEmpty else { return nil }
        return try seedStarterPack(subjectIds: subjectIds)
    }

    /// Merges an `ImportPackage` into the store (records, optional review log, and media blobs).
    @discardableResult
    public func importPackage(_ package: ImportPackage, includeProgress: Bool = false) throws -> ImportReport {
        let now = clock()
        let existingPayloads = liveRecordPayloads()
        let learnedIds = Set(fsrsStates.keys)
        let (mergedPayloads, initialReport) = ImportPackage.mergeImport(
            existing: existingPayloads,
            incoming: package,
            learnedCardIds: learnedIds,
            includeProgress: includeProgress
        )
        var report = initialReport
        report.warnings.append(contentsOf: package.warnings)

        var snap = currentSyncSnapshot()
        var touched = Set<RecordKey>()

        for (key, data) in mergedPayloads {
            if SyncMerge.stamp(&snap, key: key, data: data, now: now.millis) {
                touched.insert(key)
            }
        }

        // Media blobs & manifests.
        var mediaWrites: [(filename: String, hash: String, bytes: Data)] = []
        if !package.media.isEmpty {
            let refMap = collectMediaReferences(from: snap.records)
            for (filename, bytes) in package.media {
                let hash = SHA256.hex(bytes)
                if mediaIndex[filename] != hash {
                    mediaWrites.append((filename, hash, bytes))
                    report.mediaAdded += 1
                }
                let manifest = MediaManifest.build(filename: filename, bytes: bytes, refs: refMap[filename] ?? [])
                let key = RecordKey(.media, filename)
                if SyncMerge.stamp(&snap, key: key, data: manifest.webValue.objectValue, now: now.millis) {
                    touched.insert(key)
                }
            }
        }

        // Optional Anki/import revlog.
        var addedEvents: [ReviewEvent] = []
        let oldEvents = reviewEvents
        var nextEvents = reviewEvents
        if includeProgress && !package.revlog.isEmpty {
            let existingIds = Set(reviewEvents.map(\.id))
            for e in package.revlog where !existingIds.contains(e.id) && (snap.ledger.tombs[e.id] ?? "").isEmpty {
                addedEvents.append(e)
            }
            if !addedEvents.isEmpty {
                nextEvents = SyncMerge.canonicalLog(reviewEvents + addedEvents)
                SyncMerge.stampEvents(&snap.ledger, added: addedEvents, removed: [], isSyncable: PuppyLedgerEngine.isSyncableReview)
                report.reviewsAdded = addedEvents.count
            }
        }

        try database.sqlite.transaction {
            if !touched.isEmpty {
                try database.saveRecords(touched.compactMap { snap.records[$0] })
            }
            for item in mediaWrites {
                try database.putMedia(filename: item.filename, hash: item.hash, bytes: item.bytes)
            }
            if !addedEvents.isEmpty {
                try database.syncEvents(from: oldEvents, to: nextEvents)
                try database.saveLedger(snap.ledger)
            }
        }

        records = snap.records
        ledger = snap.ledger
        reviewEvents = nextEvents
        for item in mediaWrites { mediaIndex[item.filename] = item.hash }
        revision += 1
        rebuildAllDerivedState()
        return report
    }

    // MARK: Subject CRUD

    @discardableResult
    public func createSubject(
        name: String,
        collectionLabel: String? = nil,
        dailyNew: Int? = nil,
        study: StudyLimits? = nil,
        requireLectureRead: Bool = false
    ) throws -> Subject {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        let now = clock()
        var id = Subject.makeId(name: trimmed, collectionLabel: collectionLabel)
        if records[RecordKey(.subject, id)]?.isLive == true {
            id = "\(id)-\(UUID().uuidString.prefix(8).lowercased())"
        }
        let nextOrder = (subjects.map(\.sortOrder).max() ?? -1) + 1
        let subject = Subject(
            id: id,
            name: trimmed,
            collectionLabel: collectionLabel,
            dailyNew: dailyNew,
            study: study,
            requireLectureRead: requireLectureRead,
            sortOrder: nextOrder,
            createdAt: now,
            updatedAt: now
        )
        let key = RecordKey(.subject, id)
        let data = RecordCodec.encode(subject, base: records[key]?.data)
        try commitRecordMutations([(key, data)], now: now)
        return self.subject(id: id) ?? subject
    }

    public func updateSubject(_ subject: Subject) throws {
        let key = RecordKey(.subject, subject.id)
        guard let existing = records[key], existing.isLive else { throw StoreError.subjectNotFound(subject.id) }
        let trimmed = subject.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        var copy = subject
        copy.name = trimmed
        let data = RecordCodec.encode(copy, base: existing.data)
        try commitRecordMutations([(key, data)], now: clock())
    }

    public func deleteSubject(id: String, cascade: Bool = true) throws {
        let key = RecordKey(.subject, id)
        guard records[key]?.isLive == true else { throw StoreError.subjectNotFound(id) }
        var mutations: [(RecordKey, [String: JSONValue]?)] = [(key, nil)]
        var removedCardIds: [String] = []
        if cascade {
            for d in decks where d.subjectId == id {
                mutations.append((RecordKey(.deck, d.id), nil))
            }
            for c in cards where c.subjectId == id {
                mutations.append((RecordKey(.card, c.id), nil))
                removedCardIds.append(c.id)
            }
        }
        try commitRecordMutations(mutations, now: clock())
        for cid in removedCardIds { activeSession?.remove(cardId: cid) }
    }

    public func restoreSubject(id: String) throws {
        let key = RecordKey(.subject, id)
        guard let existing = records[key], existing.meta.del, let data = existing.data else {
            throw StoreError.subjectNotFound(id)
        }
        try commitRecordMutations([(key, data)], now: clock())
    }

    /// Finds an existing live subject matching `name` (case-insensitive) or creates one.
    @discardableResult
    public func ensureSubject(named name: String) throws -> Subject {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        if let existing = subjects.first(where: { $0.name.caseInsensitiveCompare(trimmed) == .orderedSame || $0.id == trimmed }) {
            return existing
        }
        return try createSubject(name: trimmed)
    }

    // MARK: Deck CRUD

    @discardableResult
    public func createDeck(
        name: String,
        subjectId: String? = nil,
        parentDeckId: String? = nil,
        description: String? = nil,
        newCardsPerDay: Int? = nil,
        maxReviewsPerDay: Int? = nil,
        studyPreset: String? = nil,
        targetDate: String? = nil
    ) throws -> Deck {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        let now = clock()
        let resolvedSubjectId: String
        let defaultGeneralId = Subject.makeId(name: "General")
        if let subjectId, !subjectId.isEmpty {
            resolvedSubjectId = subjectId
        } else if let existingDefault = subjects.first(where: { $0.id == defaultGeneralId || $0.name == "General" }) {
            resolvedSubjectId = existingDefault.id
        } else {
            let created = try createSubject(name: "General")
            resolvedSubjectId = created.id
        }

        var lectureId = Deck.makeLectureId(title: trimmed)
        var deckId = Deck.makeId(subjectId: resolvedSubjectId, lectureId: lectureId)
        if records[RecordKey(.deck, deckId)]?.isLive == true {
            lectureId = "\(lectureId)-\(UUID().uuidString.prefix(8).lowercased())"
            deckId = Deck.makeId(subjectId: resolvedSubjectId, lectureId: lectureId)
        }

        let nextOrder = (decks.filter { $0.subjectId == resolvedSubjectId }.map(\.sortOrder).max() ?? -1) + 1
        let deck = Deck(
            id: deckId,
            name: trimmed,
            subjectId: resolvedSubjectId,
            parentDeckId: parentDeckId,
            description: description,
            createdAt: now,
            updatedAt: now,
            newCardsPerDay: newCardsPerDay,
            maxReviewsPerDay: maxReviewsPerDay,
            sortOrder: nextOrder,
            lectureId: lectureId,
            studyPreset: studyPreset,
            targetDate: targetDate
        )
        let key = RecordKey(.deck, deckId)
        let data = RecordCodec.encode(deck, base: records[key]?.data)
        try commitRecordMutations([(key, data)], now: now)
        return self.deck(id: deckId) ?? deck
    }

    public func updateDeck(_ deck: Deck) throws {
        let key = RecordKey(.deck, deck.id)
        guard let existing = records[key], existing.isLive else { throw StoreError.deckNotFound(deck.id) }
        let trimmed = deck.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        var copy = deck
        copy.name = trimmed
        let data = RecordCodec.encode(copy, base: existing.data)
        try commitRecordMutations([(key, data)], now: clock())
    }

    public func deleteDeck(id: String, cascadeCards: Bool = true) throws {
        let key = RecordKey(.deck, id)
        guard records[key]?.isLive == true else { throw StoreError.deckNotFound(id) }
        var mutations: [(RecordKey, [String: JSONValue]?)] = [(key, nil)]
        var removedCardIds: [String] = []
        if cascadeCards {
            for c in cards where c.deckId == id {
                mutations.append((RecordKey(.card, c.id), nil))
                removedCardIds.append(c.id)
            }
        }
        try commitRecordMutations(mutations, now: clock())
        for cid in removedCardIds { activeSession?.remove(cardId: cid) }
    }

    public func restoreDeck(id: String) throws {
        let key = RecordKey(.deck, id)
        guard let existing = records[key], existing.meta.del, let data = existing.data else {
            throw StoreError.deckNotFound(id)
        }
        try commitRecordMutations([(key, data)], now: clock())
    }

    /// Inserts a new deck, updates an existing one, or soft-deletes it when `deletedAt` is set.
    public func upsertDeck(_ deck: Deck) throws {
        let key = RecordKey(.deck, deck.id)
        if deck.deletedAt != nil {
            if records[key]?.isLive == true {
                try deleteDeck(id: deck.id, cascadeCards: false)
            }
            return
        }
        let trimmed = deck.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        var copy = deck
        copy.name = trimmed
        if let existing = records[key], existing.isLive {
            if let subjectId = copy.subjectId, !subjectId.isEmpty, subject(id: subjectId) == nil {
                _ = try ensureSubject(named: subjectId)
            }
            let data = RecordCodec.encode(copy, base: existing.data)
            try commitRecordMutations([(key, data)], now: clock())
            return
        }
        if let subjectId = copy.subjectId, !subjectId.isEmpty, subject(id: subjectId) == nil {
            let now = clock()
            let nextOrder = (subjects.map(\.sortOrder).max() ?? -1) + 1
            let sub = Subject(id: subjectId, name: subjectId, sortOrder: nextOrder, createdAt: now, updatedAt: now)
            let subKey = RecordKey(.subject, subjectId)
            try commitRecordMutations([(subKey, RecordCodec.encode(sub, base: records[subKey]?.data))], now: now)
        }
        let data = RecordCodec.encode(copy, base: records[key]?.data)
        try commitRecordMutations([(key, data)], now: clock())
    }

    // MARK: Card CRUD

    @discardableResult
    public func createCard(
        deckId: String,
        front: String,
        back: String,
        tags: [String] = [],
        flag: CardFlag = .none,
        source: String? = nil,
        guid: String? = nil,
        ord: Int = 0
    ) throws -> Card {
        guard let deck = self.deck(id: deckId) else { throw StoreError.deckNotFound(deckId) }
        let now = clock()
        let subject = deck.subjectId.flatMap { self.subject(id: $0) }
        let deckCards = cards.filter { $0.deckId == deckId }
        let path = BulkCards.deckPath(subject: subject, deck: deck, cardsInDeck: deckCards)

        let resolvedGuid: String
        if let guid, !guid.isEmpty {
            resolvedGuid = guid
        } else {
            let baseGuid = Card.makeGuid(deckPath: path, rawFront: front)
            let candidateId = Card.makeStableId(guid: baseGuid, ord: ord)
            if records[RecordKey(.card, candidateId)] != nil {
                resolvedGuid = Card.makeGuid(deckPath: path, rawFront: "\(front)\u{0}\(UUID().uuidString)")
            } else {
                resolvedGuid = baseGuid
            }
        }
        let id = Card.makeStableId(guid: resolvedGuid, ord: ord)
        let nextSort = (deckCards.map(\.sortOrder).max() ?? -1) + 1
        let nextPos = (cards.filter { $0.subjectId == deck.subjectId }.compactMap(\.queuePosition).max() ?? 0) + 1

        let card = Card(
            id: id,
            deckId: deckId,
            front: front,
            back: back,
            tags: tags,
            due: now,
            flag: flag,
            createdAt: now,
            updatedAt: now,
            guid: resolvedGuid,
            ord: ord,
            queuePosition: nextPos,
            source: source,
            deckPath: path,
            localId: id,
            sortOrder: nextSort
        )
        let key = RecordKey(.card, id)
        let data = RecordCodec.encode(card, base: records[key]?.data, calendar: calendar)
        try commitRecordMutations([(key, data)], now: now)
        return self.card(id: id) ?? card
    }

    public func updateCard(_ card: Card) throws {
        let key = RecordKey(.card, card.id)
        guard let existing = records[key], existing.isLive else { throw StoreError.cardNotFound(card.id) }
        let data = RecordCodec.encode(card, base: existing.data, calendar: calendar)
        try commitRecordMutations([(key, data)], now: clock())
    }

    public func deleteCard(id: String) throws {
        let key = RecordKey(.card, id)
        guard records[key]?.isLive == true else { throw StoreError.cardNotFound(id) }
        try commitRecordMutations([(key, nil)], now: clock())
        activeSession?.remove(cardId: id)
    }

    public func restoreCard(id: String) throws {
        let key = RecordKey(.card, id)
        guard let existing = records[key], existing.meta.del, let data = existing.data else {
            throw StoreError.cardNotFound(id)
        }
        try commitRecordMutations([(key, data)], now: clock())
    }

    /// Inserts a new card, updates an existing one, or soft-deletes it when `deletedAt` is set.
    public func upsertCard(_ card: Card) throws {
        let key = RecordKey(.card, card.id)
        if card.deletedAt != nil {
            if records[key]?.isLive == true {
                try deleteCard(id: card.id)
            }
            return
        }
        if let existing = records[key], existing.isLive {
            let data = RecordCodec.encode(card, base: existing.data, calendar: calendar)
            try commitRecordMutations([(key, data)], now: clock())
            return
        }
        guard let deck = self.deck(id: card.deckId) else { throw StoreError.deckNotFound(card.deckId) }
        var copy = card
        let subject = deck.subjectId.flatMap { self.subject(id: $0) }
        let deckCards = cards.filter { $0.deckId == card.deckId }
        if copy.deckPath == nil {
            copy.deckPath = BulkCards.deckPath(subject: subject, deck: deck, cardsInDeck: deckCards)
        }
        if copy.guid == nil {
            copy.guid = Card.makeGuid(deckPath: copy.deckPath ?? deck.name, rawFront: copy.front)
        }
        if copy.ord == nil { copy.ord = 0 }
        if copy.sortOrder == 0 && !deckCards.isEmpty {
            copy.sortOrder = (deckCards.map(\.sortOrder).max() ?? -1) + 1
        }
        if copy.queuePosition == nil {
            copy.queuePosition = (cards.filter { $0.subjectId == deck.subjectId }.compactMap(\.queuePosition).max() ?? 0) + 1
        }
        let data = RecordCodec.encode(copy, base: records[key]?.data, calendar: calendar)
        try commitRecordMutations([(key, data)], now: clock())
    }

    public func setCardFlag(cardId: String, flag: CardFlag) throws {
        guard var card = self.card(id: cardId) else { throw StoreError.cardNotFound(cardId) }
        card.flag = flag
        try updateCard(card)
    }

    public func setCardSuspended(cardId: String, suspended: Bool) throws {
        guard var card = self.card(id: cardId) else { throw StoreError.cardNotFound(cardId) }
        card.suspended = suspended
        try updateCard(card)
        if suspended { activeSession?.remove(cardId: cardId) }
    }

    public func buryCard(cardId: String, untilDay: String? = nil) throws {
        guard var card = self.card(id: cardId) else { throw StoreError.cardNotFound(cardId) }
        let targetDay = untilDay ?? StudyCalendar.shiftDateKey(calendar.studyDay(clock()), 1)
        card.buriedUntilDay = targetDay
        card.buriedUntil = calendar.startOfStudyDay(targetDay)
        try updateCard(card)
        activeSession?.remove(cardId: cardId)
    }

    public func unburyCard(cardId: String) throws {
        guard var card = self.card(id: cardId) else { throw StoreError.cardNotFound(cardId) }
        card.buriedUntilDay = nil
        card.buriedUntil = nil
        try updateCard(card)
    }

    @discardableResult
    public func applyBulkAction(_ action: BulkAction, to cardIds: Set<String>) throws -> [Card] {
        let now = clock()
        let changed = try BulkCards.apply(action, to: cardIds, cards: cards, decks: decks, subjects: subjects, now: now)
        guard !changed.isEmpty else { return [] }
        var mutations: [(RecordKey, [String: JSONValue]?)] = []
        for card in changed {
            let key = RecordKey(.card, card.id)
            if card.deletedAt != nil {
                mutations.append((key, nil))
                activeSession?.remove(cardId: card.id)
            } else {
                mutations.append((key, RecordCodec.encode(card, base: records[key]?.data, calendar: calendar)))
                if card.suspended { activeSession?.remove(cardId: card.id) }
            }
        }
        try commitRecordMutations(mutations, now: now)
        return changed
    }

    // MARK: Notes CRUD

    @discardableResult
    public func createNote(
        title: String,
        subject: String? = nil,
        markdown: String = "",
        sourceName: String? = nil,
        linkedDeckId: String? = nil
    ) throws -> NoteDocument {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw StoreError.emptyName }
        let now = clock()
        let subjectKey = subject ?? ""
        var id = NoteDocument.makeId(subjectId: subjectKey, title: trimmed)
        if let existing = allNotes[id], existing.deletedAt == nil {
            id = "src-\(SHA256.hex("\(subjectKey)::\(trimmed)::\(UUID().uuidString)").prefix(16))"
        }
        let note = NoteDocument(
            id: id,
            title: trimmed,
            subject: subject,
            markdown: NoteDocument.normalizeMarkdown(markdown),
            sourceName: sourceName,
            linkedDeckId: linkedDeckId,
            createdAt: now,
            updatedAt: now
        )
        try database.sqlite.transaction {
            try database.saveNote(note)
        }
        allNotes[note.id] = note
        refreshNotes()
        return note
    }

    public func updateNote(_ note: NoteDocument) throws {
        guard allNotes[note.id] != nil else { throw StoreError.noteNotFound(note.id) }
        var updated = note
        updated.markdown = NoteDocument.normalizeMarkdown(note.markdown)
        updated.updatedAt = clock()
        try database.sqlite.transaction {
            try database.saveNote(updated)
        }
        allNotes[updated.id] = updated
        refreshNotes()
    }

    /// Inserts a new note, updates an existing one, or soft-deletes it when `deletedAt` is set.
    public func upsertNote(_ note: NoteDocument) throws {
        if note.deletedAt != nil {
            if allNotes[note.id] != nil {
                try deleteNote(id: note.id, permanent: false)
            }
            return
        }
        var updated = note
        updated.markdown = NoteDocument.normalizeMarkdown(note.markdown)
        updated.updatedAt = clock()
        try database.sqlite.transaction {
            try database.saveNote(updated)
        }
        allNotes[updated.id] = updated
        refreshNotes()
    }

    public func deleteNote(id: String, permanent: Bool = false) throws {
        guard var existing = allNotes[id] else { throw StoreError.noteNotFound(id) }
        if permanent {
            try database.sqlite.transaction {
                try database.deleteNotePermanently(id: id)
            }
            allNotes.removeValue(forKey: id)
        } else {
            existing.deletedAt = clock()
            existing.updatedAt = existing.deletedAt!
            try database.sqlite.transaction {
                try database.saveNote(existing)
            }
            allNotes[id] = existing
        }
        refreshNotes()
    }

    // MARK: Search

    public func searchCards(query: String, at: Date? = nil) throws -> [Card] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return cards }
        let parsed = try SearchParser.parse(trimmed)
        let now = at ?? clock()
        let sched = scheduler
        let deckPaths = buildDeckPathMap()
        return cards.filter { card in
            let path = card.deckPath ?? deckPaths[card.deckId] ?? ""
            let target = SearchParser.target(for: card, deckPath: path, memory: fsrsStates[card.id], now: now, scheduler: sched)
            return parsed.matches(target)
        }
    }

    // MARK: Study queue, sessions & review recording

    public func studyQueue(options: StudySessionOptions = StudySessionOptions(), at: Date? = nil) -> [Card] {
        let now = at ?? clock()
        let today = calendar.studyDay(now)
        var scoped = cards
        if let subjectId = options.subjectId {
            scoped = scoped.filter { $0.subjectId == subjectId }
        }
        if let deckId = options.deckId {
            scoped = scoped.filter { $0.deckId == deckId }
        }
        if let rawQuery = options.query?.trimmingCharacters(in: .whitespacesAndNewlines), !rawQuery.isEmpty,
           let parsed = try? SearchParser.parse(rawQuery) {
            let sched = scheduler
            let deckPaths = buildDeckPathMap()
            scoped = scoped.filter { card in
                let path = card.deckPath ?? deckPaths[card.deckId] ?? ""
                let target = SearchParser.target(for: card, deckPath: path, memory: fsrsStates[card.id], now: now, scheduler: sched)
                return parsed.matches(target)
            }
        }

        let byId = Dictionary(scoped.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

        if options.studyMode == .cram {
            var pool = scoped.filter { $0.isStudyEligible(onStudyDay: today) }
            if !options.includeNew { pool = pool.filter { !$0.isNew } }
            switch options.order {
            case .scheduled:
                return pool
            case .dueFirst:
                return pool.sorted { a, b in a.due != b.due ? a.due < b.due : JS.utf16Less(a.id, b.id) }
            case .random:
                return pool.shuffled()
            }
        }

        let queueCards = makeQueueCards(from: scoped)
        let limits = currentQueueLimits(at: now)
        var scheduled = scheduler.queue(queueCards, events: reviewEvents, at: now, limits: limits)
        if !options.includeNew {
            scheduled = scheduled.filter { fsrsStates[$0.cardId] != nil }
        }
        var result = scheduled.compactMap { byId[$0.cardId] }
        switch options.order {
        case .scheduled:
            break
        case .dueFirst:
            result = result.filter { !$0.isNew }.sorted { a, b in a.due != b.due ? a.due < b.due : JS.utf16Less(a.id, b.id) }
        case .random:
            result.shuffle()
        }
        return result
    }

    @discardableResult
    public func startSession(options: StudySessionOptions = StudySessionOptions(), at: Date? = nil) -> StudySessionState {
        let now = at ?? clock()
        let queue = studyQueue(options: options, at: now).map(\.id)
        let session = StudySessionState(options: options, queue: queue, completedCount: 0, isFlipped: false, undoStack: [], startedAt: now, shownAt: now)
        activeSession = session
        return session
    }

    public func flipCurrentCard() {
        activeSession?.flip()
    }

    public func endSession() {
        activeSession = nil
    }

    /// Computes FSRS previews and button labels for all four ratings at a single timestamp.
    public func previewRatings(for cardId: String, at: Date? = nil) -> RatingPreview {
        let now = at ?? clock()
        let sched = scheduler
        let balance = settings.balanceOptions
        let opts: ScheduleOptions?
        if settings.enableFuzz && balance.isActive {
            let counts = settings.loadBalance ? sched.reviewDueCounts(fsrsStates, excluding: cardId) : nil
            opts = ScheduleOptions(balance: balance, dueCounts: counts)
        } else {
            opts = nil
        }
        return sched.preview(fsrsStates[cardId], at: now, retention: settings.requestRetention, fuzz: settings.enableFuzz, options: opts)
    }

    /// Records a review rating for `cardId`, updating FSRS state, puppy paw earnings, insights,
    /// and the durable sync outbox atomically.
    @discardableResult
    public func recordReview(
        cardId: String,
        rating: Rating,
        durationMs: Int = 0,
        at: Date? = nil,
        eventId: String? = nil
    ) throws -> (event: ReviewEvent, card: Card, pawsEarned: Int) {
        guard let existingCard = self.card(id: cardId) else { throw StoreError.cardNotFound(cardId) }
        let now = at ?? clock()
        let subject = self.subject(id: existingCard.subjectId)
        let qc = QueueCard(card: existingCard, dailyNew: subject?.dailyNew, fallbackPosition: existingCard.sortOrder)
        let sched = scheduler

        var latestByCard: [String: Date] = [:]
        if let last = reviewEvents.last(where: { $0.cardId == cardId })?.date {
            latestByCard[cardId] = last
        }

        let id = eventId ?? UUID().uuidString.lowercased()
        let event = sched.makeEvent(
            id: id,
            card: qc,
            rating: rating,
            states: fsrsStates,
            latestReviewAt: latestByCard,
            at: now,
            durationMs: max(0, durationMs),
            retention: settings.requestRetention,
            fuzz: settings.enableFuzz,
            balance: settings.balanceOptions
        )

        let pawsEarned = PuppyLedgerEngine.pawsForReview(reviewEvents, review: event, now: now, calendar: calendar)
        let nextEvents = SyncMerge.canonicalLog(reviewEvents + [event])
        var nextLedger = ledger
        SyncMerge.stampEvents(&nextLedger, added: [event], removed: [], isSyncable: PuppyLedgerEngine.isSyncableReview)

        try database.sqlite.transaction {
            try database.insertEvents([event])
            try database.saveLedger(nextLedger)
        }

        reviewEvents = nextEvents
        ledger = nextLedger
        revision += 1
        refreshReviewDependentState(at: now)

        let updatedCard = self.card(id: cardId) ?? existingCard

        // Advance active session if this card is at the head of the queue.
        if var session = activeSession, session.currentCardId == cardId {
            let requeue: Int?
            if updatedCard.state.isLearningPhase,
               updatedCard.due.millis <= now.millis + FSRSScheduler.learnAheadMs {
                requeue = min(3, max(1, session.queue.count - 1))
            } else {
                requeue = nil
            }
            session.answer(rating: rating, eventId: event.id, requeueAt: requeue, now: now)
            activeSession = session
        }

        return (event, updatedCard, pawsEarned)
    }

    /// Answers the current card in `activeSession` (supporting both standard and cram modes).
    @discardableResult
    public func answerCurrentCard(rating: Rating, at: Date? = nil) throws -> (event: ReviewEvent?, card: Card, pawsEarned: Int)? {
        guard let session = activeSession, let cardId = session.currentCardId, let card = self.card(id: cardId) else { return nil }
        let now = at ?? clock()
        let elapsed = max(0, Int((now.millis - session.shownAt.millis).rounded()))
        if session.options.studyMode == .cram {
            var next = session
            let requeue: Int? = (rating == .again) ? min(3, max(1, session.queue.count - 1)) : nil
            next.answer(rating: rating, eventId: nil, requeueAt: requeue, now: now)
            activeSession = next
            return (nil, card, 0)
        }
        let result = try recordReview(cardId: cardId, rating: rating, durationMs: elapsed, at: now)
        return (result.event, result.card, result.pawsEarned)
    }

    /// Removes and tombstones a specific review event by ID, replaying FSRS state and puppy paws.
    @discardableResult
    public func undoReview(eventId: String) throws -> Bool {
        guard let removed = reviewEvents.first(where: { $0.id == eventId }) else { return false }
        let nextEvents = SyncMerge.canonicalLog(reviewEvents.filter { $0.id != eventId })
        var nextLedger = ledger
        SyncMerge.stampEvents(&nextLedger, added: [], removed: [removed], isSyncable: PuppyLedgerEngine.isSyncableReview)
        try database.sqlite.transaction {
            try database.deleteEvents(ids: [eventId])
            try database.saveLedger(nextLedger)
        }
        reviewEvents = nextEvents
        ledger = nextLedger
        revision += 1
        refreshReviewDependentState()
        return true
    }

    /// Undoes the most recent answer in `activeSession` (or the latest review event if no session
    /// is active), removing and tombstoning the review event.
    @discardableResult
    public func undoLastReview() throws -> StudyUndoEntry? {
        if var session = activeSession, let entry = session.undo(now: clock()) {
            if let eventId = entry.eventId {
                _ = try undoReview(eventId: eventId)
            }
            activeSession = session
            return entry
        }
        guard let latest = reviewEvents.last else { return nil }
        _ = try undoReview(eventId: latest.id)
        return StudyUndoEntry(cardId: latest.cardId, eventId: latest.id, rating: latest.rating, queueBefore: [], completedBefore: 0)
    }

    // MARK: Settings

    public func updateSettings(_ mutate: (inout UserSettings) -> Void) throws {
        var next = settings
        mutate(&next)
        try setSettings(next)
    }

    public func setSettings(_ newSettings: UserSettings) throws {
        let now = clock()
        var snap = currentSyncSnapshot()
        let stamped = SyncMerge.stampSettings(&snap, newSettings, now: now.millis)
        try database.sqlite.transaction {
            try database.saveSettings(newSettings, synced: true)
            if stamped, let rec = snap.records[.settings] {
                try database.saveRecords([rec])
            }
        }
        settings = newSettings
        settingsSynced = true
        records = snap.records
        revision += 1
        refreshInsightsAndSummaries()
    }

    // MARK: Puppy actions

    /// Adopts the companion puppy (one-time) and enables game mode.
    public func adoptPuppy(breed: PuppyBreed, name: String = "", eventId: String? = nil) throws {
        let now = clock()
        let id = eventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.adopt(puppyLedger, breed: breed, name: name, now: Int(now.millis), id: id))
        try appendPuppyEvents(events, updateSettings: { s in
            s.gameModeEnabled = true
            s.selectedPuppyBreed = breed
        })
    }

    public func setGameMode(_ mode: GameMode, eventId: String? = nil) throws {
        let now = clock()
        let id = eventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.setMode(puppyLedger, mode: mode, now: Int(now.millis), id: id))
        try appendPuppyEvents(events, updateSettings: { s in
            s.gameModeEnabled = (mode == .game)
        })
    }

    public func switchPuppyBreed(_ breed: PuppyBreed, eventId: String? = nil) throws {
        let now = clock()
        let id = eventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.updatePuppy(puppyLedger, breed: breed, name: puppy.name, now: Int(now.millis), id: id))
        try appendPuppyEvents(events, updateSettings: { s in
            s.selectedPuppyBreed = breed
        })
    }

    public func renamePuppy(_ name: String, eventId: String? = nil) throws {
        let now = clock()
        let id = eventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.updatePuppy(puppyLedger, breed: puppy.breed, name: name, now: Int(now.millis), id: id))
        try appendPuppyEvents(events)
    }

    /// Unlocks and immediately equips an accessory in a single atomic transaction.
    public func unlockAndEquipAccessory(id itemId: String, purchaseEventId: String? = nil, equipEventId: String? = nil) throws {
        let now = clock()
        let pId = purchaseEventId ?? UUID().uuidString.lowercased()
        let eId = equipEventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.buyAndEquip(
            puppyLedger,
            itemId: itemId,
            earnedTotal: puppy.totalPawsEarned,
            now: Int(now.millis),
            purchaseId: pId,
            equipId: eId
        ))
        try appendPuppyEvents(events)
    }

    public func equipAccessory(id itemId: String, eventId: String? = nil) throws {
        let now = clock()
        let id = eventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.equip(puppyLedger, itemId: itemId, now: Int(now.millis), id: id))
        try appendPuppyEvents(events)
    }

    public func unequipAccessory(slot: PuppyAccessorySlot, eventId: String? = nil) throws {
        let now = clock()
        let id = eventId ?? UUID().uuidString.lowercased()
        let events = try unwrapPuppy(PuppyLedgerEngine.unequip(puppyLedger, slot: slot, now: Int(now.millis), id: id))
        try appendPuppyEvents(events)
    }

    /// Device-local petting interaction (never written to the cloud ledger).
    public func petPuppy() throws {
        let now = clock()
        let today = calendar.studyDay(now)
        var next = interactions.studyDay == today ? interactions : PuppyInteractions(studyDay: today)
        next.pets += 1
        next.lastInteractionAt = now
        try saveInteractions(next, now: now)
    }

    /// Device-local free treat interaction (never written to the cloud ledger).
    public func giveFreeTreat() throws {
        let now = clock()
        let today = calendar.studyDay(now)
        var next = interactions.studyDay == today ? interactions : PuppyInteractions(studyDay: today)
        next.treats += 1
        next.lastInteractionAt = now
        try saveInteractions(next, now: now)
    }

    private func saveInteractions(_ next: PuppyInteractions, now: Date) throws {
        try database.sqlite.transaction {
            try database.setMetaCodable("puppyInteractions", next)
        }
        interactions = next
        puppy = PuppyLedgerEngine.materialize(ledger: puppyLedger, reviews: reviewEvents, interactions: interactions, now: now, calendar: calendar)
    }

    private func unwrapPuppy(_ result: Result<[PuppyEvent], PuppyRejection>) throws -> [PuppyEvent] {
        switch result {
        case .success(let events): return events
        case .failure(let rejection): throw rejection
        }
    }

    private func appendPuppyEvents(_ events: [PuppyEvent], updateSettings mutate: ((inout UserSettings) -> Void)? = nil) throws {
        var nextSettings = settings
        mutate?(&nextSettings)
        let settingsChanged = nextSettings != settings

        try database.sqlite.transaction {
            for e in events {
                try database.savePuppyEvent(e, confirmed: false)
            }
            if settingsChanged {
                try database.saveSettings(nextSettings, synced: settingsSynced)
            }
        }
        for e in events {
            puppyRecords[e.id] = (e, false)
        }
        if settingsChanged { settings = nextSettings }
        refreshPuppyState()
    }

    // MARK: Backup export / import

    /// Exports the full library, review log, synced settings, notes, media, and puppy ledger as
    /// lossless `flipwise-backup` v1 JSON.
    public func exportBackup() -> Data {
        let payloads = liveRecordPayloads()
        var media: [String: Data] = [:]
        for filename in mediaIndex.keys {
            if let bytes = database.mediaBytes(filename: filename) {
                media[filename] = bytes
            }
        }
        let package: ImportPackage? = payloads.isEmpty && media.isEmpty
            ? nil
            : ImportPackage.materialize(records: payloads, packageName: "Flipwise", media: media)
        let backup = LibraryBackup(
            data: package,
            events: reviewEvents,
            settings: settings,
            showDemo: showDemo,
            demoStudy: demoStudy,
            sources: notes,
            puppyEvents: puppyLedger.ledger
        )
        return BackupService.encode(backup)
    }

    /// Restores (or merges) a `flipwise-backup` v1 JSON payload atomically.
    @discardableResult
    public func importBackup(_ data: Data, replaceExisting: Bool = true) throws -> LibraryBackup {
        let backup = try BackupService.decode(data)
        let now = clock()
        var snap = currentSyncSnapshot()
        var touched = Set<RecordKey>()

        let incomingDecomposed = backup.data?.decompose() ?? [:]
        if replaceExisting {
            for (key, rec) in snap.records where rec.isLive && key.collection != .settings && incomingDecomposed[key] == nil {
                if key.collection == .media && backup.data?.media[key.id] != nil { continue }
                if SyncMerge.stamp(&snap, key: key, data: nil, now: now.millis) {
                    touched.insert(key)
                }
            }
            for (key, payload) in incomingDecomposed {
                if SyncMerge.stamp(&snap, key: key, data: payload, now: now.millis) {
                    touched.insert(key)
                }
            }
        } else if let pkg = backup.data {
            let (merged, _) = ImportPackage.mergeImport(
                existing: liveRecordPayloads(),
                incoming: pkg,
                learnedCardIds: Set(fsrsStates.keys),
                includeProgress: true
            )
            for (key, payload) in merged {
                if SyncMerge.stamp(&snap, key: key, data: payload, now: now.millis) {
                    touched.insert(key)
                }
            }
        }

        // Media blobs.
        var mediaWrites: [(filename: String, hash: String, bytes: Data)] = []
        var mediaDeletes: [String] = []
        if let incomingMedia = backup.data?.media {
            let refs = collectMediaReferences(from: snap.records)
            for (filename, bytes) in incomingMedia {
                let hash = SHA256.hex(bytes)
                mediaWrites.append((filename, hash, bytes))
                let manifest = MediaManifest.build(filename: filename, bytes: bytes, refs: refs[filename] ?? [])
                let key = RecordKey(.media, filename)
                if SyncMerge.stamp(&snap, key: key, data: manifest.webValue.objectValue, now: now.millis) {
                    touched.insert(key)
                }
            }
            if replaceExisting {
                for existingFilename in mediaIndex.keys where incomingMedia[existingFilename] == nil {
                    mediaDeletes.append(existingFilename)
                }
            }
        } else if replaceExisting {
            mediaDeletes = Array(mediaIndex.keys)
        }

        // Settings (keep device-only preferences from the current device).
        let mergedSettings = UserSettings(web: backup.settings.webValue, device: settings)
        if SyncMerge.stampSettings(&snap, mergedSettings, now: now.millis) {
            touched.insert(.settings)
        }

        // Review log.
        let oldEvents = reviewEvents
        let nextEvents: [ReviewEvent]
        if replaceExisting {
            nextEvents = SyncMerge.canonicalLog(backup.events)
            let newIds = Set(nextEvents.map(\.id))
            let oldIds = Set(oldEvents.map(\.id))
            let added = nextEvents.filter { !oldIds.contains($0.id) }
            let removed = oldEvents.filter { !newIds.contains($0.id) }
            SyncMerge.stampEvents(&snap.ledger, added: added, removed: removed, isSyncable: PuppyLedgerEngine.isSyncableReview)
        } else {
            let existingIds = Set(oldEvents.map(\.id))
            let added = backup.events.filter { !existingIds.contains($0.id) && (snap.ledger.tombs[$0.id] ?? "").isEmpty }
            nextEvents = SyncMerge.canonicalLog(oldEvents + added)
            SyncMerge.stampEvents(&snap.ledger, added: added, removed: [], isSyncable: PuppyLedgerEngine.isSyncableReview)
        }

        // Notes.
        var nextNotes = replaceExisting ? [String: NoteDocument]() : allNotes
        for note in backup.sources { nextNotes[note.id] = note }
        let removedNoteIds = replaceExisting ? allNotes.keys.filter { nextNotes[$0] == nil } : []

        // Puppy events (append-only union).
        var newPuppy: [PuppyEvent] = []
        for pe in backup.puppyEvents where puppyRecords[pe.id] == nil {
            newPuppy.append(pe)
        }

        try database.sqlite.transaction {
            if !touched.isEmpty {
                try database.saveRecords(touched.compactMap { snap.records[$0] })
            }
            try database.syncEvents(from: oldEvents, to: nextEvents)
            try database.saveLedger(snap.ledger)
            try database.saveSettings(mergedSettings, synced: true)
            try database.setMeta("demoStudy", backup.demoStudy)
            try database.setMeta("showDemo", backup.showDemo.map(JSONValue.bool))
            for id in removedNoteIds { try database.deleteNotePermanently(id: id) }
            for note in backup.sources { try database.saveNote(note) }
            for item in mediaWrites { try database.putMedia(filename: item.filename, hash: item.hash, bytes: item.bytes) }
            for filename in mediaDeletes { try database.deleteMedia(filename: filename) }
            for pe in newPuppy { try database.savePuppyEvent(pe, confirmed: false) }
        }

        records = snap.records
        ledger = snap.ledger
        reviewEvents = nextEvents
        settings = mergedSettings
        settingsSynced = true
        demoStudy = backup.demoStudy
        showDemo = backup.showDemo
        allNotes = nextNotes
        for item in mediaWrites { mediaIndex[item.filename] = item.hash }
        for filename in mediaDeletes { mediaIndex.removeValue(forKey: filename) }
        for pe in newPuppy { puppyRecords[pe.id] = (pe, false) }
        activeSession = nil
        revision += 1
        rebuildAllDerivedState()
        return backup
    }

    /// Imports an Anki `.apkg` archive into the store atomically.
    @discardableResult
    public func importAnkiPackage(
        data: Data,
        packageName: String = "Anki Import",
        includeProgress: Bool = false
    ) throws -> ImportReport {
        let package = try AnkiPackageImporter.parse(data: data, packageName: packageName, calendar: calendar)
        return try importPackage(package, includeProgress: includeProgress)
    }

    // MARK: Cloud sync binding

    /// Binds this local store to an account and creates its `SyncEngine`.
    @discardableResult
    public func bindAccount(
        uid: String,
        cloud: CloudAdapter,
        media: MediaCloudAdapter? = nil,
        isOnline: @escaping @Sendable () -> Bool = { true }
    ) throws -> SyncEngine {
        var nextLedger = ledger
        nextLedger.bound = true
        try database.sqlite.transaction {
            try database.setMeta("binding", .string(uid))
            try database.saveLedger(nextLedger)
        }
        boundAccountId = uid
        ledger = nextLedger
        revision += 1
        let engine = SyncEngine(uid: uid, cloud: cloud, media: media, store: self, isOnline: isOnline, now: clock)
        syncEngine = engine
        return engine
    }

    /// Unbinds the current account (returning to local/guest mode without deleting local data).
    public func unbindAccount() throws {
        var nextLedger = ledger
        nextLedger.bound = false
        nextLedger.pendingReviews = []
        nextLedger.pendingTombs = []
        nextLedger.uploadedMediaHashes = []
        try database.sqlite.transaction {
            try database.setMeta("binding", nil)
            try database.saveLedger(nextLedger)
        }
        boundAccountId = nil
        ledger = nextLedger
        syncEngine = nil
        syncState = .idle
        revision += 1
    }

    /// Triggers one full sync cycle on the bound `SyncEngine`.
    @discardableResult
    public func syncNow() async throws -> SyncReport {
        guard let syncEngine else { throw CloudError.notConfigured }
        return try await syncEngine.sync()
    }

    // MARK: Internal persistence & derived state helpers

    private func commitRecordMutations(_ mutations: [(RecordKey, [String: JSONValue]?)], now: Date) throws {
        var snap = currentSyncSnapshot()
        var touched = Set<RecordKey>()
        for (key, data) in mutations {
            if SyncMerge.stamp(&snap, key: key, data: data, now: now.millis) {
                touched.insert(key)
            }
        }
        guard !touched.isEmpty else { return }
        try database.sqlite.transaction {
            try database.saveRecords(touched.compactMap { snap.records[$0] })
        }
        records = snap.records
        revision += 1
        refreshModelLists()
        refreshInsightsAndSummaries()
    }

    private func currentSyncSnapshot() -> SyncSnapshot {
        SyncSnapshot(ledger: ledger, records: records, events: reviewEvents, settings: settingsSynced ? settings : nil)
    }

    private func liveRecordPayloads() -> [RecordKey: [String: JSONValue]] {
        var out: [RecordKey: [String: JSONValue]] = [:]
        for (key, rec) in records where rec.isLive && key.collection != .settings && key.collection != .media {
            if let data = rec.data { out[key] = data }
        }
        return out
    }

    private func collectMediaReferences(from records: [RecordKey: StoredRecord]) -> [String: [String]] {
        var out: [String: [String]] = [:]
        for (key, rec) in records where key.collection == .card && rec.isLive {
            guard let d = rec.data else { continue }
            let texts = [d.string("front"), d.string("back"), d.string("source")].compactMap { $0 }
            for name in MediaManifest.referencedNames(in: texts) {
                out[name, default: []].append(key.id)
            }
        }
        return out
    }

    private func buildDeckPathMap() -> [String: String] {
        let subjectById = Dictionary(subjects.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var out: [String: String] = [:]
        for d in decks {
            let sub = d.subjectId.flatMap { subjectById[$0] }
            out[d.id] = [sub?.collectionLabel, sub?.name, d.name].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "::")
        }
        return out
    }

    private func makeQueueCards(from cards: [Card]) -> [QueueCard] {
        let subjectDaily = Dictionary(subjects.map { ($0.id, $0.dailyNew) }, uniquingKeysWith: { a, _ in a })
        return cards.enumerated().map { idx, c in
            QueueCard(card: c, dailyNew: subjectDaily[c.subjectId] ?? nil, fallbackPosition: c.sortOrder == 0 ? idx : c.sortOrder)
        }
    }

    private func currentQueueLimits(at now: Date) -> QueueLimits {
        var unseenBySubject: [String: Int] = [:]
        for c in cards where fsrsStates[c.id] == nil {
            unseenBySubject[c.subjectId, default: 0] += 1
        }
        return StudyPace.queueLimits(
            subjects: subjects,
            decks: decks,
            settings: settings,
            unseenBySubject: unseenBySubject,
            today: now,
            calendar: calendar
        )
    }

    public func refreshDerivedState() {
        rebuildAllDerivedState()
    }

    private func rebuildAllDerivedState() {
        let now = clock()
        let replay = scheduler.replay(reviewEvents)
        fsrsStates = replay.states
        fsrsElapsed = replay.elapsedDays
        reviewLogs = replay.logs
        refreshModelLists()
        refreshNotes()
        refreshPuppyState(at: now)
        refreshInsightsAndSummaries(at: now)
    }

    private func refreshReviewDependentState(at now: Date? = nil) {
        let ts = now ?? clock()
        let replay = scheduler.replay(reviewEvents)
        fsrsStates = replay.states
        fsrsElapsed = replay.elapsedDays
        reviewLogs = replay.logs
        applyFSRSStatesToCards()
        refreshPuppyState(at: ts)
        refreshInsightsAndSummaries(at: ts)
    }

    private func refreshModelLists() {
        var liveSubjects: [Subject] = []
        var deadSubjects: [Subject] = []
        var liveDecks: [Deck] = []
        var deadDecks: [Deck] = []
        var liveCards: [Card] = []
        var deadCards: [Card] = []

        for (key, rec) in records {
            guard let data = rec.data else { continue }
            switch key.collection {
            case .subject:
                let s = RecordCodec.subject(id: key.id, data: data, meta: rec.meta, createdAt: rec.createdAt)
                if rec.meta.del { deadSubjects.append(s) } else { liveSubjects.append(s) }
            case .deck:
                let d = RecordCodec.deck(id: key.id, data: data, meta: rec.meta, createdAt: rec.createdAt)
                if rec.meta.del { deadDecks.append(d) } else { liveDecks.append(d) }
            case .card:
                var c = RecordCodec.card(id: key.id, data: data, meta: rec.meta, createdAt: rec.createdAt, calendar: calendar)
                if let mem = fsrsStates[c.id] {
                    c.memory = mem
                    c.elapsedDays = fsrsElapsed[c.id] ?? 0
                }
                if rec.meta.del { deadCards.append(c) } else { liveCards.append(c) }
            case .settings, .media:
                break
            }
        }

        subjects = liveSubjects.sorted { $0.sortOrder != $1.sortOrder ? $0.sortOrder < $1.sortOrder : JS.utf16Less($0.id, $1.id) }
        deletedSubjects = deadSubjects.sorted { $0.updatedAt > $1.updatedAt }
        decks = liveDecks.sorted { $0.sortOrder != $1.sortOrder ? $0.sortOrder < $1.sortOrder : JS.utf16Less($0.id, $1.id) }
        deletedDecks = deadDecks.sorted { $0.updatedAt > $1.updatedAt }
        cards = liveCards.sorted { $0.sortOrder != $1.sortOrder ? $0.sortOrder < $1.sortOrder : JS.utf16Less($0.id, $1.id) }
        deletedCards = deadCards.sorted { $0.updatedAt > $1.updatedAt }
    }

    private func applyFSRSStatesToCards() {
        let now = clock()
        cards = cards.map { card in
            var copy = card
            if let mem = fsrsStates[card.id] {
                copy.memory = mem
                copy.elapsedDays = fsrsElapsed[card.id] ?? 0
            } else {
                copy.resetScheduling(now: card.createdAt <= now ? card.createdAt : now)
            }
            return copy
        }
    }

    private func refreshNotes() {
        notes = allNotes.values
            .filter { $0.deletedAt == nil }
            .sorted { $0.updatedAt != $1.updatedAt ? $0.updatedAt > $1.updatedAt : JS.utf16Less($0.id, $1.id) }
    }

    private func refreshPuppyState(at now: Date? = nil) {
        let ts = now ?? clock()
        puppyLedger = PuppyLedgerEngine.replay(puppyRecords.values.map(\.event))
        puppy = PuppyLedgerEngine.materialize(
            ledger: puppyLedger,
            reviews: reviewEvents,
            interactions: interactions,
            now: ts,
            calendar: calendar
        )
    }

    private func refreshInsightsAndSummaries(at now: Date? = nil) {
        let ts = now ?? clock()
        let queueCards = makeQueueCards(from: cards)
        let limits = currentQueueLimits(at: ts)
        let dueQueue = scheduler.queue(queueCards, events: reviewEvents, at: ts, limits: limits)
        let dueToday = dueQueue.filter { fsrsStates[$0.cardId] != nil }.count
        insights = InsightsEngine.metrics(
            events: reviewEvents,
            logs: reviewLogs,
            cards: cards,
            states: fsrsStates,
            dueToday: dueToday,
            now: ts,
            calendar: calendar
        )
        subjectSummaries = InsightsEngine.subjectSummaries(
            subjects: subjects,
            decks: decks,
            cards: cards,
            events: reviewEvents,
            states: fsrsStates,
            queue: dueQueue
        )
    }
}

// MARK: - SyncLocalStore conformance

extension FlipwiseStore: SyncLocalStore {
    public func syncSnapshot(uid: String) -> (snapshot: SyncSnapshot, revision: Int)? {
        guard boundAccountId == uid else { return nil }
        return (currentSyncSnapshot(), revision)
    }

    public func commitMerge(uid: String, outcome: MergeOutcome, expectedRevision: Int) -> LocalCommitResult {
        guard boundAccountId == uid else { return .foreign }
        guard revision == expectedRevision else { return .conflict }

        let oldEvents = reviewEvents
        let nextEvents = outcome.snapshot.events
        let nextSettings = outcome.snapshot.settings.map { UserSettings(web: $0.webValue, device: settings) } ?? settings
        let nextSettingsSynced = outcome.snapshot.settings != nil || settingsSynced

        do {
            try database.sqlite.transaction {
                if !outcome.touchedKeys.isEmpty {
                    try database.saveRecords(outcome.touchedKeys.compactMap { outcome.snapshot.records[$0] })
                }
                if outcome.changed.events {
                    try database.syncEvents(from: oldEvents, to: nextEvents)
                }
                try database.saveLedger(outcome.snapshot.ledger)
                if outcome.changed.settings {
                    try database.saveSettings(nextSettings, synced: nextSettingsSynced)
                }
                for filename in outcome.removedMedia {
                    try database.deleteMedia(filename: filename)
                }
            }
        } catch {
            lastError = error.localizedDescription
            return .conflict
        }

        records = outcome.snapshot.records
        ledger = outcome.snapshot.ledger
        reviewEvents = nextEvents
        settings = nextSettings
        settingsSynced = nextSettingsSynced
        for filename in outcome.removedMedia { mediaIndex.removeValue(forKey: filename) }
        revision += 1

        if outcome.changed.any {
            rebuildAllDerivedState()
            if var session = activeSession {
                let liveEligible = Set(cards.filter { !$0.suspended }.map(\.id))
                session.queue.removeAll { !liveEligible.contains($0) }
                activeSession = session
            }
        }
        return .ok
    }

    public func markPushed(uid: String, items: [PushItem], stale: [String], staleRecords: [RecordKey]) -> Bool {
        guard boundAccountId == uid else { return false }
        var snap = currentSyncSnapshot()
        let touched = SyncMerge.markPushed(&snap, items: items, stale: stale, staleRecords: staleRecords)
        do {
            try database.sqlite.transaction {
                if !touched.isEmpty {
                    try database.saveRecords(touched.compactMap { snap.records[$0] })
                }
                try database.saveLedger(snap.ledger)
            }
        } catch {
            lastError = error.localizedDescription
            return false
        }
        records = snap.records
        ledger = snap.ledger
        revision += 1
        return true
    }

    public func uidMeta(uid: String) -> UidMeta {
        uidMetas[uid] ?? UidMeta()
    }

    public func setUidMeta(uid: String, _ meta: UidMeta) {
        uidMetas[uid] = meta
        do {
            try database.sqlite.transaction {
                try database.setMetaCodable("uidMeta", uidMetas)
            }
        } catch {
            lastError = error.localizedDescription
        }
    }

    public func syncStateDidChange(_ state: SyncState) {
        syncState = state
        if case .error(let msg) = state {
            lastError = msg
        }
    }

    // MARK: Media sync

    public func mediaUploadJobs(uid: String) -> (jobs: [MediaUploadJob], oversize: [String]) {
        guard boundAccountId == uid else { return ([], []) }
        var byHash: [String: (bytes: Data, mime: String, filenames: [String])] = [:]
        var oversize: [String] = []
        for (key, rec) in records where key.collection == .media && rec.isLive {
            guard let manifest = MediaManifest(web: rec.data.map(JSONValue.object)) else { continue }
            if ledger.uploadedMediaHashes.contains(manifest.hash) { continue }
            guard let bytes = database.mediaBytes(filename: manifest.filename) else { continue }
            if bytes.count > MediaManifest.maxBytes {
                oversize.append(manifest.filename)
                continue
            }
            if var entry = byHash[manifest.hash] {
                entry.filenames.append(manifest.filename)
                byHash[manifest.hash] = entry
            } else {
                byHash[manifest.hash] = (bytes, manifest.mime, [manifest.filename])
            }
        }
        let jobs = byHash.keys.sorted(by: JS.utf16Less).map { hash in
            let entry = byHash[hash]!
            return MediaUploadJob(hash: hash, bytes: entry.bytes, mime: entry.mime, filenames: entry.filenames.sorted(by: JS.utf16Less))
        }
        return (jobs, oversize.sorted(by: JS.utf16Less))
    }

    public func mediaDownloadJobs(uid: String) -> (jobs: [MediaDownloadJob], localCopies: Int, oversize: [String]) {
        guard boundAccountId == uid else { return ([], 0, []) }
        var byHash: [String: (size: Int, mime: String, filenames: [String])] = [:]
        var localCopies = 0
        var oversize: [String] = []
        for (key, rec) in records where key.collection == .media && rec.isLive {
            guard let manifest = MediaManifest(web: rec.data.map(JSONValue.object)) else { continue }
            if mediaIndex[manifest.filename] == manifest.hash { continue }
            if manifest.size > MediaManifest.maxBytes {
                oversize.append(manifest.filename)
                continue
            }
            if let existing = database.mediaBytes(hash: manifest.hash) {
                do {
                    try database.sqlite.transaction {
                        try database.putMedia(filename: manifest.filename, hash: manifest.hash, bytes: existing)
                    }
                    mediaIndex[manifest.filename] = manifest.hash
                    localCopies += 1
                } catch {
                    lastError = error.localizedDescription
                }
                continue
            }
            if var entry = byHash[manifest.hash] {
                entry.filenames.append(manifest.filename)
                byHash[manifest.hash] = entry
            } else {
                byHash[manifest.hash] = (manifest.size, manifest.mime, [manifest.filename])
            }
        }
        let jobs = byHash.keys.sorted(by: JS.utf16Less).map { hash in
            let entry = byHash[hash]!
            return MediaDownloadJob(hash: hash, size: entry.size, mime: entry.mime, filenames: entry.filenames.sorted(by: JS.utf16Less))
        }
        return (jobs, localCopies, oversize.sorted(by: JS.utf16Less))
    }

    public func markMediaUploaded(uid: String, hashes: [String]) -> Bool {
        guard boundAccountId == uid else { return false }
        var nextLedger = ledger
        nextLedger.uploadedMediaHashes.formUnion(hashes)
        do {
            try database.sqlite.transaction {
                try database.saveLedger(nextLedger)
            }
        } catch {
            lastError = error.localizedDescription
            return false
        }
        ledger = nextLedger
        revision += 1
        return true
    }

    public func storeMediaBlob(uid: String, filenames: [String], hash: String, bytes: Data) -> Bool {
        guard boundAccountId == uid else { return false }
        do {
            try database.sqlite.transaction {
                for name in filenames {
                    try database.putMedia(filename: name, hash: hash, bytes: bytes)
                }
            }
        } catch {
            lastError = error.localizedDescription
            return false
        }
        for name in filenames { mediaIndex[name] = hash }
        return true
    }

    // MARK: Puppy ledger sync

    public func puppySyncEnabled(uid: String) -> Bool {
        boundAccountId == uid
    }

    public func confirmPuppyEvents(uid: String, _ events: [PuppyEvent], cursor: Double?) {
        guard boundAccountId == uid else { return }
        var meta = uidMetas[uid] ?? UidMeta()
        if let cursor { meta.cursorPuppy = max(meta.cursorPuppy, cursor) }
        do {
            try database.sqlite.transaction {
                for e in events {
                    try database.savePuppyEvent(e, confirmed: true)
                }
                if cursor != nil {
                    var copy = uidMetas
                    copy[uid] = meta
                    try database.setMetaCodable("uidMeta", copy)
                }
            }
        } catch {
            lastError = error.localizedDescription
            return
        }
        for e in events { puppyRecords[e.id] = (e, true) }
        if cursor != nil { uidMetas[uid] = meta }
        refreshPuppyState()
    }

    public func pendingPuppyEvents(uid: String) -> [PuppyEvent] {
        guard boundAccountId == uid else { return [] }
        return puppyRecords.values
            .filter { !$0.confirmed }
            .map(\.event)
            .sorted { $0.at != $1.at ? $0.at < $1.at : JS.utf16Less($0.id, $1.id) }
    }
}
