import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import {
  CurrentAuth,
  type AuthContext,
} from '../../src/auth/current-auth.decorator.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { authSessions, devices, users } from '../../src/db/schema/index.js';

/** A route without `@Public()`: the app has none of its own yet. */
@Controller('probe')
class ProbeController {
  @Get()
  whoami(@CurrentAuth() auth: AuthContext): AuthContext {
    return auth;
  }
}

const body = {
  platform: 'android',
  appVersion: '1.0.0',
  osVersion: '16',
  timezone: 'Europe/Kyiv',
  locale: 'uk-UA',
};
const DAY_MS = 24 * 60 * 60 * 1000;

describe('anonymous auth', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let jwt: JwtService;

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    jwt = app.get(JwtService, { strict: false });
  });

  afterEach(() => app.close());

  const post = (payload: object = body) =>
    request(app.getHttpServer()).post('/auth/anonymous').send(payload);

  const signIn = async (): Promise<AuthResponse> =>
    (await post().expect(201)).body as AuthResponse;

  const probe = (authorization?: string) => {
    const test = request(app.getHttpServer()).get('/probe');
    return authorization ? test.set('Authorization', authorization) : test;
  };

  const sessionsOf = (userId: string) =>
    db.select().from(authSessions).where(eq(authSessions.userId, userId));

  const expectUnauthorized = async (authorization?: string) => {
    const response = await probe(authorization).expect(401);
    expect(response.body).toMatchObject({ code: 'unauthorized' });
  };

  it('creates the user, the device and the session', async () => {
    const before = Date.now();
    const { accessToken, refreshToken, user } = await signIn();

    expect(user).toEqual({
      id: user.id,
      isAnonymous: true,
      onboardingCompleted: false,
      displayName: null,
      email: null,
    });
    expect(
      await db.select().from(users).where(eq(users.id, user.id)),
    ).toMatchObject([
      { isAnonymous: true, timezone: 'Europe/Kyiv', locale: 'uk-UA' },
    ]);

    const [device, ...otherDevices] = await db
      .select()
      .from(devices)
      .where(eq(devices.userId, user.id));
    expect(otherDevices).toEqual([]);
    expect(device).toMatchObject({
      platform: 'android',
      appVersion: '1.0.0',
      osVersion: '16',
    });

    const [session, ...otherSessions] = await sessionsOf(user.id);
    expect(otherSessions).toEqual([]);
    expect(session).toMatchObject({ deviceId: device.id, revokedAt: null });
    // A minute of slack for the database's and the test's clocks.
    const lifetime = session.expiresAt.getTime() - before;
    expect(Math.abs(lifetime - 90 * DAY_MS)).toBeLessThan(60_000);

    const claims = jwt.decode<{
      sub: string;
      sid: string;
      iat: number;
      exp: number;
    }>(accessToken);
    expect(claims).toMatchObject({ sub: user.id, sid: session.id });
    expect(claims.exp - claims.iat).toBe(15 * 60);
    expect(
      JSON.parse(
        Buffer.from(accessToken.split('.')[0], 'base64url').toString(),
      ),
    ).toMatchObject({ alg: 'HS256' });
    expect(Buffer.from(refreshToken, 'base64url')).toHaveLength(32);
  });

  it('stores the hash of the refresh token, never the token', async () => {
    const { refreshToken, user } = await signIn();
    const [session] = await sessionsOf(user.id);

    expect(session.refreshTokenHash).toBe(
      createHash('sha256').update(refreshToken).digest('hex'),
    );
    expect(JSON.stringify(session)).not.toContain(refreshToken);
  });

  it('writes nothing for an invalid time zone', async () => {
    // Other suites add users to the same database, so look only for
    // this request's: no other one sends this locale.
    const locale = 'is-IS';

    const response = await post({
      ...body,
      locale,
      timezone: 'Nowhere/City',
    }).expect(400);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
    expect(await db.$count(users, eq(users.locale, locale))).toBe(0);
  });

  it('lets a valid token through to a protected route', async () => {
    const { accessToken, user } = await signIn();
    const [session] = await sessionsOf(user.id);

    await probe(`Bearer ${accessToken}`).expect(200, {
      userId: user.id,
      sessionId: session.id,
    });
  });

  it('leaves /health public', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  it('rejects a missing or malformed token', async () => {
    const { accessToken, user } = await signIn();
    const [session] = await sessionsOf(user.id);
    const forged = await jwt.signAsync(
      { sub: user.id, sid: session.id },
      { secret: 'another-secret-of-at-least-32-characters' },
    );

    await expectUnauthorized();
    await expectUnauthorized(accessToken);
    await expectUnauthorized('Bearer not-a-jwt');
    await expectUnauthorized(`Bearer ${forged}`);
  });

  it('rejects an expired token', async () => {
    const { user } = await signIn();
    const [session] = await sessionsOf(user.id);
    // Signed as the app signs, but 16 minutes ago.
    const expired = await jwt.signAsync({
      sub: user.id,
      sid: session.id,
      iat: Math.floor(Date.now() / 1000) - 16 * 60,
    });

    await expectUnauthorized(`Bearer ${expired}`);
  });

  it('rejects the token of a revoked session', async () => {
    const { accessToken, user } = await signIn();
    await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(eq(authSessions.userId, user.id));

    await expectUnauthorized(`Bearer ${accessToken}`);
  });

  it('answers the 11th request within a minute with 429', async () => {
    // Rejected requests count too.
    await post({}).expect(400);
    for (let i = 0; i < 9; i++) await post().expect(201);

    const response = await post().expect(429);

    expect(response.body).toMatchObject({ code: 'too_many_requests' });
  });
});
