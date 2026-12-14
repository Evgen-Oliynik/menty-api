import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authIdentities,
  users,
  userSettings,
} from '../../src/db/schema/index.js';
import type { MeResponse } from '../../src/me/me.dto.js';

describe('me', () => {
  let app: INestApplication<Server>;
  let db: Db;

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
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

  const getMe = (accessToken: string) =>
    request(app.getHttpServer())
      .get('/me')
      .auth(accessToken, { type: 'bearer' });

  const patchMe = (accessToken: string, body: object) =>
    request(app.getHttpServer())
      .patch('/me')
      .auth(accessToken, { type: 'bearer' })
      .send(body);

  const meOf = (
    { user }: AuthResponse,
    changes: Partial<MeResponse> = {},
  ): MeResponse => ({
    id: user.id,
    isAnonymous: true,
    timezone: 'Europe/Kyiv',
    locale: 'en-US',
    onboardingCompleted: false,
    displayName: null,
    email: null,
    createdAt: expect.any(String) as string,
    ...changes,
  });

  it('signing in creates the settings row with its defaults', async () => {
    const { user } = await signIn();

    const rows = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, user.id));

    expect(rows).toEqual([
      {
        userId: user.id,
        feedMaxItems: 30,
        feedDeliveryTime: '18:00:00',
        quietHoursStart: '23:00:00',
        quietHoursEnd: '08:00:00',
        readerTextScale: 1,
        preferredFormats: null,
        drainCategories: null,
        phoneTimeEstimate: null,
        wellbeingGoal: null,
        updatedAt: expect.any(Date) as Date,
      },
    ]);
  });

  it('GET returns the signed-in user', async () => {
    await signIn();
    const session = await signIn();

    const response = await getMe(session.accessToken).expect(200);

    expect(response.body).toEqual(meOf(session));
  });

  it('GET reports a completed onboarding', async () => {
    const session = await signIn();
    await db
      .update(users)
      .set({ onboardingCompletedAt: new Date() })
      .where(eq(users.id, session.user.id));

    const response = await getMe(session.accessToken).expect(200);

    expect(response.body).toEqual(meOf(session, { onboardingCompleted: true }));
  });

  it('GET and PATCH answer with the name, email and join date', async () => {
    const session = await signIn();
    const userId = session.user.id;
    await db
      .update(users)
      .set({
        isAnonymous: false,
        displayName: 'Ada Lovelace',
        createdAt: new Date('2026-03-04T05:06:07.000Z'),
      })
      .where(eq(users.id, userId));
    await db.insert(authIdentities).values({
      userId,
      provider: 'google',
      providerUserId: `google-${userId}`,
      email: 'ada@example.com',
    });
    const expected = meOf(session, {
      isAnonymous: false,
      displayName: 'Ada Lovelace',
      email: 'ada@example.com',
      createdAt: '2026-03-04T05:06:07.000Z',
    });

    expect((await getMe(session.accessToken).expect(200)).body).toEqual(
      expected,
    );
    const patched = await patchMe(session.accessToken, {
      locale: 'uk-UA',
    }).expect(200);
    expect(patched.body).toEqual({ ...expected, locale: 'uk-UA' });
  });

  it('PATCH changes only the given fields, of the caller only', async () => {
    const other = await signIn();
    const session = await signIn();

    const zoned = await patchMe(session.accessToken, {
      timezone: 'Pacific/Kiritimati',
    }).expect(200);
    expect(zoned.body).toEqual(
      meOf(session, { timezone: 'Pacific/Kiritimati' }),
    );

    const localised = await patchMe(session.accessToken, {
      locale: 'uk-UA',
    }).expect(200);
    const expected = meOf(session, {
      timezone: 'Pacific/Kiritimati',
      locale: 'uk-UA',
    });
    expect(localised.body).toEqual(expected);

    const unchanged = await patchMe(session.accessToken, {}).expect(200);
    expect(unchanged.body).toEqual(expected);
    const bodiless = await request(app.getHttpServer())
      .patch('/me')
      .auth(session.accessToken, { type: 'bearer' })
      .expect(200);
    expect(bodiless.body).toEqual(expected);
    expect((await getMe(session.accessToken).expect(200)).body).toEqual(
      expected,
    );
    expect((await getMe(other.accessToken).expect(200)).body).toEqual(
      meOf(other),
    );
  });

  it.each([
    [{ timezone: 'Mars/Olympus' }],
    [{ timezone: '+02:00' }],
    [{ timezone: null }],
    [{ locale: '' }],
    [{ locale: null }],
    [{ locale: 'x'.repeat(17) }],
    [{ isAnonymous: false }],
  ])('PATCH rejects %o and changes nothing', async (body) => {
    const session = await signIn();

    const response = await patchMe(session.accessToken, body).expect(400);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
    expect((await getMe(session.accessToken).expect(200)).body).toEqual(
      meOf(session),
    );
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer()).get('/me').expect(401);
    await request(app.getHttpServer())
      .patch('/me')
      .send({ locale: 'uk-UA' })
      .expect(401);
  });
});
