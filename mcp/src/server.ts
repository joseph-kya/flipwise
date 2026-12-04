/**
 * Local stdio MCP server for Flipwise.
 * Read-only by default; write tools are registered only with the `flipwise:write` scope
 * (`--write` / FLIPWISE_MCP_WRITE=1), the same scope the future Worker maps from OAuth.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRuntimeFromEnv } from './auth/session.js';
import { FirestoreRestClient } from './core/firestoreClient.js';
import { createFlipwiseMcpServer } from './core/mcpServer.js';
import { SCOPE_READ, SCOPE_WRITE } from './core/writeTools.js';

export { createFlipwiseMcpServer, SERVER_NAME, SERVER_VERSION, type FlipwiseMcpServerOptions } from './core/mcpServer.js';

export function writesEnabled(argv: readonly string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): boolean {
  return argv.includes('--write') || /^(1|true|yes)$/i.test(env.FLIPWISE_MCP_WRITE ?? '');
}

export async function startStdioServer(opts: { write?: boolean } = {}): Promise<void> {
  const { config, getToken } = createRuntimeFromEnv();
  const dataSource = new FirestoreRestClient({
    projectId: config.projectId,
    getToken,
    baseUrl: config.firestoreBaseUrl,
  });

  const write = opts.write ?? writesEnabled();
  const server = createFlipwiseMcpServer(dataSource, {
    scopes: write ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ],
    deviceId: process.env.FLIPWISE_MCP_DEVICE_ID || undefined,
  });
  if (write) console.error('flipwise-mcp: write tools ENABLED (flipwise:write).');
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
