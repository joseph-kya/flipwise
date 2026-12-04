# flipwise-mcp (Phase 0 — Local Read-Only MCP Prototype)

Local `stdio` Model Context Protocol (MCP) server for reading your synced Flipwise subjects, decks, flashcards, and FSRS due statistics from Cursor, Codex CLI, or Claude Desktop.

**Read-only:** Phase 0 registers only 5 read-only tools (`list_subjects`, `search`, `get_card`, `get_note`, `due_stats`) — all annotated `readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false`. No write tools are registered, and no Firebase Admin SDK or service-account keys are used; Firestore REST calls run with your own Firebase ID token so `firestore.rules` (`request.auth.uid == uid`) is enforced natively.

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

## Emulator quick start & verification

No Firebase account or network credentials required:

```bash
cd mcp
npm run build
npm test                 # Unit tests (decoder, search, due_stats, tools, auth)
npm run test:emulator    # Integration test against Auth + Firestore emulators
npm run smoke            # Seeds emulator + runs a real MCP stdio client end-to-end
```

## Architecture note

- `src/core/` is transport-agnostic and uses only standard ES2022 + `fetch` (no Node-only APIs), ready to be reused directly by the Phase 1 Cloudflare Worker.
- `src/auth/` handles local CLI login, `0600` credential storage, and ID token refresh.
- `src/server.ts` / `src/cli.ts` wrap `core/` in a `stdio` MCP server (`@modelcontextprotocol/sdk`).

## Not yet supported (Phase 0)

- **Write tools** (`add_cards`, `update_card`, `delete_card`) — gated on `feat/robust-sync` (Phase 2).
- **Lecture notes** — user-imported notes (`flipwise-sources`) are not synced to Firestore yet, and bundled static notes are not served here (`get_note` returns a clear status message without failing).
- **Media blobs** (Anki images) — stored locally in IndexedDB only.
- **Remote Streamable HTTP / OAuth 2.1** (claude.ai, Claude iOS, ChatGPT) — planned for Phase 1 on Cloudflare Workers.
