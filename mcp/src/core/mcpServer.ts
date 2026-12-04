/**
 * Transport-agnostic MCP server factory shared by the stdio CLI and the Cloudflare Worker.
 * Read tools always; write tools only when the granted scopes include `flipwise:write`.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerOptions } from '@modelcontextprotocol/sdk/server/index.js';
import { executeReadTool, READ_TOOLS, type ToolRuntimeContext } from './tools.js';
import type { FlipwiseDataSource } from './types.js';
import type { FlipwiseWriteStore } from './firestoreClient.js';
import { executeWriteTool, hasWriteScope, SCOPE_READ, WRITE_TOOLS } from './writeTools.js';
import {
  handleOnboardingGuide,
  ONBOARD_PROMPT_TEXT,
  ONBOARDING_PROMPT,
  ONBOARDING_TOOL_SPEC,
  SERVER_INSTRUCTIONS,
} from './onboarding.js';

export const SERVER_NAME = 'flipwise-mcp';
export const SERVER_VERSION = '0.2.0';

export interface FlipwiseMcpServerOptions {
  now?: () => Date;
  /** Granted scopes; default read-only. Include `flipwise:write` to register write tools. */
  scopes?: readonly string[];
  writeStore?: FlipwiseWriteStore;
  deviceId?: string;
  /** Passed to the SDK server (e.g. a Workers-safe `jsonSchemaValidator`). */
  serverOptions?: ServerOptions;
}

export function createFlipwiseMcpServer(dataSource: FlipwiseDataSource, options: FlipwiseMcpServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS, ...options.serverOptions },
  );

  const ctx: ToolRuntimeContext = { dataSource, now: options.now };
  const scopes = options.scopes ?? [SCOPE_READ];
  const canWrite = hasWriteScope(scopes);

  // "Onboard me": the guided first-run setup (tool for every client, prompt for prompt-aware ones).
  server.registerTool(
    ONBOARDING_TOOL_SPEC.name,
    {
      title: ONBOARDING_TOOL_SPEC.title,
      description: ONBOARDING_TOOL_SPEC.description,
      inputSchema: ONBOARDING_TOOL_SPEC.inputSchema.shape,
      annotations: ONBOARDING_TOOL_SPEC.annotations,
    },
    async (args) => handleOnboardingGuide(args, ctx, canWrite),
  );
  server.registerPrompt(
    ONBOARDING_PROMPT,
    { title: 'Onboard me to Flipwise', description: 'Interview me about my courses and set Flipwise up for me.' },
    () => ({ messages: [{ role: 'user', content: { type: 'text', text: ONBOARD_PROMPT_TEXT } }] }),
  );

  for (const spec of READ_TOOLS) {
    server.registerTool(
      spec.name,
      { title: spec.title, description: spec.description, inputSchema: spec.inputSchema, annotations: spec.annotations },
      async (args) => executeReadTool(spec.name, args, ctx),
    );
  }

  if (canWrite) {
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
