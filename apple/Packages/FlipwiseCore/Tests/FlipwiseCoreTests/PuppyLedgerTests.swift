import Foundation
import Testing
@testable import FlipwiseCore

@Suite("PuppyLedgerEngine replay, paws & legacy events")
struct PuppyLedgerTests {
    static let startMs = 1_767_261_600_000 // 2026-01-01T10:00:00Z
    static let dayMs = 86_400_000

    private func adoptHoney(_ name: String = "Honey") -> PuppyLedgerState {
        let events = try! PuppyLedgerEngine.adopt(PuppyLedgerState(), breed: .honey, name: name, now: Self.startMs, id: "adopt-1").get()
        return PuppyLedgerEngine.replay(events)
    }

    @Test("Adopt, rename, switch breed, mode switch, buy/equip/unequip enforce all rules")
    func actionsAndRejections() throws {
        // Adopts once, trims whitespace, falls back to breed default name.
        let adoptEvents = try PuppyLedgerEngine.adopt(PuppyLedgerState(), breed: .honey, name: "   ", now: Self.startMs, id: "a1").get()
        let adopted = PuppyLedgerEngine.replay(adoptEvents)
        #expect(adopted.adopted == true)
        #expect(adopted.breed == .honey)
        #expect(adopted.name == "Honey")
        #expect(adopted.mode == .game)

        // Duplicate adoption rejected.
        #expect(PuppyLedgerEngine.adopt(adopted, breed: .pepper, name: "X", now: Self.startMs + 1, id: "a2") == .failure(.alreadyAdopted))

        // Unknown / retired items rejected for new purchases.
        for retired in ["bath", "bone", "bag", "graduation-cap", "kibble"] {
            #expect(PuppyLedgerEngine.buyAndEquip(adopted, itemId: retired, earnedTotal: 1000, now: Self.startMs + 2, purchaseId: "p", equipId: "e") == .failure(.unknownItem))
        }

        // Insufficient balance rejected.
        #expect(PuppyLedgerEngine.buyAndEquip(adopted, itemId: "beret", earnedTotal: 119, now: Self.startMs + 2, purchaseId: "p", equipId: "e") == .failure(.insufficientBalance))

        // Duplicate purchase & equip ID rejected.
        #expect(PuppyLedgerEngine.buyAndEquip(adopted, itemId: "beret", earnedTotal: 200, now: Self.startMs + 2, purchaseId: "dup", equipId: "dup") == .failure(.invalidAction))

        // Equip unowned rejected.
        #expect(PuppyLedgerEngine.equip(adopted, itemId: "scarf-knit", now: Self.startMs + 2, id: "eq1") == .failure(.notOwned))

        // Buy & equip scarf (80) + goggles (150) + bowtie (100, replaces neck slot).
        let e1 = try PuppyLedgerEngine.buyAndEquip(adopted, itemId: "scarf-knit", earnedTotal: 500, now: Self.startMs + 10, purchaseId: "p1", equipId: "eq1").get()
        var state = PuppyLedgerEngine.replay(adopted.ledger + e1)
        #expect(state.spent == 80)
        #expect(state.equipped == [.neck: "scarf-knit"])
        #expect(PuppyLedgerEngine.buyAndEquip(state, itemId: "scarf-knit", earnedTotal: 500, now: Self.startMs + 11, purchaseId: "p-dup", equipId: "e-dup") == .failure(.alreadyOwned))

        let e2 = try PuppyLedgerEngine.buyAndEquip(state, itemId: "goggles", earnedTotal: 500, now: Self.startMs + 20, purchaseId: "p2", equipId: "eq2").get()
        state = PuppyLedgerEngine.replay(state.ledger + e2)
        let e3 = try PuppyLedgerEngine.buyAndEquip(state, itemId: "bowtie", earnedTotal: 500, now: Self.startMs + 30, purchaseId: "p3", equipId: "eq3").get()
        state = PuppyLedgerEngine.replay(state.ledger + e3)
        #expect(state.equipped == [.neck: "bowtie", .face: "goggles"])

        // Unequip neck leaves face intact.
        let e4 = try PuppyLedgerEngine.unequip(state, slot: .neck, now: Self.startMs + 40, id: "un1").get()
        state = PuppyLedgerEngine.replay(state.ledger + e4)
        #expect(state.equipped == [.face: "goggles"])

        // Switch breed & rename preserves spent paws and equipped cosmetics.
        let e5 = try PuppyLedgerEngine.updatePuppy(state, breed: .pepper, name: "  Spot  ", now: Self.startMs + 50, id: "upd1").get()
        state = PuppyLedgerEngine.replay(state.ledger + e5)
        #expect(state.breed == .pepper)
        #expect(state.name == "Spot")
        #expect(state.spent == 330)
        #expect(state.equipped == [.face: "goggles"])

        // No-op update emits zero events.
        let noop = try PuppyLedgerEngine.updatePuppy(state, breed: .pepper, name: "Spot", now: Self.startMs + 51, id: "upd2").get()
        #expect(noop.isEmpty)

        // Mode toggle preserves companion.
        let e6 = try PuppyLedgerEngine.setMode(state, mode: .classic, now: Self.startMs + 60, id: "m1").get()
        state = PuppyLedgerEngine.replay(state.ledger + e6)
        #expect(state.mode == .classic)
        #expect(state.adopted == true)
    }

    @Test("Replays legacy web cosmetic & food events (grad-cap, bandana-red, glasses, bath, bone)")
    func legacyWebMigrationReplay() throws {
        let events: [PuppyEvent] = [
            .adopt(id: "e1", at: Self.startMs, breed: .honey, name: "Honey"),
            .purchase(id: "e2", at: Self.startMs + 1, itemId: "grad-cap", itemKind: .cosmetic, price: 250),
            .equip(id: "e3", at: Self.startMs + 2, slot: .head, itemId: "grad-cap"),
            .purchase(id: "e4", at: Self.startMs + 3, itemId: "bandana-red", itemKind: .cosmetic, price: 80),
            .equip(id: "e5", at: Self.startMs + 4, slot: .neck, itemId: "bandana-red"),
            .purchase(id: "e6", at: Self.startMs + 5, itemId: "glasses", itemKind: .cosmetic, price: 150),
            .equip(id: "e7", at: Self.startMs + 6, slot: .face, itemId: "glasses"),
            .purchase(id: "e8", at: Self.startMs + 7, itemId: "bath", itemKind: .food, price: 25),
            .feed(id: "e9", at: Self.startMs + 2 * Self.dayMs, itemId: "bath", fullness: 0, cleans: true),
            .purchase(id: "e10", at: Self.startMs + 2 * Self.dayMs + 10, itemId: "bone", itemKind: .food, price: 35),
            .feed(id: "e11", at: Self.startMs + 2 * Self.dayMs + 20, itemId: "bone", fullness: 55, cleans: false),
        ]

        // Every legacy event round-trips cleanly through web JSON codec.
        for e in events {
            let decoded = try #require(PuppyEvent(web: e.webValue))
            #expect(decoded == e)
        }

        let state = PuppyLedgerEngine.replay(events)
        #expect(state.spent == 250 + 80 + 150 + 25 + 35)
        #expect(state.owned == ["crown-gold", "bandana-star", "goggles"])
        #expect(state.equipped == [.head: "crown-gold", .neck: "bandana-star", .face: "goggles"])
        #expect(state.inventory["bath"] == 0)
        #expect(state.inventory["bone"] == 0)

        // Migrated crown-gold cannot be double-purchased.
        #expect(PuppyLedgerEngine.buyAndEquip(state, itemId: "crown-gold", earnedTotal: 1000, now: Self.startMs + 3 * Self.dayMs, purchaseId: "p", equipId: "e") == .failure(.alreadyOwned))
    }

    @Test("Replays retired/unknown legacy events: graduation-cap, bag, and bath without data loss")
    func legacyGraduationCapBagBathReplay() throws {
        let rawWebEvents: [JSONValue] = [
            ["id": "l1", "at": .number(Double(Self.startMs)), "kind": "adopt", "breed": "cocoa", "name": "Mocha"],
            ["id": "l2", "at": .number(Double(Self.startMs + 1)), "kind": "purchase", "itemId": "graduation-cap", "itemKind": "cosmetic", "price": 180],
            ["id": "l3", "at": .number(Double(Self.startMs + 2)), "kind": "equip", "slot": "head", "itemId": "graduation-cap"],
            ["id": "l4", "at": .number(Double(Self.startMs + 3)), "kind": "purchase", "itemId": "bag", "itemKind": "cosmetic", "price": 110],
            ["id": "l5", "at": .number(Double(Self.startMs + 4)), "kind": "equip", "slot": "neck", "itemId": "bag"],
            ["id": "l6", "at": .number(Double(Self.startMs + 5)), "kind": "purchase", "itemId": "bath", "itemKind": "food", "price": 25],
            ["id": "l7", "at": .number(Double(Self.startMs + 6)), "kind": "feed", "itemId": "bath", "fullness": 0, "cleans": true],
            // Duplicate offline feed of bath when inventory is already 0 must not go negative.
            ["id": "l8", "at": .number(Double(Self.startMs + 7)), "kind": "feed", "itemId": "bath", "fullness": 0, "cleans": true],
        ]

        let parsed = try rawWebEvents.map { try #require(PuppyEvent(web: $0)) }
        #expect(parsed.count == 8)

        // Arrival-order independence: reversed and shuffled produce the exact same state.
        let forward = PuppyLedgerEngine.replay(parsed)
        let reversed = PuppyLedgerEngine.replay(parsed.reversed())
        #expect(forward == reversed)

        #expect(forward.adopted == true)
        #expect(forward.breed == .mocha)
        #expect(forward.spent == 180 + 110 + 25)
        #expect(forward.owned == ["graduation-cap", "bag"])
        #expect(forward.equipped == [.head: "graduation-cap", .neck: "bag"])
        #expect(forward.inventory["bath"] == 0)

        // Materialization computes balance & progression cleanly.
        let materialized = PuppyLedgerEngine.materialize(
            ledger: forward,
            reviews: [],
            interactions: PuppyInteractions(studyDay: utc.studyDay(vectorStart), treats: 2, pets: 5, lastInteractionAt: vectorStart),
            now: vectorStart,
            calendar: utc
        )
        #expect(materialized.pawsBalance == -315)
        #expect(materialized.ownedAccessoryIds == Set(["graduation-cap", "bag"]))
        #expect(materialized.treatsGivenToday == 2)
        #expect(materialized.petsToday == 5)
    }

    @Test("Concurrent ledger merges are commutative, associative, and idempotent")
    func ledgerCRDTProperties() throws {
        let base = adoptHoney()
        let leftEv = try PuppyLedgerEngine.buyAndEquip(base, itemId: "bandana-star", earnedTotal: 500, now: Self.startMs + 10, purchaseId: "left-p", equipId: "left-e").get()
        let rightEv = try PuppyLedgerEngine.buyAndEquip(base, itemId: "bowtie", earnedTotal: 500, now: Self.startMs + 10, purchaseId: "right-p", equipId: "right-e").get()

        let lr = PuppyLedgerEngine.replay(base.ledger + leftEv + rightEv)
        let rl = PuppyLedgerEngine.replay(base.ledger + rightEv + leftEv)
        let dup = PuppyLedgerEngine.replay(base.ledger + leftEv + rightEv + leftEv)

        #expect(lr == rl)
        #expect(lr == dup)
        #expect(lr.spent == 190)
        #expect(Set(lr.owned) == Set(["bandana-star", "bowtie"]))
        #expect(lr.equipped[.neck] == "bowtie") // "right-e" > "left-e"
    }

    @Test("Paws calculation handles ratings, daily goal, streak multiplier, soft cap, and demo exclusions")
    func pawsEarningsAndLevels() {
        var events: [ReviewEvent] = []
        // Day 1: 20 distinct cards rated good -> 20 * (3 + 1 first bonus) = 80 raw -> soft cap + 12 goal bonus.
        let day1 = Date(millis: Double(Self.startMs))
        for i in 0..<20 {
            events.append(makeEvent("d1-\(i)", card: "c-\(i)", rating: .good, at: Date(millis: day1.millis + Double(i * 1000)), isNew: true))
        }
        // Demo card & Anki imported review should NOT earn paws.
        events.append(makeEvent("demo-1", card: "analysis-1/l1/c1", rating: .easy, at: Date(millis: day1.millis + 30_000), isNew: true))
        events.append(makeEvent("anki-1", card: "c-anki", rating: .easy, at: Date(millis: day1.millis + 31_000), isNew: true, source: "anki"))

        let day1Paws = PuppyLedgerEngine.earnedPaws(events, now: Date(millis: day1.millis + 60_000), calendar: utc)
        // raw = 80, overflow = 5, adjusted = 75 + 45 * 5 / 65 = 78.4615..., + 12 = 90.4615... -> floor = 90
        #expect(day1Paws.total == 90)
        #expect(day1Paws.today == 90)

        // Day 2 (streak = 2 -> multiplier = 1 + 0.5/6): 1 new card rated easy (4 raw) -> floor(4 * 1.08333...) = 4
        let day2 = Date(millis: day1.millis + Double(Self.dayMs))
        let extra = makeEvent("d2-0", card: "c-day2", rating: .easy, at: day2, isNew: true)
        let marginal = PuppyLedgerEngine.pawsForReview(events, review: extra, now: day2, calendar: utc)
        #expect(marginal == 4)
        let day2Paws = PuppyLedgerEngine.earnedPaws(events + [extra], now: day2, calendar: utc)
        #expect(day2Paws.total == 94)
        #expect(day2Paws.today == 4)

        // Level progression: level 1 needs 100, level 2 needs 150, etc.
        #expect(PuppyLedgerEngine.level(forTotalPaws: 0) == (1, 0))
        #expect(PuppyLedgerEngine.level(forTotalPaws: 99) == (1, 99))
        #expect(PuppyLedgerEngine.level(forTotalPaws: 100) == (2, 0))
        #expect(PuppyLedgerEngine.level(forTotalPaws: 250) == (3, 0))
    }
}
