import Foundation

/// Easy Days level per weekday (Anki 24.11).
public enum EasyDayLevel: String, Codable, CaseIterable, Sendable, Hashable {
    case normal, reduced, minimum

    /// Target load multiplier (`EASY_DAY_WEIGHT`).
    public var weight: Double {
        switch self {
        case .normal: 1
        case .reduced: 0.5
        case .minimum: 0
        }
    }
}

/// Theme. `system` is stored as the web's `"auto"`; `black` is the web's OLED theme.
public enum ThemeMode: String, Codable, CaseIterable, Sendable, Hashable {
    case system = "auto"
    case light
    case dark
    case black
}

/// User settings.
///
/// The *synced* part is exactly the web's `AppearanceSettings` (one `settings~appearance` record,
/// merged per field). The *device* part (`gameModeEnabled`, `hapticsEnabled`, …) never leaves the
/// device, mirroring how the web keeps device-only preferences out of sync.
public struct UserSettings: Codable, Hashable, Sendable {
    // MARK: Synced study settings
    /// FSRS desired retention (0.70 – 0.99).
    public var requestRetention: Double
    public var loadBalance: Bool
    public var easyDays: [Weekday: EasyDayLevel]
    /// New cards per day across all courses.
    public var dailyNewLimit: Int
    /// Reviews per day across all courses; nil = no limit.
    public var dailyReviewLimit: Int?
    /// `slow | medium | aggressive | exam | custom`
    public var pace: String

    // MARK: Synced appearance settings
    public var themeMode: ThemeMode
    public var accent: String
    public var cardStyle: String
    public var font: String
    public var textSize: String
    /// `full | reduced | off`
    public var motion: String
    public var gradientSurfaces: Bool
    public var gradientBackground: Bool
    public var gradientMotion: String
    public var gradientPalette: String
    public var gradientIntensity: String
    public var gradientReduced: Bool
    /// Settings fields written by newer clients, kept locally (the web whitelist never syncs them).
    public var additionalSyncedFields: [String: JSONValue]

    // MARK: Device-only
    /// Must stay 36500 for cross-device parity; smaller values are enforced by recording
    /// `scheduledDays` on the review event, which every client replays verbatim.
    public var maximumInterval: Int
    /// Recorded on each review (`fuzz`), so web replay stays identical.
    public var enableFuzz: Bool
    public var gameModeEnabled: Bool
    public var hapticsEnabled: Bool
    /// nil = follow the system Reduce Motion setting.
    public var reduceMotionOverride: Bool?
    public var selectedPuppyBreed: PuppyBreed

    public init(
        requestRetention: Double = 0.9,
        loadBalance: Bool = false,
        easyDays: [Weekday: EasyDayLevel] = UserSettings.defaultEasyDays,
        dailyNewLimit: Int = 40,
        dailyReviewLimit: Int? = nil,
        pace: String = "custom",
        themeMode: ThemeMode = .system,
        accent: String = "blue",
        cardStyle: String = "classic",
        font: String = "system",
        textSize: String = "md",
        motion: String = "full",
        gradientSurfaces: Bool = true,
        gradientBackground: Bool = false,
        gradientMotion: String = "animated",
        gradientPalette: String = "ocean",
        gradientIntensity: String = "bold",
        gradientReduced: Bool = false,
        additionalSyncedFields: [String: JSONValue] = [:],
        maximumInterval: Int = FSRSParameters.defaultMaximumInterval,
        enableFuzz: Bool = true,
        gameModeEnabled: Bool = false,
        hapticsEnabled: Bool = true,
        reduceMotionOverride: Bool? = nil,
        selectedPuppyBreed: PuppyBreed = .honey
    ) {
        self.requestRetention = requestRetention
        self.loadBalance = loadBalance
        self.easyDays = easyDays
        self.dailyNewLimit = dailyNewLimit
        self.dailyReviewLimit = dailyReviewLimit
        self.pace = pace
        self.themeMode = themeMode
        self.accent = accent
        self.cardStyle = cardStyle
        self.font = font
        self.textSize = textSize
        self.motion = motion
        self.gradientSurfaces = gradientSurfaces
        self.gradientBackground = gradientBackground
        self.gradientMotion = gradientMotion
        self.gradientPalette = gradientPalette
        self.gradientIntensity = gradientIntensity
        self.gradientReduced = gradientReduced
        self.additionalSyncedFields = additionalSyncedFields
        self.maximumInterval = maximumInterval
        self.enableFuzz = enableFuzz
        self.gameModeEnabled = gameModeEnabled
        self.hapticsEnabled = hapticsEnabled
        self.reduceMotionOverride = reduceMotionOverride
        self.selectedPuppyBreed = selectedPuppyBreed
    }

    public static let defaultEasyDays: [Weekday: EasyDayLevel] = Dictionary(uniqueKeysWithValues: Weekday.allCases.map { ($0, .normal) })
    public static let `default` = UserSettings()

    /// True when Easy Days expresses a relative preference (not all seven identical).
    public var hasEasyDays: Bool {
        let first = easyDays[.mon] ?? .normal
        return Weekday.allCases.contains { (easyDays[$0] ?? .normal) != first }
    }

    public var balanceOptions: BalanceOptions {
        BalanceOptions(loadBalance: loadBalance, easyDays: easyDays)
    }

    /// The FSRS parameters this device schedules with.
    public var fsrsParameters: FSRSParameters {
        FSRSParameters(requestRetention: requestRetention, enableFuzz: enableFuzz)
    }

    // MARK: Web codec

    static let accents: Set<String> = ["blue", "indigo", "purple", "pink", "orange", "teal"]
    static let palettes: Set<String> = ["ocean", "dusk", "ember", "moss", "twilight", "glacier", "rose", "gold", "ink"]
    static let knownWebKeys: Set<String> = [
        "retention", "loadBalance", "easyDays", "newPerDay", "reviewsPerDay", "pace", "accent", "theme", "cardStyle",
        "font", "textSize", "motion", "gradientSurfaces", "gradientBackground", "gradientMotion", "gradientPalette",
        "gradientIntensity", "gradientReduced",
    ]

    /// `sanitizeSettings` applied to a web settings object, keeping device-only fields from `device`.
    public init(web value: JSONValue?, device: UserSettings = .default) {
        self = device
        let raw = value?.objectValue ?? [:]
        func pick(_ key: String, _ allowed: Set<String>, _ fallback: String) -> String {
            if let v = raw.string(key), allowed.contains(v) { return v }
            return fallback
        }
        if let r = raw.double("retention"), r >= 0.7, r <= 0.99 { requestRetention = r } else { requestRetention = 0.9 }
        loadBalance = raw.bool("loadBalance") ?? false
        let ed = raw["easyDays"]?.objectValue ?? [:]
        easyDays = Dictionary(uniqueKeysWithValues: Weekday.allCases.map { day in
            (day, ed.string(day.rawValue).flatMap(EasyDayLevel.init(rawValue:)) ?? .normal)
        })
        if let n = raw.double("newPerDay"), n >= 0, n <= 500 { dailyNewLimit = Int(JS.round(n)) } else { dailyNewLimit = 40 }
        if let n = raw.double("reviewsPerDay"), n >= 1, n <= 5000 { dailyReviewLimit = Int(JS.round(n)) } else { dailyReviewLimit = nil }
        pace = pick("pace", StudyLimits.presets, "custom")
        accent = pick("accent", Self.accents, "blue")
        themeMode = raw.string("theme").flatMap(ThemeMode.init(rawValue:)) ?? .system
        cardStyle = pick("cardStyle", ["classic", "glass", "paper"], "classic")
        font = pick("font", ["system", "rounded", "serif"], "system")
        textSize = pick("textSize", ["sm", "md", "lg"], "md")
        motion = pick("motion", ["full", "reduced", "off"], "full")
        gradientSurfaces = raw.bool("gradientSurfaces") ?? true
        gradientBackground = raw.bool("gradientBackground") ?? false
        gradientMotion = pick("gradientMotion", ["animated", "still"], "animated")
        gradientPalette = pick("gradientPalette", Self.palettes, "ocean")
        gradientIntensity = pick("gradientIntensity", ["subtle", "bold"], "bold")
        gradientReduced = raw.bool("gradientReduced") ?? false
        additionalSyncedFields = raw.filter { !Self.knownWebKeys.contains($0.key) }
    }

    /// The synced settings object: exactly the web's whitelisted `sanitizeSettings` fields
    /// (device-only values and unknown fields never leave the device).
    public var webValue: JSONValue {
        let o: [String: JSONValue] = [
            "retention": .number(requestRetention),
            "loadBalance": .bool(loadBalance),
            "easyDays": .object(Dictionary(uniqueKeysWithValues: Weekday.allCases.map { ($0.rawValue, JSONValue.string((easyDays[$0] ?? .normal).rawValue)) })),
            "newPerDay": JSONValue(dailyNewLimit),
            "reviewsPerDay": dailyReviewLimit.map { JSONValue($0) } ?? .null,
            "pace": .string(pace),
            "accent": .string(accent),
            "theme": .string(themeMode.rawValue),
            "cardStyle": .string(cardStyle),
            "font": .string(font),
            "textSize": .string(textSize),
            "motion": .string(motion),
            "gradientSurfaces": .bool(gradientSurfaces),
            "gradientBackground": .bool(gradientBackground),
            "gradientMotion": .string(gradientMotion),
            "gradientPalette": .string(gradientPalette),
            "gradientIntensity": .string(gradientIntensity),
            "gradientReduced": .bool(gradientReduced),
        ]
        return .object(o)
    }

    /// Effective reduce-motion given the system preference.
    public func reduceMotion(systemPrefersReducedMotion: Bool) -> Bool {
        if let reduceMotionOverride { return reduceMotionOverride }
        return motion != "full" || systemPrefersReducedMotion
    }
}
