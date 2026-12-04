/**
 * Flipwise remote MCP Worker: OAuth 2.1 (workers-oauth-provider) in front of the shared core.
 * Endpoints: /mcp (Streamable HTTP), /authorize, /token, /register (DCR),
 * /.well-known/oauth-authorization-server (RFC 8414), /.well-known/oauth-protected-resource (RFC 9728).
 */
import OAuthProvider, { type ClientRegistrationCallbackOptions } from '@cloudflare/workers-oauth-provider';
import { SCOPE_READ, SCOPE_WRITE } from '../../src/core/index.js';
import { authApp } from './authFlow.js';
import { isAllowedRedirect, runtimeConfig, type Env } from './env.js';
import { ACCESS_TOKEN_TTL, tokenExchangeCallback } from './grant.js';
import { mcpApiHandler } from './mcp.js';

const DAY = 86_400;

export function buildProvider(env: Env): OAuthProvider<Env> {
  const cfg = runtimeConfig(env);
  return new OAuthProvider<Env>({
    apiRoute: '/mcp',
    apiHandler: mcpApiHandler as never,
    defaultHandler: authApp as never,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    scopesSupported: [SCOPE_READ, SCOPE_WRITE],
    requiredScopes: [SCOPE_READ],
    accessTokenTTL: ACCESS_TOKEN_TTL,
    refreshTokenTTL: 30 * DAY,
    refreshTokenIdleTTL: 30 * DAY,
    clientRegistrationTTL: 90 * DAY,
    clientIdMetadataDocumentEnabled: true,
    resourceMetadata: { resource: `${cfg.publicUrl}/mcp`, resource_name: 'Flipwise' },
    clientRegistrationCallback: ({ clientMetadata }: ClientRegistrationCallbackOptions) => {
      const uris = clientMetadata.redirect_uris;
      if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => typeof u === 'string' && isAllowedRedirect(u, cfg)))
        return { code: 'invalid_redirect_uri', description: 'Only Claude, ChatGPT (and loopback, when enabled) redirect URIs are allowed.', status: 400 };
    },
    tokenExchangeCallback,
  });
}

let cached: { key: string; provider: OAuthProvider<Env> } | null = null;

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const key = `${env.PUBLIC_URL}|${env.ALLOW_LOOPBACK_REDIRECTS}|${env.EXTRA_REDIRECT_URIS}`;
    if (!cached || cached.key !== key) cached = { key, provider: buildProvider(env) };
    return cached.provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
