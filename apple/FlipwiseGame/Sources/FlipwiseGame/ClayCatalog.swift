import FlipwiseCore
import SwiftUI

/// The three clay coats. Mirrors `PUPPY_BREEDS` in `src/game/catalog.ts`, where the stored
/// ledger IDs are `golden`, `cocoa` and `spotty`.
public enum ClayBreed: String, CaseIterable, Identifiable, Codable, Sendable {
    case honey
    case mocha
    case pepper

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .honey: "Honey"
        case .mocha: "Mocha"
        case .pepper: "Pepper"
        }
    }

    /// The breed ID written to `users/{uid}/puppy/{eventId}` by the web app.
    public var ledgerID: String {
        switch self {
        case .honey: "golden"
        case .mocha: "cocoa"
        case .pepper: "spotty"
        }
    }

    /// Accepts both the native names and the web ledger IDs.
    public init?(id: String) {
        switch id.lowercased() {
        case "honey", "golden": self = .honey
        case "mocha", "cocoa": self = .mocha
        case "pepper", "spotty": self = .pepper
        default: return nil
        }
    }

    public init(_ breed: PuppyBreed) {
        switch breed {
        case .honey: self = .honey
        case .mocha: self = .mocha
        case .pepper: self = .pepper
        }
    }

    public var coreBreed: PuppyBreed {
        switch self {
        case .honey: .honey
        case .mocha: .mocha
        case .pepper: .pepper
        }
    }

    public func asset(_ expression: ClayExpression) -> ClayAsset {
        switch (self, expression) {
        case (.honey, .idle): .honeyIdle
        case (.honey, .happy): .honeyHappy
        case (.honey, .cozy): .honeyCozy
        case (.mocha, .idle): .mochaIdle
        case (.mocha, .happy): .mochaHappy
        case (.mocha, .cozy): .mochaCozy
        case (.pepper, .idle): .pepperIdle
        case (.pepper, .happy): .pepperHappy
        case (.pepper, .cozy): .pepperCozy
        }
    }

    /// A swatch sampled from each render, for chips and selection rings.
    public var coatColor: Color {
        switch self {
        case .honey: Color(red: 0.89, green: 0.69, blue: 0.38)
        case .mocha: Color(red: 0.55, green: 0.34, blue: 0.22)
        case .pepper: Color(red: 0.36, green: 0.36, blue: 0.40)
        }
    }
}

/// The clay poses: `idle`, `happy` after a pet or treat, and `cozy` while being stroked.
public enum ClayExpression: String, CaseIterable, Sendable {
    case idle
    case happy
    case cozy
}

/// Accessory slots from `src/game/catalog.ts`. One item per slot.
public enum ClaySlot: String, CaseIterable, Identifiable, Codable, Sendable {
    case neck
    case head
    case face

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .neck: "Neck"
        case .head: "Head"
        case .face: "Face"
        }
    }

    /// Back to front, matching the web layering: neck, then face, then head.
    public static let drawOrder: [ClaySlot] = [.neck, .face, .head]

    /// Accepts the web slot names and the native contract's alternatives.
    public init?(slotKey: String) {
        switch slotKey.lowercased() {
        case "neck", "collar": self = .neck
        case "head", "hat": self = .head
        case "face", "eyewear", "eyes", "glasses": self = .face
        default: return nil
        }
    }

    /// The matching `FlipwiseCore` slot, resolved by raw value so either naming scheme works.
    public var coreSlot: PuppyAccessorySlot? {
        let candidates: [String] = switch self {
        case .neck: ["neck", "collar"]
        case .head: ["head", "hat"]
        case .face: ["face", "eyewear", "eyes"]
        }
        return candidates.lazy.compactMap { PuppyAccessorySlot(rawValue: $0) }.first
    }
}

/// Where an accessory sits on the shared 560px coat canvas, in percent of the canvas.
/// The values are the `fit` table in `src/game/art/Puppy.tsx`.
struct ClayFit: Hashable, Sendable {
    let left: Double
    let top: Double
    let width: Double
    let angle: Double
}

/// A wearable cosmetic. Paws buy cosmetics only: there is no food, hunger or care timer.
public struct ClayAccessory: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let price: Int
    public let slot: ClaySlot
    public let asset: ClayAsset
    let fit: ClayFit

    /// The same order and prices as `ACCESSORIES` in `src/game/catalog.ts`.
    public static let all: [ClayAccessory] = [
        ClayAccessory(id: "scarf-knit", name: "Knit Scarf", price: 80, slot: .neck, asset: .scarfKnit,
                      fit: ClayFit(left: 24, top: 41, width: 40, angle: 4)),
        ClayAccessory(id: "bandana-star", name: "Star Bandana", price: 90, slot: .neck, asset: .bandanaStar,
                      fit: ClayFit(left: 28, top: 43, width: 32, angle: 4)),
        ClayAccessory(id: "bowtie", name: "Velvet Bow Tie", price: 100, slot: .neck, asset: .bowtie,
                      fit: ClayFit(left: 32, top: 43, width: 21, angle: 6)),
        ClayAccessory(id: "beret", name: "Cozy Beret", price: 120, slot: .head, asset: .beret,
                      fit: ClayFit(left: 26, top: -5, width: 37, angle: 4)),
        ClayAccessory(id: "goggles", name: "Aviator Goggles", price: 150, slot: .face, asset: .goggles,
                      fit: ClayFit(left: 23.5, top: 8.5, width: 40, angle: -5)),
        ClayAccessory(id: "crown-gold", name: "Golden Crown", price: 200, slot: .head, asset: .crownGold,
                      fit: ClayFit(left: 30, top: -3, width: 30, angle: 12)),
    ]

    /// Retired IDs from older ledgers, resolved on read and never rewritten (`LEGACY_COSMETIC_MAP`).
    public static let legacyIDs: [String: String] = [
        "bandana-red": "bandana-star",
        "collar-gold": "scarf-knit",
        "party-hat": "beret",
        "grad-cap": "crown-gold",
        "glasses": "goggles",
    ]

    public static func canonicalID(_ id: String) -> String {
        legacyIDs[id] ?? id
    }

    /// Looks up a current or retired accessory ID. Unknown IDs, including legacy food such as
    /// `bag` or `bath`, return nil so they never render.
    public static func resolve(_ id: String) -> ClayAccessory? {
        let canonical = canonicalID(id)
        return all.first { $0.id == canonical }
    }

    public static func accessories(in slot: ClaySlot) -> [ClayAccessory] {
        all.filter { $0.slot == slot }
    }
}
