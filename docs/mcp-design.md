# Flipwise MCP Connection — Architecture & Design (FG-20)

> **Status:** Design + Phase 0 local read-only prototype (`mcp/`). No cloud deploys or paid services installed.
> **Baseline:** `flipwise-ideas` at `b3ab340` (static PWA on GitHub Pages, Firebase Auth Google Sign-In, Firestore Spark plan, no `functions/` dir).

> **Phase 0 status:** The local read-only `stdio` prototype is implemented in [`mcp/`](../mcp/) (`flipwise-mcp`), with a Workers-ready transport-agnostic core (`mcp/src/core/`), Firebase Auth loopback/password CLI login (`flipwise-mcp login`, storing only the refresh token at `~/.flipwise-mcp/credentials.json` `0600`), the 5 read-only tools (`list_subjects`, `search`, `get_card`, `get_note`, `due_stats` via exact FSRS replay), unit + Firebase emulator integration tests, and a real MCP stdio smoke client (`cd mcp && npm run smoke`).
>
> **Phase 2 status (FG-22, local):** 16 write tools are implemented in the same core against the `feat/robust-sync` record contract, registered only with the `flipwise:write` scope (`flipwise-mcp --write` / `FLIPWISE_MCP_WRITE=1`; read-only remains the default). See [§6 Write tools (implemented)](#6-write-tools-implemented). Remote Cloudflare Worker OAuth (Phase 1) is built (below) but not deployed.
>
> **Phase 1 status (FG-23, local only, not deployed):** [`mcp/worker/`](../mcp/worker/) wraps the same core in a Cloudflare Worker: stateless Streamable HTTP at `/mcp` (no Durable Objects, Free tier), OAuth 2.1 via `@cloudflare/workers-oauth-provider` (PKCE S256 only, RFC 8414 + RFC 9728 metadata, RFC 8707 `resource` bound to `<worker>/mcp`, DCR with a redirect allowlist for the Claude/ChatGPT callbacks, CIMD enabled via `global_fetch_strictly_public`), a Worker consent screen (`flipwise:read` always, `flipwise:write` opt-in), and sign-in delegated to the app's `mcp-auth.html` (Firebase Google sign-in → form POST to `/auth/callback`; ID token verified against Google's securetoken JWKS; refresh token sealed with AES-GCM `TOKEN_ENC_KEY` inside the grant). Write tools are registered only for `flipwise:write` grants and write calls from read grants get HTTP `403 insufficient_scope`. Verified with unit tests and `npm run e2e:worker` (wrangler dev + local KV + Firebase emulators + MCP SDK client). Deploy steps for Joseph: [`mcp/worker/DEPLOY.md`](../mcp/worker/DEPLOY.md).

## Recommendation

**Build a Remote Streamable HTTP MCP server on Cloudflare Workers (Free tier) using OAuth 2.1 (`@cloudflare/workers-oauth-provider`) backed by Firebase Auth and the Firestore REST API authenticated with each user's own Firebase ID token.** Start with a **Phase 0 read-only local `stdio` prototype** sharing the same core tool and record modules so we validate schemas and sync safety against the Firebase emulator before any cloud deploy.

This is the only $0 option that works across **claude.ai, Claude iOS/Desktop, ChatGPT (Plugins / Custom MCP servers), Cursor, and Codex CLI**, keeps Firebase on the free **Spark** plan (no Blaze credit card), and enforces `firestore.rules` natively with **zero Admin SDK or service-account keys**.

---

## Current Flipwise Data & Sync Snapshot

Understanding what actually reaches Firestore today sets the hard boundary for any cloud MCP server:

| Data | Local store | Synced to Firestore today? | Firestore path (`users/{uid}/…`) |
| --- | --- | --- | --- |
| Subjects, decks (lectures), cards, settings | IDB `flipwise` (`decks` blob + `sync` meta) | **Yes** (`src/sync/merge.ts`) | `records/{c}~{encodeURIComponent(id)}` (`c ∈ subject\|deck\|card\|settings`) |
| Review events & undo tombstones | IDB `flipwise` (`reviewLog`) | **Yes** (per-UTC-day map) | `reviews/{yyyy-mm-dd}` (`{ e, d, srv }`, `merge: true`) |
| FSRS due state (`due`, `stability`, …) | Derived on read via `replay(log)` | **No** (recomputed from `reviews`) | — |
| Anki note fields / tags / `guid` | Embedded on each `ImportedCard` | **Yes** (inside `card` record `d`) | `records/card~…` |
| Bundled lecture notes | Static JSON (`public/notes/…`) | Static asset (public, read-only) | — |
| User-imported lecture notes (`Source`) | Separate IDB `flipwise-sources` | **No** (`src/sources/store.ts`) | **Gap** — not in Firestore yet |
| Media blobs (Anki images) | IDB `flipwise` (`decks.media`) | **No** (>1 MiB Firestore cap) | — |

**Key implication:** Today, a cloud MCP server can read/search/edit subjects, decks, cards (including Anki note fields/tags), read bundled lecture notes, and compute `due_stats` by replaying `reviews`. User-uploaded lecture notes (`Source`) will require syncing `source` records to Firestore (tracked as an open question for `feat/robust-sync`).

---

## 1. Architecture Options

### Summary Comparison

| Option | Surfaces (iPhone / claude.ai?) | User setup | Security & `firestore.rules` | Cost & free-tier limits | Effort |
| --- | --- | --- | --- | --- | --- |
| **A1. Remote MCP on Cloudflare Workers (Recommended)** | **All:** claude.ai, Claude iOS/Desktop, ChatGPT web/mobile, Cursor, Codex | Add HTTPS URL → Google sign-in + pick Read-only or Read+Write | Per-user OAuth 2.1 + scopes; Firestore REST with user's Firebase ID token → **rules enforced natively**, no Admin key | **$0 Free:** Workers 100k req/day, **10 ms CPU/req**, 50 subreq/req; KV 100k reads & 1k writes/day; Firebase stays **Spark** ($0). Paid escape hatch: $5/mo | **M** (~2–3 wks phased) |
| **A2. Remote MCP on Firebase Cloud Functions (2nd gen)** | **All:** same as A1 | Same as A1 | Same if using Firestore REST + user ID token; **weaker** if using Admin SDK (bypasses rules) | **Requires Blaze plan (credit card)**; free monthly allowance (2M inv, 400k GB-s, 200k CPU-s), no hard spend cap; cold starts ~0.5–2s unless paid `minInstances` | **M–L** (~3 wks) |
| **B. Local `stdio` (`npx flipwise-mcp`)** | **Desktop only** (Cursor, Codex, Claude Desktop). **No iPhone / claude.ai / ChatGPT** | Edit JSON/TOML config → run login (loopback browser Google sign-in) | Local OS keychain / `0600` refresh token; Firebase JS SDK or REST with user token → **rules enforced**; `--read-only` CLI flag | **$0** (runs on user's machine; Firebase Spark) | **S** (~3–4 days) |
| **C1. Browser-side bridge (PWA tab + WS relay)** | Only while PWA tab stays awake; breaks on iOS backgrounding | Open PWA + connect relay + still need hosted OAuth MCP endpoint | Relay holds session mapping; PWA executes writes locally (can access unsynced `flipwise-sources`) | Needs hosted relay + Durable Objects/server anyway | **L** (fragile) |
| **C2. MCP bundled inside PWA (WebMCP / extension)** | Not supported by Claude iOS, claude.ai, or ChatGPT cloud connectors | N/A for cloud AI clients | Browser-origin only | $0 | **N/A** (wrong surface) |
| **C3. Export/Import file flow (`FLIPWISE CARDS v1`)** | Works everywhere manually (already shipped in `src/ai-import/`) | Copy/paste prompt + card text | Zero cloud exposure | **$0** (already built) | **0** (keep as fallback) |
| **C4. Firestore + shared Service Account / static API keys** | All | Paste API key | **REJECTED (unsafe):** Admin SDK bypasses `firestore.rules`; any query bug or leaked key exposes all users' `/users/{uid}/**` | Requires backend anyway | **Reject** |

### Deep Dive: Cloudflare Workers (A1) vs Firebase Cloud Functions (A2)

1. **Auth & Firebase ID Token Verification:** Neither Firebase Auth nor Google OAuth natively speaks MCP's OAuth 2.1 stack (RFC 9728, RFC 8414, RFC 8707, DCR/CIMD). Both A1 and A2 must run a thin OAuth 2.1 Authorization Server facade that delegates login to Firebase Auth:
   - User clicks Connect in Claude/ChatGPT → redirected to Worker `/authorize` → redirected to Flipwise's Google Sign-In consent screen (ideally a tiny `#/mcp-auth` route on `https://joseph-kya.github.io/flipwise/`, after verifying `joseph-kya.github.io` is listed in Firebase Auth → Authorized Domains — note the Firebase project owner may differ from the GitHub Pages repo owner) → user selects scope (`flipwise:read` vs `flipwise:read flipwise:write`) → posts `{ idToken, refreshToken, csrf }` back to Worker.
   - **Workers (A1):** Verifies the Firebase ID token using Web Crypto + Google's public x509/JWKS certificates (`https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`) checking `kid`, `aud === projectId`, `iss === https://securetoken.google.com/<projectId>`, `exp` (~1–2 ms CPU, certs cached by `Cache-Control`). Stores the user's encrypted Firebase `refresh_token` + granted scopes inside `@cloudflare/workers-oauth-provider` KV grants. On tool calls, refreshes the 1-hour Firebase ID token via `POST https://securetoken.googleapis.com/v1/token?key=<WEB_API_KEY>` (cached ~50 min).
   - **Cloud Functions (A2):** Can use `firebase-admin`'s `verifyIdToken()` (simpler), **but** still needs an OAuth 2.1 AS + grant store (e.g. a locked-down Firestore collection outside `/users/{uid}`), and forces Blaze billing.
2. **Firestore Access (REST + User Token vs Admin SDK):**
   - **Firestore REST API (`https://firestore.googleapis.com/v1/projects/{pid}/databases/(default)/documents/…`) with `Authorization: Bearer <firebase_id_token>`** works identically on Workers and Functions and **evaluates `firestore.rules` on every request** (`request.auth.uid == uid`). No service account exists to leak.
   - **Admin SDK** (Functions-only) bypasses `firestore.rules` completely (IAM-level access). We explicitly avoid it so user isolation is guaranteed by Firestore itself, not solely by handler code.
3. **Cold Starts & Compute Limits:**
   - **Workers Free:** ~0–5 ms startup (V8 isolate). Network `fetch()` wait time does **not** count against the **10 ms CPU/request** cap, so normal CRUD (`list_subjects`, `get_card`, `add_cards`) stays well under 10 ms. **Watch-out:** full-text search across >5k cards or FSRS `replay()` across >30k reviews in JS could brush 10 ms CPU; mitigate via compact projections/capping or a flat $5/mo Workers Paid upgrade (up to 5 min CPU, 1k subrequests) if needed.
   - **Cloud Functions (2nd gen):** Full Node runtime (generous CPU, easy `ts-fsrs` replay), but 0.5–2 s cold starts at `minInstances: 0` (which can trigger tight AI tool timeouts) and requires Blaze billing.

### Local `stdio` (`npx flipwise-mcp`, Option B) — Role as Phase 0

A local `stdio` server is the ideal **Phase 0 prototype**:
- Auth: `npx flipwise-mcp login` opens a loopback HTTP listener (`http://127.0.0.1:<port>/callback`) and launches the Flipwise sign-in page (or Firebase Auth popup on `localhost`, already an authorized domain) to obtain the user's Firebase refresh token, saved in macOS Keychain / `0600` config file.
- Transport: `stdio` (MCP spec explicitly says `stdio` servers bypass OAuth 2.1 and use local credentials).
- Uses the exact same `mcp-core` tool handlers + Firestore REST record client as the Worker, so zero throwaway code.

---

## 2. Safe Coexistence with Flipwise Sync

MCP is simply **another device** writing to `users/{uid}/records/{key}` under the same contract as `src/sync/merge.ts` and `docs/sync-model.md`. It must never invent a side channel.

### Required Record Envelope & Fields

Every write to `users/{uid}/records/{c}~{encodeURIComponent(id)}` must produce the exact document shape expected by `readRecordDoc()` and `mergePulled()`:

| Field | Required value | Why |
| --- | --- | --- |
| `c` | `'subject' \| 'deck' \| 'card'`, or `'settings'` only through the per-field `f` merge (§6) | Parsed + validated against doc ID prefix (`{c}~…`) |
| `id` | Subject: `subjectId`; Deck: `${subjectId}/${lessonId}`; Card: `stableId` (`anki:${enc(guid)}:0`) | Must match `decodeURIComponent(docId.split('~')[1])` |
| `u` | Hybrid clock: `Math.max(Date.now(), existingCloudU + 1)` | Guarantees an edit after reading wins LWW even with clock skew |
| `dev` | Stable MCP writer ID: `mcp:local` (override `FLIPWISE_MCP_DEVICE_ID`; the Worker would use e.g. `mcp:<grantIdPrefix>`) | Deterministic tie-breaker in `(u, dev, h)` total order |
| `h` | 64-bit FNV-1a hex over `stableStringify(d)` (exact port of `hashValue()`), or `''` on tombstone | Change detection & version tie-break; `readRecordDoc` rejects missing `h` |
| `del` | `true` on soft delete; omitted on live records | Tombstone wins over older edits and propagates deletes to all devices |
| `d` | Decomposed payload (`subject`: `{ ...rest, pos }`; `deck`: `{ ...rest, subjectId, pos }`; `card`: `{ ...ImportedCard, subjectId, lessonId, pos }`); `null` when `del: true` | `materialize()` reconstructs `ImportedData` from `d` and orders by `(pos, id)` |
| `srv` | Firestore `SERVER_TIMESTAMP` transform (in REST `commit` `fieldTransforms`) | **Critical:** incremental pulls query `where('srv', '>', cursor - 2 min)`. Omitting `srv` makes the write invisible to signed-in devices! |

**Hard constraints:** Max 900 KB per record (`MAX_RECORD_BYTES`), max 500 writes per atomic Firestore `commit` batch (`MAX_BATCH_WRITES`), and never write demo card prefixes (`analysis-1/`, `robotics/`, `physics-1/`, `programming-1/`).

### Idempotency & Conflict Behaviour

- **Deterministic IDs:** Match `src/anki/cardText.ts` — new cards without an explicit ID compute `guid = sha256(JSON.stringify([deckPath, rawQ])).slice(0, 32)` and `stableId = anki:${encodeURIComponent(guid)}:0`. Retrying `add_cards` with the same payload targets the same record key.
- **No-op hash skip:** Before writing, read the existing cloud doc (if any). If `!existing.del && existing.h === nextH`, skip the write (no `u` bump, no wasted Firestore write quota, no sync churn).
- **Optimistic check on edits:** `update_card` accepts an optional `expectedHash` (from `get_card`); if the cloud doc changed meanwhile, return a structured conflict error so the AI re-reads instead of clobbering a concurrent edit.
- **Concurrent offline edits:** Resolved deterministically by `(u, dev, h)` LWW per card/deck/subject. Because MCP reads before writing (`u = max(now, cloud.u + 1)`), online MCP edits always beat previously synced versions; truly concurrent offline edits resolve cleanly and the winning device repairs stale cloud docs on reconnect.
- **Why MCP must never bypass the record model:**
  1. Writing without `srv: SERVER_TIMESTAMP` → incremental `where('srv', '>', sinceMs)` pulls skip the doc forever.
  2. Writing without valid `u`, `dev`, `h`, or `d` → `readRecordDoc()` silently drops the doc.
  3. Hard-deleting a Firestore doc instead of writing a `{ del: true, d: null, h: '', u, dev, srv }` tombstone → devices never see the deletion (pull only returns existing docs) and re-upload the deleted card on next full sync.
  4. Writing a `card` without ensuring its parent `subject` and `deck` records exist → `materialize()` creates `syncPlaceholder: true` stubs with ugly raw IDs as titles.

### Live App & Offline Behaviour

- **App open today (`b3ab340`):** Flipwise uses `firebase/firestore/lite` (REST polling every 5 min while visible, on tab focus/visibility, on `online`, or "Sync now"). An MCP write lands in Firestore immediately and appears in the open PWA on the next pull (or instantly if the user taps Sync). `mergePulled()` commits via `expectedRev` optimistic concurrency, so an in-progress review rating is never lost.
- **App open if `feat/robust-sync` adds live listeners (`onSnapshot`):** MCP writes trigger `onSnapshot` within ~1 s and pass through the same record merge path; batching `add_cards` in one Firestore `commit` ensures subject + deck + all 20 cards arrive atomically in one snapshot.
- **User offline:** MCP writes succeed against Firestore immediately; the offline device queues local ratings/edits in IndexedDB and merges cleanly on reconnect (reviews are append-only union; card edits merge per-record LWW).

### Open Questions Depending on `feat/robust-sync`

1. **Record schema stability:** Does `feat/robust-sync` keep `users/{uid}/records/{c}~{encodedId}` and `{ c, id, u, dev, h, del, d, srv }`, or introduce a schema version / vector clock / subcollections? *(Action: extract a shared `sync-contract` module once `feat/robust-sync` lands; gate Phase 2 writes on it.)*
2. **Live listeners vs polling:** Will `feat/robust-sync` move to `onSnapshot`? If so, `add_cards` batching matters even more so UI doesn't flicker half-created decks.
3. **Syncing user notes (`flipwise-sources`):** Will `Source` records (`src-<hash>`) be added as a synced `RecordCollection` (e.g. `c: 'source'`)? Until then, `search` and `get_note` can only see bundled notes and card `fields`/`source` citations, not user-imported lecture markdown.
4. **In-app editing & undo UX:** Does `feat/robust-sync` add card editing/tombstone UI or an "external edit" indicator / audit log so users can inspect or revert AI edits?
5. **Review bucket format:** Any change to `users/{uid}/reviews/{yyyy-mm-dd}` compact JSON encoding affects `due_stats` replay.

---

## 3. Proposed Tool Surface (8 Tools)

Minimal, predictable, and safe. Every tool declares MCP `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`).

### Read-Only Mode & Scope Enforcement

Annotations are **hints only** (per MCP spec). Hard enforcement happens server-side via OAuth scopes:
- **`flipwise:read`** (default on consent screen): exposes only the 5 read tools in `tools/list`; any call to write tools returns HTTP `403` (`error="insufficient_scope"`) or JSON-RPC permission error.
- **`flipwise:read flipwise:write`**: exposes all 8 tools; write tools still default to safe behaviour (`dryRun` preview on `add_cards`, soft tombstone on `delete_card`).

### Size & Quota Limits (Defensive Defaults)

- `search`: max `limit = 20` results, snippets capped at 240 chars.
- `get_note`: max 50 KB per call (supports `section` anchor or `offset`/`limit` chars for long lectures).
- `add_cards`: max **50 cards per batch**, max 16 KB per `front`/`back`, max 15 tags/card, total write < 800 KB.
- `due_stats`: optional `subjectId` filter; caps review-log replay window or caches per-user replay summary to stay inside Workers CPU & Spark read quotas.

### Tool Catalog & JSON Schemas

| # | Tool | Scope | Annotations (`ro`/`dest`/`idem`) | Purpose |
| --- | --- | --- | --- | --- |
| 1 | `list_subjects` | `read` | `true / false / true` | List subjects, lectures/decks, card counts, and available note IDs |
| 2 | `search` | `read` | `true / false / true` | Keyword search across cards (front/back/tags/source) and notes |
| 3 | `get_card` | `read` | `true / false / true` | Full card payload (`front`, `back`, `tags`, `source`, `fields`, `hash`, optional due state) |
| 4 | `get_note` | `read` | `true / false / true` | Read a lecture note (bundled or synced `Source`), full or by slide section |
| 5 | `due_stats` | `read` | `true / false / true` | Due today, overdue, new available, and review counts per subject/deck |
| 6 | `add_cards` | `write` | `false / false / true` | Batch create/upsert up to 50 cards into a subject/lecture; supports `dryRun` |
| 7 | `update_card` | `write` | `false / false / true` | Update an existing card's text, tags, source, or deck (optional `expectedHash`) |
| 8 | `delete_card` | `write` | `false / true / true` | Soft-delete a card (`del: true` tombstone; recoverable via re-import/upsert) |

```json
// 1. list_subjects
{
  "type": "object",
  "properties": {
    "includeDecks": { "type": "boolean", "default": true },
    "includeNotes": { "type": "boolean", "default": true }
  },
  "additionalProperties": false
}

// 2. search
{
  "type": "object",
  "required": ["query"],
  "properties": {
    "query": { "type": "string", "minLength": 1, "maxLength": 200 },
    "kind": { "type": "string", "enum": ["all", "card", "note"], "default": "all" },
    "subjectId": { "type": "string" },
    "deckId": { "type": "string" },
    "tag": { "type": "string" },
    "limit": { "type": "integer", "minimum": 1, "maximum": 20, "default": 10 }
  },
  "additionalProperties": false
}

// 3. get_card
{
  "type": "object",
  "required": ["cardId"],
  "properties": {
    "cardId": { "type": "string", "minLength": 1 },
    "includeReviewSummary": { "type": "boolean", "default": false }
  },
  "additionalProperties": false
}

// 4. get_note
{
  "type": "object",
  "required": ["noteId"],
  "properties": {
    "noteId": { "type": "string", "minLength": 1 },
    "section": { "type": "string", "description": "Optional slide/heading anchor (e.g. slide-3)" },
    "maxChars": { "type": "integer", "minimum": 500, "maximum": 50000, "default": 20000 }
  },
  "additionalProperties": false
}

// 5. due_stats
{
  "type": "object",
  "properties": {
    "subjectId": { "type": "string" },
    "deckId": { "type": "string" },
    "asOf": { "type": "string", "format": "date-time" }
  },
  "additionalProperties": false
}

// 6. add_cards
{
  "type": "object",
  "required": ["lectureTitle", "cards"],
  "properties": {
    "subjectId": { "type": "string", "description": "Existing subjectId from list_subjects" },
    "group": { "type": "string", "description": "Collection/semester label when creating a new subject" },
    "course": { "type": "string", "description": "Course name when creating a new subject" },
    "lectureTitle": { "type": "string", "minLength": 1, "maxLength": 160 },
    "dryRun": { "type": "boolean", "default": true, "description": "Validate and preview without writing" },
    "cards": {
      "type": "array",
      "minItems": 1,
      "maxItems": 50,
      "items": {
        "type": "object",
        "required": ["front", "back"],
        "properties": {
          "front": { "type": "string", "minLength": 1, "maxLength": 16000 },
          "back": { "type": "string", "minLength": 1, "maxLength": 16000 },
          "tags": { "type": "array", "items": { "type": "string", "pattern": "^[A-Za-z0-9_-]+$" }, "maxItems": 15 },
          "source": { "type": "string", "maxLength": 200 },
          "id": { "type": "string", "pattern": "^[A-Za-z0-9_.:-]{1,80}$" }
        },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}

// 7. update_card
{
  "type": "object",
  "required": ["cardId"],
  "properties": {
    "cardId": { "type": "string", "minLength": 1 },
    "front": { "type": "string", "minLength": 1, "maxLength": 16000 },
    "back": { "type": "string", "minLength": 1, "maxLength": 16000 },
    "tags": { "type": "array", "items": { "type": "string", "pattern": "^[A-Za-z0-9_-]+$" }, "maxItems": 15 },
    "source": { "type": "string", "maxLength": 200 },
    "targetDeckId": { "type": "string" },
    "expectedHash": { "type": "string", "description": "Optimistic concurrency check from get_card" }
  },
  "additionalProperties": false
}

// 8. delete_card
{
  "type": "object",
  "required": ["cardId"],
  "properties": {
    "cardId": { "type": "string", "minLength": 1 },
    "expectedHash": { "type": "string" }
  },
  "additionalProperties": false
}
```

### Flow: "Make 20 cards from this lecture"

1. **Discover target:** Model calls `list_subjects` to find the exact `subjectId` (e.g. `anki-Semester%202%3A%3AAnalysis%201`) and existing lecture titles, preventing case-mismatch duplicate subjects.
2. **De-duplicate (optional):** Model calls `search` scoped to that `subjectId` if adding to an existing lecture.
3. **Validate (`dryRun: true`):** Model submits the 20 `{ front, back, tags, source }` cards to `add_cards(dryRun: true)`. Flipwise MCP reuses `src/anki/cardText.ts` validation rules: rejects empty fronts/backs or invalid tags, warns on double-escaped LaTeX (`\\frac`) and answers >60 words, checks duplicate questions/IDs against existing lecture cards, and confirms target `Group :: Course :: Lecture` (creating subject/deck if new).
4. **Confirm & commit (`dryRun: false`):** User approves in chat (or pre-authorized writes). Model calls `add_cards(dryRun: false)`. Server computes `stableId`, `guid`, `pos`, `u`, `dev`, `h` and commits missing `subject`/`deck` records + all 20 `card` records in **one atomic Firestore REST `commit`** with `srv: SERVER_TIMESTAMP`.
5. **Result:** Returns `{ created, updated, skipped, warnings, deckId, openUrl }` where `openUrl` deep-links straight to the deck in Flipwise.

---

## 4. Client & Protocol Requirements (2026)

### MCP Spec (2025-06-18 / 2025-11-25)

- **Transport:** **Streamable HTTP** on a single HTTPS endpoint (e.g. `https://<host>/mcp`) supporting `POST` (JSON-RPC) and optional `GET` (SSE). Replaces deprecated HTTP+SSE (`2024-11-05`).
- **Authorization (HTTP transports):** OAuth 2.1 with mandatory **PKCE (`S256`)**, **RFC 9728** Protected Resource Metadata (`/.well-known/oauth-protected-resource` + `401 WWW-Authenticate`), **RFC 8414** Authorization Server Metadata (`/.well-known/oauth-authorization-server`), and **RFC 8707** Resource Indicators (`resource` param + audience check).
- **Client registration:** Support **both** Dynamic Client Registration (**RFC 7591**, used broadly by current clients) **and** Client ID Metadata Documents (**CIMD**, added in `2025-11-25` as the modern replacement for open DCR).
- **Tool annotations:** `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` (hints only; server enforces scopes via `403 insufficient_scope`).

### Host Matrix

| Client | Transport | Auth & Redirect URIs | Plans & Mobile Support |
| --- | --- | --- | --- |
| **Claude (`claude.ai`, iOS/Android, Desktop connectors)** | Remote Streamable HTTP (public HTTPS, port **443**) | OAuth 2.1 + PKCE, RFC 9728/8414, DCR/CIMD. Allowlist **both** `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback` | **Free** (limited to one custom connector), **Pro, Max, Team, Enterprise**. Add once on `claude.ai` → syncs to **iPhone/iPad & Desktop** |
| **ChatGPT (Custom MCP / Apps SDK)** | Remote Streamable HTTP (public HTTPS, e.g. `/mcp`) | OAuth 2.1 + PKCE, RFC 9728/8414, DCR/CIMD. Redirect: `https://chatgpt.com/connector_platform_oauth_redirect` (plus DCR-registered `chatgpt.com` callbacks) | Added under **Plugins → Add custom MCP server** (Developer Mode is no longer required). Check current plan docs for plan eligibility; works on web & mobile once connected |
| **Cursor** | Native `stdio` **and** Remote Streamable HTTP | Native OAuth 2.1 or headers in `~/.cursor/mcp.json` / `.cursor/mcp.json` | Desktop IDE (macOS/Win/Linux) |
| **Codex CLI** | Native `stdio` **and** Remote Streamable HTTP | `codex mcp add flipwise --url <url>` (`~/.codex/config.toml`), OAuth or bearer | Desktop / terminal CLI |
| **Claude Desktop (local config)** | Native `stdio` (`claude_desktop_config.json`) + synced `claude.ai` remote connectors | Local env/keychain for `stdio`; `mcp-remote` bridge if calling remote from JSON config | Desktop (macOS/Win) |

---

## 5. Phased Plan, Approvals Needed & Risks

### Approvals Required from Joseph Before Proceeding

No external service, billing change, or deploy will happen without explicit sign-off on each item:

- [ ] **Phase 0 (zero-cost local prototype):** Approve creating a local `packages/flipwise-mcp` (or `mcp/`) prototype tested only against the local Firebase emulator.
- [ ] **Cloudflare Workers deploy (Phase 1, $0 Free tier; code ready in `mcp/worker/`, steps in `mcp/worker/DEPLOY.md`):** Approve creating/using a Cloudflare account and deploying one Worker + one KV namespace (Free tier; **$0**, no credit card required).
- [ ] **Auth origin choice (Phase 1):** Approve either (a) adding a lightweight `#/mcp-auth` consent route to the live site at `https://joseph-kya.github.io/flipwise/` — first checking that `joseph-kya.github.io` is in the Firebase project's **Authorized Domains** list (note the Firebase project owner may differ from the GitHub Pages owner, so do not assume it is already authorized), or (b) adding the Worker domain to Firebase Auth → Authorized Domains.
- [ ] **Optional paid escalation (only if needed later):** Approve Cloudflare Workers Paid (**$5/mo** flat) *only* if real-world large decks hit the Free tier's 10 ms CPU cap. *(Firebase stays on **Spark**; **no Blaze plan upgrade** is needed unless you choose Option A2 instead.)*
- [ ] **User notes sync decision (Phase 3):** Coordinate with `feat/robust-sync` on whether `flipwise-sources` (`Source`) should become a synced Firestore record type.

### Phased Rollout

1. **Phase 0 — Local read-only `stdio` prototype (~2–3 days):** Extract pure `mcp-core` (tool schemas, Firestore REST client, FNV-1a hash/record decoder) + loopback Firebase sign-in. Ship 5 read tools (`list_subjects`, `search`, `get_card`, `get_note` for bundled notes, `due_stats`). Test against Firebase emulator + Cursor / Codex / Claude Desktop. **$0, zero deploys.**
2. **Phase 1 — Remote read-only Worker (~4–5 days):** Wrap `mcp-core` in Cloudflare Workers Free with `@cloudflare/workers-oauth-provider` (Streamable HTTP, OAuth 2.1, PKCE, RFC 9728/8414/8707, DCR + CIMD, `flipwise:read` only) + `#/mcp-auth` Google Sign-In consent route. Test end-to-end on **claude.ai, Claude iOS, ChatGPT (Plugins → Add custom MCP server), Cursor, and Codex**.
3. **Phase 2 — Safe write tools (✅ implemented locally in FG-22, see §6; remote exposure waits on Phase 1):** Add `flipwise:write` scope, `add_cards` (with `dryRun` + `cardText.ts` validation), `update_card` (`expectedHash`), and `delete_card` (tombstone). Verify atomic batch sync + offline conflict recovery against emulator + live PWA.
4. **Phase 3 — Synced lecture notes & polish (~3–5 days):** Wire synced `Source` records into `search`/`get_note` (and optional note saving in `add_cards`); evaluate ChatGPT Apps SDK rich preview widget or Claude Connector Directory submission.

### Key Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **Workers Free 10 ms CPU cap** on large `search` or FSRS `replay()` | Tool timeout / 500 error for heavy users (>5k cards / >30k reviews) | Keep `list_subjects`/`search` lightweight (fetch `records` only, skip `reviews`); cache compact per-user index in KV; $5/mo Workers Paid escape hatch |
| **Firestore Spark 50k reads/day quota** amplified by AI repeated searches | Temporary `resource-exhausted` errors | Short-TTL per-session read cache (KV/in-memory) keyed by `uid` + `max(srv)` incremental cursor; enforce result limits |
| **`feat/robust-sync` changes record schema** | MCP writes become incompatible or invisible | Keep Phase 0–1 read-only; lock Phase 2 behind a shared `sync-contract` module + emulator integration tests |
| **Prompt injection via untrusted note/card text** triggering destructive writes | Unintended card edits/deletes | Default consent to `flipwise:read`; `dryRun: true` default on `add_cards`; soft tombstones only on `delete_card`; `destructiveHint: true` prompts host UI confirmation |
| **Revoked / expired Firebase refresh tokens** | Sudden auth failures in Claude/ChatGPT | Map `TOKEN_EXPIRED`/`INVALID_REFRESH_TOKEN` to OAuth `invalid_grant` / `401` so the host cleanly re-prompts OAuth login |

---

## 6. Write tools (implemented)

> This section supersedes the 3-tool write sketch in §3 (`add_cards`, `update_card`, `delete_card`).

### Tools

| Tool | Notes | `ro / dest / idem` |
| --- | --- | --- |
| `create_subject`, `rename_subject` | id = `anki-${enc(label::name)}` (AI-import scheme; `anki-${enc(name)}` without a label), `dailyNew = courseCap(name)` | `false / false / true` |
| `delete_subject` | Refuses when non-empty unless `cascade: true`; cascade tombstones subject + decks + cards, exactly what the app emits when a subject leaves the blob | `false / true / true` |
| `restore_subject` | Restores the subject and every record tombstoned by the same MCP operation (`mcpOp`) at their old positions | `false / false / true` |
| `create_deck`, `rename_deck`, `delete_deck` (`cascade`), `restore_deck` | Decks are lectures; `lessonId = enc(title)` like AI import | as above |
| `add_cards` | ≤ 200 notes; `basic` or `basic_reverse` (ord 0/1 cards `anki:${enc(guid)}:${ord}`, `Card 1`/`Card 2`, reverse = front/back swapped, as the `.apkg` importer builds them); text → HTML with the app's `cardTextToHtml`; `guid = id ?? sha256([deckPath, front])[:32]` (AI-import rule); dedupe by normalized front (`deck/subject/all/none`), reports skipped; `dry_run` default **true**; `idempotency_key` | `false / false / true` |
| `update_card` | front/back/tags/source/type of the note, reverse card kept in sync; `expected_hash` optimistic check | `false / false / true` |
| `move_cards` | Between decks and subjects; card id (stableId) is kept so review history follows; `deckPath` updated | `false / false / true` |
| `delete_cards`, `restore_cards` | ≤ 500 ids; soft tombstones; restore needs a live deck | `false / true / true`, `false / false / true` |
| `import_cards` | `splitAiExport` + `parseCardText` (vendored byte-identical from the app), `apply_subject_merges`, `allow_partial` for truncated text, upsert by note id, dedupe; ≤ 500 cards; `dry_run` default **true** | `false / false / true` |
| `update_study_settings` | `global`: `retention`, `newPerDay`, `reviewsPerDay` through the settings record's per-field `f`; `subject`/`deck`: `study.newPerDay`, `study.reviewsPerDay`, `study.targetDate` with the app's `editLimits` (`preset: 'custom'`) / `resetLimits` (`null`) semantics, plus `subject`-only `requireLectureRead` | `false / false / true` |
| `set_lecture_read` | Mark a lecture deck as read or unread (`subject`, `deck`, `read`, `dry_run`, `idempotency_key`). Accepts subject id/name and deck id/lessonId/title; updates `deck~<subjectId>/<lessonId>` | `false / false / true` |

**Skipped on purpose** (the app has no field it reads): suspend/unsuspend, cloze, `reset_scheduling` (FSRS state is replayed from `reviews`; a reset would need permanent review tombstones that also erase history/insights), global `pace` (the app applies a preset by rewriting every course from unseen counts).

### Sync contract mapping

| Contract rule (`src/sync/merge.ts`) | MCP implementation (`mcp/src/core/`) |
| --- | --- |
| Records = `decompose(ImportedData)`; app reads via `materialize` | `syncContract.ts` ports both verbatim; every tool loads all records, materializes like the app, mutates that library, decomposes again |
| `stampDecks`: only records whose hash changed get a version; removed records get tombstones (including `pos` renumbering of siblings) | `diffWrites` diffs `decompose(before)` vs `decompose(after)` by `hashValue`; a unit test asserts the written keys equal what the app's `stampDecks` dirties for the same change |
| Hybrid clock `u = max(now, prev.u + 1)`, total order `(u, dev, h)` | `nextU(now, cloud.u)` per record; `dev = mcp:local` |
| `h = hashValue(d)`; tombstone `{ del: true, d: null, h: '' }` | Same; MCP tombstones add `mcpPrev` (deleted payload) and `mcpOp` (operation id) for `restore_*` — ignored by the app's `readRecordDoc` |
| `srv = serverTimestamp()`; pulls use `srv > cursor - 2 min` | REST `updateTransforms: [{ fieldPath: 'srv', setToServerValue: 'REQUEST_TIME' }]` on every write |
| Atomic batches ≤ 500 writes / ~8 MB | `chunkWrites` (same limits), ordered settings → subjects → decks → cards; each commit carries `currentDocument` preconditions (`updateTime` or `exists: false`); on conflict re-read + re-plan (≤ 5 attempts). A multi-commit call is atomic per commit; a retry re-plans and skips what landed |
| Settings: per-field LWW (`mergeSettings`), only fields present in the doc compete | MCP stamps only changed fields `{u, dev}`; untouched fields without their own stamp get their implicit record stamp written explicitly, so old values never look new; with no settings doc, only the changed fields are written |
| Idempotency | Deterministic ids + dedupe, plus optional `idempotency_key` → `users/{uid}/mcp_idempotency/idem-<sha>` `{ tool, argsHash, result }` written in the operation's last commit (`exists: false`) |

### Verification

- **Unit** (`mcp/test/*.unit.ts`): per-tool validation, dry-run, dedupe, idempotency, envelope/hash, `u` monotonicity, settings `f` merge checked through the app's `mergeSettings`, chunking, precondition retry, scope gate; parity tests run the app's own `merge.ts`, `settings.ts`, `cardText.ts`, `aiExport.ts` on the same inputs and diff the vendored sources byte-for-byte.
- **Emulator** (`mcp/test/writes.emulator.ts`): MCP writes via REST; a fresh device running the app's `SyncEngine` + `mergePulled` materializes exactly the expected subjects/decks/cards/settings with nothing left to push; incremental pulls see deletes/restores; concurrent device + MCP edits converge in both orders (MCP-first while the device is offline, device-first) with no lost per-field settings, and a second device, the cloud, and MCP's read view agree.
- **Smoke** (`npm run smoke`): real stdio client against `--write`: 20 tools listed, `add_cards` dry-run then real, `search` finds the new card.

### Known limits / open items

- Each write call lists all `records` (reads ∝ library size). The Worker caches per request and per isolate (20 s, per uid, tagged with the newest `updateTime`, dropped on every commit), so a batch of calls reads once; across isolates each call still reads the library.
- A device that pushes a stale settings doc before it pulls can overwrite fields MCP changed in that window — the same device↔device race the contract already has; the next device merge republishes the newest per-field values it holds.
- `restore_*` only works for MCP tombstones (device tombstones carry no payload).
- Lecture notes are still not synced, so `import_cards` imports only the card block of an AI export.
- `import_cards` appends new subjects after existing ones; the app's in-UI import (`mergeImport`) puts incoming subjects first, which would re-stamp every subject's `pos`.

---

## References

- MCP Authorization Specification (`2025-11-25` / `2025-06-18` — OAuth 2.1, PKCE, RFC 9728, RFC 8414, RFC 8707, CIMD, DCR): https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
- MCP Transports (Streamable HTTP & `stdio`): https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
- MCP Tool Annotations (`readOnlyHint`, `destructiveHint`): https://modelcontextprotocol.io/specification/2025-11-25/server/tools
- Claude Custom Connectors / Remote MCP Support & Docs: https://support.claude.com and https://docs.claude.com
- OpenAI Apps SDK & ChatGPT Custom MCP Servers: https://developers.openai.com/apps-sdk
- OpenAI Codex CLI MCP Documentation: https://developers.openai.com/codex/mcp
- Cursor MCP Documentation: https://docs.cursor.com/context/model-context-protocol
- Cloudflare Remote MCP Server & `@cloudflare/workers-oauth-provider`: https://developers.cloudflare.com/agents/guides/remote-mcp-server/
- Cloudflare Workers Platform Limits (Free vs Paid): https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Workers KV Limits (Free vs Paid): https://developers.cloudflare.com/kv/platform/limits/
- Firebase Pricing (Spark vs Blaze & Cloud Functions free tier): https://firebase.google.com/pricing
- Firebase Auth — Verify ID Tokens with Third-Party JWT Library: https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
- Firebase Auth REST API (`securetoken.googleapis.com` Refresh Token Exchange): https://firebase.google.com/docs/reference/rest/auth#section-refresh-token
- Firestore REST API Authentication (Firebase Auth ID Token & Security Rules): https://firebase.google.com/docs/firestore/use-rest-api#authentication_and_authorization

`suspend_cards`, `unsuspend_cards` and `flag_cards` operate on the supplied `cardIds`. `flag_cards` takes an integer `flag` from 0 to 7, with 0 clearing the flag. All three require `flipwise:write` and support `dry_run` and `idempotency_key`.

### Shared card query syntax

MCP `search` uses the same parser and predicate as the app. For example, use `deck:"Semester 1::Analysis 1" tag:coverage is:new -is:suspended` or `tag:superseded-26W`. The app imports the pure module from `mcp/src/core/vendor/cardSearch.ts`, so both the standalone MCP build and the app use one implementation. The tool fetches reviews only for queries using `is:new`, `is:due`, or `is:review`. In the query, `tag:x` matches the full tag and its `::` descendants, `-tag:x` excludes that branch, and `tag:x*` matches any tag starting with `x`. Tag queries ignore case. Existing subject, deck and exact tag arguments still apply alongside the query.
