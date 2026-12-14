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
import {
  GOOGLE_VERIFIER_OPTIONS,
  type GoogleVerifierOptions,
} from '../../src/auth/providers/google-token-verifier.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authIdentities,
  authSessions,
  devices,
  users,
} from '../../src/db/schema/index.js';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';

describe('sign in with Google', () => {
  let jwks: Server;
  let jwksUrl: string;
  let key: CryptoKey;
  let otherKey: CryptoKey;
  let app: INestApplication<Server>;
  let db: Db;
  let tag: string;
  const userIds: string[] = [];

  // Google's place: the public half of a key pair made here.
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

  const start = async (clientId: string | undefined) => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GOOGLE_VERIFIER_OPTIONS)
      .useValue({ jwksUrl, clientId } satisfies GoogleVerifierOptions)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
  };

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    tag = Math.random().toString(36).slice(2, 10);
    await start(CLIENT_ID);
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

  const idToken = ({
    signedWith = key,
    issuer = 'https://accounts.google.com',
    audience = CLIENT_ID,
    expiresIn = '5m',
  } = {}) =>
    new SignJWT({
      email: `${tag}@example.com`,
      email_verified: true,
      name: 'Ada Lovelace',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setSubject(`google-${tag}`)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(signedWith);

  const post = (accessToken: string, token: string) =>
    request(app.getHttpServer())
      .post('/auth/google')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ idToken: token });

  const signIn = async (from: AuthResponse, token?: string) =>
    (await post(from.accessToken, token ?? (await idToken())).expect(200))
      .body as SignInResponse;

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });

  const sessionsOf = (userId: string) =>
    db.select().from(authSessions).where(eq(authSessions.userId, userId));

  it('links a valid token to the anonymous user', async () => {
    const phone = await anonymous();
    const [before] = await sessionsOf(phone.user.id);

    const signedIn = await signIn(phone);

    expect(signedIn.switched).toBe(false);
    expect(signedIn.user).toEqual({
      id: phone.user.id,
      isAnonymous: false,
      onboardingCompleted: false,
      displayName: 'Ada Lovelace',
      email: `${tag}@example.com`,
    });
    const identities = await db
      .select()
      .from(authIdentities)
      .where(eq(authIdentities.userId, phone.user.id));
    expect(identities).toMatchObject([
      {
        provider: 'google',
        providerUserId: `google-${tag}`,
        emailVerified: true,
      },
    ]);
    // The same session, with a new pair that works.
    const sessions = await sessionsOf(phone.user.id);
    expect(sessions.map((session) => session.id)).toEqual([before.id]);
    expect(sessions[0].refreshTokenHash).not.toBe(before.refreshTokenHash);
    await refresh(signedIn.refreshToken).expect(200);
  });

  it('accepts the issuer without a scheme', async () => {
    const phone = await anonymous();

    await signIn(phone, await idToken({ issuer: 'accounts.google.com' }));
  });

  it('switches to the existing account, ending the old session', async () => {
    const account = await signIn(await anonymous());
    const phone = await anonymous();

    const signedIn = await signIn(phone);

    expect(signedIn.switched).toBe(true);
    expect(signedIn.user).toEqual(account.user);
    const gone = await db
      .select()
      .from(users)
      .where(inArray(users.id, [phone.user.id]));
    expect(gone).toEqual([]);

    const response = await refresh(phone.refreshToken).expect(401);
    expect(response.body).toMatchObject({ code: 'invalid_refresh_token' });
    await refresh(signedIn.refreshToken).expect(200);
    // The first phone's session and a new one, on a copy of this phone's device.
    expect(await sessionsOf(account.user.id)).toHaveLength(2);
    const copies = await db
      .select()
      .from(devices)
      .where(eq(devices.userId, account.user.id));
    expect(copies).toHaveLength(2);
    expect(copies[1]).toMatchObject({
      platform: 'ios',
      appVersion: '1.0.0',
      osVersion: '19.2',
    });
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer())
      .post('/auth/google')
      .send({ idToken: await idToken() })
      .expect(401);
  });

  it.each([
    ['a wrong audience', () => idToken({ audience: 'another-client' })],
    ['a wrong issuer', () => idToken({ issuer: 'https://evil.example.com' })],
    ['an expired token', () => idToken({ expiresIn: '-1m' })],
    ['another key', () => idToken({ signedWith: otherKey })],
    ['no token at all', () => Promise.resolve('not-a-jwt')],
  ])('refuses %s', async (_, token) => {
    const phone = await anonymous();

    const response = await post(phone.accessToken, await token()).expect(401);

    expect(response.body).toMatchObject({ code: 'invalid_identity_token' });
  });

  it('answers 503 without a client ID', async () => {
    await app.close();
    await start(undefined);
    const phone = await anonymous();

    const response = await post(phone.accessToken, await idToken()).expect(503);

    expect(response.body).toMatchObject({ code: 'provider_not_configured' });
  });
});
