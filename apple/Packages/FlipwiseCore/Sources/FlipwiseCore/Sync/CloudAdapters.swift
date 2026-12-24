import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// MARK: - Protocols

/// Document store under `users/{uid}/…` (Firestore in production).
public protocol CloudAdapter: Sendable {
    /// Docs in `users/{uid}/{collection}` with server time > `since` (ms), all pages, ordered by `srv`.
    func pull(uid: String, collection: CloudCollection, since: Double) async throws -> [CloudDoc]
    /// One atomic batch (≤ 500 writes). The adapter stamps the server time `srv` on every write.
    func commit(uid: String, writes: [CloudWrite]) async throws
}

/// Content-addressed media blobs at `users/{uid}/media/{sha256}` (Cloud Storage in production).
public protocol MediaCloudAdapter: Sendable {
    func exists(uid: String, hash: String) async throws -> Bool
    func upload(uid: String, hash: String, bytes: Data, mime: String) async throws
    /// nil when the blob does not exist.
    func download(uid: String, hash: String) async throws -> Data?
}

public enum CloudError: Error, Sendable, Equatable, LocalizedError {
    case offline(String)
    case permissionDenied
    case quotaExceeded
    case accountChanged
    case notConfigured
    case http(status: Int, message: String)
    case invalidResponse(String)

    public var errorDescription: String? {
        switch self {
        case .offline(let m): m.isEmpty ? "Offline" : m
        case .permissionDenied: "Permission denied by the server"
        case .quotaExceeded: "Daily sync quota reached; will retry later"
        case .accountChanged: "Signed-in account changed during sync"
        case .notConfigured: "Cloud sync is not configured"
        case .http(let status, let message): "Server error \(status): \(message)"
        case .invalidResponse(let m): "Unexpected server response: \(m)"
        }
    }

    public var isOffline: Bool { if case .offline = self { return true }; return false }
}

/// Supplies a fresh Firebase ID token for the signed-in user.
public typealias IDTokenProvider = @Sendable () async throws -> String

/// Minimal HTTP abstraction so adapters are testable and work on every platform.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: HTTPTransport {
    public init() {}

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<(Data, HTTPURLResponse), Error>) in
            let task = URLSession.shared.dataTask(with: request) { data, response, error in
                if let error {
                    cont.resume(throwing: CloudError.offline(error.localizedDescription))
                } else if let http = response as? HTTPURLResponse {
                    cont.resume(returning: (data ?? Data(), http))
                } else {
                    cont.resume(throwing: CloudError.invalidResponse("no HTTP response"))
                }
            }
            task.resume()
        }
    }
}

// MARK: - Firestore value codec

/// Converts between `JSONValue` and Firestore REST `Value` objects exactly like the JS SDK:
/// safe integers become `integerValue`, other numbers `doubleValue`.
public enum FirestoreValueCodec {
    public static func encode(_ v: JSONValue) -> JSONValue {
        switch v {
        case .null: return ["nullValue": .null]
        case .bool(let b): return ["booleanValue": .bool(b)]
        case .number(let n):
            if n.isFinite, n.rounded(.towardZero) == n, abs(n) <= 9_007_199_254_740_991, !(n == 0 && n.sign == .minus) {
                return ["integerValue": .string(String(Int64(n)))]
            }
            if n.isNaN { return ["doubleValue": "NaN"] }
            if n.isInfinite { return ["doubleValue": .string(n > 0 ? "Infinity" : "-Infinity")] }
            return ["doubleValue": .number(n)]
        case .string(let s): return ["stringValue": .string(s)]
        case .array(let items): return ["arrayValue": .object(["values": .array(items.map(encode))])]
        case .object(let o): return ["mapValue": .object(["fields": .object(o.mapValues(encode))])]
        }
    }

    public static func encodeFields(_ o: [String: JSONValue]) -> JSONValue { .object(o.mapValues(encode)) }

    public static func decode(_ v: JSONValue) -> JSONValue {
        guard let o = v.objectValue else { return .null }
        if o["nullValue"] != nil { return .null }
        if let b = o["booleanValue"]?.boolValue { return .bool(b) }
        if let i = o["integerValue"] {
            if let s = i.stringValue, let n = Double(s) { return .number(n) }
            if let n = i.doubleValue { return .number(n) }
        }
        if let d = o["doubleValue"] {
            if let n = d.doubleValue { return .number(n) }
            if let s = d.stringValue { return .number(s == "NaN" ? .nan : s == "Infinity" ? .infinity : s == "-Infinity" ? -.infinity : Double(s) ?? .nan) }
        }
        if let t = o["timestampValue"]?.stringValue { return .string(t) }
        if let s = o["stringValue"]?.stringValue { return .string(s) }
        if let b = o["bytesValue"]?.stringValue { return .string(b) }
        if let r = o["referenceValue"]?.stringValue { return .string(r) }
        if let g = o["geoPointValue"] { return g }
        if let a = o["arrayValue"] { return .array((a["values"]?.arrayValue ?? []).map(decode)) }
        if let m = o["mapValue"] { return .object((m["fields"]?.objectValue ?? [:]).mapValues(decode)) }
        return .null
    }

    public static func decodeFields(_ fields: JSONValue?) -> [String: JSONValue] {
        (fields?.objectValue ?? [:]).mapValues(decode)
    }

    /// `Timestamp.toMillis()` of an RFC 3339 timestamp with up to nanosecond precision.
    public static func timestampMillis(_ s: String) -> Double? {
        guard s.hasSuffix("Z") else { return JS.parseDate(s) }
        var base = String(s.dropLast())
        var fractionMs = 0.0
        if let dot = base.firstIndex(of: ".") {
            let digits = String(base[base.index(after: dot)...]).prefix(9)
            base = String(base[..<dot])
            let padded = digits.padding(toLength: 9, withPad: "0", startingAt: 0)
            fractionMs = Double(Int(padded) ?? 0) / 1_000_000
            fractionMs.round(.down)
        }
        guard let secs = JS.parseDate(base + "Z") else { return nil }
        return secs + fractionMs
    }

    /// `Timestamp.fromMillis(ms)` in REST form.
    public static func timestampString(millis: Double) -> String { JS.isoString(fromMillis: millis.rounded(.down)) }

    /// SDK `set(…, { merge: true })` field mask: every leaf path, segments quoted when needed.
    public static func mergeFieldPaths(_ data: [String: JSONValue], prefix: [String] = []) -> [String] {
        var out: [String] = []
        for key in data.keys.sorted(by: JS.utf16Less) {
            let path = prefix + [key]
            if let nested = data[key]?.objectValue, !nested.isEmpty {
                out += mergeFieldPaths(nested, prefix: path)
            } else {
                out.append(path.map(quoteSegment).joined(separator: "."))
            }
        }
        return out
    }

    static func quoteSegment(_ s: String) -> String {
        let simple = !s.isEmpty && s.unicodeScalars.enumerated().allSatisfy { i, c in
            (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c == "_" || (i > 0 && c >= "0" && c <= "9")
        }
        if simple { return s }
        return "`" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "`", with: "\\`") + "`"
    }
}

// MARK: - Firestore REST adapter

public struct FirestoreConfiguration: Sendable, Hashable {
    public var projectId: String
    public var databaseId: String
    public var host: String

    public init(projectId: String, databaseId: String = "(default)", host: String = "https://firestore.googleapis.com") {
        self.projectId = projectId
        self.databaseId = databaseId
        self.host = host
    }

    var documentsRoot: String { "projects/\(projectId)/databases/\(databaseId)/documents" }
}

/// `CloudAdapter` over the Firestore REST API (the same documents and semantics as the web's
/// modular SDK adapter: `srv` = server request time, pull = `srv > since` ordered by `srv`).
public struct FirestoreRESTAdapter: CloudAdapter {
    public let config: FirestoreConfiguration
    let token: IDTokenProvider
    let transport: HTTPTransport
    public static let pageSize = 500

    public init(config: FirestoreConfiguration, token: @escaping IDTokenProvider, transport: HTTPTransport = URLSessionTransport()) {
        self.config = config
        self.token = token
        self.transport = transport
    }

    static func pathSegment(_ s: String) -> String { JS.encodeURIComponent(s) }

    func request(url: String, body: JSONValue) async throws -> JSONValue {
        guard let u = URL(string: url) else { throw CloudError.invalidResponse("bad URL") }
        var req = URLRequest(url: u)
        req.httpMethod = "POST"
        req.timeoutInterval = 30
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(try await token())", forHTTPHeaderField: "Authorization")
        req.httpBody = body.jsonData()
        let (data, response) = try await transport.send(req)
        let json = (try? JSONValue.parse(data)) ?? .null
        guard (200..<300).contains(response.statusCode) else { throw Self.error(status: response.statusCode, body: json) }
        return json
    }

    static func error(status: Int, body: JSONValue) -> CloudError {
        let err = body.arrayValue?.first?["error"] ?? body["error"]
        let code = err?["status"]?.stringValue ?? ""
        let message = err?["message"]?.stringValue ?? "HTTP \(status)"
        switch (status, code) {
        case (_, "PERMISSION_DENIED"), (403, _), (401, _): return .permissionDenied
        case (_, "RESOURCE_EXHAUSTED"), (429, _): return .quotaExceeded
        case (_, "UNAVAILABLE"), (_, "DEADLINE_EXCEEDED"), (503, _), (504, _): return .offline(message)
        default: return .http(status: status, message: message)
        }
    }

    public func pull(uid: String, collection: CloudCollection, since: Double) async throws -> [CloudDoc] {
        let parent = "\(config.documentsRoot)/users/\(Self.pathSegment(uid))"
        let url = "\(config.host)/v1/\(parent):runQuery"
        var out: [CloudDoc] = []
        var last: (srv: String, name: String)?
        while true {
            var query: [String: JSONValue] = [
                "from": [["collectionId": .string(collection.rawValue)]],
                "where": ["fieldFilter": [
                    "field": ["fieldPath": "srv"], "op": "GREATER_THAN",
                    "value": ["timestampValue": .string(FirestoreValueCodec.timestampString(millis: max(0, since)))],
                ]],
                "orderBy": [
                    ["field": ["fieldPath": "srv"], "direction": "ASCENDING"],
                    ["field": ["fieldPath": "__name__"], "direction": "ASCENDING"],
                ],
                "limit": .number(Double(Self.pageSize)),
            ]
            if let last {
                query["startAt"] = ["values": [["timestampValue": .string(last.srv)], ["referenceValue": .string(last.name)]], "before": false]
            }
            let response = try await request(url: url, body: ["structuredQuery": .object(query)])
            var page = 0
            for item in response.arrayValue ?? [] {
                guard let doc = item["document"], let name = doc["name"]?.stringValue else { continue }
                page += 1
                var fields = doc["fields"]?.objectValue ?? [:]
                let rawSrv = fields.removeValue(forKey: "srv")?["timestampValue"]?.stringValue
                let data = fields.mapValues(FirestoreValueCodec.decode)
                let id = name.split(separator: "/").last.map(String.init) ?? name
                out.append(CloudDoc(id: id, data: data, srv: rawSrv.flatMap(FirestoreValueCodec.timestampMillis) ?? 0))
                if let rawSrv { last = (rawSrv, name) }
            }
            if page < Self.pageSize { return out }
        }
    }

    public func commit(uid: String, writes: [CloudWrite]) async throws {
        guard !writes.isEmpty else { return }
        guard writes.count <= SyncConstants.maxBatchWrites else {
            throw CloudError.invalidResponse("Batch of \(writes.count) exceeds \(SyncConstants.maxBatchWrites)")
        }
        let encoded: [JSONValue] = writes.map { w in
            let name = "\(config.documentsRoot)/users/\(uid)/\(w.collection.rawValue)/\(w.id)"
            var write: [String: JSONValue] = [
                "update": ["name": .string(name), "fields": FirestoreValueCodec.encodeFields(w.data)],
                "updateTransforms": [["fieldPath": "srv", "setToServerValue": "REQUEST_TIME"]],
            ]
            if w.merge {
                write["updateMask"] = ["fieldPaths": .array(FirestoreValueCodec.mergeFieldPaths(w.data).map(JSONValue.string))]
            }
            return .object(write)
        }
        _ = try await request(url: "\(config.host)/v1/\(config.documentsRoot):commit", body: ["writes": .array(encoded)])
    }
}

// MARK: - Firebase Storage REST adapter

/// `MediaCloudAdapter` over the Firebase Storage REST API (`users/{uid}/media/{sha256}`).
public struct FirebaseStorageRESTAdapter: MediaCloudAdapter {
    public let bucket: String
    let token: IDTokenProvider
    let transport: HTTPTransport
    let host: String

    public init(bucket: String, token: @escaping IDTokenProvider, transport: HTTPTransport = URLSessionTransport(),
                host: String = "https://firebasestorage.googleapis.com") {
        self.bucket = bucket
        self.token = token
        self.transport = transport
        self.host = host
    }

    static func blobPath(uid: String, hash: String) -> String { "users/\(uid)/media/\(hash)" }

    func objectURL(_ path: String, query: String = "") -> URL? {
        URL(string: "\(host)/v0/b/\(bucket)/o/\(JS.encodeURIComponent(path))\(query)")
    }

    func send(_ req: URLRequest) async throws -> (Data, HTTPURLResponse) {
        var req = req
        req.timeoutInterval = 60
        req.setValue("Firebase \(try await token())", forHTTPHeaderField: "Authorization")
        return try await transport.send(req)
    }

    static func failure(_ status: Int, _ data: Data) -> CloudError {
        let message = String(decoding: data.prefix(500), as: UTF8.self)
        switch status {
        case 401, 403: return .permissionDenied
        case 429: return .quotaExceeded
        case 500...599: return .offline(message)
        default: return .http(status: status, message: message)
        }
    }

    public func exists(uid: String, hash: String) async throws -> Bool {
        guard let url = objectURL(Self.blobPath(uid: uid, hash: hash)) else { throw CloudError.notConfigured }
        let (data, response) = try await send(URLRequest(url: url))
        if response.statusCode == 404 { return false }
        guard (200..<300).contains(response.statusCode) else { throw Self.failure(response.statusCode, data) }
        return true
    }

    public func upload(uid: String, hash: String, bytes: Data, mime: String) async throws {
        let path = Self.blobPath(uid: uid, hash: hash)
        guard let url = URL(string: "\(host)/v0/b/\(bucket)/o?name=\(JS.encodeURIComponent(path))") else { throw CloudError.notConfigured }
        let boundary = "flipwise-\(UUID().uuidString)"
        let metadata: JSONValue = ["name": .string(path), "contentType": .string(mime), "cacheControl": "public, max-age=31536000, immutable"]
        var body = Data()
        body.append(Data("--\(boundary)\r\nContent-Type: application/json; charset=utf-8\r\n\r\n".utf8))
        body.append(metadata.jsonData())
        body.append(Data("\r\n--\(boundary)\r\nContent-Type: \(mime)\r\n\r\n".utf8))
        body.append(bytes)
        body.append(Data("\r\n--\(boundary)--".utf8))
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("multipart", forHTTPHeaderField: "X-Goog-Upload-Protocol")
        req.setValue("multipart/related; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        let (data, response) = try await send(req)
        guard (200..<300).contains(response.statusCode) else { throw Self.failure(response.statusCode, data) }
    }

    public func download(uid: String, hash: String) async throws -> Data? {
        guard let url = objectURL(Self.blobPath(uid: uid, hash: hash), query: "?alt=media") else { throw CloudError.notConfigured }
        let (data, response) = try await send(URLRequest(url: url))
        if response.statusCode == 404 { return nil }
        guard (200..<300).contains(response.statusCode) else { throw Self.failure(response.statusCode, data) }
        return data
    }
}

// MARK: - In-memory cloud

/// A faithful in-memory stand-in for Firestore (server timestamps, merge writes, `srv` pulls).
/// Used by tests, previews and the offline demo mode.
public actor InMemoryCloud: CloudAdapter {
    struct Doc {
        var data: [String: JSONValue]
        var srv: Double
    }

    private var docs: [String: [CloudCollection: [String: Doc]]] = [:]
    private var clock: Double = 0
    private let now: @Sendable () -> Double
    public private(set) var commitCount = 0
    /// When set, every call fails with this error (simulates being offline).
    public var failure: CloudError?

    public init(now: @escaping @Sendable () -> Double = { Date().millis }) {
        self.now = now
    }

    public func setFailure(_ error: CloudError?) { failure = error }

    public func pull(uid: String, collection: CloudCollection, since: Double) async throws -> [CloudDoc] {
        if let failure { throw failure }
        return (docs[uid]?[collection] ?? [:])
            .filter { $0.value.srv > since }
            .map { CloudDoc(id: $0.key, data: $0.value.data, srv: $0.value.srv) }
            .sorted { $0.srv != $1.srv ? $0.srv < $1.srv : JS.utf16Less($0.id, $1.id) }
    }

    public func commit(uid: String, writes: [CloudWrite]) async throws {
        if let failure { throw failure }
        guard writes.count <= SyncConstants.maxBatchWrites else { throw CloudError.invalidResponse("batch too large") }
        clock = max(now(), clock + 1)
        commitCount += 1
        for w in writes {
            var col = docs[uid, default: [:]][w.collection, default: [:]]
            let previous = col[w.id]?.data ?? [:]
            let data = w.merge ? Self.deepMerge(previous, w.data) : w.data
            col[w.id] = Doc(data: data, srv: clock)
            docs[uid, default: [:]][w.collection] = col
        }
    }

    static func deepMerge(_ a: [String: JSONValue], _ b: [String: JSONValue]) -> [String: JSONValue] {
        var out = a
        for (k, v) in b {
            if let vo = v.objectValue, !vo.isEmpty, let ao = out[k]?.objectValue {
                out[k] = .object(deepMerge(ao, vo))
            } else {
                out[k] = v
            }
        }
        return out
    }

    /// Direct read access for tests.
    public func document(uid: String, collection: CloudCollection, id: String) -> [String: JSONValue]? {
        docs[uid]?[collection]?[id]?.data
    }

    public func documentIds(uid: String, collection: CloudCollection) -> [String] {
        (docs[uid]?[collection] ?? [:]).keys.sorted(by: JS.utf16Less)
    }
}

/// In-memory media blob store.
public actor InMemoryMediaCloud: MediaCloudAdapter {
    private var blobs: [String: Data] = [:]
    public var failure: CloudError?

    public init() {}

    public func setFailure(_ error: CloudError?) { failure = error }

    public func exists(uid: String, hash: String) async throws -> Bool {
        if let failure { throw failure }
        return blobs["\(uid)/\(hash)"] != nil
    }

    public func upload(uid: String, hash: String, bytes: Data, mime: String) async throws {
        if let failure { throw failure }
        guard bytes.count <= MediaManifest.maxBytes else { throw CloudError.http(status: 413, message: "too large") }
        blobs["\(uid)/\(hash)"] = bytes
    }

    public func download(uid: String, hash: String) async throws -> Data? {
        if let failure { throw failure }
        return blobs["\(uid)/\(hash)"]
    }
}
