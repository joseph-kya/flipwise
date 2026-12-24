import Foundation

/// Result of committing a merge into the local store.
public enum LocalCommitResult: Sendable, Hashable {
    case ok
    /// Local data changed since the snapshot was taken: merge again.
    case conflict
    /// The device is no longer bound to this account: abort.
    case foreign
}

/// A media blob the engine should upload.
public struct MediaUploadJob: Sendable, Hashable {
    public var hash: String
    public var bytes: Data
    public var mime: String
    public var filenames: [String]

    public init(hash: String, bytes: Data, mime: String, filenames: [String]) {
        self.hash = hash
        self.bytes = bytes
        self.mime = mime
        self.filenames = filenames
    }
}

/// A media blob the engine should download.
public struct MediaDownloadJob: Sendable, Hashable {
    public var hash: String
    public var size: Int
    public var mime: String
    public var filenames: [String]

    public init(hash: String, size: Int, mime: String, filenames: [String]) {
        self.hash = hash
        self.size = size
        self.mime = mime
        self.filenames = filenames
    }
}

/// The local side of sync. Implemented by `FlipwiseStore` (main-actor isolated, so every call is a
/// short, serialized critical section and local edits can never interleave with a commit).
@MainActor
public protocol SyncLocalStore: AnyObject, Sendable {
    /// The bound account's current sync snapshot and its revision, or nil if not bound to `uid`.
    func syncSnapshot(uid: String) -> (snapshot: SyncSnapshot, revision: Int)?
    /// Atomically apply a merge computed from the snapshot at `expectedRevision`.
    func commitMerge(uid: String, outcome: MergeOutcome, expectedRevision: Int) -> LocalCommitResult
    /// Clear what a committed batch confirmed; false if the device is no longer bound to `uid`.
    func markPushed(uid: String, items: [PushItem], stale: [String], staleRecords: [RecordKey]) -> Bool
    func uidMeta(uid: String) -> UidMeta
    func setUidMeta(uid: String, _ meta: UidMeta)
    func syncStateDidChange(_ state: SyncState)

    // Media
    func mediaUploadJobs(uid: String) -> (jobs: [MediaUploadJob], oversize: [String])
    func mediaDownloadJobs(uid: String) -> (jobs: [MediaDownloadJob], localCopies: Int, oversize: [String])
    func markMediaUploaded(uid: String, hashes: [String]) -> Bool
    func storeMediaBlob(uid: String, filenames: [String], hash: String, bytes: Data) -> Bool

    // Puppy ledger (`users/{uid}/puppy/{eventId}`)
    /// Whether the puppy ledger should sync (the web syncs it only in game mode).
    func puppySyncEnabled(uid: String) -> Bool
    func confirmPuppyEvents(uid: String, _ events: [PuppyEvent], cursor: Double?)
    func pendingPuppyEvents(uid: String) -> [PuppyEvent]
}

public struct MediaSyncReport: Sendable, Hashable {
    public var uploaded = 0
    public var downloaded = 0
    public var copiedLocally = 0
    public var manifestWrites = 0
    public var failed = 0
    public var oversize: [String] = []
    public var skipped = false

    public init(uploaded: Int = 0, downloaded: Int = 0, copiedLocally: Int = 0, manifestWrites: Int = 0,
                failed: Int = 0, oversize: [String] = [], skipped: Bool = false) {
        self.uploaded = uploaded
        self.downloaded = downloaded
        self.copiedLocally = copiedLocally
        self.manifestWrites = manifestWrites
        self.failed = failed
        self.oversize = oversize
        self.skipped = skipped
    }
}

public struct SyncReport: Sendable, Hashable {
    public var pulledRecords = 0
    public var pulledReviews = 0
    public var pulledPuppy = 0
    public var pushedWrites = 0
    public var batches = 0
    public var changed = SyncChanges()
    public var oversize: [RecordKey] = []
    public var media: MediaSyncReport?

    public init(pulledRecords: Int = 0, pulledReviews: Int = 0, pulledPuppy: Int = 0, pushedWrites: Int = 0,
                batches: Int = 0, changed: SyncChanges = SyncChanges(), oversize: [RecordKey] = [],
                media: MediaSyncReport? = nil) {
        self.pulledRecords = pulledRecords
        self.pulledReviews = pulledReviews
        self.pulledPuppy = pulledPuppy
        self.pushedWrites = pushedWrites
        self.batches = batches
        self.changed = changed
        self.oversize = oversize
        self.media = media
    }
}

/// Cloud sync for one signed-in account: pull (records, reviews) → merge (LWW + tombstones) →
/// push the outbox in ≤ 500-write batches → media → puppy ledger. Concurrent `sync()` calls share
/// one run. Everything dirty stays queued locally until the cloud confirms it, so nothing is lost
/// offline.
public actor SyncEngine {
    public let uid: String
    let cloud: CloudAdapter
    let media: MediaCloudAdapter?
    let isSyncable: ReviewSyncFilter
    let isOnline: @Sendable () -> Bool
    let now: @Sendable () -> Date
    weak var store: (any SyncLocalStore)?
    private var running: Task<SyncReport, Error>?
    private var mediaBackoffUntil: Date?
    private var mediaAttempts = 0

    public static let skewWindowMs = SyncConstants.skewWindowMs

    public init(
        uid: String,
        cloud: CloudAdapter,
        media: MediaCloudAdapter? = nil,
        store: any SyncLocalStore,
        isSyncable: @escaping ReviewSyncFilter = PuppyLedgerEngine.isSyncableReview,
        isOnline: @escaping @Sendable () -> Bool = { true },
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.uid = uid
        self.cloud = cloud
        self.media = media
        self.store = store
        self.isSyncable = isSyncable
        self.isOnline = isOnline
        self.now = now
    }

    /// Run one sync cycle (or join the one in flight).
    @discardableResult
    public func sync() async throws -> SyncReport {
        if let running { return try await running.value }
        let task = Task { try await self.cycle() }
        running = task
        defer { running = nil }
        return try await task.value
    }

    private func setState(_ state: SyncState) async {
        let store = self.store
        await MainActor.run { store?.syncStateDidChange(state) }
    }

    private func requireStore() throws -> any SyncLocalStore {
        guard let store else { throw CloudError.accountChanged }
        return store
    }

    private func cycle() async throws -> SyncReport {
        guard isOnline() else {
            await setState(.offline)
            throw CloudError.offline("Offline")
        }
        await setState(.syncing)
        do {
            let report = try await runCycle()
            if report.oversize.isEmpty {
                await setState(.synced(now()))
            } else {
                let n = report.oversize.count
                await setState(.error("\(n) card\(n == 1 ? " is" : "s are") too large to sync"))
            }
            return report
        } catch {
            let cloudError = error as? CloudError
            if cloudError?.isOffline == true || !isOnline() {
                await setState(.offline)
            } else {
                await setState(.error((error as? LocalizedError)?.errorDescription ?? String(describing: error)))
            }
            throw error
        }
    }

    private func runCycle() async throws -> SyncReport {
        let store = try requireStore()
        let uid = self.uid
        var report = SyncReport()
        let uidMeta = await MainActor.run { store.uidMeta(uid: uid) }
        let full = !uidMeta.initialized
        func since(_ cursor: Double) -> Double { full ? 0 : max(0, cursor - Self.skewWindowMs) }

        let records = try await cloud.pull(uid: uid, collection: .records, since: since(uidMeta.cursorRecords))
        let reviews = try await cloud.pull(uid: uid, collection: .reviews, since: since(uidMeta.cursorReviews))
        report.pulledRecords = records.count
        report.pulledReviews = reviews.count

        // Merge off the main actor, commit only if nothing changed meanwhile.
        var attempt = 0
        while true {
            guard let current = await MainActor.run(body: { store.syncSnapshot(uid: uid) }) else {
                throw CloudError.accountChanged
            }
            let revision = current.revision
            let outcome = SyncMerge.mergePulled(current.snapshot, records: records, reviews: reviews, full: full,
                                                isSyncable: isSyncable, now: now().millis)
            let result = await MainActor.run { store.commitMerge(uid: uid, outcome: outcome, expectedRevision: revision) }
            if result == .foreign { throw CloudError.accountChanged }
            if result == .ok {
                report.changed = outcome.changed
                break
            }
            attempt += 1
            if attempt > 8 { throw CloudError.invalidResponse("Local data kept changing during sync; will retry.") }
        }

        let maxSrv = { (docs: [CloudDoc], prev: Double) in docs.reduce(prev) { max($0, $1.srv) } }
        var cursors = uidMeta
        cursors.cursorRecords = maxSrv(records, full ? 0 : uidMeta.cursorRecords)
        cursors.cursorReviews = maxSrv(reviews, full ? 0 : uidMeta.cursorReviews)
        let savedCursors = cursors
        await MainActor.run { store.setUidMeta(uid: uid, savedCursors) }

        // Push the outbox.
        guard let pushFrom = await MainActor.run(body: { store.syncSnapshot(uid: uid) })?.snapshot else { throw CloudError.accountChanged }
        let ready = media != nil ? pushFrom.ledger.uploadedMediaHashes : []
        let plan = SyncMerge.planPush(pushFrom, isSyncable: isSyncable, readyMediaHashes: ready)
        let batches = SyncMerge.chunk(plan.items)
        for batch in batches {
            try await cloud.commit(uid: uid, writes: batch.map(\.write))
            let ok = await MainActor.run { store.markPushed(uid: uid, items: batch, stale: [], staleRecords: []) }
            if !ok { throw CloudError.accountChanged }
            report.pushedWrites += batch.count
        }
        report.batches = batches.count
        report.oversize = plan.oversize
        if !plan.stale.isEmpty || !plan.staleRecords.isEmpty {
            _ = await MainActor.run { store.markPushed(uid: uid, items: [], stale: plan.stale, staleRecords: plan.staleRecords) }
        }

        if media != nil {
            let mediaReport = await syncMedia()
            report.media = mediaReport
            report.pushedWrites += mediaReport.manifestWrites
            if mediaReport.downloaded > 0 || mediaReport.copiedLocally > 0 { report.changed.data = true }
        }

        cursors.initialized = true
        cursors.lastSyncedAt = now().millis
        let finalCursors = cursors
        await MainActor.run { store.setUidMeta(uid: uid, finalCursors) }

        report.pulledPuppy = try await syncPuppy()
        return report
    }

    // MARK: Puppy ledger

    /// Pull confirmed puppy events past the cursor, then push pending ones as immutable documents.
    @discardableResult
    public func syncPuppy() async throws -> Int {
        let store = try requireStore()
        let uid = self.uid
        guard await MainActor.run(body: { store.puppySyncEnabled(uid: uid) }) else { return 0 }
        var cursor = await MainActor.run { store.uidMeta(uid: uid).cursorPuppy }
        let docs = try await cloud.pull(uid: uid, collection: .puppy, since: max(0, cursor - Self.skewWindowMs))
        var confirmed: [PuppyEvent] = []
        for doc in docs {
            if let event = PuppyEvent(web: .object(doc.data)), event.id == doc.id { confirmed.append(event) }
            cursor = max(cursor, doc.srv)
        }
        let newCursor: Double? = docs.isEmpty ? nil : cursor
        let confirmedEvents = confirmed
        await MainActor.run { store.confirmPuppyEvents(uid: uid, confirmedEvents, cursor: newCursor) }

        let pending = await MainActor.run { store.pendingPuppyEvents(uid: uid) }
        var i = 0
        while i < pending.count {
            let batch = Array(pending[i..<min(pending.count, i + SyncConstants.maxBatchWrites)])
            let writes = batch.map { CloudWrite(collection: .puppy, id: $0.id, data: $0.webValue.objectValue ?? [:], merge: false) }
            try await cloud.commit(uid: uid, writes: writes)
            await MainActor.run { store.confirmPuppyEvents(uid: uid, batch, cursor: nil) }
            i += SyncConstants.maxBatchWrites
        }
        return docs.count
    }

    // MARK: Media

    static func backoffDelay(attempts: Int, quota: Bool) -> TimeInterval {
        let base: TimeInterval = quota ? 5 * 60 : 5
        let cap: TimeInterval = quota ? 60 * 60 : 30 * 60
        return min(cap, base * pow(2, Double(max(0, attempts - 1))))
    }

    /// Upload missing blobs, push their manifests, download missing remote media.
    public func syncMedia() async -> MediaSyncReport {
        var report = MediaSyncReport()
        guard let media, let store else { report.skipped = true; return report }
        if let until = mediaBackoffUntil, until > now() { report.skipped = true; return report }
        let uid = self.uid
        var failure: CloudError?

        let (uploads, oversizeUp) = await MainActor.run { store.mediaUploadJobs(uid: uid) }
        report.oversize += oversizeUp
        var confirmed: [String] = []
        for job in uploads {
            do {
                if try await !media.exists(uid: uid, hash: job.hash) {
                    try await media.upload(uid: uid, hash: job.hash, bytes: job.bytes, mime: job.mime)
                    report.uploaded += 1
                }
                confirmed.append(job.hash)
            } catch {
                report.failed += 1
                failure = (error as? CloudError) ?? .offline(error.localizedDescription)
            }
        }
        if !confirmed.isEmpty {
            let hashes = confirmed
            _ = await MainActor.run { store.markMediaUploaded(uid: uid, hashes: hashes) }
        }

        // Manifests whose blobs are confirmed.
        if let snapshot = await MainActor.run(body: { store.syncSnapshot(uid: uid) })?.snapshot {
            let plan = SyncMerge.planPush(snapshot, isSyncable: isSyncable, readyMediaHashes: snapshot.ledger.uploadedMediaHashes, onlyMedia: true)
            for batch in SyncMerge.chunk(plan.items) {
                do {
                    try await cloud.commit(uid: uid, writes: batch.map(\.write))
                    _ = await MainActor.run { store.markPushed(uid: uid, items: batch, stale: [], staleRecords: []) }
                    report.manifestWrites += batch.count
                } catch {
                    report.failed += 1
                    failure = (error as? CloudError) ?? .offline(error.localizedDescription)
                    break
                }
            }
            if !plan.staleRecords.isEmpty {
                _ = await MainActor.run { store.markPushed(uid: uid, items: [], stale: [], staleRecords: plan.staleRecords) }
            }
        }

        let (downloads, copied, oversizeDown) = await MainActor.run { store.mediaDownloadJobs(uid: uid) }
        report.copiedLocally = copied
        report.oversize += oversizeDown
        for job in downloads {
            do {
                guard let bytes = try await media.download(uid: uid, hash: job.hash) else { continue }
                guard SHA256.hex(bytes) == job.hash else { report.failed += 1; continue }
                let stored = await MainActor.run { store.storeMediaBlob(uid: uid, filenames: job.filenames, hash: job.hash, bytes: bytes) }
                if stored { report.downloaded += 1 }
            } catch {
                report.failed += 1
                failure = (error as? CloudError) ?? .offline(error.localizedDescription)
            }
        }

        if let failure {
            mediaAttempts += 1
            mediaBackoffUntil = now().addingTimeInterval(Self.backoffDelay(attempts: mediaAttempts, quota: failure == .quotaExceeded))
        } else {
            mediaAttempts = 0
            mediaBackoffUntil = nil
        }
        return report
    }
}
