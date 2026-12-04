import { describe, expect, it } from 'vitest';
import { allowedWorkerOrigins, parseHandoff } from './handoff';

const prod = allowedWorkerOrigins('https://flipwise-mcp.joe.workers.dev', 'joseph-kya.github.io', false);

describe('MCP sign-in hand-off', () => {
  it('accepts the configured Worker callback', () => {
    expect(parseHandoff('?state=abc_DEF-1&callback=https%3A%2F%2Fflipwise-mcp.joe.workers.dev%2Fauth%2Fcallback', prod)).toEqual({
      state: 'abc_DEF-1',
      callback: 'https://flipwise-mcp.joe.workers.dev/auth/callback',
    });
  });
  it('refuses other origins, paths and loopback in production', () => {
    const bad = ['https://flipwise-mcp.attacker.workers.dev/auth/callback', 'https://flipwise-mcp.joe.workers.dev/other', 'http://127.0.0.1:8787/auth/callback', 'https://flipwise-mcp.joe.workers.dev/auth/callback?x=1'];
    for (const cb of bad) expect(parseHandoff(`?state=s&callback=${encodeURIComponent(cb)}`, prod)).toHaveProperty('error');
  });
  it('requires a sane state', () => {
    expect(parseHandoff('?callback=https%3A%2F%2Fflipwise-mcp.joe.workers.dev%2Fauth%2Fcallback', prod)).toHaveProperty('error');
    expect(parseHandoff('?state=a%22b&callback=https%3A%2F%2Fflipwise-mcp.joe.workers.dev%2Fauth%2Fcallback', prod)).toHaveProperty('error');
  });
  it('allows the local Worker only on loopback / emulator', () => {
    expect(allowedWorkerOrigins(undefined, '127.0.0.1', false)).toContain('http://127.0.0.1:8787');
    expect(allowedWorkerOrigins(undefined, 'joseph-kya.github.io', true)).toContain('http://127.0.0.1:8787');
    expect(allowedWorkerOrigins('http://insecure.example, https://ok.example/', 'x', false)).toEqual(['https://ok.example']);
  });
});
