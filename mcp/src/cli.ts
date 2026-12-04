#!/usr/bin/env node
/**
 * flipwise-mcp CLI entrypoint:
 *   flipwise-mcp [--write]       Start stdio MCP server (read-only unless --write)
 *   flipwise-mcp login [opts]    Sign in with your Firebase account & store refresh token (0600)
 *   flipwise-mcp logout          Remove local credentials file
 *   flipwise-mcp status          Show current configuration & sign-in status
 */
import { loadFirebaseConfig } from './auth/config.js';
import { clearCredentials, defaultCredentialsPath, loadCredentials } from './auth/credentials.js';
import { runLogin, type LoginOptions } from './auth/login.js';
import { startStdioServer } from './server.js';

function printHelp(): void {
  console.error(`flipwise-mcp (local MCP server; read-only unless --write)

Usage:
  flipwise-mcp [--write]            Start stdio MCP server (for Cursor, Codex, Claude Desktop)
                                    --write registers the write tools (flipwise:write)
  flipwise-mcp login [options]      Sign in with your Firebase account (no Admin SDK)
  flipwise-mcp logout               Delete saved local credentials
  flipwise-mcp status               Show current auth/config status

Login options:
  --browser                         Google Sign-In via local loopback page (default)
  --password                        Email/password sign-in via Firebase Auth REST
  --email <email>                   Email for password sign-in
  --password-value <password>       Password for non-interactive/emulator login
  --signup                          Create account first (emulator mode only)
  --no-browser                      Print loopback URL instead of opening browser

Environment variables:
  FLIPWISE_FIREBASE_PROJECT_ID      Firebase project ID
  FLIPWISE_FIREBASE_API_KEY         Firebase Web API key (public client key)
  FLIPWISE_FIREBASE_AUTH_DOMAIN     Optional; defaults to <projectId>.firebaseapp.com
  FLIPWISE_FIREBASE_EMULATOR=1      Use local emulators (auth :9099, firestore :8080)
  FLIPWISE_MCP_CREDENTIALS_PATH     Optional override for ~/.flipwise-mcp/credentials.json
  FLIPWISE_MCP_WRITE=1              Same as --write
  FLIPWISE_MCP_DEVICE_ID            Sync device id for MCP writes (default mcp:local)
`);
}

function parseLoginArgs(args: readonly string[]): LoginOptions {
  const opts: LoginOptions = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--browser') opts.method = 'browser';
    else if (arg === '--password') opts.method = 'password';
    else if (arg === '--signup') opts.signup = true;
    else if (arg === '--no-browser') opts.noBrowser = true;
    else if (arg === '--email' && i + 1 < args.length) opts.email = args[++i];
    else if (arg === '--password-value' && i + 1 < args.length) opts.password = args[++i];
    else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown login option: ${arg}`);
    }
  }
  return opts;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);

  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    return;
  }

  if (cmd === 'login') {
    const opts = parseLoginArgs(rest);
    await runLogin(opts);
    return;
  }

  if (cmd === 'logout') {
    const path = defaultCredentialsPath();
    const removed = clearCredentials(path);
    console.error(removed ? `Removed credentials at ${path}` : `No credentials found at ${path}`);
    return;
  }

  if (cmd === 'status') {
    const path = defaultCredentialsPath();
    const creds = loadCredentials(path);
    let configSummary: string;
    try {
      const cfg = loadFirebaseConfig();
      configSummary = `project=${cfg.projectId} mode=${cfg.emulator ? 'emulator' : 'production'}`;
    } catch (err) {
      configSummary = `unconfigured (${err instanceof Error ? err.message : String(err)})`;
    }
    console.error(`Config: ${configSummary}`);
    if (creds) {
      console.error(
        `Credentials: signed in as ${creds.email ?? creds.uid} (uid=${creds.uid}, project=${creds.projectId}, file=${path})`,
      );
    } else {
      console.error(`Credentials: not signed in (${path})`);
    }
    return;
  }

  if (!cmd || cmd === 'serve' || cmd === '--write') {
    const flags = cmd === '--write' ? [cmd, ...rest] : rest;
    const unknown = flags.filter((f) => f !== '--write');
    if (unknown.length) throw new Error(`Unknown option(s): ${unknown.join(' ')}. Run \`flipwise-mcp --help\`.`);
    await startStdioServer({ write: flags.includes('--write') || undefined });
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run \`flipwise-mcp --help\` for usage.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
