import { createRefreshToken, hashRefreshToken } from './tokens.js';

describe('refresh tokens', () => {
  it('are 32 random bytes in base64url', () => {
    const token = createRefreshToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(createRefreshToken()).not.toBe(token);
  });

  it('are stored as their SHA-256 in hex', () => {
    expect(hashRefreshToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
