/**
 * Local credential storage (~/.flipwise-mcp/credentials.json, mode 0600).
 * Stores only the user's Firebase refresh token & account metadata (never Admin SDK keys).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface StoredCredentials {
  version: 1;
  projectId: string;
  uid: string;
  email?: string;
  refreshToken: string;
  emulator?: boolean;
  updatedAt: string;
}

export function defaultCredentialsPath(env: Record<string, string | undefined> = process.env): string {
  const custom = env.FLIPWISE_MCP_CREDENTIALS_PATH?.trim();
  if (custom) return custom;
  return join(homedir(), '.flipwise-mcp', 'credentials.json');
}

export function saveCredentials(
  creds: Omit<StoredCredentials, 'version' | 'updatedAt'> & { updatedAt?: string },
  filePath = defaultCredentialsPath(),
): string {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod.
  }

  const payload: StoredCredentials = {
    version: 1,
    projectId: creds.projectId,
    uid: creds.uid,
    ...(creds.email ? { email: creds.email } : {}),
    refreshToken: creds.refreshToken,
    ...(creds.emulator ? { emulator: true } : {}),
    updatedAt: creds.updatedAt ?? new Date().toISOString(),
  };

  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod.
  }
  return filePath;
}

export function loadCredentials(filePath = defaultCredentialsPath()): StoredCredentials | null {
  if (!existsSync(filePath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(
      `Could not parse credentials file at ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid credentials file at ${filePath}. Run \`flipwise-mcp login\`.`);
  }
  const c = parsed as Record<string, unknown>;
  if (
    typeof c.projectId !== 'string' ||
    !c.projectId ||
    typeof c.uid !== 'string' ||
    !c.uid ||
    typeof c.refreshToken !== 'string' ||
    !c.refreshToken
  ) {
    throw new Error(
      `Incomplete credentials file at ${filePath}. Run \`flipwise-mcp login\` to sign in again.`,
    );
  }
  return {
    version: 1,
    projectId: c.projectId,
    uid: c.uid,
    ...(typeof c.email === 'string' && c.email ? { email: c.email } : {}),
    refreshToken: c.refreshToken,
    ...(c.emulator === true ? { emulator: true } : {}),
    updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : '',
  };
}

export function clearCredentials(filePath = defaultCredentialsPath()): boolean {
  if (!existsSync(filePath)) return false;
  unlinkSync(filePath);
  return true;
}
