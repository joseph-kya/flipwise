/**
 * Local stdio MCP server for Flipwise.
 * Read-only by default; write tools are registered only with the `flipwise:write` scope
 * (`--write` / FLIPWISE_MCP_WRITE=1), the same scope the future Worker maps from OAuth.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRuntimeFromEnv } from './auth/session.js';
import { FirestoreRestClient } from './core/firestoreClient.js';
import { executeReadTool, READ_TOOLS, type ToolRuntimeContext } from './core/tools.js';
import type { FlipwiseDataSource } from './core/types.js';
import type { FlipwiseWriteStore } from './core/firestoreClient.js';
import { executeWriteTool, hasWriteScope, SCOPE_READ, SCOPE_WRITE, WRITE_TOOLS } from './core/writeTools.js';

export const SERVER_NAME = 'flipwise-mcp';
export const SERVER_VERSION = '0.1.0';

export function createFlipwiseMcpServer(
  dataSource: FlipwiseDataSource,
  options: {
    now?: () => Date;
    /** Granted scopes; default read-only. Include `flipwise:write` to register write tools. */
    scopes?: readonly string[];
    writeStore?: FlipwiseWriteStore;
    deviceId?: string;
  } = {},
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

  const scopes = options.scopes ?? [SCOPE_READ];
  if (hasWriteScope(scopes)) {
    const store = options.writeStore ?? (dataSource as unknown as FlipwiseWriteStore);
    if (typeof store?.commit !== 'function') throw new Error('Write scope granted but no write-capable data source was given');
    const wctx = { store, scopes, deviceId: options.deviceId };
    for (const spec of WRITE_TOOLS) {
      server.registerTool(
        spec.name,
        { title: spec.title, description: spec.description, inputSchema: shapeOf(spec.inputSchema), annotations: spec.annotations },
        async (args) => executeWriteTool(spec.name, args, wctx),
      );
    }
  }

  return server;
}

/** The SDK wants a raw shape; refined schemas are re-validated in executeWriteTool. */
function shapeOf(schema: unknown): Record<string, never> {
  let s = schema as { _def?: { schema?: unknown; typeName?: string }; shape?: Record<string, never> };
  while (s && !s.shape && s._def?.schema) s = s._def.schema as typeof s;
  return (s?.shape ?? {}) as Record<string, never>;
}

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
