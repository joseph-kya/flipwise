# flipwise-mcp (local MCP server)

Local `stdio` Model Context Protocol (MCP) server for your synced Flipwise subjects, decks, flashcards, study settings and FSRS due statistics, from Cursor, Codex CLI, or Claude Desktop.

**Read-only by default:** without `--write` it registers only the 5 read-only tools (`list_subjects`, `search`, `get_card`, `get_note`, `due_stats`), annotated `readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false`. Write tools exist only when you enable them (see [Enabling writes](#enabling-writes)). No Firebase Admin SDK or service-account keys are used; every Firestore REST call runs with your own Firebase ID token, so `firestore.rules` (`request.auth.uid == uid`) is enforced natively.

## Requirements

- Node.js **20+**
- A Flipwise account with Firebase cloud sync enabled (or local Firebase emulators for testing)

## Build

```bash
cd mcp
npm install
npm run build
```

## Environment variables

Never hard-code keys. Set these from your Firebase Web App config (**Firebase Console → Project settings → General → Your apps → Web app**, same values as `VITE_FIREBASE_PROJECT_ID` / `VITE_FIREBASE_API_KEY` in the app's `.env.local`):

| Variable | Required | Description |
| --- | --- | --- |
| `FLIPWISE_FIREBASE_PROJECT_ID` | Production | Firebase project ID |
| `FLIPWISE_FIREBASE_API_KEY` | Production | Firebase Web API key (public client key) |
| `FLIPWISE_FIREBASE_AUTH_DOMAIN` | Optional | Defaults to `<projectId>.firebaseapp.com` (used by Google popup login) |
| `FLIPWISE_FIREBASE_EMULATOR` | Optional | Set to `1` to talk to local emulators (`127.0.0.1:9099` Auth, `127.0.0.1:8080` Firestore) |
| `FLIPWISE_MCP_CREDENTIALS_PATH` | Optional | Override default `~/.flipwise-mcp/credentials.json` |
| `FLIPWISE_MCP_WRITE` | Optional | `1` = same as `--write` (register write tools) |
| `FLIPWISE_MCP_DEVICE_ID` | Optional | Sync device id stamped on MCP writes (default `mcp:local`) |

## Sign in (`login`)

Sign in once with your Firebase account; only your refresh token is saved to `~/.flipwise-mcp/credentials.json` (mode `0600`), and short-lived ID tokens are refreshed on demand via `securetoken.googleapis.com`.

```bash
# Default: opens a local loopback page (http://127.0.0.1:<port>) for Google Sign-In
FLIPWISE_FIREBASE_PROJECT_ID=your-project \
FLIPWISE_FIREBASE_API_KEY=your-web-api-key \
node dist/cli.js login

# Or email/password via Firebase Auth REST:
FLIPWISE_FIREBASE_PROJECT_ID=your-project \
FLIPWISE_FIREBASE_API_KEY=your-web-api-key \
node dist/cli.js login --password --email you@example.com
```

Check status or remove saved credentials:

```bash
node dist/cli.js status
node dist/cli.js logout
```

## Client setup

Replace `/ABS/PATH/TO/flipwise-mcp` with the absolute path to this repo checkout.

### Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "flipwise": {
      "command": "node",
      "args": ["/ABS/PATH/TO/flipwise-mcp/mcp/dist/cli.js"],
      "env": {
        "FLIPWISE_FIREBASE_PROJECT_ID": "your-project",
        "FLIPWISE_FIREBASE_API_KEY": "your-web-api-key"
      }
    }
  }
}
```

### Codex CLI (`~/.codex/config.toml` or `codex mcp add`)

```bash
codex mcp add flipwise \
  --env FLIPWISE_FIREBASE_PROJECT_ID=your-project \
  --env FLIPWISE_FIREBASE_API_KEY=your-web-api-key \
  -- node /ABS/PATH/TO/flipwise-mcp/mcp/dist/cli.js
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.flipwise]
command = "node"
args = ["/ABS/PATH/TO/flipwise-mcp/mcp/dist/cli.js"]

[mcp_servers.flipwise.env]
FLIPWISE_FIREBASE_PROJECT_ID = "your-project"
FLIPWISE_FIREBASE_API_KEY = "your-web-api-key"
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "flipwise": {
      "command": "node",
      "args": ["/ABS/PATH/TO/flipwise-mcp/mcp/dist/cli.js"],
      "env": {
        "FLIPWISE_FIREBASE_PROJECT_ID": "your-project",
        "FLIPWISE_FIREBASE_API_KEY": "your-web-api-key"
      }
    }
  }
}
```

## Enabling writes

Writes are off unless you opt in, per client:

```json
"args": ["/ABS/PATH/TO/flipwise-mcp/mcp/dist/cli.js", "--write"]
```

(or `"env": { "FLIPWISE_MCP_WRITE": "1" }`). Internally this grants the `flipwise:write` scope; the future remote Worker maps the OAuth scope of the same name onto it. Without it, write tools are neither listed nor callable.

| Tool | What it does | Annotations |
| --- | --- | --- |
| `create_subject` / `rename_subject` | Create (idempotent) / rename a subject (course) | write, idempotent |
| `delete_subject` | Soft-delete; refuses if it has decks/cards unless `cascade: true` (then soft-deletes them, as the app does) | **destructive** |
| `restore_subject` | Bring back a subject deleted through MCP, with the decks/cards that delete removed | write |
| `create_deck` / `rename_deck` | Create (idempotent) / rename a deck (lecture) | write, idempotent |
| `delete_deck` | Soft-delete; refuses if it has cards unless `cascade: true` | **destructive** |
| `restore_deck` | Restore a deck deleted through MCP, with its cards | write |
| `add_cards` | Up to 200 cards (`basic`, `basic_reverse`), tags, source, optional note `id`; creates subject/deck by name if needed; dedupes by normalized front (`dedupe: deck\|subject\|all\|none`); **`dry_run` defaults to true**; `idempotency_key` | write, idempotent |
| `update_card` | Front/back/tags/source/type of a note (reverse card kept in sync); optional `expected_hash` from `get_card` | write, idempotent |
| `move_cards` | Move cards (and their reverse card) to any deck; ids and review history are kept | write, idempotent |
| `delete_cards` / `restore_cards` | Soft-delete (sync tombstones) / restore up to 500 cards | **destructive** / write |
| `import_cards` | Import a `FLIPWISE CARDS v1` block (or a whole AI export `.md`) with the app's own AI-import parser, up to 500 cards; upsert by note id, dedupe, `allow_partial` for cut-off text; **`dry_run` defaults to true**; `idempotency_key` | write, idempotent |
| `update_study_settings` | `scope: global` → desired retention, new/day, reviews/day (per-field settings merge); `scope: subject\|deck` → new/day, reviews/day, exam date (`null` clears); `scope: subject` → `requireLectureRead` gate | write, idempotent |
| `set_lecture_read` | Mark a lecture deck read/unread (`subject`, `deck`, `read`, `dry_run`, `idempotency_key`); matches subject id or name and deck id, lesson id, or title | write, idempotent |

Card text uses the app's card syntax (as in AI import): LaTeX `\( \)` / `\[ \]`, `**bold**`, `` `code` ``, `- ` lists.

### Safety notes

- **Same contract as a device.** MCP writes the exact record envelope the app writes (`c, id, u, dev, h, d` or `del`), `srv` = Firestore server time, `u = max(now, cloud.u + 1)`, `h` = the app's FNV-1a hash of the decomposed record. Devices pick the change up on their next sync and nothing needs repair.
- **Atomic and conflict-safe.** Each call reads the cloud, plans, and commits with `documents:commit` where every write carries an `updateTime` (or `exists: false`) precondition. If a device wrote in between, the call re-reads and re-plans (up to 5 attempts). Calls over 500 writes are split into several commits (subjects → decks → cards); a retry re-plans and skips what already landed.
- **Soft deletes only.** Nothing is hard-deleted. MCP tombstones keep the deleted payload (`mcpPrev`, ignored by the app) so `restore_*` can undo them; tombstones written by a device carry no payload and cannot be restored by MCP.
- **Retries don't duplicate.** `add_cards` ids are deterministic (same rule as AI import) and duplicates are skipped; with `idempotency_key` the first result is stored in `users/{uid}/mcp_idempotency/*` (inside your own space, allowed by `firestore.rules`, never read by the app) and returned on retry. Reusing a key with different arguments is refused.
- **Settings merge per field.** Only the changed fields get a new version; fields MCP didn't touch keep their previous version, so a device's unsynced theme/accent change is never overwritten.
- Built-in demo subjects never sync and are refused.
- **Not offered** (the app has no field it reads for them): suspend/unsuspend, cloze cards, and `reset_scheduling` (FSRS state is re-derived from the review log; the only way would be permanent review tombstones, which also erase history and stats). Global `pace` presets are not written either: in the app, picking a preset rewrites every course from its unseen-card counts.

## Emulator quick start & verification

No Firebase account or network credentials required:

```bash
cd mcp
npm run build
npm test                 # Unit tests (decoder, search, due_stats, read + write tools, parity with app code, auth)
npm run test:emulator    # Auth + Firestore emulators: read tools, MCP writes read back by the app's SyncEngine, device+MCP convergence
npm run smoke            # Real MCP stdio client: read tools, then --write add_cards dry_run + real + search
npm run test:worker      # Remote Worker unit tests (token sealing, ID token verification, scope gate, cache)
npm run e2e:worker       # Remote Worker end to end: wrangler dev (local KV) + emulators, OAuth + MCP client
```

`npm run test:worker` / `e2e:worker` need `npm ci` in both `mcp/` and `mcp/worker/` (the Worker bundles `src/core` with `mcp/node_modules`).

## Architecture note

- `src/core/` is transport-agnostic and uses only standard ES2022 + `fetch` (no Node-only APIs), ready to be reused directly by the Phase 1 Cloudflare Worker.
  - `syncContract.ts`: pure port of the app's record contract (`decompose`, `materialize`, settings sanitizer); `vendor/`: the shared card query parser plus a verbatim copy of the app's AI-import parser. `test/vendor.unit.ts` fails if either drifts from the app source.
  - `writeEngine.ts`: snapshot → mutate → diff (the app's `stampDecks` rules) → chunked precondition commits; `writeTools.ts`: the write tools and the `flipwise:read` / `flipwise:write` scopes.
- `src/auth/` handles local CLI login, `0600` credential storage, and ID token refresh.
- `src/core/mcpServer.ts` builds the MCP server (read tools; write tools only with `flipwise:write`); `src/server.ts` / `src/cli.ts` wrap it in `stdio`.
- [`worker/`](worker/) wraps the same core in a Cloudflare Worker: stateless Streamable HTTP at `/mcp`, OAuth 2.1 (`@cloudflare/workers-oauth-provider`), Firebase sign-in via the app's `mcp-auth.html`. Built and tested locally only; deploying needs Joseph — see [`worker/DEPLOY.md`](worker/DEPLOY.md).

## Not yet supported

- **Writes to review history** (reset scheduling, editing reviews) and suspend/cloze — see Safety notes.
- **Lecture notes** — user-imported notes (`flipwise-sources`) are not synced to Firestore yet, and bundled static notes are not served here (`get_note` returns a clear status message without failing).
- **Media blobs** (Anki images) — stored locally in IndexedDB only.
- **Remote Streamable HTTP / OAuth 2.1** (claude.ai, Claude iOS, ChatGPT) — implemented in [`worker/`](worker/) and tested locally (FG-23); not deployed yet.
