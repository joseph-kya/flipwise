import FlipwiseCore
import SwiftUI

/// What the puppy views draw. Build it from `FlipwiseCore.PuppyState` with
/// `init(state:pawsEarnedToday:)`, or directly for previews and onboarding.
///
/// Accessory IDs are stored in canonical form, so retired ledger IDs such as `party-hat`
/// render as their current equivalent.
public struct PuppyStageModel: Hashable, Sendable {
    public var breed: ClayBreed
    public var name: String
    public var pawsBalance: Int
    /// Paws earned in the current study day, if the caller knows it.
    public var pawsEarnedToday: Int?
    public var ownedAccessoryIDs: Set<String>
    public var equipped: [ClaySlot: String]

    public init(
        breed: ClayBreed,
        name: String? = nil,
        pawsBalance: Int = 0,
        pawsEarnedToday: Int? = nil,
        ownedAccessoryIDs: Set<String> = [],
        equipped: [ClaySlot: String] = [:]
    ) {
        self.breed = breed
        self.name = Self.sanitizedName(name ?? "", breed: breed)
        self.pawsBalance = max(0, pawsBalance)
        self.pawsEarnedToday = pawsEarnedToday
        self.ownedAccessoryIDs = Set(ownedAccessoryIDs.map(ClayAccessory.canonicalID))
        var slots: [ClaySlot: String] = [:]
        for (_, id) in equipped {
            if let accessory = ClayAccessory.resolve(id) { slots[accessory.slot] = accessory.id }
        }
        self.equipped = slots
    }

    /// Reads the replayed ledger state from `FlipwiseCore`.
    public init(state: PuppyState, pawsEarnedToday: Int? = nil) {
        self.init(
            breed: ClayBreed(state.breed),
            name: state.name,
            pawsBalance: state.pawsBalance,
            pawsEarnedToday: pawsEarnedToday ?? state.pawsEarnedToday,
            ownedAccessoryIDs: state.ownedAccessoryIds,
            equipped: Self.slots(from: state.equippedAccessories)
        )
    }

    /// Places each equipped ID by its own accessory slot, whatever the core slot is called.
    static func slots(from equipped: [PuppyAccessorySlot: String]) -> [ClaySlot: String] {
        var slots: [ClaySlot: String] = [:]
        for (slot, id) in equipped.sorted(by: { $0.key.rawValue < $1.key.rawValue }) {
            guard let accessory = ClayAccessory.resolve(id) else { continue }
            if let declared = ClaySlot(slotKey: slot.rawValue), declared != accessory.slot { continue }
            slots[accessory.slot] = accessory.id
        }
        return slots
    }

    public func isOwned(_ accessory: ClayAccessory) -> Bool {
        ownedAccessoryIDs.contains(accessory.id)
    }

    public func isWearing(_ accessory: ClayAccessory) -> Bool {
        equipped[accessory.slot] == accessory.id
    }

    public func accessory(in slot: ClaySlot) -> ClayAccessory? {
        equipped[slot].flatMap(ClayAccessory.resolve)
    }

    /// Trims, caps at 40 characters and falls back to the coat name, like `adopt` on the web.
    public static func sanitizedName(_ raw: String, breed: ClayBreed) -> String {
        let trimmed = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
        return trimmed.isEmpty ? breed.displayName : trimmed
    }

    public static let preview = PuppyStageModel(
        breed: .honey,
        name: "Honey",
        pawsBalance: 240,
        pawsEarnedToday: 36,
        ownedAccessoryIDs: ["scarf-knit", "beret"],
        equipped: [.neck: "scarf-knit"]
    )
}

/// Wardrobe failures the host can throw from `PuppyActions` to show an inline message.
public enum PuppyWardrobeError: LocalizedError, Sendable, Equatable {
    case insufficientPaws(needed: Int)
    case notOwned
    case unavailable(String)

    public var errorDescription: String? {
        switch self {
        case let .insufficientPaws(needed):
            "Review cards to earn \(needed) more \(needed == 1 ? "paw" : "paws")."
        case .notOwned:
            "Unlock this accessory before wearing it."
        case let .unavailable(message):
            message
        }
    }
}

/// Callbacks the host app wires to `FlipwiseStore`. Each ledger write (adopt, purchase,
/// equip) belongs to the host; the puppy views only ask for it.
///
/// Petting and treats are local and free. `didPet` and `didGiveTreat` exist only for counters
/// such as `PuppyState.petsToday` and must never spend paws.
public struct PuppyActions: Sendable {
    public var rename: @MainActor @Sendable (String) -> Void
    public var selectBreed: @MainActor @Sendable (PuppyBreed) -> Void
    /// Writes a cosmetic `purchase` followed by an `equip`.
    public var unlockAndWear: @MainActor @Sendable (ClayAccessory) throws -> Void
    public var wear: @MainActor @Sendable (ClayAccessory) throws -> Void
    /// Writes an `equip` with a null item ID for the accessory's slot.
    public var takeOff: @MainActor @Sendable (ClayAccessory) throws -> Void
    public var didPet: @MainActor @Sendable () -> Void
    public var didGiveTreat: @MainActor @Sendable () -> Void

    public init(
        rename: @escaping @MainActor @Sendable (String) -> Void = { _ in },
        selectBreed: @escaping @MainActor @Sendable (PuppyBreed) -> Void = { _ in },
        unlockAndWear: @escaping @MainActor @Sendable (ClayAccessory) throws -> Void = { _ in },
        wear: @escaping @MainActor @Sendable (ClayAccessory) throws -> Void = { _ in },
        takeOff: @escaping @MainActor @Sendable (ClayAccessory) throws -> Void = { _ in },
        didPet: @escaping @MainActor @Sendable () -> Void = {},
        didGiveTreat: @escaping @MainActor @Sendable () -> Void = {}
    ) {
        self.rename = rename
        self.selectBreed = selectBreed
        self.unlockAndWear = unlockAndWear
        self.wear = wear
        self.takeOff = takeOff
        self.didPet = didPet
        self.didGiveTreat = didGiveTreat
    }
}

extension EnvironmentValues {
    /// Lets `PuppyHomeStageView()` and `PuppyStyleSheetView()` read the puppy from the environment.
    @Entry public var puppyStageModel: PuppyStageModel? = nil
    @Entry public var puppyActions: PuppyActions = PuppyActions()
}

extension View {
    /// Supplies the puppy and its actions to every puppy view below.
    public func puppyGame(_ model: PuppyStageModel, actions: PuppyActions) -> some View {
        environment(\.puppyStageModel, model).environment(\.puppyActions, actions)
    }
}
