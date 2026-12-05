/**
 * /mcp: stateless Streamable HTTP (no sessions, no Durable Objects; Free tier friendly).
 * A fresh McpServer per request, with write tools registered only for grants holding flipwise:write.
 */
import { insufficientScope, type OAuthResourceAuth } from '@cloudflare/workers-oauth-provider';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { createFlipwiseMcpServer, FirestoreRestClient, hasWriteScope, SCOPE_READ, SCOPE_WRITE, WRITE_TOOL_NAMES } from '../../src/core/index.js';
import { CachedStore } from './cache.js';
import { runtimeConfig, type Env } from './env.js';
import { idTokenFor, type AccessProps } from './grant.js';

export const WORKER_DEVICE_ID = 'mcp:worker';

/** True if a JSON-RPC body (single or batch) calls a write tool. */
export function callsWriteTool(body: unknown): boolean {
  const msgs = Array.isArray(body) ? body : [body];
  return msgs.some((m) => {
    const msg = m as { method?: unknown; params?: { name?: unknown } } | null;
    return msg?.method === 'tools/call' && (WRITE_TOOL_NAMES as readonly unknown[]).includes(msg.params?.name);
  });
}

/** Scope gate run before the MCP server sees the request. Returns a 403 response or null. */
export async function scopeGate(request: Request, auth: OAuthResourceAuth): Promise<Response | null> {
  if (!auth.scope.includes(SCOPE_READ)) return insufficientScope(auth, [SCOPE_READ]);
  if (request.method === 'POST' && !hasWriteScope(auth.scope)) {
    const body = await request.clone().json().catch(() => null);
    if (callsWriteTool(body))
      return insufficientScope(auth, [SCOPE_READ, SCOPE_WRITE], 'This Flipwise connection is read-only. Reconnect and tick "Change your flashcards" to allow writes.');
  }
  return null;
}

type ApiCtx = ExecutionContext & { props: AccessProps; auth: OAuthResourceAuth };

export const mcpApiHandler = {
  async fetch(request: Request, env: Env, ctx: ApiCtx): Promise<Response> {
    const denied = await scopeGate(request, ctx.auth);
    if (denied) return denied;
    const cfg = runtimeConfig(env);
    const props = ctx.props;
    // Lazy: initialize / tools/list need no Firebase call at all.
    let session: Promise<{ idToken: string; uid: string }> | undefined;
    const getToken = () => (session ??= idTokenFor(props, cfg, env).catch((e) => {
      session = undefined;
      throw e;
    }));
    const rest = new FirestoreRestClient({ projectId: cfg.projectId, getToken, baseUrl: cfg.firestoreBaseUrl });
    const store = new CachedStore(rest, props.uid, undefined, env.LIBRARY_CACHE);
    const server = createFlipwiseMcpServer(store, {
      scopes: ctx.auth.scope,
      writeStore: store,
      deviceId: WORKER_DEVICE_ID,
      serverOptions: { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() },
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  },
};
