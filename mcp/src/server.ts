/**
 * Local stdio MCP server for Flipwise (Phase 0 read-only prototype).
 * Connects the transport-agnostic `core/` read tools to @modelcontextprotocol/sdk StdioServerTransport.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRuntimeFromEnv } from './auth/session.js';
import { FirestoreRestClient } from './core/firestoreClient.js';
import { executeReadTool, READ_TOOLS, type ToolRuntimeContext } from './core/tools.js';
import type { FlipwiseDataSource } from './core/types.js';

export const SERVER_NAME = 'flipwise-mcp';
export const SERVER_VERSION = '0.1.0';

export function createFlipwiseMcpServer(
  dataSource: FlipwiseDataSource,
  options: { now?: () => Date } = {},
): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  const ctx: ToolRuntimeContext = {
    dataSource,
    now: options.now,
  };

  for (const spec of READ_TOOLS) {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.inputSchema,
        annotations: spec.annotations,
      },
      async (args) => executeReadTool(spec.name, args, ctx),
    );
  }

  return server;
}

export async function startStdioServer(): Promise<void> {
  const { config, getToken } = createRuntimeFromEnv();
  const dataSource = new FirestoreRestClient({
    projectId: config.projectId,
    getToken,
    baseUrl: config.firestoreBaseUrl,
  });

  const server = createFlipwiseMcpServer(dataSource);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
