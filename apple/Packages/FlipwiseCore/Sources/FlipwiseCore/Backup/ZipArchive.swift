import Foundation

public enum ZipError: Error, Sendable, Hashable, LocalizedError {
    case notAZip
    case corrupt(String)
    case unsupportedMethod(Int)
    case encrypted

    public var errorDescription: String? {
        switch self {
        case .notAZip: "The file is not a valid zip archive."
        case .corrupt(let m): "The archive is damaged (\(m))."
        case .unsupportedMethod(let m): "The archive uses an unsupported compression method (\(m))."
        case .encrypted: "Encrypted archives are not supported."
        }
    }
}

/// A read-only ZIP archive (stored and DEFLATE entries, ZIP64 sizes), in pure Swift so it works on
/// every platform without the Compression framework.
public struct ZipArchive: Sendable {
    public struct Entry: Sendable, Hashable {
        public var name: String
        public var method: Int
        public var compressedSize: Int
        public var uncompressedSize: Int
        public var localHeaderOffset: Int
        public var crc32: UInt32
        public var flags: Int
    }

    public let data: Data
    public let entries: [String: Entry]

    public init(data: Data) throws {
        self.data = data
        let bytes = [UInt8](data)
        guard bytes.count >= 22 else { throw ZipError.notAZip }
        func u16(_ o: Int) -> Int { Int(bytes[o]) | Int(bytes[o + 1]) << 8 }
        func u32(_ o: Int) -> Int { u16(o) | u16(o + 2) << 16 }
        func u64(_ o: Int) -> Int { u32(o) | u32(o + 4) << 32 }

        // End of central directory (search backwards over the comment).
        var eocd = -1
        var i = bytes.count - 22
        let stop = max(0, bytes.count - 22 - 65_535)
        while i >= stop {
            if bytes[i] == 0x50, bytes[i + 1] == 0x4b, bytes[i + 2] == 0x05, bytes[i + 3] == 0x06 { eocd = i; break }
            i -= 1
        }
        guard eocd >= 0 else { throw ZipError.notAZip }
        var count = u16(eocd + 10)
        var cdOffset = u32(eocd + 16)
        // ZIP64 end of central directory locator.
        if eocd >= 20, u32(eocd - 20) == 0x07064b50 {
            let z64 = u64(eocd - 12)
            if z64 + 56 <= bytes.count, u32(z64) == 0x06064b50 {
                count = u64(z64 + 32)
                cdOffset = u64(z64 + 48)
            }
        }
        var out: [String: Entry] = [:]
        var p = cdOffset
        for _ in 0..<count {
            guard p + 46 <= bytes.count, u32(p) == 0x02014b50 else { throw ZipError.corrupt("central directory") }
            let flags = u16(p + 8), method = u16(p + 10)
            let crc = UInt32(truncatingIfNeeded: u32(p + 16))
            var csize = u32(p + 20), usize = u32(p + 24)
            let nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32)
            var offset = u32(p + 42)
            guard p + 46 + nameLen + extraLen <= bytes.count else { throw ZipError.corrupt("entry name") }
            let nameBytes = Array(bytes[(p + 46)..<(p + 46 + nameLen)])
            let name = String(decoding: nameBytes, as: UTF8.self)
            // ZIP64 extra field.
            var e = p + 46 + nameLen
            let extraEnd = e + extraLen
            while e + 4 <= extraEnd {
                let id = u16(e), size = u16(e + 2)
                if id == 0x0001 {
                    var q = e + 4
                    if usize == 0xFFFF_FFFF, q + 8 <= e + 4 + size { usize = u64(q); q += 8 }
                    if csize == 0xFFFF_FFFF, q + 8 <= e + 4 + size { csize = u64(q); q += 8 }
                    if offset == 0xFFFF_FFFF, q + 8 <= e + 4 + size { offset = u64(q) }
                }
                e += 4 + size
            }
            out[name] = Entry(name: name, method: method, compressedSize: csize, uncompressedSize: usize,
                              localHeaderOffset: offset, crc32: crc, flags: flags)
            p = extraEnd + commentLen
        }
        entries = out
    }

    public var names: [String] { entries.keys.sorted() }

    public func contains(_ name: String) -> Bool { entries[name] != nil }

    /// The uncompressed bytes of an entry (nil if absent).
    public func extract(_ name: String) throws -> Data? {
        guard let entry = entries[name] else { return nil }
        if entry.flags & 1 != 0 { throw ZipError.encrypted }
        let start = entry.localHeaderOffset
        let base = data.startIndex
        guard start + 30 <= data.count else { throw ZipError.corrupt("local header") }
        let header = [UInt8](data[(base + start)..<(base + start + 30)])
        guard header[0] == 0x50, header[1] == 0x4b, header[2] == 0x03, header[3] == 0x04 else { throw ZipError.corrupt("local header") }
        let nameLen = Int(header[26]) | Int(header[27]) << 8
        let extraLen = Int(header[28]) | Int(header[29]) << 8
        let dataStart = start + 30 + nameLen + extraLen
        guard dataStart + entry.compressedSize <= data.count else { throw ZipError.corrupt("entry data") }
        let raw = data[(base + dataStart)..<(base + dataStart + entry.compressedSize)]
        switch entry.method {
        case 0: return Data(raw)
        case 8: return try Inflate.inflate([UInt8](raw), expectedSize: entry.uncompressedSize)
        default: throw ZipError.unsupportedMethod(entry.method)
        }
    }
}

/// RFC 1951 DEFLATE decoder.
public enum Inflate {
    struct BitReader {
        let bytes: [UInt8]
        var pos = 0
        var bitBuf: UInt32 = 0
        var bitCount = 0

        mutating func need(_ n: Int) throws {
            while bitCount < n {
                guard pos < bytes.count else { throw ZipError.corrupt("unexpected end of deflate stream") }
                bitBuf |= UInt32(bytes[pos]) << UInt32(bitCount)
                pos += 1
                bitCount += 8
            }
        }

        mutating func bits(_ n: Int) throws -> Int {
            if n == 0 { return 0 }
            try need(n)
            let v = Int(bitBuf & ((1 << UInt32(n)) - 1))
            bitBuf >>= UInt32(n)
            bitCount -= n
            return v
        }

        mutating func alignToByte() {
            bitBuf = 0
            bitCount = 0
        }
    }

    struct Huffman {
        var counts = [Int](repeating: 0, count: 16)
        var symbols: [Int]

        init(lengths: [Int]) throws {
            symbols = [Int](repeating: 0, count: lengths.count)
            for l in lengths { counts[l] += 1 }
            counts[0] = 0
            var offs = [Int](repeating: 0, count: 16)
            for i in 1..<16 { offs[i] = offs[i - 1] + counts[i - 1] }
            for (sym, l) in lengths.enumerated() where l != 0 {
                symbols[offs[l]] = sym
                offs[l] += 1
            }
        }

        func decode(_ r: inout BitReader) throws -> Int {
            var code = 0, first = 0, index = 0
            for len in 1..<16 {
                code |= try r.bits(1)
                let count = counts[len]
                if code - count < first { return symbols[index + (code - first)] }
                index += count
                first += count
                first <<= 1
                code <<= 1
            }
            throw ZipError.corrupt("bad huffman code")
        }
    }

    static let lengthBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
    static let lengthExtra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
    static let distBase = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
    static let distExtra = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
    static let codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

    /// Decompresses a raw DEFLATE stream.
    public static func inflate(_ input: [UInt8], expectedSize: Int = 0) throws -> Data {
        var r = BitReader(bytes: input)
        var out = [UInt8]()
        out.reserveCapacity(max(expectedSize, input.count * 3))
        let fixedLit = try Huffman(lengths: (0..<288).map { $0 < 144 ? 8 : $0 < 256 ? 9 : $0 < 280 ? 7 : 8 })
        let fixedDist = try Huffman(lengths: [Int](repeating: 5, count: 30))
        var last = false
        while !last {
            last = try r.bits(1) == 1
            let type = try r.bits(2)
            switch type {
            case 0:
                r.alignToByte()
                guard r.pos + 4 <= input.count else { throw ZipError.corrupt("stored block header") }
                let len = Int(input[r.pos]) | Int(input[r.pos + 1]) << 8
                r.pos += 4
                guard r.pos + len <= input.count else { throw ZipError.corrupt("stored block") }
                out.append(contentsOf: input[r.pos..<(r.pos + len)])
                r.pos += len
            case 1:
                try block(&r, &out, fixedLit, fixedDist)
            case 2:
                let hlit = try r.bits(5) + 257, hdist = try r.bits(5) + 1, hclen = try r.bits(4) + 4
                var clLengths = [Int](repeating: 0, count: 19)
                for i in 0..<hclen { clLengths[codeLengthOrder[i]] = try r.bits(3) }
                let cl = try Huffman(lengths: clLengths)
                var lengths: [Int] = []
                lengths.reserveCapacity(hlit + hdist)
                while lengths.count < hlit + hdist {
                    let sym = try cl.decode(&r)
                    switch sym {
                    case 0..<16: lengths.append(sym)
                    case 16:
                        guard let prev = lengths.last else { throw ZipError.corrupt("repeat without length") }
                        lengths.append(contentsOf: [Int](repeating: prev, count: 3 + (try r.bits(2))))
                    case 17: lengths.append(contentsOf: [Int](repeating: 0, count: 3 + (try r.bits(3))))
                    default: lengths.append(contentsOf: [Int](repeating: 0, count: 11 + (try r.bits(7))))
                    }
                }
                guard lengths.count == hlit + hdist else { throw ZipError.corrupt("code lengths") }
                let lit = try Huffman(lengths: Array(lengths[0..<hlit]))
                let dist = try Huffman(lengths: Array(lengths[hlit...]))
                try block(&r, &out, lit, dist)
            default:
                throw ZipError.corrupt("invalid block type")
            }
        }
        return Data(out)
    }

    static func block(_ r: inout BitReader, _ out: inout [UInt8], _ lit: Huffman, _ dist: Huffman) throws {
        while true {
            let sym = try lit.decode(&r)
            if sym < 256 {
                out.append(UInt8(sym))
            } else if sym == 256 {
                return
            } else {
                let li = sym - 257
                guard li < lengthBase.count else { throw ZipError.corrupt("length symbol") }
                let len = lengthBase[li] + (try r.bits(lengthExtra[li]))
                let di = try dist.decode(&r)
                guard di < distBase.count else { throw ZipError.corrupt("distance symbol") }
                let d = distBase[di] + (try r.bits(distExtra[di]))
                guard d <= out.count else { throw ZipError.corrupt("distance too far") }
                let start = out.count - d
                for k in 0..<len { out.append(out[start + k]) }
            }
        }
    }
}

/// Minimal ZIP writer (stored entries) used to build test fixtures and native exports.
public enum ZipWriter {
    static let crcTable: [UInt32] = (0..<256).map { n -> UInt32 in
        var c = UInt32(n)
        for _ in 0..<8 { c = c & 1 != 0 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 }
        return c
    }

    public static func crc32(_ data: Data) -> UInt32 {
        var c: UInt32 = 0xFFFF_FFFF
        for b in data { c = crcTable[Int((c ^ UInt32(b)) & 0xFF)] ^ (c >> 8) }
        return c ^ 0xFFFF_FFFF
    }

    public static func archive(_ files: [(name: String, data: Data)]) -> Data {
        var out = Data()
        var central = Data()
        func le16(_ v: Int) -> Data { Data([UInt8(v & 0xFF), UInt8((v >> 8) & 0xFF)]) }
        func le32(_ v: UInt32) -> Data { Data([UInt8(v & 0xFF), UInt8((v >> 8) & 0xFF), UInt8((v >> 16) & 0xFF), UInt8((v >> 24) & 0xFF)]) }
        for file in files {
            let name = Data(file.name.utf8)
            let crc = crc32(file.data)
            let offset = UInt32(out.count)
            out += le32(0x04034b50) + le16(20) + le16(0x0800) + le16(0) + le16(0) + le16(0)
            out += le32(crc) + le32(UInt32(file.data.count)) + le32(UInt32(file.data.count)) + le16(name.count) + le16(0)
            out += name + file.data
            central += le32(0x02014b50) + le16(20) + le16(20) + le16(0x0800) + le16(0) + le16(0) + le16(0)
            central += le32(crc) + le32(UInt32(file.data.count)) + le32(UInt32(file.data.count))
            central += le16(name.count) + le16(0) + le16(0) + le16(0) + le16(0) + le32(0) + le32(offset) + name
        }
        let cdOffset = UInt32(out.count)
        out += central
        out += le32(0x06054b50) + le16(0) + le16(0) + le16(files.count) + le16(files.count)
        out += le32(UInt32(central.count)) + le32(cdOffset) + le16(0)
        return out
    }
}
