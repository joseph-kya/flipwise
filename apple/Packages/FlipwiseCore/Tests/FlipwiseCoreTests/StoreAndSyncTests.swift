import Foundation
import Testing
@testable import FlipwiseCore

/// Thread-safe mutable clock for deterministic tests.
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date

    init(_ start: Date = vectorStart) {
        self.current = start
    }

    func now() -> Date {
        lock.withLock { current }
    }

    func advance(seconds: TimeInterval) {
        lock.withLock { current = Date(millis: current.millis + seconds * 1000) }
    }

    func set(_ date: Date) {
        lock.withLock { current = date }
    }
}

@Suite("SQLite store, CRUD, migrations & sync")
struct StoreAndSyncTests {
    // MARK: JSCompat / StableHash vectors

    @Test("JS.numberToString and StableHash match web reference vectors")
    func jsCompatVectors() throws {
        let vectors = try Fixtures.json("js-compat-vectors.json")
        let nums = try #require(vectors["nums"]?.arrayValue)
        for row in nums {
            let n = try #require(row["n"]?.doubleValue)
            let s = try #require(row["s"]?.stringValue)
            #expect(JS.numberToString(n) == s)
        }
        let hashes = try #require(vectors["hashes"]?.arrayValue)
        for row in hashes {
            let value = try #require(row["value"])
            let stable = try #require(row["stable"]?.stringValue)
            let hash = try #require(row["hash"]?.stringValue)
            #expect(StableHash.stableStringify(value) == stable)
            #expect(StableHash.hash(value) == hash)
        }
    }

    // MARK: Migrations & SQLite persistence

    @Test("Database migrates cleanly from v1 to v2 preserving existing rows")
    func migrationV1ToV2() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("fw-mig-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let path = dir.appendingPathComponent("test.sqlite").path

        // Seed a v1 schema manually.
        do {
            let raw = try SQLiteDatabase(path: path)
            try raw.execute(FlipwiseDatabase.migrations[0].sql)
            try raw.setUserVersion(1)
            try raw.run("INSERT INTO meta(key, value) VALUES(?, ?)", [.text("binding"), .text("\"uid-1\"")])
            try raw.run(
                "INSERT INTO records(key, collection, data, u, dev, h, del, dirty, f, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                [.text("subject~s1"), .text("subject"), .text("{\"id\":\"s1\",\"name\":\"Math\",\"pos\":0}"),
                 .real(1000), .text("d1"), .text("abc"), .integer(0), .integer(0), .null, .real(1000)]
            )
            #expect(raw.userVersion == 1)
        }

        // Open with FlipwiseDatabase -> migrates to v2 and preserves rows + adds indexes.
        let db = try FlipwiseDatabase(path: path)
        #expect(db.schemaVersionOnDisk == FlipwiseDatabase.schemaVersion)
        var indexNames: Set<String> = []
        try db.sqlite.query("SELECT name FROM sqlite_master WHERE type = 'index'") { row in
            if let name = row.text(0) { indexNames.insert(name) }
        }
        #expect(indexNames.contains("reviews_card"))
        #expect(indexNames.contains("records_collection"))
        #expect(indexNames.contains("records_dirty"))
        #expect(indexNames.contains("media_hash"))

        let state = try db.load(defaultDeviceId: "dev-fallback")
        #expect(state.binding == "uid-1")
        #expect(state.records[RecordKey(.subject, "s1")]?.data?["name"]?.stringValue == "Math")
    }

    @Test("Persistent SQLite store survives reopen with all entities intact")
    @MainActor
    func persistentStoreRoundTrip() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("fw-persist-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let path = dir.appendingPathComponent("flipwise.sqlite").path
        let clock = TestClock()

        do {
            let store = try FlipwiseStore(databasePath: path, calendar: utc, deviceId: "dev-a", clock: { clock.now() })
            let subject = try store.createSubject(name: "Linear Algebra", dailyNew: 15)
            let deck = try store.createDeck(name: "Eigenvalues", subjectId: subject.id)
            let card = try store.createCard(deckId: deck.id, front: "What is $\\det(A - \\lambda I) = 0$?", back: "Characteristic equation", tags: ["math::linalg"])
            _ = try store.createNote(title: "Lecture 1", subject: subject.id, markdown: "# Eigenvalues\n\n$Av = \\lambda v$")
            try store.updateSettings { s in
                s.requestRetention = 0.92
                s.themeMode = .dark
                s.hapticsEnabled = false
            }
            try store.adoptPuppy(breed: .mocha, name: "Mochi")
            try store.petPuppy()
            try store.giveFreeTreat()
            _ = try store.recordReview(cardId: card.id, rating: .good, durationMs: 2500)
        }

        // Reopen from disk.
        let reopened = try FlipwiseStore(databasePath: path, calendar: utc, deviceId: "ignored-fallback", clock: { clock.now() })
        #expect(reopened.deviceId == "dev-a")
        #expect(reopened.subjects.count == 1)
        #expect(reopened.subjects.first?.name == "Linear Algebra")
        #expect(reopened.decks.count == 1)
        #expect(reopened.cards.count == 1)
        #expect(reopened.cards.first?.reps == 1)
        #expect(reopened.cards.first?.state == .learning)
        #expect(reopened.notes.count == 1)
        #expect(reopened.notes.first?.title == "Lecture 1")
        #expect(reopened.settings.requestRetention == 0.92)
        #expect(reopened.settings.themeMode == .dark)
        #expect(reopened.settings.hapticsEnabled == false)
        #expect(reopened.puppy.isAdopted == true)
        #expect(reopened.puppy.breed == .mocha)
        #expect(reopened.puppy.name == "Mochi")
        #expect(reopened.puppy.petsToday == 1)
        #expect(reopened.puppy.treatsGivenToday == 1)
        #expect(reopened.puppy.totalPawsEarned > 0)
        #expect(reopened.insights.totalReviewedToday == 1)
    }

    // MARK: Store CRUD, sessions, starter seeding & puppy actions

    @Test("In-memory store CRUD, soft delete/restore, and default General subject reuse")
    @MainActor
    func storeCRUDAndRestore() throws {
        let clock = TestClock()
        let store = try FlipwiseStore.inMemory(calendar: utc, clock: { clock.now() })

        // Creating two decks without subjectId reuses one General subject.
        let d1 = try store.createDeck(name: "Deck One")
        let d2 = try store.createDeck(name: "Deck Two")
        #expect(store.subjects.count == 1)
        #expect(d1.subjectId == d2.subjectId)

        // Create, update, flag, suspend, bury, delete, restore a card.
        var card = try store.createCard(deckId: d1.id, front: "Q1", back: "A1", tags: ["core"])
        #expect(store.cards.count == 1)
        card.front = "Q1 updated"
        try store.updateCard(card)
        #expect(store.card(id: card.id)?.front == "Q1 updated")

        try store.setCardFlag(cardId: card.id, flag: .red)
        #expect(store.card(id: card.id)?.flag == .red)

        try store.setCardSuspended(cardId: card.id, suspended: true)
        #expect(store.card(id: card.id)?.suspended == true)
        try store.setCardSuspended(cardId: card.id, suspended: false)

        try store.buryCard(cardId: card.id)
        #expect(store.card(id: card.id)?.isBuried(onStudyDay: utc.studyDay(clock.now())) == true)
        try store.unburyCard(cardId: card.id)
        #expect(store.card(id: card.id)?.isBuried(onStudyDay: utc.studyDay(clock.now())) == false)

        try store.deleteCard(id: card.id)
        #expect(store.cards.isEmpty)
        #expect(store.deletedCards.count == 1)

        try store.restoreCard(id: card.id)
        #expect(store.cards.count == 1)
        #expect(store.deletedCards.isEmpty)

        // Notes CRUD.
        var note = try store.createNote(title: "Intro", subject: d1.subjectId, markdown: "Hello\r\nWorld   ")
        #expect(note.markdown == "Hello\nWorld")
        note.markdown = "Updated body"
        try store.updateNote(note)
        #expect(store.note(id: note.id)?.markdown == "Updated body")
        try store.deleteNote(id: note.id)
        #expect(store.notes.isEmpty)
    }

    @Test("Review recording, session undo, cram mode, and puppy rewards")
    @MainActor
    func reviewSessionAndPuppyFlow() throws {
        let clock = TestClock()
        let store = try FlipwiseStore.inMemory(calendar: utc, clock: { clock.now() })
        let subject = try store.createSubject(name: "Robotics")
        let deck = try store.createDeck(name: "Kinematics", subjectId: subject.id)
        let c1 = try store.createCard(deckId: deck.id, front: "DH params?", back: "4 parameters")
        let c2 = try store.createCard(deckId: deck.id, front: "Jacobian?", back: "Velocity mapping")

        // Cram session does not log reviews or award paws.
        let cram = store.startSession(options: StudySessionOptions(studyMode: .cram, deckId: deck.id))
        #expect(cram.queue.count == 2)
        store.flipCurrentCard()
        #expect(store.activeSession?.isFlipped == true)
        let cramAns = try store.answerCurrentCard(rating: .easy)
        #expect(cramAns?.event == nil)
        #expect(store.reviewEvents.isEmpty)
        store.endSession()

        // Standard session logs review, updates FSRS + insights + paws, and supports undo.
        let session = store.startSession(options: StudySessionOptions(deckId: deck.id))
        #expect(session.currentCardId == c1.id)
        let preview = store.previewRatings(for: c1.id)
        #expect(preview.cards.count == 4)
        #expect(preview.labels[.again] != nil)

        clock.advance(seconds: 4)
        let first = try #require(try store.answerCurrentCard(rating: .easy))
        #expect(first.event != nil)
        #expect(first.pawsEarned == 4) // 3 (easy) + 1 (first review bonus)
        #expect(store.card(id: c1.id)?.state == .review)
        #expect(store.puppy.totalPawsEarned == 4)
        #expect(store.insights.totalReviewedToday == 1)

        // Undo reverts FSRS, paws, and insights.
        let undone = try store.undoLastReview()
        #expect(undone?.cardId == c1.id)
        #expect(store.reviewEvents.isEmpty)
        #expect(store.card(id: c1.id)?.state == .new)
        #expect(store.puppy.totalPawsEarned == 0)
        #expect(store.insights.totalReviewedToday == 0)

        // Answer enough distinct cards to afford an accessory (80 paws for knit scarf).
        store.endSession()
        try store.adoptPuppy(breed: .honey, name: "Sunny")
        for i in 0..<25 {
            let c = try store.createCard(deckId: deck.id, front: "Q\(i)", back: "A\(i)")
            clock.advance(seconds: 2)
            _ = try store.recordReview(cardId: c.id, rating: .easy, durationMs: 1500)
        }
        #expect(store.puppy.pawsBalance >= 80)
        try store.unlockAndEquipAccessory(id: "scarf-knit")
        #expect(store.puppy.ownedAccessoryIds.contains("scarf-knit"))
        #expect(store.puppy.equippedAccessories[.neck] == "scarf-knit")
        try store.switchPuppyBreed(.pepper)
        try store.renamePuppy("Spotty")
        #expect(store.puppy.breed == .pepper)
        #expect(store.puppy.name == "Spotty")
        #expect(store.puppy.equippedAccessories[.neck] == "scarf-knit")
        #expect(store.card(id: c2.id) != nil)
    }

    @Test("Starter pack seeds bundled AI & Robotics subset cleanly and idempotently")
    @MainActor
    func starterPackSeeding() throws {
        let store = try FlipwiseStore.inMemory(calendar: utc)
        let info = try StarterPack.loadBundled().info
        let firstSubjectId = try #require(info.subjects.first?.id)
        let report = try store.seedStarterPackIfEmpty(subjectIds: [firstSubjectId])
        #expect(report != nil)
        #expect(store.subjects.count == 1)
        #expect(!store.decks.isEmpty)
        #expect(!store.cards.isEmpty)
        // Second call when non-empty is a no-op.
        let second = try store.seedStarterPackIfEmpty(subjectIds: [firstSubjectId])
        #expect(second == nil)
    }

    // MARK: LWW merge, tombstones & multi-device SyncEngine

    @Test("LWW merge resolves record conflicts, per-field settings, and tombstones across two devices")
    @MainActor
    func multiDeviceSyncAndTombstones() async throws {
        let clockA = TestClock(vectorStart)
        let clockB = TestClock(Date(millis: vectorStart.millis + 10_000))
        let cloud = InMemoryCloud(now: { clockB.now().millis })
        let mediaCloud = InMemoryMediaCloud()

        let storeA = try FlipwiseStore.inMemory(calendar: utc, deviceId: "dev-a", clock: { clockA.now() })
        let storeB = try FlipwiseStore.inMemory(calendar: utc, deviceId: "dev-b", clock: { clockB.now() })

        try storeA.bindAccount(uid: "user-1", cloud: cloud, media: mediaCloud)
        try storeB.bindAccount(uid: "user-1", cloud: cloud, media: mediaCloud)

        // Device A creates a subject, deck, 2 cards, reviews card 1, adopts puppy, sets dark theme.
        let subA = try storeA.createSubject(name: "Physics")
        let deckA = try storeA.createDeck(name: "Mechanics", subjectId: subA.id)
        let card1 = try storeA.createCard(deckId: deckA.id, front: "F = ?", back: "ma")
        let card2 = try storeA.createCard(deckId: deckA.id, front: "p = ?", back: "mv")
        try storeA.updateSettings { $0.themeMode = .dark }
        try storeA.adoptPuppy(breed: .honey, name: "Biscuit")
        _ = try storeA.recordReview(cardId: card1.id, rating: .good, durationMs: 2000)

        #expect(storeA.pendingSyncCount > 0)
        let reportA1 = try await storeA.syncNow()
        #expect(reportA1.pushedWrites > 0)
        #expect(storeA.pendingSyncCount == 0)
        #expect(storeA.syncState.lastSyncedAt != nil)

        // Device B pulls everything from A.
        let reportB1 = try await storeB.syncNow()
        #expect(reportB1.pulledRecords > 0)
        #expect(reportB1.pulledReviews == 1)
        #expect(reportB1.pulledPuppy == 1)
        #expect(storeB.cards.count == 2)
        #expect(storeB.card(id: card1.id)?.reps == 1)
        #expect(storeB.settings.themeMode == .dark)
        #expect(storeB.puppy.isAdopted == true)
        #expect(storeB.puppy.name == "Biscuit")

        // Concurrent edits:
        // - Device A edits card1 at t+20s and changes accent to "teal"
        // - Device B edits card1 at t+30s (higher LWW timestamp -> wins!), deletes card2 (tombstone),
        //   changes retention to 0.94, and reviews card1
        clockA.set(Date(millis: vectorStart.millis + 20_000))
        var card1A = try #require(storeA.card(id: card1.id))
        card1A.back = "m * a (from A)"
        try storeA.updateCard(card1A)
        try storeA.updateSettings { $0.accent = "teal" }

        clockB.set(Date(millis: vectorStart.millis + 30_000))
        var card1B = try #require(storeB.card(id: card1.id))
        card1B.back = "m * a (from B, newer)"
        try storeB.updateCard(card1B)
        try storeB.deleteCard(id: card2.id)
        try storeB.updateSettings { $0.requestRetention = 0.94 }
        _ = try storeB.recordReview(cardId: card1.id, rating: .easy, durationMs: 1800)

        // Both sync (A pushes first, then B merges & pushes, then A pulls).
        _ = try await storeA.syncNow()
        _ = try await storeB.syncNow()
        _ = try await storeA.syncNow()

        // Both devices converge:
        // - card1 has B's newer text (LWW)
        // - card2 is deleted (tombstone propagated) on both
        // - settings merged per-field: BOTH accent == "teal" AND requestRetention == 0.94!
        // - review log unioned: card1 has 2 reps on both
        #expect(storeA.card(id: card1.id)?.back == "m * a (from B, newer)")
        #expect(storeB.card(id: card1.id)?.back == "m * a (from B, newer)")
        #expect(storeA.card(id: card2.id) == nil)
        #expect(storeB.card(id: card2.id) == nil)
        #expect(storeA.deletedCards.contains { $0.id == card2.id })
        #expect(storeA.settings.accent == "teal")
        #expect(storeA.settings.requestRetention == 0.94)
        #expect(storeB.settings.accent == "teal")
        #expect(storeB.settings.requestRetention == 0.94)
        #expect(storeA.card(id: card1.id)?.reps == 2)
        #expect(storeB.card(id: card1.id)?.reps == 2)

        // Review tombstone (undo) propagates and prevents resurrection.
        let sessionA = storeA.startSession(options: StudySessionOptions(deckId: deckA.id))
        _ = sessionA
        let extra = try storeA.createCard(deckId: deckA.id, front: "Undo me", back: "Back")
        _ = storeA.startSession(options: StudySessionOptions(deckId: deckA.id))
        clockA.set(Date(millis: vectorStart.millis + 40_000))
        let rev = try storeA.recordReview(cardId: extra.id, rating: .good, durationMs: 1000)
        _ = try await storeA.syncNow()
        _ = try await storeB.syncNow()
        #expect(storeB.reviewEvents.contains { $0.id == rev.event.id })

        // Device A undoes the review -> tombstoned -> syncs to B.
        _ = try storeA.undoLastReview()
        #expect(!storeA.reviewEvents.contains { $0.id == rev.event.id })
        _ = try await storeA.syncNow()
        _ = try await storeB.syncNow()
        #expect(!storeB.reviewEvents.contains { $0.id == rev.event.id })
        #expect(storeB.card(id: extra.id)?.state == .new)
    }

    @Test("Offline sync failure keeps outbox dirty and recovers when online")
    @MainActor
    func offlineOutboxRecovery() async throws {
        let clock = TestClock()
        let cloud = InMemoryCloud(now: { clock.now().millis })
        await cloud.setFailure(.offline("No network"))

        let store = try FlipwiseStore.inMemory(calendar: utc, deviceId: "dev-off", clock: { clock.now() })
        try store.bindAccount(uid: "u-off", cloud: cloud)
        let s = try store.createSubject(name: "Chemistry")
        let d = try store.createDeck(name: "Bonds", subjectId: s.id)
        _ = try store.createCard(deckId: d.id, front: "H2O", back: "Water")

        let pendingBefore = store.pendingSyncCount
        #expect(pendingBefore == 3)

        do {
            _ = try await store.syncNow()
            Issue.record("Expected offline error")
        } catch let err as CloudError {
            #expect(err.isOffline)
        }
        #expect(store.syncState == .offline)
        #expect(store.pendingSyncCount == pendingBefore)

        // Back online -> drains outbox completely.
        await cloud.setFailure(nil)
        let report = try await store.syncNow()
        #expect(report.pushedWrites == 3)
        #expect(store.pendingSyncCount == 0)
        #expect(store.syncState.lastSyncedAt != nil)
    }

    @Test("Media blobs sync through InMemoryMediaCloud between devices")
    @MainActor
    func mediaSyncAcrossDevices() async throws {
        let clock = TestClock()
        let cloud = InMemoryCloud(now: { clock.now().millis })
        let mediaCloud = InMemoryMediaCloud()
        let storeA = try FlipwiseStore.inMemory(calendar: utc, deviceId: "dev-m1", clock: { clock.now() })
        let storeB = try FlipwiseStore.inMemory(calendar: utc, deviceId: "dev-m2", clock: { clock.now() })
        try storeA.bindAccount(uid: "u-media", cloud: cloud, media: mediaCloud)
        try storeB.bindAccount(uid: "u-media", cloud: cloud, media: mediaCloud)

        let pngBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x42])
        let pkg = ImportPackage(
            subjects: [[
                "id": "s-media",
                "name": "Anatomy",
                "lectures": [[
                    "id": "l1",
                    "title": "Heart",
                    "cards": [[
                        "id": "c1",
                        "front": "<img src=\"heart.png\">",
                        "back": "Heart diagram",
                    ]],
                ]],
            ]],
            media: ["heart.png": pngBytes]
        )
        let importReport = try storeA.importPackage(pkg)
        #expect(importReport.mediaAdded == 1)

        let syncA = try await storeA.syncNow()
        #expect(syncA.media?.uploaded == 1)
        #expect(syncA.media?.manifestWrites == 1)

        let syncB = try await storeB.syncNow()
        #expect(syncB.media?.downloaded == 1)
        #expect(storeB.mediaData(filename: "heart.png") == pngBytes)
    }
}
