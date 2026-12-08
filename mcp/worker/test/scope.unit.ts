import { describe, expect, it } from 'vitest';
import { callsWriteTool, scopeGate } from '../src/mcp.js';
import { HOST_REDIRECT_URIS, isAllowedRedirect } from '../src/env.js';

const auth = (scope: string[]) => ({ token: 't', audience: 'https://x/mcp', scope, userId: 'u', clientId: 'c' });
const rpc = (method: string, name?: string) => new Request('https://x/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: name ? { name, arguments: {} } : {} }) });

describe('scope gating', () => {
  it('detects write tool calls (single and batch)', () => {
    expect(callsWriteTool({ method: 'tools/call', params: { name: 'add_cards' } })).toBe(true);
    expect(callsWriteTool({ method: 'tools/call', params: { name: 'set_lecture_read' } })).toBe(true);
    expect(callsWriteTool([{ method: 'tools/list' }, { method: 'tools/call', params: { name: 'delete_cards' } }])).toBe(true);
    expect(callsWriteTool({ method: 'tools/call', params: { name: 'search' } })).toBe(false);
    expect(callsWriteTool(null)).toBe(false);
  });
  it('read grant: read calls pass, write calls get 403 insufficient_scope', async () => {
    expect(await scopeGate(rpc('tools/call', 'search'), auth(['flipwise:read']))).toBeNull();
    expect(await scopeGate(rpc('tools/list'), auth(['flipwise:read']))).toBeNull();
    const res = await scopeGate(rpc('tools/call', 'add_cards'), auth(['flipwise:read']));
    expect(res?.status).toBe(403);
    expect(res?.headers.get('WWW-Authenticate')).toMatch(/insufficient_scope/);
    expect(res?.headers.get('WWW-Authenticate')).toMatch(/flipwise:write/);
  });
  it('write grant passes write calls; no read scope is refused', async () => {
    expect(await scopeGate(rpc('tools/call', 'add_cards'), auth(['flipwise:read', 'flipwise:write']))).toBeNull();
    expect((await scopeGate(rpc('tools/list'), auth([])))?.status).toBe(403);
  });
});

describe('redirect allowlist', () => {
  const prod = { allowLoopback: false, extraRedirects: [] };
  it('allows the Claude and ChatGPT callbacks only', () => {
    for (const u of HOST_REDIRECT_URIS) expect(isAllowedRedirect(u, prod)).toBe(true);
    expect(isAllowedRedirect('https://claude.ai/api/mcp/auth_callback/evil', prod)).toBe(false);
    expect(isAllowedRedirect('https://evil.example/cb', prod)).toBe(false);
    expect(isAllowedRedirect('http://127.0.0.1:5000/cb', prod)).toBe(false);
  });
  it('loopback only when enabled; extra URIs exact', () => {
    const dev = { allowLoopback: true, extraRedirects: ['cursor://anysphere.cursor-mcp/oauth/callback'] };
    expect(isAllowedRedirect('http://127.0.0.1:5000/cb', dev)).toBe(true);
    expect(isAllowedRedirect('http://localhost:33418/callback', dev)).toBe(true);
    expect(isAllowedRedirect('http://evil.example/cb', dev)).toBe(false);
    expect(isAllowedRedirect('https://localhost.evil.example/cb', dev)).toBe(false);
    expect(isAllowedRedirect('cursor://anysphere.cursor-mcp/oauth/callback', dev)).toBe(true);
  });
});
