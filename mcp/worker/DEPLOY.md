# Flipwise remote MCP Worker — deploy guide (for Joseph)

Nothing here has been deployed. No Cloudflare account, KV namespace, secret, Firebase setting or
site page has been created or changed. Every step below is yours to do, in this order.

**Cost:** $0. Cloudflare Workers Free + Workers KV Free; Firebase stays on Spark. No credit card.

## What gets deployed

| Piece | Where | What it does |
| --- | --- | --- |
| Worker `flipwise-mcp` | `https://flipwise-mcp.<your-subdomain>.workers.dev` | `/mcp` (Streamable HTTP, stateless), OAuth 2.1 (`/authorize`, `/token`, `/register`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`), consent screen, sign-in callback |
| KV namespace `OAUTH_KV` | Cloudflare | OAuth clients, grants and tokens (props encrypted by the library) + Firebase refresh tokens, sealed again with `TOKEN_ENC_KEY` (AES-GCM). No plaintext token is ever stored |
| `mcp-auth.html` | the Flipwise site (`https://joseph-kya.github.io/flipwise/mcp-auth.html`) | Signs you in with Google via Firebase Auth and posts the tokens to the Worker's `/auth/callback` (only to the origin in `VITE_MCP_WORKER_ORIGIN`) |

Flow: Claude/ChatGPT → `/authorize` (PKCE S256) → consent (read always, write optional) →
`mcp-auth.html` (Google sign-in) → Worker verifies the ID token (Google JWKS, RS256, `aud`/`iss`/`exp`),
checks the refresh token belongs to the same user, seals it → client gets an OAuth code → tokens.

## Steps

Run commands from `mcp/worker/` after `npm ci` in `mcp/` and in `mcp/worker/`.

1. **Create a Cloudflare account (Free plan)** at <https://dash.cloudflare.com/sign-up>. Pick a
   `workers.dev` subdomain when asked (Workers & Pages → Overview).
2. **Log in wrangler:** `npx wrangler login` (opens the browser once).
3. **Create the KV namespace:**
   ```sh
   npx wrangler kv namespace create OAUTH_KV
   ```
   Put the printed `id` into `wrangler.jsonc` → top-level `kv_namespaces[0].id`
   (replace `REPLACE_WITH_OAUTH_KV_NAMESPACE_ID`).
4. **Set the public URL:** in `wrangler.jsonc` → `vars.PUBLIC_URL`, replace
   `REPLACE_WITH_SUBDOMAIN` with your workers.dev subdomain (no trailing slash).
   `FIREBASE_PROJECT_ID` is already `flipwise-51efa`; `SIGNIN_URL` already points at the site.
5. **Secrets** (each command prompts for the value; nothing goes into the repo):
   ```sh
   openssl rand -base64 32 | npx wrangler secret put TOKEN_ENC_KEY   # 32 random bytes, base64
   npx wrangler secret put FIREBASE_API_KEY                         # the web API key (same as VITE_FIREBASE_API_KEY)
   ```
   Keep `TOKEN_ENC_KEY` only in Cloudflare. Changing it later disconnects every connector (by design).
6. **Deploy:** `npx wrangler deploy`. Check it:
   `curl https://flipwise-mcp.<subdomain>.workers.dev/.well-known/oauth-authorization-server`
   (should list `"code_challenge_methods_supported":["S256"]` and `"client_id_metadata_document_supported":true`).
7. **Firebase Auth → Settings → Authorized domains:** make sure `joseph-kya.github.io` is listed (the
   sign-in runs there; it already is if signing in on the site works). The Worker domain does **not**
   need to be added, because the Worker never runs Firebase sign-in itself; add it only if you later
   move the sign-in page onto the Worker.
8. **Ship the sign-in page:**
   - GitHub repo → Settings → Secrets and variables → Actions → Variables → add
     `VITE_MCP_WORKER_ORIGIN` = `https://flipwise-mcp.<subdomain>.workers.dev`.
     Without it the page refuses to send a sign-in anywhere.
   - Merge the branch (`feat/mcp-worker`: `mcp-auth.html`, `src/mcpAuth/`, the `vite.config.ts`
     input and the one `deploy.yml` env line) and let the Pages deploy run. Check
     `https://joseph-kya.github.io/flipwise/mcp-auth.html` loads ("This sign-in link is incomplete" is
     the expected message when opened directly).
9. **Add the connector:**
   - **Claude** (claude.ai → Settings → Connectors → Add custom connector): URL
     `https://flipwise-mcp.<subdomain>.workers.dev/mcp`. Connect → consent → Google sign-in. It then
     syncs to Claude on iPhone/iPad and Desktop. (Claude Free allows one custom connector.)
   - **ChatGPT** (Plugins → Add custom MCP server): same URL, OAuth.
   - Tick **Change your flashcards** on the consent screen only if you want write tools.
10. Optional for CLIs (Claude Code, Codex, Cursor loopback redirects): set
    `ALLOW_LOOPBACK_REDIRECTS` to `"1"` (and any exact extra URIs in `EXTRA_REDIRECT_URIS`), redeploy.

## Revoking access

- **One connector:** remove it in Claude / ChatGPT. Server side, its grant can also be deleted:
  ```sh
  npx wrangler kv key list --binding OAUTH_KV --remote --prefix "grant:<firebase-uid>:"
  npx wrangler kv key delete --binding OAUTH_KV --remote "grant:<firebase-uid>:<grant-id>"
  ```
  (Clients may also call the RFC 7009 revocation endpoint, `/token`, which deletes the grant.)
- **Everything at once:** rotate the key (`openssl rand -base64 32 | npx wrangler secret put TOKEN_ENC_KEY`).
  Every stored sign-in becomes unreadable; access tokens fail immediately and refreshes answer
  `invalid_grant`, which revokes each grant.
- **Through Firebase:** disabling the user or revoking their refresh tokens makes the next refresh
  answer `invalid_grant`, and the Worker deletes that grant.
- **Remove the service:** `npx wrangler delete`, then delete the `OAUTH_KV` namespace in the dashboard.

## Free-tier limits to keep in mind

| Limit (Free) | Effect here |
| --- | --- |
| Workers: 100k requests/day, **10 ms CPU** per request, **50 subrequests** per request, 128 MB | Each tool call lists the user's `records` (300 docs per Firestore page = 1 subrequest). `due_stats` also lists `reviews`. Very large libraries (≈ 10k+ records, or tens of thousands of reviews for `due_stats`) can hit 50 subrequests or the 10 ms CPU cap; the fix is Workers Paid ($5/mo, 30 s CPU, 1000 subrequests), no code change |
| KV: 100k reads/day, **1k writes/day** | One connect ≈ 6–8 writes; each token refresh (about every 50 min while a connector is in use) ≈ 2–3 writes. Fine for personal use |
| Firestore Spark: 50k document reads/day | Every uncached tool call reads every record. A per-request cache and a 20 s per-isolate cache (per uid, tagged with the newest `updateTime`, dropped on any write) keep a batch of calls to one read pass |

## Local development (no account needed)

```sh
cd mcp && npm run e2e:worker   # emulators + wrangler dev --env local + scripted OAuth/MCP client
cd mcp/worker && npm test       # unit tests
```

To click through by hand: start the emulators (`npx firebase-tools emulators:start --only auth,firestore --project demo-flipwise`
from the repo root), copy `.dev.vars.example` to `.dev.vars` with a generated `TOKEN_ENC_KEY`, run
`npx wrangler dev --env local`, and serve the site with `VITE_FIREBASE_EMULATOR=1 npx vite` (port 5173),
then point an MCP client (e.g. MCP Inspector) at `http://127.0.0.1:8787/mcp`.
