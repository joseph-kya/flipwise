import Foundation

/// Bit-exact re-implementations of the JavaScript primitives the web app relies on for hashing,
/// fuzz seeds and id encoding. Any divergence here would make two devices disagree on sync hashes
/// or FSRS fuzz, so everything follows the ECMAScript spec rather than Swift conventions.
public enum JS {
    /// `Math.round`: nearest integer, ties toward +∞ (Swift's `.rounded()` ties away from zero).
    @inlinable
    public static func round(_ x: Double) -> Double {
        guard x.isFinite else { return x }
        let floor = x.rounded(.down)
        return x - floor >= 0.5 ? floor + 1 : floor
    }

    /// `roundTo(num, decimals)` from ts-fsrs: `Math.round(num * 10^d) / 10^d`.
    @inlinable
    public static func roundTo(_ num: Double, _ decimals: Int) -> Double {
        let factor = pow(10.0, Double(decimals))
        return round(num * factor) / factor
    }

    /// `Math.imul` on the low 32 bits.
    @inlinable
    public static func imul(_ a: UInt32, _ b: UInt32) -> UInt32 { a &* b }

    /// `Number.prototype.toString()` for finite doubles (ECMAScript Number::toString, radix 10).
    public static func numberToString(_ value: Double) -> String {
        if value.isNaN { return "NaN" }
        if value.isInfinite { return value < 0 ? "-Infinity" : "Infinity" }
        if value == 0 { return "0" }
        if value < 0 { return "-" + numberToString(-value) }
        // Swift's description is the shortest round-tripping representation, like JS. Re-layout it.
        let (digits, n) = shortestDigits(value)
        let k = digits.count
        if k <= n && n <= 21 {
            return digits + String(repeating: "0", count: n - k)
        }
        if 0 < n && n <= 21 {
            let idx = digits.index(digits.startIndex, offsetBy: n)
            return String(digits[..<idx]) + "." + String(digits[idx...])
        }
        if -6 < n && n <= 0 {
            return "0." + String(repeating: "0", count: -n) + digits
        }
        let e = n - 1
        let expPart = e < 0 ? "e-\(-e)" : "e+\(e)"
        if k == 1 { return digits + expPart }
        let first = digits.prefix(1)
        return first + "." + digits.dropFirst() + expPart
    }

    /// Decimal digits `d1…dk` (no leading/trailing zeros) and exponent `n` with value = 0.d1…dk × 10^n.
    static func shortestDigits(_ value: Double) -> (String, Int) {
        let text = "\(value)" // e.g. "123.45", "1e-07", "1.2345e+21", "5e-324"
        var mantissa = Substring(text)
        var exponent = 0
        if let eIdx = text.firstIndex(where: { $0 == "e" || $0 == "E" }) {
            mantissa = text[..<eIdx]
            exponent = Int(text[text.index(after: eIdx)...]) ?? 0
        }
        var intPart = Substring(mantissa)
        var fracPart: Substring = ""
        if let dot = mantissa.firstIndex(of: ".") {
            intPart = mantissa[..<dot]
            fracPart = mantissa[mantissa.index(after: dot)...]
        }
        var all = String(intPart) + String(fracPart)
        var pointPos = intPart.count + exponent // digits before the decimal point
        while all.hasPrefix("0") && all.count > 1 {
            all.removeFirst()
            pointPos -= 1
        }
        while all.hasSuffix("0") && all.count > 1 { all.removeLast() }
        return (all, pointPos)
    }

    /// `JSON.stringify(string)` appended to `out`.
    public static func appendQuoted(_ s: String, to out: inout String) {
        out.append("\"")
        for unit in s.unicodeScalars {
            switch unit {
            case "\"": out.append("\\\"")
            case "\\": out.append("\\\\")
            case "\u{08}": out.append("\\b")
            case "\u{0C}": out.append("\\f")
            case "\n": out.append("\\n")
            case "\r": out.append("\\r")
            case "\t": out.append("\\t")
            default:
                if unit.value < 0x20 {
                    out.append(String(format: "\\u%04x", unit.value))
                } else {
                    out.unicodeScalars.append(unit)
                }
            }
        }
        out.append("\"")
    }

    public static func quoted(_ s: String) -> String {
        var out = ""
        appendQuoted(s, to: &out)
        return out
    }

    /// Default `Array.prototype.sort` order for strings: UTF-16 code unit comparison.
    public static func utf16Less(_ a: String, _ b: String) -> Bool {
        var ia = a.utf16.makeIterator(), ib = b.utf16.makeIterator()
        while true {
            switch (ia.next(), ib.next()) {
            case (nil, nil): return false
            case (nil, _): return true
            case (_, nil): return false
            case let (x?, y?): if x != y { return x < y }
            }
        }
    }

    private static let uriUnreserved: CharacterSet = {
        var set = CharacterSet()
        set.insert(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
        return set
    }()

    /// `encodeURIComponent`.
    public static func encodeURIComponent(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: uriUnreserved) ?? s
    }

    /// `decodeURIComponent`; nil when the input is malformed (JS throws URIError).
    public static func decodeURIComponent(_ s: String) -> String? {
        s.removingPercentEncoding
    }

    /// `new Date(ms).toISOString()`: `YYYY-MM-DDTHH:mm:ss.sssZ` in UTC.
    public static func isoString(fromMillis ms: Double) -> String {
        let totalMs = Int64(ms.rounded(.down))
        let days = totalMs >= 0 ? totalMs / 86_400_000 : (totalMs - 86_399_999) / 86_400_000
        let msOfDay = totalMs - days * 86_400_000
        let (y, m, d) = civilFromDays(days)
        let h = msOfDay / 3_600_000, mi = (msOfDay / 60_000) % 60, s = (msOfDay / 1000) % 60, milli = msOfDay % 1000
        let year = y >= 0 && y <= 9999 ? String(format: "%04lld", y) : (y < 0 ? String(format: "-%06lld", -y) : String(format: "+%06lld", y))
        return "\(year)-\(String(format: "%02lld", m))-\(String(format: "%02lld", d))T\(String(format: "%02lld:%02lld:%02lld.%03lld", h, mi, s, milli))Z"
    }

    public static func isoString(_ date: Date) -> String {
        isoString(fromMillis: (date.timeIntervalSince1970 * 1000).rounded())
    }

    /// `Date.parse` for ISO-8601 strings (the only format the web app writes). Returns ms or nil.
    public static func parseDate(_ s: String) -> Double? {
        // Fast path: YYYY-MM-DDTHH:mm:ss(.sss)?(Z|±HH:mm)?
        let u = Array(s.utf8)
        func num(_ from: Int, _ len: Int) -> Int? {
            guard from + len <= u.count else { return nil }
            var v = 0
            for i in from..<(from + len) {
                let c = u[i]
                guard c >= 48 && c <= 57 else { return nil }
                v = v * 10 + Int(c - 48)
            }
            return v
        }
        guard u.count >= 10, let y = num(0, 4), u[4] == 45, let mo = num(5, 2), u[7] == 45, let d = num(8, 2),
              (1...12).contains(mo), (1...31).contains(d) else { return nil }
        var ms = Double(daysFromCivil(Int64(y), Int64(mo), Int64(d))) * 86_400_000
        if u.count == 10 { return ms } // date-only forms are UTC
        guard u.count >= 16, u[10] == 84 || u[10] == 32, let h = num(11, 2), u[13] == 58, let mi = num(14, 2) else { return nil }
        var i = 16
        var sec = 0, milli = 0.0
        if i < u.count && u[i] == 58 {
            guard let ss = num(i + 1, 2) else { return nil }
            sec = ss
            i += 3
            if i < u.count && u[i] == 46 {
                i += 1
                var frac = 0.0, scale = 100.0
                while i < u.count, u[i] >= 48 && u[i] <= 57 {
                    frac += Double(u[i] - 48) * scale
                    scale /= 10
                    i += 1
                }
                milli = frac.rounded(.down)
            }
        }
        guard h <= 24, mi <= 59, sec <= 59 else { return nil }
        ms += Double(h) * 3_600_000 + Double(mi) * 60_000 + Double(sec) * 1000 + milli
        if i == u.count {
            // No offset: ECMAScript treats date-time forms as local time.
            let local = Date(timeIntervalSince1970: ms / 1000)
            let offset = Double(TimeZone.current.secondsFromGMT(for: local)) * 1000
            return ms - offset
        }
        if u[i] == 90 && i + 1 == u.count { return ms }
        if (u[i] == 43 || u[i] == 45), let oh = num(i + 1, 2) {
            var om = 0
            if i + 3 < u.count && u[i + 3] == 58, let m2 = num(i + 4, 2) { om = m2 } else if let m2 = num(i + 3, 2) { om = m2 }
            let off = Double(oh * 60 + om) * 60_000
            return u[i] == 43 ? ms - off : ms + off
        }
        return nil
    }

    public static func date(fromISO s: String) -> Date? {
        parseDate(s).map { Date(timeIntervalSince1970: $0 / 1000) }
    }

    // Howard Hinnant's civil date algorithms (proleptic Gregorian, UTC).
    static func daysFromCivil(_ y0: Int64, _ m: Int64, _ d: Int64) -> Int64 {
        let y = m <= 2 ? y0 - 1 : y0
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    static func civilFromDays(_ z0: Int64) -> (Int64, Int64, Int64) {
        let z = z0 + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
        let y = yoe + era * 400
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1
        let m = mp + (mp < 10 ? 3 : -9)
        return (m <= 2 ? y + 1 : y, m, d)
    }
}

/// The web app's `stableStringify` + 64-bit FNV-1a `hashValue` (sync change detection).
public enum StableHash {
    public static func stableStringify(_ value: JSONValue) -> String {
        var out = ""
        write(value, into: &out)
        return out
    }

    private static func write(_ value: JSONValue, into out: inout String) {
        switch value {
        case .object(let dict):
            out += "{"
            var first = true
            for key in dict.keys.sorted(by: JS.utf16Less) {
                if !first { out += "," }
                first = false
                JS.appendQuoted(key, to: &out)
                out += ":"
                write(dict[key]!, into: &out)
            }
            out += "}"
        case .array(let items):
            out += "["
            for (i, item) in items.enumerated() {
                if i > 0 { out += "," }
                write(item, into: &out)
            }
            out += "]"
        default:
            value.write(into: &out, sorted: true)
        }
    }

    public static func hash(_ value: JSONValue) -> String {
        hashString(stableStringify(value))
    }

    public static func hashString(_ s: String) -> String {
        let units = Array(s.utf16)
        var h1: UInt32 = 0x811c9dc5
        var h2: UInt32 = 0x01000193 ^ UInt32(truncatingIfNeeded: units.count)
        for c in units {
            let cu = UInt32(c)
            h1 = JS.imul(h1 ^ cu, 0x01000193)
            h2 = JS.imul(h2 ^ cu, 0x5bd1e995)
        }
        return hex8(h1) + hex8(h2)
    }

    static func hex8(_ v: UInt32) -> String {
        let s = String(v, radix: 16)
        return String(repeating: "0", count: max(0, 8 - s.count)) + s
    }
}
