import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse, TokenPair } from '../../src/auth/auth.dto.js';
import { hashRefreshToken } from '../../src/auth/tokens.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { authRotatedTokens, authSessions } from '../../src/db/schema/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('refresh token rotation', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let jwt: JwtService;

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    jwt = app.get(JwtService, { strict: false });
  });

  afterEach(() => app.close());

  const signIn = async (): Promise<AuthResponse> =>
    (
      await request(app.getHttpServer())
        .post('/auth/anonymous')
        .send({
          platform: 'ios',
          appVersion: '1.0.0',
          osVersion: '19.2',
          timezone: 'Europe/Kyiv',
          locale: 'en-US',
        })
        .expect(201)
    ).body as AuthResponse;

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });

  const rotate = async (refreshToken: string): Promise<TokenPair> =>
    (await refresh(refreshToken).expect(200)).body as TokenPair;

  const expectRejected = async (refreshToken: string, code: string) => {
    const response = await refresh(refreshToken).expect(401);
    expect(response.body).toMatchObject({ code });
  };

  const sessionsOf = (userId: string) =>
    db
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, userId))
      .orderBy(authSessions.id);

  /** A second sign-in of the same user, which no endpoint can make yet. */
  const addSession = async (userId: string, refreshToken: string) => {
    await db.insert(authSessions).values({
      userId,
      refreshTokenHash: hashRefreshToken(refreshToken),
      expiresAt: new Date(Date.now() + DAY_MS),
    });
  };

  const setExpiry = (userId: string, expiresAt: Date) =>
    db
      .update(authSessions)
      .set({ expiresAt })
      .where(eq(authSessions.userId, userId));

  it('returns a new pair and extends the session', async () => {
    const first = await signIn();
    await setExpiry(first.user.id, new Date(Date.now() + DAY_MS));
    const before = Date.now();

    const second = await rotate(first.refreshToken);

    expect(Object.keys(second).sort()).toEqual(['accessToken', 'refreshToken']);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    const [session, ...others] = await sessionsOf(first.user.id);
    expect(others).toEqual([]);
    expect(session.refreshTokenHash).toBe(
      hashRefreshToken(second.refreshToken),
    );
    expect(session.revokedAt).toBeNull();
    // A minute of slack for slow runs.
    const lifetime = session.expiresAt.getTime() - before;
    expect(Math.abs(lifetime - 90 * DAY_MS)).toBeLessThan(60_000);
    expect(jwt.verify(second.accessToken)).toMatchObject({
      sub: first.user.id,
      sid: session.id,
    });

    // The new token works in its turn.
    await rotate(second.refreshToken);
  });

  it('revokes every session of the user when a token is reused', async () => {
    const first = await signIn();
    const bystander = await signIn();
    await addSession(first.user.id, 'other-device-token');
    const second = await rotate(first.refreshToken);
    const third = await rotate(second.refreshToken);

    // Two rotations back, so more than the latest one is remembered.
    await expectRejected(first.refreshToken, 'refresh_token_reused');

    const sessions = await sessionsOf(first.user.id);
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      expect(session.revokedAt).toBeInstanceOf(Date);
    }
    await expectRejected(third.refreshToken, 'invalid_refresh_token');
    await expectRejected('other-device-token', 'invalid_refresh_token');
    expect(await sessionsOf(bystander.user.id)).toMatchObject([
      { revokedAt: null },
    ]);
  });

  it('rejects an unknown token', async () => {
    await expectRejected('never-issued', 'invalid_refresh_token');
  });

  it('rejects an expired token and leaves the session as it was', async () => {
    const { refreshToken, user } = await signIn();
    const expiresAt = new Date(Date.now() - 1000);
    await setExpiry(user.id, expiresAt);

    await expectRejected(refreshToken, 'invalid_refresh_token');

    expect(await sessionsOf(user.id)).toMatchObject([
      {
        refreshTokenHash: hashRefreshToken(refreshToken),
        expiresAt,
        revokedAt: null,
      },
    ]);
  });

  /** Makes a token's rotation look `seconds` old, instead of waiting. */
  const ageRotation = (refreshToken: string, seconds: number) =>
    db
      .update(authRotatedTokens)
      .set({ rotatedAt: new Date(Date.now() - seconds * 1000) })
      .where(eq(authRotatedTokens.tokenHash, hashRefreshToken(refreshToken)));

  const expectAllRevoked = async (userId: string) => {
    const sessions = await sessionsOf(userId);
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      expect(session.revokedAt).toBeInstanceOf(Date);
    }
  };

  /** A user with two sessions, the first of them rotated once. */
  const rotatedOnce = async () => {
    const first = await signIn();
    // Its own token per test: the tests share one database.
    await addSession(first.user.id, `other-device-${first.user.id}`);
    const second = await rotate(first.refreshToken);
    return { first, second, userId: first.user.id };
  };

  it('rotates again when the last token is retried in the window', async () => {
    const { first, second, userId } = await rotatedOnce();
    await ageRotation(first.refreshToken, 50);

    const retried = await rotate(first.refreshToken);

    expect(retried.refreshToken).not.toBe(second.refreshToken);
    const sessions = await sessionsOf(userId);
    expect(sessions.map((s) => s.revokedAt)).toEqual([null, null]);
    expect(sessions.map((s) => s.refreshTokenHash)).toContain(
      hashRefreshToken(retried.refreshToken),
    );
    expect(jwt.verify(retried.accessToken)).toMatchObject({ sub: userId });
    await rotate(retried.refreshToken);
  });

  it('treats a retry after the window as reuse', async () => {
    const { first, userId } = await rotatedOnce();
    await ageRotation(first.refreshToken, 61);

    await expectRejected(first.refreshToken, 'refresh_token_reused');

    await expectAllRevoked(userId);
  });

  it('treats an older token as reuse, even in the window', async () => {
    const { first, second, userId } = await rotatedOnce();
    await rotate(second.refreshToken);

    await expectRejected(first.refreshToken, 'refresh_token_reused');

    await expectAllRevoked(userId);
  });

  it('treats a second retry of the same token as reuse', async () => {
    const { first, userId } = await rotatedOnce();
    await rotate(first.refreshToken);

    await expectRejected(first.refreshToken, 'refresh_token_reused');

    await expectAllRevoked(userId);
  });

  it('records the token a retry replaced as rotated', async () => {
    const { first, second, userId } = await rotatedOnce();
    const retried = await rotate(first.refreshToken);

    // `second` is now the last replaced token, so it gets the one retry; after
    // that `retried` is the last one, and `second` is just a used token.
    await rotate(second.refreshToken);
    expect(retried.refreshToken).not.toBe(second.refreshToken);
    await expectRejected(second.refreshToken, 'refresh_token_reused');

    await expectAllRevoked(userId);
  });

  it.each([
    ['revoked', { revokedAt: new Date() }],
    ['expired', { expiresAt: new Date(Date.now() - 1000) }],
  ])('rejects a retry for a %s session', async (_, change) => {
    const { first, second, userId } = await rotatedOnce();
    await db
      .update(authSessions)
      .set(change)
      .where(
        eq(
          authSessions.refreshTokenHash,
          hashRefreshToken(second.refreshToken),
        ),
      );

    await expectRejected(first.refreshToken, 'refresh_token_reused');

    await expectAllRevoked(userId);
  });

  it('counts the second of two concurrent refreshes as a retry', async () => {
    const { refreshToken, user } = await signIn();

    const pairs = await Promise.all([
      rotate(refreshToken),
      rotate(refreshToken),
    ]);

    // Both are answered, but only one of the two pairs is the current one.
    const [session] = await sessionsOf(user.id);
    expect(session.revokedAt).toBeNull();
    expect(
      pairs.filter(
        (p) => hashRefreshToken(p.refreshToken) === session.refreshTokenHash,
      ),
    ).toHaveLength(1);
  });

  it('lets only one of two concurrent retries succeed', async () => {
    const { first, userId } = await rotatedOnce();

    const responses = await Promise.all([
      refresh(first.refreshToken),
      refresh(first.refreshToken),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(responses.find((r) => r.status === 401)?.body).toMatchObject({
      code: 'refresh_token_reused',
    });
    await expectAllRevoked(userId);
  });

  it('rejects a request without a token', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({})
      .expect(400);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
  });
});
