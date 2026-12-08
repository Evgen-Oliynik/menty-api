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
import { authSessions } from '../../src/db/schema/index.js';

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

  it('lets exactly one of two concurrent refreshes succeed', async () => {
    const { refreshToken, user } = await signIn();

    const responses = await Promise.all([
      refresh(refreshToken),
      refresh(refreshToken),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
    // The loser presented a rotated token, so the winner is signed out too.
    expect(responses.find((r) => r.status === 401)?.body).toMatchObject({
      code: 'refresh_token_reused',
    });
    const [session] = await sessionsOf(user.id);
    expect(session.revokedAt).toBeInstanceOf(Date);
  });

  it('rejects a request without a token', async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({})
      .expect(400);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
  });
});
