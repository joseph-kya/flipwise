import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadFirebaseConfig } from '../src/auth/config.js';
import { clearCredentials, loadCredentials, saveCredentials } from '../src/auth/credentials.js';
import {
  createRefreshingTokenProvider,
  FirebaseAuthError,
  refreshIdToken,
} from '../src/auth/tokenRefresh.js';

describe('auth config, credentials & token refresh', () => {
  it('requires FLIPWISE_FIREBASE_PROJECT_ID and FLIPWISE_FIREBASE_API_KEY in production mode', () => {
    expect(() => loadFirebaseConfig({})).toThrow(/FLIPWISE_FIREBASE_PROJECT_ID/);
    const prod = loadFirebaseConfig({
      FLIPWISE_FIREBASE_PROJECT_ID: 'my-proj',
      FLIPWISE_FIREBASE_API_KEY: 'my-web-key',
    });
    expect(prod.emulator).toBe(false);
    expect(prod.projectId).toBe('my-proj');
    expect(prod.apiKey).toBe('my-web-key');
    expect(prod.firestoreBaseUrl).toBe('https://firestore.googleapis.com/v1');
    expect(prod.secureTokenBaseUrl).toBe('https://securetoken.googleapis.com/v1');
  });

  it('routes to 127.0.0.1:9099 and 127.0.0.1:8080 when FLIPWISE_FIREBASE_EMULATOR=1', () => {
    const emu = loadFirebaseConfig({ FLIPWISE_FIREBASE_EMULATOR: '1' });
    expect(emu.emulator).toBe(true);
    expect(emu.projectId).toBe('demo-flipwise');
    expect(emu.firestoreBaseUrl).toBe('http://127.0.0.1:8080/v1');
    expect(emu.secureTokenBaseUrl).toBe('http://127.0.0.1:9099/securetoken.googleapis.com/v1');
  });

  it('refreshes ID tokens via securetoken, caches until near expiry, and persists rotated refresh tokens', async () => {
    let nowMs = 1_000_000;
    const rotated: string[] = [];

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id_token: 'id-token-1',
            refresh_token: 'refresh-2',
            user_id: 'uid-abc',
            expires_in: '3600',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id_token: 'id-token-2',
            refresh_token: 'refresh-2',
            user_id: 'uid-abc',
            expires_in: '3600',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const provider = createRefreshingTokenProvider({
      apiKey: 'test-api-key',
      refreshToken: 'refresh-1',
      fetchImpl: mockFetch,
      now: () => nowMs,
      onRefreshTokenRotated: (next) => {
        rotated.push(next);
      },
    });

    // First call fetches token
    const s1 = await provider();
    expect(s1).toEqual({ idToken: 'id-token-1', uid: 'uid-abc' });
    expect(rotated).toEqual(['refresh-2']);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toBe(
      'https://securetoken.googleapis.com/v1/token?key=test-api-key',
    );
    expect(String(mockFetch.mock.calls[0][1]?.body)).toContain('grant_type=refresh_token');
    expect(String(mockFetch.mock.calls[0][1]?.body)).toContain('refresh_token=refresh-1');

    // Second call 10 minutes later reuses cached token
    nowMs += 10 * 60_000;
    const s2 = await provider();
    expect(s2.idToken).toBe('id-token-1');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Call 59.5 minutes after first fetch triggers refresh using rotated token
    nowMs += 49.5 * 60_000;
    const s3 = await provider();
    expect(s3.idToken).toBe('id-token-2');
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[1][1]?.body)).toContain('refresh_token=refresh-2');
  });

  it('surfaces actionable FirebaseAuthError on revoked/expired refresh tokens', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 400, message: 'INVALID_REFRESH_TOKEN' } }), {
        status: 400,
      }),
    );

    await expect(
      refreshIdToken({
        apiKey: 'k',
        refreshToken: 'bad',
        fetchImpl: mockFetch,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof FirebaseAuthError &&
        err.code === 'INVALID_REFRESH_TOKEN' &&
        err.message.includes('flipwise-mcp login')
      );
    });
  });

  it('stores and loads credentials with 0600 permissions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flipwise-mcp-test-'));
    const file = join(dir, 'nested', 'credentials.json');
    try {
      saveCredentials(
        {
          projectId: 'demo-flipwise',
          uid: 'u1',
          email: 'u1@example.test',
          refreshToken: 'rt-secret',
          emulator: true,
        },
        file,
      );

      const mode = statSync(file).mode & 0o777;
      expect(mode).toBe(0o600);

      const loaded = loadCredentials(file);
      expect(loaded).not.toBeNull();
      expect(loaded?.uid).toBe('u1');
      expect(loaded?.refreshToken).toBe('rt-secret');
      expect(loaded?.emulator).toBe(true);

      expect(clearCredentials(file)).toBe(true);
      expect(loadCredentials(file)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
