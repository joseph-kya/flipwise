# Anki package interchange

Subjects → Import and Settings → Data accept `.apkg` and `.colpkg` files. Parsing runs in a Web Worker. SQLite WASM, KaTeX CSS/fonts and all JavaScript are served from Vite assets; no CDN is used.

The parser prefers `collection.anki21b`, then `collection.anki21`, then `collection.anki2`. Zstd collection/media payloads use fzstd. Deck/model JSON and normalized decks/notetypes/fields/templates tables are supported. Media manifests support legacy JSON and Anki's protobuf MediaEntries format. Unreadable modern data produces older-export guidance; media decoding failures appear as preview warnings.

Three-level paths retain the root as a collection label and map Course → Lecture. Course-level notes under a recognized root go into General. Standalone two-level decks use their first component as subject and General as lesson. Deeper lecture paths remain joined, preserving their names.

Card identity is `anki:<encoded GUID>:<template ordinal>`. Re-import updates fields, tags and placement, retains missing notes, and keeps local review history. New-card due positions update only while unreviewed. Preview new/updated/unchanged counts refer to notes, not individual cards. Content and optional merged revlog commit in one IndexedDB v2 transaction. Historical reviews deduplicate by card ID + timestamp, are marked `source: anki`, and replay through FSRS. Without revlog, cards start new, regardless of an incoming cards table's cached scheduling fields. Imported content and media (images and audio) survive reload, sync across signed-in devices when Cloud Storage is enabled (content-deduplicated by SHA-256), and are written back into `.apkg` exports and full backups; imported decks default to hiding demo decks, with a Data toggle to show them again.

Name aliases use the central scheduler caps: Physics 1 = 18, Introduction to Robotics / Robotics = 11, Analysis 1 = 6, Programming 1 = 5. Other courses default to 20. Global cap remains 40.

HTML is sanitized with DOMPurify, scripts/event handlers/style attributes are removed, ordinary links require HTTPS, and images require a matching imported-media blob URL. Source separately allows `obsidian://` and HTTPS and appears as Open source on answers. KaTeX handles `\(...\)`, `\[...\]`, `$...$` and `$$...$$`, with trust disabled. Demo cards retain their Markdown renderer.

Settings → Data exports a legacy anki2 `.apkg` with one Basic note type, forward/reverse templates as required, stable GUIDs, original Anki deck paths where available, and a deterministic filename-sorted `media` JSON manifest + numbered media blobs (images and audio, including files received via sync on another device) with raw `<img src>` and `[sound:…]` card references preserved across Front, Back, and Extra fields. Extra fields are exported as named note fields. Flipwise JSON exports one selected subject in the existing subject/sections/cards envelope, retaining imported metadata.

## Validation and limits

Vitest synthesizes SQLite fixtures in memory, loads WASM from node_modules, and covers hierarchy, General lessons, normalized metadata, reversed cards, GUID updates with preserved progress, missing notes, revlog deduplication, sanitization, math detection, zstd + protobuf media, image + audio `.apkg` import/edit/sync/export round trips (including export from a second synced device via both in-memory tests and the Firebase Storage emulator), SQLite export/import and atomic deck/history persistence. Browser checks cover the real legacy package, preview/confirmation, reload, global queue/rating, re-import counts, Insights filters and both download formats. Screenshots and real-deck exports stay gitignored or in `/tmp`; no personal deck content is committed.

This is a Basic/reversed interchange implementation, not a full Anki template engine. Cloze, image occlusion, custom template expressions/CSS/JavaScript and audio playback are not rendered; raw fields/media are retained and warnings identify unsupported content. Other template ordinals retain their identity but display basic fields. Synthetic exports are tested through the Flipwise parser and a disposable Anki backend collection. Flipwise study still reconstructs its live scheduling state from rating events. Anki scheduling metadata is retained for interchange. Cross-tab concurrent writes and browser storage eviction retain the Phase 1 limitations. Existing legacy logs are never rewritten merely because a deck is imported. Imports require IndexedDB; review-only localStorage fallback does not accept deck imports.

References: [Anki package protobuf](https://github.com/ankitects/anki/blob/main/proto/anki/import_export.proto), [Anki exporting](https://docs.ankiweb.net/exporting.html).

Approximate isolated minified/gzip JavaScript sizes: sql.js 58.7/20.3 kB plus 688.3/337.2 kB WASM; fflate 32.6/12.3 kB; fzstd 8.3/3.8 kB; DOMPurify 32.5/12.6 kB; KaTeX 268.9/77.1 kB plus local CSS and 1.07 MB of font fallbacks. These are standalone estimates, not additive bundle deltas. Test-only additions are jsdom and TypeScript declarations for sql.js, KaTeX and Node. Production build reports a large JavaScript chunk; further lazy loading is a follow-up.

## Full library backup and restore

Open **Settings → Data → Download full backup** for a versioned `.backup.json` file. It includes imported subjects and decks, card content, local media and source notes, the full Flipwise review log, study settings and demo preferences. Flipwise's live FSRS state is reconstructed from that log. The backup excludes credentials, AI data and device sync metadata.

**Restore from backup** validates the file before asking for confirmation. Confirming replaces the local library and review history, including in an empty profile. Decks, reviews and syncable settings use the existing record and review merge rules. A previously deleted review gets a new identity because its old tombstone is permanent. On a signed-in device, removals of known records can propagate to other devices. Source notes are restored in their separate device-local database.

**Automatic daily local backups** run automatically at most once per calendar day once the device has cards, real reviews or source notes, keeping the latest 7 days in a separate device-only IndexedDB database (`flipwise-backups`). They reuse the same versioned `flipwise-backup` format (never synced to Firestore, never including AI keys or credentials) and can be downloaded or restored directly from **Settings → Data → Automatic daily backups**.

**Device data safety checks:** Flipwise requests persistent browser storage (`navigator.storage.persist()`) on startup (when local data exists), import and sign-in; if persistence is denied or not granted, a dismissible warning explains that browsers such as Safari may clear site data and links to **Settings → Data**. A deferred, read-only integrity check also runs at startup (O(cards + reviews)) to warn on cards without a real deck, reviews referencing missing cards, duplicate IDs or unreadable/invalid records without modifying data, and skips creating an automatic daily backup while storage is corrupt or decks are missing.

For a move back to Anki, export an `.apkg` and enable **Import any learning progress**. The exporter writes review history, the current card schedule, and FSRS stability and difficulty in Anki's card data. Imported cards retain their original Anki schedule for export until they are reviewed in Flipwise. Anki review dates use calendar days relative to collection creation, while intraday steps use Unix seconds and revlog timestamps use milliseconds. Anki uses its own deck options and day rollover after import. Use the Flipwise backup for a complete copy of Flipwise settings.

### Card status

Package import reads Anki card queues −1 (suspended), −2 and −3 (buried), and the low three bits of `cards.flags`. An imported bury expires at the next Flipwise study-day rollover. Export writes suspended cards as queue −1, active buries as queue −3, and flags as 0–7. Expired buries export with the underlying scheduling queue.
