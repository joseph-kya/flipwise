import Foundation

/// Puppy coats. Raw values are the stable ids stored in the web's v1 puppy ledger
/// (`golden | cocoa | spotty`); the case names are the companion names shown in the app.
public enum PuppyBreed: String, Codable, CaseIterable, Sendable, Hashable {
    case honey = "golden"
    case mocha = "cocoa"
    case pepper = "spotty"

    /// Default companion name (`PUPPY_BREEDS[].name`).
    public var displayName: String {
        switch self {
        case .honey: "Honey"
        case .mocha: "Mocha"
        case .pepper: "Pepper"
        }
    }
}

/// Cosmetic slots, exactly as in `src/game/catalog.ts` (`neck | head | face`).
public enum PuppyAccessorySlot: String, Codable, CaseIterable, Sendable, Hashable {
    case head, neck, face

    /// Source-compatibility alias: eyewear (goggles, glasses) lives in the `face` slot.
    public static let eyewear: PuppyAccessorySlot = .face
}

/// A cosmetic accessory unlocked with paws.
public struct PuppyAccessory: Identifiable, Codable, Hashable, Sendable {
    public var id: String
    public var name: String
    public var slot: PuppyAccessorySlot
    public var costPaws: Int
    public var assetName: String

    public init(id: String, name: String, slot: PuppyAccessorySlot, costPaws: Int, assetName: String? = nil) {
        self.id = id
        self.name = name
        self.slot = slot
        self.costPaws = costPaws
        self.assetName = assetName ?? "accessory-\(id)"
    }
}

/// The accessory catalog and legacy id mapping (`ACCESSORIES`, `LEGACY_COSMETIC_MAP`).
public enum PuppyCatalog {
    public static let accessories: [PuppyAccessory] = [
        PuppyAccessory(id: "scarf-knit", name: "Knit Scarf", slot: .neck, costPaws: 80),
        PuppyAccessory(id: "bandana-star", name: "Star Bandana", slot: .neck, costPaws: 90),
        PuppyAccessory(id: "bowtie", name: "Velvet Bow Tie", slot: .neck, costPaws: 100),
        PuppyAccessory(id: "beret", name: "Cozy Beret", slot: .head, costPaws: 120),
        PuppyAccessory(id: "goggles", name: "Aviator Goggles", slot: .face, costPaws: 150),
        PuppyAccessory(id: "crown-gold", name: "Golden Crown", slot: .head, costPaws: 200),
    ]

    /// Retired pre-overhaul cosmetics mapped to their modern equivalents so every unlock survives.
    public static let legacyCosmeticMap: [String: String] = [
        "bandana-red": "bandana-star",
        "collar-gold": "scarf-knit",
        "party-hat": "beret",
        "grad-cap": "crown-gold",
        "glasses": "goggles",
    ]

    public static func resolveCosmeticId(_ id: String) -> String { legacyCosmeticMap[id] ?? id }

    public static func accessory(id: String) -> PuppyAccessory? {
        let canonical = resolveCosmeticId(id)
        return accessories.first { $0.id == canonical }
    }
}

/// `classic` (no companion on screen) or `game` (puppy mode).
public enum GameMode: String, Codable, CaseIterable, Sendable, Hashable {
    case classic, game
}

/// One immutable, append-only ledger event (`users/{uid}/puppy/{eventId}`), validated exactly like
/// `readGameEvent`. Retired items (`bath`, `bone`, `grad-cap`, …) and legacy food/feed events are
/// accepted and replayed without reviving the retired hunger mechanic.
public struct PuppyEvent: Identifiable, Codable, Hashable, Sendable {
    public enum Kind: String, Codable, Sendable, Hashable { case adopt, mode, purchase, feed, equip }
    public enum ItemKind: String, Codable, Sendable, Hashable { case food, cosmetic }

    public var id: String
    /// Milliseconds since the epoch (safe integer ≥ 0).
    public var at: Int
    public var kind: Kind
    public var breed: PuppyBreed?
    public var name: String?
    public var mode: GameMode?
    public var itemId: String?
    public var itemKind: ItemKind?
    public var price: Int?
    public var fullness: Int?
    public var cleans: Bool?
    public var slot: PuppyAccessorySlot?
    /// `equip` with `itemId == nil` means "unequip the slot".
    public var unequip: Bool

    public init(id: String, at: Int, kind: Kind, breed: PuppyBreed? = nil, name: String? = nil, mode: GameMode? = nil,
                itemId: String? = nil, itemKind: ItemKind? = nil, price: Int? = nil, fullness: Int? = nil,
                cleans: Bool? = nil, slot: PuppyAccessorySlot? = nil, unequip: Bool = false) {
        self.id = id
        self.at = at
        self.kind = kind
        self.breed = breed
        self.name = name
        self.mode = mode
        self.itemId = itemId
        self.itemKind = itemKind
        self.price = price
        self.fullness = fullness
        self.cleans = cleans
        self.slot = slot
        self.unequip = unequip
    }

    public static func adopt(id: String, at: Int, breed: PuppyBreed, name: String) -> PuppyEvent {
        PuppyEvent(id: id, at: at, kind: .adopt, breed: breed, name: name)
    }
    public static func mode(id: String, at: Int, mode: GameMode) -> PuppyEvent {
        PuppyEvent(id: id, at: at, kind: .mode, mode: mode)
    }
    public static func purchase(id: String, at: Int, itemId: String, itemKind: ItemKind, price: Int) -> PuppyEvent {
        PuppyEvent(id: id, at: at, kind: .purchase, itemId: itemId, itemKind: itemKind, price: price)
    }
    public static func feed(id: String, at: Int, itemId: String, fullness: Int, cleans: Bool) -> PuppyEvent {
        PuppyEvent(id: id, at: at, kind: .feed, itemId: itemId, fullness: fullness, cleans: cleans)
    }
    public static func equip(id: String, at: Int, slot: PuppyAccessorySlot, itemId: String?) -> PuppyEvent {
        PuppyEvent(id: id, at: at, kind: .equip, itemId: itemId, slot: slot, unequip: itemId == nil)
    }

    static func validTime(_ v: JSONValue?) -> Int? {
        guard let d = v?.doubleValue, d.isFinite, d >= 0, d <= 9_007_199_254_740_991, d.rounded(.towardZero) == d else { return nil }
        return Int(d)
    }

    /// `readGameEvent`: nil for anything the web app would reject.
    public init?(web value: JSONValue) {
        guard let o = value.objectValue, let id = o.string("id"), !id.isEmpty, !id.contains("/"),
              let at = PuppyEvent.validTime(o["at"]), let kind = o.string("kind") else { return nil }
        switch kind {
        case "adopt":
            guard let breed = o.string("breed").flatMap(PuppyBreed.init(rawValue:)), let name = o.string("name") else { return nil }
            self = .adopt(id: id, at: at, breed: breed, name: name)
        case "mode":
            guard let mode = o.string("mode").flatMap(GameMode.init(rawValue:)) else { return nil }
            self = .mode(id: id, at: at, mode: mode)
        case "purchase":
            guard let itemId = o.string("itemId"), let price = PuppyEvent.validTime(o["price"]),
                  let itemKind = o.string("itemKind").flatMap(ItemKind.init(rawValue:)) else { return nil }
            self = .purchase(id: id, at: at, itemId: itemId, itemKind: itemKind, price: price)
        case "feed":
            guard let itemId = o.string("itemId"), let cleans = o.bool("cleans"),
                  let fullness = PuppyEvent.validTime(o["fullness"]), fullness <= 100 else { return nil }
            self = .feed(id: id, at: at, itemId: itemId, fullness: fullness, cleans: cleans)
        case "equip":
            guard let slot = o.string("slot").flatMap(PuppyAccessorySlot.init(rawValue:)) else { return nil }
            if case .null? = o["itemId"] {
                self = .equip(id: id, at: at, slot: slot, itemId: nil)
            } else if let itemId = o.string("itemId") {
                self = .equip(id: id, at: at, slot: slot, itemId: itemId)
            } else {
                return nil
            }
        default:
            return nil
        }
    }

    /// The document body written to `users/{uid}/puppy/{id}` (`{ ...event }`).
    public var webValue: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "at": JSONValue(at), "kind": .string(kind.rawValue)]
        switch kind {
        case .adopt:
            o["breed"] = .string(breed?.rawValue ?? PuppyBreed.honey.rawValue)
            o["name"] = .string(name ?? "")
        case .mode:
            o["mode"] = .string(mode?.rawValue ?? GameMode.classic.rawValue)
        case .purchase:
            o["itemId"] = .string(itemId ?? "")
            o["itemKind"] = .string(itemKind?.rawValue ?? ItemKind.cosmetic.rawValue)
            o["price"] = JSONValue(price ?? 0)
        case .feed:
            o["itemId"] = .string(itemId ?? "")
            o["fullness"] = JSONValue(fullness ?? 0)
            o["cleans"] = .bool(cleans ?? false)
        case .equip:
            o["slot"] = .string(slot?.rawValue ?? PuppyAccessorySlot.neck.rawValue)
            o["itemId"] = unequip ? .null : .string(itemId ?? "")
        }
        return .object(o)
    }

    /// `JSON.stringify(event)` with `readGameEvent`'s key order (deterministic duplicate winner).
    var canonicalJSON: String {
        var parts = ["\"id\":" + JS.quoted(id), "\"at\":" + JS.numberToString(Double(at)), "\"kind\":" + JS.quoted(kind.rawValue)]
        switch kind {
        case .adopt:
            parts += ["\"breed\":" + JS.quoted(breed?.rawValue ?? ""), "\"name\":" + JS.quoted(name ?? "")]
        case .mode:
            parts += ["\"mode\":" + JS.quoted(mode?.rawValue ?? "")]
        case .purchase:
            parts += ["\"itemId\":" + JS.quoted(itemId ?? ""), "\"itemKind\":" + JS.quoted(itemKind?.rawValue ?? ""),
                      "\"price\":" + JS.numberToString(Double(price ?? 0))]
        case .feed:
            parts += ["\"itemId\":" + JS.quoted(itemId ?? ""), "\"fullness\":" + JS.numberToString(Double(fullness ?? 0)),
                      "\"cleans\":" + ((cleans ?? false) ? "true" : "false")]
        case .equip:
            parts += ["\"slot\":" + JS.quoted(slot?.rawValue ?? ""), "\"itemId\":" + (unequip ? "null" : JS.quoted(itemId ?? ""))]
        }
        return "{" + parts.joined(separator: ",") + "}"
    }
}

/// Materialised puppy state (ledger replay + paws from the review log + local interactions).
public struct PuppyState: Codable, Hashable, Sendable {
    public var breed: PuppyBreed
    public var name: String
    public var pawsBalance: Int
    public var totalPawsEarned: Int
    public var ownedAccessoryIds: Set<String>
    public var equippedAccessories: [PuppyAccessorySlot: String]
    /// Free treats given today (local interaction, never written to the ledger).
    public var treatsGivenToday: Int
    /// Pets today (local interaction, never written to the ledger).
    public var petsToday: Int
    public var lastInteractionAt: Date?
    /// Native-only progression derived from lifetime paws (see `PuppyLedgerEngine.level(forTotalPaws:)`).
    public var level: Int
    public var xp: Int

    /// Whether a companion has been adopted.
    public var isAdopted: Bool
    public var mode: GameMode
    public var adoptedAt: Date?
    /// Paws spent at checkout (retired items keep the price paid).
    public var spentPaws: Int
    /// Paws earned in the current study day.
    public var pawsEarnedToday: Int
    /// Legacy food inventory (retained, never consumed by new features).
    public var inventory: [String: Int]
    /// Owned cosmetics in unlock order.
    public var ownedAccessoryOrder: [String]

    public init(breed: PuppyBreed = .honey, name: String = PuppyBreed.honey.displayName, pawsBalance: Int = 0,
                totalPawsEarned: Int = 0, ownedAccessoryIds: Set<String> = [], equippedAccessories: [PuppyAccessorySlot: String] = [:],
                treatsGivenToday: Int = 0, petsToday: Int = 0, lastInteractionAt: Date? = nil, level: Int = 1, xp: Int = 0,
                isAdopted: Bool = false, mode: GameMode = .classic, adoptedAt: Date? = nil, spentPaws: Int = 0,
                pawsEarnedToday: Int = 0, inventory: [String: Int] = [:], ownedAccessoryOrder: [String] = []) {
        self.breed = breed
        self.name = name
        self.pawsBalance = pawsBalance
        self.totalPawsEarned = totalPawsEarned
        self.ownedAccessoryIds = ownedAccessoryIds
        self.equippedAccessories = equippedAccessories
        self.treatsGivenToday = treatsGivenToday
        self.petsToday = petsToday
        self.lastInteractionAt = lastInteractionAt
        self.level = level
        self.xp = xp
        self.isAdopted = isAdopted
        self.mode = mode
        self.adoptedAt = adoptedAt
        self.spentPaws = spentPaws
        self.pawsEarnedToday = pawsEarnedToday
        self.inventory = inventory
        self.ownedAccessoryOrder = ownedAccessoryOrder
    }

    public static let empty = PuppyState()
}

/// Device-local puppy interactions (pets and free treats are never ledger events on the web).
public struct PuppyInteractions: Codable, Hashable, Sendable {
    public var studyDay: String
    public var treats: Int
    public var pets: Int
    public var lastInteractionAt: Date?

    public init(studyDay: String = "", treats: Int = 0, pets: Int = 0, lastInteractionAt: Date? = nil) {
        self.studyDay = studyDay
        self.treats = treats
        self.pets = pets
        self.lastInteractionAt = lastInteractionAt
    }
}
