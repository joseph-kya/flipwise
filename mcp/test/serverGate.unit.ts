import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createFlipwiseMcpServer, writesEnabled } from '../src/server.js';
import { SCOPE_READ, SCOPE_WRITE } from '../src/core/writeTools.js';
import { FakeStore } from './helpers/fakeStore.js';

async function toolNames(scopes?: string[]) {
  const store = new FakeStore();
  const ds = { fetchRecords: async () => (await store.listRecordsVersioned()).map((v) => v.doc), fetchReviews: async () => [] };
  const server = createFlipwiseMcpServer(ds, { scopes, writeStore: store });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const names = (await client.listTools()).tools.map((t) => t.name);
  const res = scopes?.includes(SCOPE_WRITE) ? await client.callTool({ name: 'create_subject', arguments: { name: 'Gate' } }) : null;
  await client.close();
  return { names, res, store };
}

describe('write gate', () => {
  it('read-only by default; write tools only with flipwise:write', async () => {
    expect((await toolNames()).names).toHaveLength(5);
    expect((await toolNames([SCOPE_READ])).names).not.toContain('add_cards');
    const w = await toolNames([SCOPE_READ, SCOPE_WRITE]);
    expect(w.names).toHaveLength(20);
    expect(w.res?.isError).toBeFalsy();
    expect(w.store.commits).toHaveLength(1);
  });
  it('--write flag or FLIPWISE_MCP_WRITE enables writes', () => {
    expect(writesEnabled([], {})).toBe(false);
    expect(writesEnabled(['--write'], {})).toBe(true);
    expect(writesEnabled([], { FLIPWISE_MCP_WRITE: '1' })).toBe(true);
    expect(writesEnabled([], { FLIPWISE_MCP_WRITE: '0' })).toBe(false);
  });
});
