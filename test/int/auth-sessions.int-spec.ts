import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { AccountsService } from '../../src/auth/accounts.service.js';
import type {
  AuthResponse,
  AuthSessionResponse,
  TokenPair,
} from '../../src/auth/auth.dto.js';
import { hashRefreshToken } from '../../src/auth/tokens.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { authSessions, devices } from '../../src/db/schema/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('sign out and signed-in devices', () => {
  let app: INestApplication<Server>;
  let db: Db;
  const userIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
  });

  // The int specs share one database, so leave nothing behind.
  afterAll(async () => {
    const accounts = app.get(AccountsService, { strict: false });
    for (const id of userIds) {
      await db.transaction((tx) => accounts.deleteUser(tx, id));
    }
    await app.close();
  });

  const signIn = async (): Promise<AuthResponse> => {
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

  /** Another Android sign-in of the same user, last used `daysAgo`. */
  const addSession = async (
    userId: string,
    {
      daysAgo = 1,
      ...values
    }: Partial<typeof authSessions.$inferInsert> & { daysAgo?: number } = {},
  ): Promise<string> => {
    const [device] = await db
      .insert(devices)
      .values({
        userId,
        platform: 'android',
        osVersion: '16',
        appVersion: '0.9.0',
      })
      .returning({ id: devices.id });
    const [session] = await db
      .insert(authSessions)
      .values({
        userId,
        deviceId: device.id,
        refreshTokenHash: hashRefreshToken(`${userId}-${device.id}`),
        lastUsedAt: new Date(Date.now() - daysAgo * DAY_MS),
        expiresAt: new Date(Date.now() + DAY_MS),
        ...values,
      })
      .returning({ id: authSessions.id });
    return session.id;
  };

  const bearer = ({ accessToken }: TokenPair) => `Bearer ${accessToken}`;

  const list = async (tokens: TokenPair): Promise<AuthSessionResponse[]> =>
    (
      await request(app.getHttpServer())
        .get('/auth/sessions')
        .set('Authorization', bearer(tokens))
        .expect(200)
    ).body as AuthSessionResponse[];

  const revoke = (tokens: TokenPair, id: string) =>
    request(app.getHttpServer())
      .delete(`/auth/sessions/${id}`)
      .set('Authorization', bearer(tokens));

  const refresh = (refreshToken: string) =>
    request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });

  const revokedAt = async (id: string): Promise<Date | null> => {
    const [session] = await db
      .select({ revokedAt: authSessions.revokedAt })
      .from(authSessions)
      .where(eq(authSessions.id, id));
    return session.revokedAt;
  };

  it('signs out the current session only', async () => {
    const tokens = await signIn();
    const other = await addSession(tokens.user.id);

    await request(app.getHttpServer())
      .post('/auth/sign-out')
      .set('Authorization', bearer(tokens))
      .expect(204);

    await refresh(tokens.refreshToken).expect(401);
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set('Authorization', bearer(tokens))
      .expect(401);
    expect(await revokedAt(other)).toBeNull();
  });

  it('lists the live sessions, the last used first', async () => {
    const tokens = await signIn();
    const { id: userId } = tokens.user;
    const older = await addSession(userId, { daysAgo: 3 });
    const newer = await addSession(userId, { daysAgo: 2 });
    await addSession(userId, { revokedAt: new Date() });
    await addSession(userId, { expiresAt: new Date(Date.now() - 1000) });
    await signIn();

    const sessions = await list(tokens);

    expect(sessions).toHaveLength(3);
    const [current, ...others] = sessions;
    expect(current).toEqual({
      id: expect.any(String) as string,
      platform: 'ios',
      osVersion: '19.2',
      appVersion: '1.0.0',
      lastUsedAt: expect.any(String) as string,
      current: true,
    });
    expect(others.map((s) => s.id)).toEqual([newer, older]);
    expect(others[0]).toMatchObject({
      platform: 'android',
      osVersion: '16',
      appVersion: '0.9.0',
      current: false,
    });
  });

  it('moves last_used_at on refresh', async () => {
    const tokens = await signIn();
    const before = new Date(Date.now() - 5 * DAY_MS);
    await db
      .update(authSessions)
      .set({ lastUsedAt: before })
      .where(eq(authSessions.userId, tokens.user.id));
    expect((await list(tokens))[0].lastUsedAt).toBe(before.toISOString());

    const pair = (await refresh(tokens.refreshToken).expect(200))
      .body as TokenPair;

    const [session] = await list(pair);
    // A minute of slack for slow runs.
    expect(Date.now() - Date.parse(session.lastUsedAt)).toBeLessThan(60_000);
  });

  it('signs another device out', async () => {
    const tokens = await signIn();
    const other = await addSession(tokens.user.id);

    await revoke(tokens, other).expect(204);
    const first = await revokedAt(other);

    expect(first).toBeInstanceOf(Date);
    expect(await list(tokens)).toMatchObject([{ current: true }]);
    // Again, from a list that is out of date: still done.
    await revoke(tokens, other).expect(204);
    expect(await revokedAt(other)).toEqual(first);
  });

  it("answers 404 for another user's session and an unknown id", async () => {
    const tokens = await signIn();
    const stranger = await signIn();
    const theirs = await addSession(stranger.user.id);

    for (const id of [theirs, '00000000-0000-7000-8000-000000000000']) {
      const response = await revoke(tokens, id).expect(404);
      expect(response.body).toMatchObject({ code: 'not_found' });
    }

    expect(await revokedAt(theirs)).toBeNull();
  });

  it('refuses to revoke the current session', async () => {
    const tokens = await signIn();
    const [{ id }] = await list(tokens);

    for (const spelled of [id, id.toUpperCase()]) {
      const response = await revoke(tokens, spelled).expect(400);
      expect(response.body).toMatchObject({ code: 'use_sign_out' });
    }

    expect(await revokedAt(id)).toBeNull();
  });
});
