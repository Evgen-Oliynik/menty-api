import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { AccountsService } from '../../src/auth/accounts.service.js';
import type { AuthResponse, SignInResponse } from '../../src/auth/auth.dto.js';
import { AppleClient } from '../../src/auth/providers/apple-client.js';
import {
  APPLE_VERIFIER_OPTIONS,
  type AppleVerifierOptions,
} from '../../src/auth/providers/apple-token-verifier.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authIdentities,
  authSessions,
  users,
} from '../../src/db/schema/index.js';

const BUNDLE_ID = 'com.menty.app';

describe('sign in with Apple', () => {
  let jwks: Server;
  let jwksUrl: string;
  let key: CryptoKey;
  let otherKey: CryptoKey;
  let app: INestApplication<Server>;
  let db: Db;
  let tag: string;
  const userIds: string[] = [];
  const exchangeCode = vi.fn<AppleClient['exchangeCode']>();

  // Apple's place: the public half of a key pair made here.
  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    key = pair.privateKey;
    otherKey = (await generateKeyPair('RS256')).privateKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test' };
    jwks = createServer((_, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((done) => jwks.listen(0, '127.0.0.1', done));
    jwksUrl = `http://127.0.0.1:${(jwks.address() as AddressInfo).port}/certs`;
  });

  afterAll(() => new Promise((done) => jwks.close(done)));

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    tag = Math.random().toString(36).slice(2, 10);
    exchangeCode.mockReset().mockResolvedValue('apple-refresh');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APPLE_VERIFIER_OPTIONS)
      .useValue({ jwksUrl, bundleId: BUNDLE_ID } satisfies AppleVerifierOptions)
      .overrideProvider(AppleClient)
      .useValue({ exchangeCode })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    const accounts = app.get(AccountsService, { strict: false });
    for (const id of userIds) {
      await db.transaction((tx) => accounts.deleteUser(tx, id));
    }
    userIds.length = 0;
    await app.close();
  });

  const anonymous = async (): Promise<AuthResponse> => {
    const response = await request(app.getHttpServer())
      .post('/auth/anonymous')
      .send({
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '19.2',
        timezone: 'Europe/Kyiv',
        locale: 'en-US',
      })
      .expect(201);
    const body = response.body as AuthResponse;
    userIds.push(body.user.id);
    return body;
  };

  const identityToken = ({
    signedWith = key,
    audience = BUNDLE_ID,
    expiresIn = '5m',
    emailVerified = 'true',
  }: {
    signedWith?: CryptoKey;
    audience?: string;
    expiresIn?: string;
    emailVerified?: string | boolean;
  } = {}) =>
    new SignJWT({
      email: `${tag}@privaterelay.appleid.com`,
      email_verified: emailVerified,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setSubject(`apple-${tag}`)
      .setIssuer('https://appleid.apple.com')
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(signedWith);

  const post = (
    accessToken: string,
    token: string,
    fullName?: { givenName?: string | null; familyName?: string | null },
  ) =>
    request(app.getHttpServer())
      .post('/auth/apple')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ identityToken: token, authorizationCode: 'the-code', fullName });

  const signIn = async (
    from: AuthResponse,
    {
      token,
      fullName,
    }: { token?: string; fullName?: Parameters<typeof post>[2] } = {},
  ) =>
    (
      await post(
        from.accessToken,
        token ?? (await identityToken()),
        fullName,
      ).expect(200)
    ).body as SignInResponse;

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });

  const identitiesOf = (userId: string) =>
    db.select().from(authIdentities).where(eq(authIdentities.userId, userId));

  const ada = { givenName: ' Ada', familyName: 'Lovelace ' };

  it('links a valid token with a name to the anonymous user', async () => {
    const phone = await anonymous();

    const signedIn = await signIn(phone, { fullName: ada });

    expect(signedIn.switched).toBe(false);
    expect(signedIn.user).toEqual({
      id: phone.user.id,
      isAnonymous: false,
      onboardingCompleted: false,
      displayName: 'Ada Lovelace',
      email: `${tag}@privaterelay.appleid.com`,
    });
    expect(await identitiesOf(phone.user.id)).toMatchObject([
      {
        provider: 'apple',
        providerUserId: `apple-${tag}`,
        emailVerified: true,
        providerRefreshToken: 'apple-refresh',
      },
    ]);
    expect(exchangeCode).toHaveBeenCalledExactlyOnceWith('the-code');
    await refresh(signedIn.refreshToken).expect(200);
  });

  it('takes a name of one part', async () => {
    const signedIn = await signIn(await anonymous(), {
      fullName: { givenName: 'Ada', familyName: null },
    });

    expect(signedIn.user.displayName).toBe('Ada');
  });

  it('switches to the account, which keeps its name', async () => {
    const first = await anonymous();
    await signIn(first, { fullName: ada });
    const phone = await anonymous();

    const signedIn = await signIn(phone);

    expect(signedIn.switched).toBe(true);
    expect(signedIn.user).toMatchObject({
      id: first.user.id,
      displayName: 'Ada Lovelace',
    });
    expect(
      await db
        .select()
        .from(users)
        .where(inArray(users.id, [phone.user.id])),
    ).toEqual([]);
    await refresh(phone.refreshToken).expect(401);
    await refresh(signedIn.refreshToken).expect(200);
    expect(
      await db
        .select()
        .from(authSessions)
        .where(eq(authSessions.userId, first.user.id)),
    ).toHaveLength(2);
  });

  it('reads `email_verified` sent as a boolean', async () => {
    const phone = await anonymous();

    await signIn(phone, {
      token: await identityToken({ emailVerified: true }),
    });

    expect(await identitiesOf(phone.user.id)).toMatchObject([
      { emailVerified: true },
    ]);
  });

  it('signs in when the code exchange fails', async () => {
    exchangeCode.mockRejectedValue(new Error('Apple answered 400'));
    const phone = await anonymous();

    await signIn(phone);

    expect(await identitiesOf(phone.user.id)).toMatchObject([
      { providerRefreshToken: null },
    ]);
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer())
      .post('/auth/apple')
      .send({
        identityToken: await identityToken(),
        authorizationCode: 'the-code',
      })
      .expect(401);
  });

  it.each([
    ['a wrong audience', () => identityToken({ audience: 'com.other.app' })],
    ['an expired token', () => identityToken({ expiresIn: '-1m' })],
    ['another key', () => identityToken({ signedWith: otherKey })],
  ])('refuses %s', async (_, token) => {
    const phone = await anonymous();

    const response = await post(phone.accessToken, await token()).expect(401);

    expect(response.body).toMatchObject({ code: 'invalid_identity_token' });
    expect(exchangeCode).not.toHaveBeenCalled();
  });
});
