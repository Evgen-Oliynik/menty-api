import {
  decodeProtectedHeader,
  exportPKCS8,
  generateKeyPair,
  jwtVerify,
  type CryptoKey,
} from 'jose';
import { AppleClient, type AppleClientOptions } from './apple-client.js';

describe('AppleClient', () => {
  let publicKey: CryptoKey;
  let options: AppleClientOptions;
  const fetch = vi.fn<typeof globalThis.fetch>();

  beforeAll(async () => {
    const pair = await generateKeyPair('ES256', { extractable: true });
    publicKey = pair.publicKey;
    options = {
      bundleId: 'com.menty.app',
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      // As `.env` carries it: one line, with `\n` for line breaks.
      privateKey: (await exportPKCS8(pair.privateKey)).replaceAll('\n', '\\n'),
    };
  });

  beforeEach(() => {
    fetch.mockReset();
    vi.stubGlobal('fetch', fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const answer = (status: number, body: object) =>
    fetch.mockResolvedValue(Response.json(body, { status }));

  it('exchanges the code with a client secret signed by the key', async () => {
    answer(200, { refresh_token: 'apple-refresh' });

    await expect(
      new AppleClient(options).exchangeCode('the-code'),
    ).resolves.toBe('apple-refresh');

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://appleid.apple.com/auth/token');
    const form = Object.fromEntries(init?.body as URLSearchParams);
    expect(form).toMatchObject({
      client_id: 'com.menty.app',
      code: 'the-code',
      grant_type: 'authorization_code',
    });
    const secret = form.client_secret;
    expect(decodeProtectedHeader(secret)).toEqual({
      alg: 'ES256',
      kid: 'KEY1234567',
    });
    const { payload } = await jwtVerify(secret, publicKey);
    expect(payload).toMatchObject({
      iss: 'TEAM123456',
      sub: 'com.menty.app',
      aud: 'https://appleid.apple.com',
    });
    expect(payload.exp).toBeGreaterThan(payload.iat!);
  });

  it('revokes a refresh token as this app', async () => {
    fetch.mockResolvedValue(new Response(null, { status: 200 }));

    await new AppleClient(options).revoke('apple-refresh');

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://appleid.apple.com/auth/revoke');
    const form = Object.fromEntries(init?.body as URLSearchParams);
    expect(form).toMatchObject({
      client_id: 'com.menty.app',
      token: 'apple-refresh',
      token_type_hint: 'refresh_token',
    });
    await jwtVerify(form.client_secret, publicKey);
  });

  it('throws when Apple refuses to revoke', async () => {
    answer(400, { error: 'invalid_client' });

    await expect(
      new AppleClient(options).revoke('apple-refresh'),
    ).rejects.toThrow(/^Apple answered 400 invalid_client$/);
  });

  it.each(['teamId', 'keyId', 'privateKey'] as const)(
    'makes no request without %s',
    async (name) => {
      const client = new AppleClient({ ...options, [name]: undefined });

      await expect(client.exchangeCode('the-code')).resolves.toBeUndefined();
      await client.revoke('apple-refresh');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('throws what Apple answered, without the code', async () => {
    answer(400, { error: 'invalid_grant' });

    await expect(
      new AppleClient(options).exchangeCode('the-code'),
    ).rejects.toThrow(/^Apple answered 400 invalid_grant$/);
  });
});
