import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif

// Compiled into both the Flipwise app and the widget extension. The app writes a snapshot
// after each review, sync or puppy change; widgets and App Intents only read it.

/// The puppy coat as the widgets see it. Decoding also accepts the web ledger IDs.
public enum WidgetPuppyBreed: String, Codable, CaseIterable, Sendable {
    case honey
    case mocha
    case pepper

    public var displayName: String {
        switch self {
        case .honey: "Honey"
        case .mocha: "Mocha"
        case .pepper: "Pepper"
        }
    }

    public init(id: String) {
        switch id.lowercased() {
        case "mocha", "cocoa": self = .mocha
        case "pepper", "spotty": self = .pepper
        default: self = .honey
        }
    }

    public init(from decoder: any Decoder) throws {
        self.init(id: try decoder.singleValueContainer().decode(String.self))
    }
}

/// Everything the widgets and Siri need, shared through the App Group.
public struct WidgetSnapshot: Codable, Equatable, Sendable {
    public var dueCount: Int
    public var currentStreak: Int
    public var reviewedToday: Int
    public var puppyBreed: WidgetPuppyBreed
    public var puppyName: String
    public var pawsBalance: Int
    public var lastUpdated: Date
    /// When false the puppy widget invites the user to turn on Game mode.
    public var gameModeEnabled: Bool
    /// Canonical accessory IDs the puppy is wearing, so the widget shows the outfit.
    public var equippedAccessoryIDs: [String]

    public init(
        dueCount: Int,
        currentStreak: Int,
        reviewedToday: Int,
        puppyBreed: WidgetPuppyBreed,
        puppyName: String,
        pawsBalance: Int,
        lastUpdated: Date = .now,
        gameModeEnabled: Bool = true,
        equippedAccessoryIDs: [String] = []
    ) {
        self.dueCount = max(0, dueCount)
        self.currentStreak = max(0, currentStreak)
        self.reviewedToday = max(0, reviewedToday)
        self.puppyBreed = puppyBreed
        self.puppyName = puppyName
        self.pawsBalance = max(0, pawsBalance)
        self.lastUpdated = lastUpdated
        self.gameModeEnabled = gameModeEnabled
        self.equippedAccessoryIDs = equippedAccessoryIDs
    }

    private enum CodingKeys: String, CodingKey {
        case dueCount, currentStreak, reviewedToday, puppyBreed, puppyName, pawsBalance, lastUpdated, gameModeEnabled
        case equippedAccessoryIDs
    }

    /// Tolerates snapshots written by older or newer app versions.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let breed = try container.decodeIfPresent(WidgetPuppyBreed.self, forKey: .puppyBreed) ?? .honey
        self.init(
            dueCount: try container.decodeIfPresent(Int.self, forKey: .dueCount) ?? 0,
            currentStreak: try container.decodeIfPresent(Int.self, forKey: .currentStreak) ?? 0,
            reviewedToday: try container.decodeIfPresent(Int.self, forKey: .reviewedToday) ?? 0,
            puppyBreed: breed,
            puppyName: try container.decodeIfPresent(String.self, forKey: .puppyName) ?? breed.displayName,
            pawsBalance: try container.decodeIfPresent(Int.self, forKey: .pawsBalance) ?? 0,
            lastUpdated: try container.decodeIfPresent(Date.self, forKey: .lastUpdated) ?? .distantPast,
            gameModeEnabled: try container.decodeIfPresent(Bool.self, forKey: .gameModeEnabled) ?? true,
            equippedAccessoryIDs: try container.decodeIfPresent([String].self, forKey: .equippedAccessoryIDs) ?? []
        )
    }

    /// Before the app has written anything.
    public static let empty = WidgetSnapshot(
        dueCount: 0, currentStreak: 0, reviewedToday: 0,
        puppyBreed: .honey, puppyName: "Honey", pawsBalance: 0,
        lastUpdated: .distantPast, gameModeEnabled: false
    )

    /// Widget gallery and redacted placeholders.
    public static let placeholder = WidgetSnapshot(
        dueCount: 24, currentStreak: 7, reviewedToday: 18,
        puppyBreed: .honey, puppyName: "Honey", pawsBalance: 240,
        lastUpdated: .now, gameModeEnabled: true, equippedAccessoryIDs: ["scarf-knit"]
    )

    /// Today's progress, 0...1, for gauges.
    public var progress: Double {
        let total = reviewedToday + dueCount
        return total == 0 ? 1 : Double(reviewedToday) / Double(total)
    }
}

/// Reads and writes the shared snapshot in the `group.com.flipwise.app` container.
public struct WidgetSnapshotStore: Sendable {
    public static let appGroupIdentifier = "group.com.flipwise.app"
    public static let shared = WidgetSnapshotStore()

    private static let snapshotKey = "flipwise.widgets.snapshot.v1"
    private static let pendingRouteKey = "flipwise.widgets.pendingRoute.v1"

    private let suiteName: String?

    /// - Parameter suiteName: The App Group, or nil for the standard defaults (tests).
    public init(suiteName: String? = WidgetSnapshotStore.appGroupIdentifier) {
        self.suiteName = suiteName
    }

    private var defaults: UserDefaults {
        // Falls back to standard defaults if the App Group entitlement is missing, so a
        // misconfigured build degrades to an app-local snapshot instead of crashing.
        suiteName.flatMap(UserDefaults.init(suiteName:)) ?? .standard
    }

    public func load() -> WidgetSnapshot? {
        guard let data = defaults.data(forKey: Self.snapshotKey) else { return nil }
        return try? JSONDecoder.snapshot.decode(WidgetSnapshot.self, from: data)
    }

    public func loadOrEmpty() -> WidgetSnapshot { load() ?? .empty }

    /// Saves the snapshot and asks WidgetKit to refresh when anything visible changed.
    public func save(_ snapshot: WidgetSnapshot, reloadWidgets: Bool = true) throws {
        let previous = load()
        let data = try JSONEncoder.snapshot.encode(snapshot)
        defaults.set(data, forKey: Self.snapshotKey)
        guard reloadWidgets else { return }
        var comparable = snapshot
        comparable.lastUpdated = previous?.lastUpdated ?? snapshot.lastUpdated
        if previous != comparable { Self.reloadWidgets() }
    }

    /// Reads, changes and saves the snapshot in one step.
    public func update(reloadWidgets: Bool = true, _ change: (inout WidgetSnapshot) -> Void) throws {
        var snapshot = loadOrEmpty()
        change(&snapshot)
        snapshot.lastUpdated = .now
        try save(snapshot, reloadWidgets: reloadWidgets)
    }

    public static func reloadWidgets() {
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
        #endif
    }

    // MARK: Pending route

    /// Set by intents that open the app, as a fallback for the URL they also open.
    public func setPendingRoute(_ url: URL?) {
        defaults.set(url?.absoluteString, forKey: Self.pendingRouteKey)
    }

    /// The app calls this when it becomes active and navigates if a route is waiting.
    public func consumePendingRoute() -> URL? {
        guard let value = defaults.string(forKey: Self.pendingRouteKey) else { return nil }
        defaults.removeObject(forKey: Self.pendingRouteKey)
        return URL(string: value)
    }
}

/// The `flipwise://` routes the widgets and intents open.
public enum WidgetDeepLink {
    public static let scheme = "flipwise"
    public static let study = URL(string: "flipwise://study")!
    public static let puppy = URL(string: "flipwise://puppy")!

    public static func deck(_ id: String) -> URL {
        var components = URLComponents()
        components.scheme = scheme
        components.host = "deck"
        components.path = "/" + id
        return components.url ?? study
    }
}

/// Widget kinds, for targeted reloads with `WidgetCenter.shared.reloadTimelines(ofKind:)`.
public enum FlipwiseWidgetKind {
    public static let dueStreak = "com.flipwise.widgets.due-streak"
    public static let puppy = "com.flipwise.widgets.puppy"
}

private extension JSONEncoder {
    static var snapshot: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .secondsSince1970
        return encoder
    }
}

private extension JSONDecoder {
    static var snapshot: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .secondsSince1970
        return decoder
    }
}
