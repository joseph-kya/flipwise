# Sync audit (adversarial), December 2026

Scope: `src/sync/*`, `src/reviewStorage.ts`, `src/main.tsx` (the callers that write), settings,
`src/sources/*`, AI chat and key storage. Base: `b3ab340`. Line numbers marked "was" refer to that commit.

The existing design (docs/sync-model.md) is sound at its core: per-record LWW with a per-record
hybrid clock, versioned tombstones, a grow-only review set plus grow-only tombstones, rev-checked
local commits, conditional `markPushed`, account stashes, a server-time pull cursor with an
overlap window. The bugs are at the edges: who writes, from which copy, and with which version.

Every fix below has a regression test in `src/sync/robust.test.ts`, and each fix was
mutation-checked (turning it off makes at least one test fail).

## Findings, ranked by real-world risk

| # | Severity | Where (was) | Loss scenario | Fix |
|---|---|---|---|---|
| H1 | **High** | `main.tsx:318, 397` (`importDecks(data)` from React state); `reviewStorage.ts:96` (change events only reach the same tab) | Flipwise open in two tabs (or a laptop tab left open for days). Tab A syncs in a new deck from the phone; tab B never hears about it (the shared pull cursor moved on, so B's own syncs pull nothing). In tab B the user changes a course's study options: B writes its whole stale blob, `stampDecks` sees every card that arrived since as removed, and **tombstones them on every device**. The same happens in one tab when a sync lands between building and saving an import. | Writes carry the blob they were derived from (`base`). `importDecks(data, events, base)` rebases the caller's own change (base → data) onto what is stored, per record, inside the same IndexedDB transaction (`rebaseDecks`, `merge.ts`). Every caller passes its base (`main.tsx`, `ImportPage`, `AiImportFlow`). Plus: every local mutation and every sync commit is announced on a `BroadcastChannel`, and other tabs reload decks, log and settings (`subscribeExternal`). |
| H2 | **High** | `merge.ts:241` (`stampDecks`) | New phone, before signing in: the user adds the starter set (or imports the course `.apkg` again). Every card is stamped with the phone's wall clock, which is newer than everything in the account. On sign-in the pristine copies **overwrite card fixes made on the laptop and resurrect deleted cards**, everywhere. | A device that has never been bound to an account stamps the records it *creates or deletes* with `LEGACY_U`. They fill gaps in the account, but never override it. Edits of existing records still use the clock. On a device's first full merge its legacy versions also yield to the account's copy, even another device's legacy copy (the tie was otherwise broken by random device id). |
| M1 | Medium | `merge.ts:256, 382` (settings = one whole-record LWW) | During onboarding on a new device the user picks an accent, then signs in. The device's *entire* settings object (default retention, new-cards-per-day, theme…) is newer than the account's, so it **resets the study settings tuned elsewhere**. Two devices changing different settings concurrently: one change is lost. | Settings are a per-field LWW map (`f: {field: {u, dev}}` next to `d`). A change stamps only the fields it touched; `mergeSettings` takes the newest version per field (commutative, associative, idempotent). Fields a doc lacks never compete, so a doc from an older client can't reset a newer field to its default. |
| M2 | Medium | `main.tsx:389` (`updateSettings` patches this tab's copy) | Tab B (stale) changes text size and writes its whole stale settings object, **reverting** a retention change made in tab A or synced in. | Patches apply to the stored settings (`loadSettings()`), and tabs reload settings on the `storage` event. |
| M3 | Medium | `main.tsx:299` (`storage.write(initialEvents)`) | Demo seeding replaces the whole log. If another tab stored a rating between this tab's read and write, that rating is removed, and the removal becomes a **permanent tombstone** that syncs everywhere. | Seeding uses `appendMany` (a union; never removes). |
| M4 | Medium | nowhere (no `navigator.storage.persist()`) | Safari evicts storage for sites that haven't been used for a while, and every browser can evict under disk pressure. Reviews made offline and not yet uploaded are lost. | `requestPersistentStorage()` (`src/sync/persist.ts`): asked on sign-in and on import, skipped if already persistent, at most once a week (Firefox shows a prompt). |
| M5 | Medium | `reviewStorage.ts:233-234` (`append`/`remove` keep the caller's `isNew`) | Undo of a card's first review: this device keeps the next review as "not new", other devices recompute it as new. Logs diverge, and "new cards today" counts differ per device. Found by the fuzz test. | Storage owns the derived field: `append` and `remove` store the canonical log (`canonicalLog`), as every merge already did. `append` also refuses a tombstoned id. |
| L1 | Low | `account.ts:257` | Without Web Locks, two tabs can run a cycle at the same time. That's harmless: every step is idempotent and rev-checked, so the cost is a few duplicate reads and writes. | Left as is. Web Locks ship in every browser that also has BroadcastChannel (Safari 15.4+), so a BroadcastChannel fallback would cover no extra browser. |
| L2 | Low | `merge.ts` `planPush` | Settings were uploaded as the in-memory object cast to a record. Today that's safe, because `loadSettings()` whitelists fields, but any future field (or a key accidentally merged into settings) would be uploaded. | `planPush` re-sanitizes settings (an explicit whitelist) before upload. Test S1 checks that an injected `apiKey` never leaves. |
| L3 | Low (display only) | `merge.ts` `materialize`/`decompose` | Card order inside a lecture is re-derived from array position, so two devices that received the same cards in different pull orders can show them in a different order. The content is identical, and nothing is re-uploaded. Found by the property test. | **Left open.** A fix needs a version-carried order key per card, a doc-shape change. New-card order already uses `queuePosition` for Anki decks. |
| L4 | Low | settings | An *old* client still drops fields it doesn't know and writes whole settings with one version. The new merge is safe against that: missing fields never compete. But an old client's edit still wins on every field it carries. | Inherent to old clients. Self-heals once every device updates. |

### Checked and found sound (no change)

- **Clock skew.** The record versions already form a per-record hybrid logical clock: `u = max(now, seen.u + 1)`. An edit made after seeing a version always wins, whatever the clocks say, and a global HLC would decide the same cases. Wall time only breaks ties between truly concurrent edits, which is acceptable for flashcards. Pull cursors use server time with a 2-minute overlap.
- **Duplicate or reordered reviews.** Ids are stable (UUID, deterministic Anki/legacy ids). The merge is a union by id minus grow-only tombstones, and the log is sorted by `(at, id)`. Property tests cover any order, grouping and repetition.
- **Crash mid-write and partial uploads.** Data and sync meta share one IndexedDB transaction. Batches are atomic, unconfirmed items stay dirty, and `markPushed` only clears unchanged versions.
- **Retries and backoff.** After an error, the next trigger (a local change, focus, `online`, the 5-minute poll while visible, Retry) runs again. The poll is the backoff. `resource-exhausted` shows a calm message.
- **Auth expiry, sign-out or account switch mid-sync.** `commit`/`markPushed` check the binding inside the transaction (tested before). Sign-out keeps the queue bound to that account.
- **Schema and old clients.** Unknown record collections are skipped by `parseRecordKey`, and readers tolerate missing fields. See "Compatibility".
- **AI API key.** Keys live only in the device-only IndexedDB `flipwise-ai` (`src/ai/storage.ts`, `key:<provider>`). They were never part of `AppearanceSettings` and never uploaded, so there are no old cloud copies to clear. L2 makes that structural.

## Not synced (deliberately)

- **Notes Sources (`src/sources/*`)**. These live in a separate IndexedDB database (`flipwise-sources`) that the account stash/restore doesn't cover. Syncing them as they are would upload account A's sources into account B after an account switch. It would also need cross-database writes that can't be atomic with the sync meta. The clean path is to move them into the main `flipwise` database (v4 store `sources`), let every write go through `LogStorage` (stamped in the same transaction, included in stashes), and sync them as `source~<id>` records. Each source is a few to a few hundred KB, under the 900 KB record cap, and old clients ignore the unknown collection. That's a self-contained follow-up, not a patch.
- **AI chats.** They're stored in `localStorage` per scope and rewritten whole on every turn. Syncing them per thread would cost a write per answer, and they aren't study data. Same path as Sources if wanted later.

### Added after the audit: imported media sync

- **Imported media (images and audio)** now syncs via lightweight Firestore manifest records (`users/{uid}/records/media~<encodedFilename>`, carrying `{ hash, filename, size, mime, refs }` — never raw blobs) paired with content-addressed blobs in Firebase Cloud Storage (`users/{uid}/media/<sha256>`, owner-only `storage.rules`, 20 MiB per-file cap).
- Blobs deduplicate by SHA-256 hash on both upload and download, transfer lazily in the background with bounded concurrency and exponential-backoff retry, and are verified by SHA-256 before writing locally.
- Missing local bytes never auto-tombstone a media manifest (a device that hasn't downloaded remote media cannot delete it); tombstones are created only on explicit user deletes (`deleteMedia`) or confirmed backup restores removing locally present media.
- Older clients ignore `media~*` records via `parseRecordKey`. Tested against the Auth + Firestore + Storage emulators (`npm run test:emulator`); going live in production requires enabling Cloud Storage (Blaze plan).

## Compatibility and migrations

- **Cloud doc shape.** The settings record gains an optional `f: { [field]: { u, dev } }`. `d`, `u`, `dev` and `h` keep their meaning, and `u` still moves past every field, so old clients read and order new docs correctly. New clients read old docs without `f` (every field counts at the doc's `u`). No other doc changes, so no Firestore rule change is needed.
- **Local meta.** The settings record meta gains `f`. On open, a pre-existing meta whose settings hash still matches gets `f` filled in at its current version (no restamp, no upload). Otherwise the first change stamps all fields, as before.
- **Behaviour change.** On a device that has never signed in, imports and deletions no longer beat the account's history on first sign-in. Local-only cards still upload.
- **API.** `LogStorage.importDecks` takes an optional `base`. New: `appendMany` and `subscribeExternal`.

## Tests

- `src/sync/merge.property.test.ts`: 60 seeded runs. Random record, settings (old and new format) and review docs are merged in a random order, grouping and repetition, and must match a single merge (join laws). Plus settings merge commutativity and old-doc tolerance.
- `src/sync/robust.test.ts`: one regression per finding above, plus a 25-seed fuzz of three devices (one never signed in until late, one with its clock behind by about 2,000 s). They make random edits, deletes, stale-tab writes, ratings, undos, settings changes and flaky or failed syncs. After settling they must agree exactly. Every rating minus every undo is present, every card nobody deleted is present, and nothing is pending. A run with 200 seeds also passed.
