import Foundation

/// A lossless, `Sendable` JSON tree.
///
/// Web records (cards, decks, subjects, settings) carry fields this native port does not model
/// (Anki fields, schedules, future additions). Every record keeps them as `JSONValue` so a round
/// trip through the iOS/macOS app never drops data written by the web app or by a newer client.
public enum JSONValue: Sendable, Hashable, Codable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }

    // MARK: Accessors

    public var stringValue: String? { if case .string(let v) = self { return v }; return nil }
    public var doubleValue: Double? { if case .number(let v) = self { return v }; return nil }
    public var boolValue: Bool? { if case .bool(let v) = self { return v }; return nil }
    public var arrayValue: [JSONValue]? { if case .array(let v) = self { return v }; return nil }
    public var objectValue: [String: JSONValue]? { if case .object(let v) = self { return v }; return nil }
    public var isNull: Bool { if case .null = self { return true }; return false }

    /// Integral number (finite, no fractional part, safe integer range).
    public var intValue: Int? {
        guard case .number(let v) = self, v.isFinite, v.rounded(.towardZero) == v, abs(v) <= 9_007_199_254_740_991 else { return nil }
        return Int(v)
    }

    public subscript(key: String) -> JSONValue? {
        if case .object(let o) = self { return o[key] }
        return nil
    }

    // MARK: Parsing / serialisation

    /// Parses UTF-8 JSON text.
    public static func parse(_ data: Data) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: data)
    }

    public static func parse(_ text: String) throws -> JSONValue {
        try parse(Data(text.utf8))
    }

    /// `JSON.stringify` output (no whitespace). Object keys are emitted in sorted order so output is
    /// deterministic; `stableStringify` additionally matches the web app's hashing input exactly.
    public func jsonString() -> String {
        var out = ""
        write(into: &out, sorted: true)
        return out
    }

    public func jsonData() -> Data { Data(jsonString().utf8) }

    func write(into out: inout String, sorted: Bool) {
        switch self {
        case .null: out += "null"
        case .bool(let v): out += v ? "true" : "false"
        case .number(let v): out += v.isFinite ? JS.numberToString(v) : "null"
        case .string(let v): JS.appendQuoted(v, to: &out)
        case .array(let items):
            out += "["
            for (i, item) in items.enumerated() {
                if i > 0 { out += "," }
                item.write(into: &out, sorted: sorted)
            }
            out += "]"
        case .object(let dict):
            out += "{"
            var first = true
            for key in dict.keys.sorted(by: JS.utf16Less) {
                if !first { out += "," }
                first = false
                JS.appendQuoted(key, to: &out)
                out += ":"
                dict[key]!.write(into: &out, sorted: sorted)
            }
            out += "}"
        }
    }
}

extension JSONValue: ExpressibleByStringLiteral, ExpressibleByIntegerLiteral, ExpressibleByFloatLiteral,
    ExpressibleByBooleanLiteral, ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral, ExpressibleByNilLiteral {
    public init(stringLiteral value: String) { self = .string(value) }
    public init(integerLiteral value: Int) { self = .number(Double(value)) }
    public init(floatLiteral value: Double) { self = .number(value) }
    public init(booleanLiteral value: Bool) { self = .bool(value) }
    public init(arrayLiteral elements: JSONValue...) { self = .array(elements) }
    public init(dictionaryLiteral elements: (String, JSONValue)...) {
        var dict: [String: JSONValue] = [:]
        for (k, v) in elements { dict[k] = v }
        self = .object(dict)
    }
    public init(nilLiteral: ()) { self = .null }
}

public extension JSONValue {
    init(_ value: Int) { self = .number(Double(value)) }
    init(_ value: Double) { self = .number(value) }
    init(_ value: String?) { self = value.map { .string($0) } ?? .null }
    init(_ value: [String]) { self = .array(value.map { .string($0) }) }
    init(_ value: [String: String]) { self = .object(value.mapValues { .string($0) }) }
}

/// Helpers for reading loosely typed web JSON objects.
extension Dictionary where Key == String, Value == JSONValue {
    func string(_ key: String) -> String? { self[key]?.stringValue }
    func double(_ key: String) -> Double? {
        guard let v = self[key]?.doubleValue, v.isFinite else { return nil }
        return v
    }
    func int(_ key: String) -> Int? { self[key]?.intValue }
    func bool(_ key: String) -> Bool? { self[key]?.boolValue }
    func stringArray(_ key: String) -> [String]? {
        self[key]?.arrayValue?.compactMap(\.stringValue)
    }
    func stringMap(_ key: String) -> [String: String]? {
        self[key]?.objectValue?.compactMapValues(\.stringValue)
    }
}
