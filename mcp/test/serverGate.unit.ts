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
    expect((await toolNames()).names).toHaveLength(6); // 5 read + onboarding_guide
    expect((await toolNames([SCOPE_READ])).names).not.toContain('add_cards');
    expect((await toolNames([SCOPE_READ])).names).not.toContain('set_lecture_read');
    const w = await toolNames([SCOPE_READ, SCOPE_WRITE]);
    expect(w.names).toHaveLength(22);
    expect(w.names).toContain('set_lecture_read');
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

describe('onboarding', () => {
  async function connect(scopes?: string[]) {
    const store = new FakeStore();
    const ds = { fetchRecords: async () => (await store.listRecordsVersioned()).map((v) => v.doc), fetchReviews: async () => [] };
    const server = createFlipwiseMcpServer(ds, { scopes, writeStore: store });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }
  const text = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0].text);

  it('sends instructions that point at onboarding_guide', async () => {
    const client = await connect();
    expect(client.getInstructions()).toContain('onboarding_guide');
    await client.close();
  });

  it('onboarding_guide reports an empty library and the write grant', async () => {
    const ro = await connect([SCOPE_READ]);
    const a = text(await ro.callTool({ name: 'onboarding_guide', arguments: {} }));
    expect(a).toMatchObject({ libraryEmpty: true, canWrite: false });
    expect(a.playbook).toContain('READ-ONLY');
    await ro.close();
    const rw = await connect([SCOPE_READ, SCOPE_WRITE]);
    const b = text(await rw.callTool({ name: 'onboarding_guide', arguments: {} }));
    expect(b.canWrite).toBe(true);
    expect(b.playbook).toContain('create_subject');
    await rw.close();
  });

  it('list_subjects hints at onboarding when empty, and the onboard prompt exists', async () => {
    const client = await connect();
    expect(text(await client.callTool({ name: 'list_subjects', arguments: {} })).hint).toContain('onboarding_guide');
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    expect(prompts).toContain('onboard');
    const p = await client.getPrompt({ name: 'onboard' });
    expect(JSON.stringify(p.messages)).toContain('Onboard me');
    await client.close();
  });
});
