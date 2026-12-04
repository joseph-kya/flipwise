import { beforeEach, describe, expect, it } from 'vitest';
import { b64url } from '../src/crypto.js';
import { resetJwksCache, verifyFirebaseIdToken, type Jwk, type JwksFetcher } from '../src/idToken.js';

const PROJECT = 'flipwise-test';
const NOW = 1_800_000_000_000;
const now = Math.floor(NOW / 1000);
const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

async function keypair(kid: string) {
  const kp = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', kp.publicKey)) as Jwk;
  return { kp, jwk: { ...jwk, kid } };
}

const good = (o: Record<string, unknown> = {}) => ({ sub: 'user-1', aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, iat: now - 10, exp: now + 3000, auth_time: now - 10, ...o });

async function sign(kp: CryptoKeyPair, claims: unknown, kid = 'k1') {
  const head = enc({ alg: 'RS256', kid, typ: 'JWT' });
  const body = enc(claims);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

describe('Firebase ID token verification', () => {
  let k1: Awaited<ReturnType<typeof keypair>>;
  let jwks: JwksFetcher;
  beforeEach(async () => {
    resetJwksCache();
    k1 ??= await keypair('k1');
    jwks = async () => ({ keys: [k1.jwk], maxAgeSec: 3600 });
  });
  const opts = () => ({ projectId: PROJECT, emulator: false, nowMs: NOW, jwks });

  it('accepts a good RS256 token', async () => {
    expect((await verifyFirebaseIdToken(await sign(k1.kp, good()), opts())).sub).toBe('user-1');
  });
  it('rejects wrong aud / iss / expired / future iat / missing sub', async () => {
    await expect(verifyFirebaseIdToken(await sign(k1.kp, good({ aud: 'other' })), opts())).rejects.toThrow('audience');
    await expect(verifyFirebaseIdToken(await sign(k1.kp, good({ iss: 'https://securetoken.google.com/other' })), opts())).rejects.toThrow('issuer');
    await expect(verifyFirebaseIdToken(await sign(k1.kp, good({ exp: now - 120 })), opts())).rejects.toThrow('expired');
    await expect(verifyFirebaseIdToken(await sign(k1.kp, good({ iat: now + 600 })), opts())).rejects.toThrow('future');
    await expect(verifyFirebaseIdToken(await sign(k1.kp, good({ sub: '' })), opts())).rejects.toThrow('subject');
  });
  it('rejects a bad signature, an unknown kid and a different key', async () => {
    const t = await sign(k1.kp, good());
    const [h, b] = t.split('.');
    const tampered = `${h}.${enc(good({ sub: 'attacker' }))}.${t.split('.')[2]}`;
    await expect(verifyFirebaseIdToken(tampered, opts())).rejects.toThrow('signature');
    await expect(verifyFirebaseIdToken(await sign(k1.kp, good(), 'nope'), opts())).rejects.toThrow('unknown key');
    const k2 = await keypair('k1');
    await expect(verifyFirebaseIdToken(await sign(k2.kp, good()), opts())).rejects.toThrow('signature');
    expect(b).toBeTruthy();
  });
  it('rejects unsigned tokens unless emulator mode is on', async () => {
    const unsigned = `${enc({ alg: 'none', typ: 'JWT' })}.${enc(good())}.`;
    await expect(verifyFirebaseIdToken(unsigned, opts())).rejects.toThrow('Unsigned');
    expect((await verifyFirebaseIdToken(unsigned, { ...opts(), emulator: true })).sub).toBe('user-1');
    // Emulator mode still checks claims.
    await expect(verifyFirebaseIdToken(`${enc({ alg: 'none' })}.${enc(good({ aud: 'x' }))}.`, { ...opts(), emulator: true })).rejects.toThrow('audience');
  });
  it('rejects HS256 / malformed tokens', async () => {
    await expect(verifyFirebaseIdToken(`${enc({ alg: 'HS256', kid: 'k1' })}.${enc(good())}.sig`, opts())).rejects.toThrow('RS256');
    await expect(verifyFirebaseIdToken('a.b', opts())).rejects.toThrow('Malformed');
  });
});
