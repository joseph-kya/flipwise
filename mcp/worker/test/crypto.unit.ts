import { describe, expect, it } from 'vitest';
import { open, seal } from '../src/crypto.js';

const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const other = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');

describe('token sealing (AES-GCM)', () => {
  it('round-trips and never contains the plaintext', async () => {
    const s = await seal(key, 'refresh-token-abc', 'rt:uid1');
    expect(s.startsWith('v1.')).toBe(true);
    expect(s).not.toContain('refresh-token-abc');
    expect(await open(key, s, 'rt:uid1')).toBe('refresh-token-abc');
  });
  it('uses a fresh IV each time', async () => {
    expect(await seal(key, 'x', 'a')).not.toBe(await seal(key, 'x', 'a'));
  });
  it('fails on tampering, wrong aad or wrong key', async () => {
    const s = await seal(key, 'secret', 'rt:uid1');
    const [v, iv, ct] = s.split('.');
    const flipped = ct.slice(0, -2) + (ct.at(-2) === 'A' ? 'B' : 'A') + ct.at(-1);
    await expect(open(key, `${v}.${iv}.${flipped}`, 'rt:uid1')).rejects.toThrow();
    await expect(open(key, s, 'rt:uid2')).rejects.toThrow();
    await expect(open(other, s, 'rt:uid1')).rejects.toThrow();
    await expect(open(key, 'garbage', 'rt:uid1')).rejects.toThrow('Malformed');
  });
  it('rejects a key that is not 32 bytes', async () => {
    await expect(seal(Buffer.from('short').toString('base64'), 'x', 'a')).rejects.toThrow('TOKEN_ENC_KEY');
  });
});
