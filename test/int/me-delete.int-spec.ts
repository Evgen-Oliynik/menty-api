import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { AppleClient } from '../../src/auth/providers/apple-client.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { authIdentities, users } from '../../src/db/schema/index.js';

describe('delete account', () => {
  let app: INestApplication<Server>;
  let db: Db;
  const revoke = vi.fn<AppleClient['revoke']>();

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    revoke.mockReset().mockResolvedValue();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppleClient)
      .useValue({ revoke })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
  });

  afterEach(() => app.close());

  const anonymous = async (): Promise<AuthResponse> =>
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

  // The row a sign-in with Apple leaves, without going through Apple.
  const withApple = async (): Promise<AuthResponse> => {
    const session = await anonymous();
    const userId = session.user.id;
    await db
      .update(users)
      .set({ isAnonymous: false })
      .where(eq(users.id, userId));
    await db.insert(authIdentities).values({
      userId,
      provider: 'apple',
      providerUserId: `apple-${userId}`,
      providerRefreshToken: 'apple-refresh',
    });
    return session;
  };

  const deleteMe = (accessToken: string) =>
    request(app.getHttpServer())
      .delete('/me')
      .auth(accessToken, { type: 'bearer' });

  /** The tables that still hold a row of the user. */
  const tablesWith = async (userId: string): Promise<string[]> => {
    const { rows } = await db.execute<{ name: string }>(sql`
      select table_name as name from information_schema.columns
      where table_schema = 'public' and column_name = 'user_id'`);
    const tables = [
      { name: 'users', column: 'id' },
      ...rows.map(({ name }) => ({ name, column: 'user_id' })),
    ];
    const found: string[] = [];
    for (const { name, column } of tables) {
      const result = await db.execute(
        sql`select 1 from ${sql.identifier(name)} where ${sql.identifier(column)} = ${userId}`,
      );
      if (result.rows.length > 0) found.push(name);
    }
    return found;
  };

  const expectSignedOut = async ({
    accessToken,
    refreshToken,
  }: AuthResponse) => {
    await request(app.getHttpServer())
      .get('/me')
      .auth(accessToken, { type: 'bearer' })
      .expect(401);
    await deleteMe(accessToken).expect(401);
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken })
      .expect(401);
  };

  it('revokes the Apple token and leaves no row of the user', async () => {
    const other = await withApple();
    const session = await withApple();
    expect(await tablesWith(session.user.id)).toEqual(
      expect.arrayContaining(['users', 'auth_identities', 'auth_sessions']),
    );

    await deleteMe(session.accessToken).expect(204);

    expect(revoke).toHaveBeenCalledExactlyOnceWith('apple-refresh');
    expect(await tablesWith(session.user.id)).toEqual([]);
    expect(await tablesWith(other.user.id)).toContain('users');
    await expectSignedOut(session);
  });

  it('deletes when the revoke fails', async () => {
    revoke.mockRejectedValue(new Error('Apple answered 400'));
    const session = await withApple();

    await deleteMe(session.accessToken).expect(204);

    expect(revoke).toHaveBeenCalledOnce();
    expect(await tablesWith(session.user.id)).toEqual([]);
  });

  it('deletes an anonymous user, with nothing to revoke', async () => {
    const session = await anonymous();

    await deleteMe(session.accessToken).expect(204);

    expect(revoke).not.toHaveBeenCalled();
    expect(await tablesWith(session.user.id)).toEqual([]);
    await expectSignedOut(session);
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer()).delete('/me').expect(401);
  });
});
