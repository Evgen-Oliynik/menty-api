import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { usageLimits, userSettings } from '../../src/db/schema/index.js';

describe('feed settings', () => {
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

  afterEach(async () => {
    await app.close();
  });

  const signIn = async () =>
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

  const get = (token: string) =>
    request(app.getHttpServer())
      .get('/settings')
      .auth(token, { type: 'bearer' });

  const patch = (token: string, body?: object) =>
    request(app.getHttpServer())
      .patch('/settings')
      .auth(token, { type: 'bearer' })
      .send(body);

  /** An anonymous user who finished the quiz: 15 minutes, 18:00, listen. */
  const onboarded = async (goal = 'sleep') => {
    const session = await signIn();
    const answers = {
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q3_topics: { notSure: true },
      q4_goal: { goal },
      q5_hardest: { time: 'evening' },
      q6_minutes: { minutes: 15 },
      q6_format: { format: 'listen' },
    };
    for (const [key, answer] of Object.entries(answers)) {
      await request(app.getHttpServer())
        .put(`/onboarding/answers/${key}`)
        .auth(session.accessToken, { type: 'bearer' })
        .send({ answer })
        .expect(204);
    }
    await request(app.getHttpServer())
      .post('/onboarding/complete')
      .auth(session.accessToken, { type: 'bearer' })
      .expect(200);
    return { token: session.accessToken, userId: session.user.id };
  };

  const stored = async (userId: string) => {
    const [settings] = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    const [feed] = await db
      .select()
      .from(usageLimits)
      .where(
        and(eq(usageLimits.userId, userId), eq(usageLimits.scope, 'feed')),
      );
    return {
      deliveryTime: settings.feedDeliveryTime,
      dailySeconds: feed.dailySeconds,
    };
  };

  const initial = {
    feedMinutes: 15,
    deliveryTime: '18:00',
    readerTextScale: 1,
    answersSummary: { goal: 'sleep', hardest: 'evening', format: 'listen' },
  };

  it('returns the settings and the answers summary', async () => {
    const { token } = await onboarded();

    const response = await get(token).expect(200);

    expect(response.body).toEqual(initial);
  });

  it.each(['anxiety', 'focus', 'not_sure'])(
    'summarises the goal %o',
    async (goal) => {
      const { token } = await onboarded(goal);

      const response = await get(token).expect(200);

      expect(response.body).toMatchObject({ answersSummary: { goal } });
    },
  );

  it('updates both values', async () => {
    const { token, userId } = await onboarded();
    const changed = { ...initial, feedMinutes: 30, deliveryTime: '07:45' };

    const response = await patch(token, {
      feedMinutes: 30,
      deliveryTime: '07:45',
    }).expect(200);

    expect(response.body).toEqual(changed);
    expect((await get(token).expect(200)).body).toEqual(changed);
    expect(await stored(userId)).toEqual({
      deliveryTime: '07:45:00',
      dailySeconds: 1800,
    });
  });

  it('keeps the value that is left out', async () => {
    const { token, userId } = await onboarded();

    await patch(token, { feedMinutes: 5 }).expect(200);
    expect(await stored(userId)).toEqual({
      deliveryTime: '18:00:00',
      dailySeconds: 300,
    });

    await patch(token, { deliveryTime: '00:00' }).expect(200);
    expect(await stored(userId)).toEqual({
      deliveryTime: '00:00:00',
      dailySeconds: 300,
    });
  });

  it.each([0.875, 1.125, 1.25, 1])(
    'stores the reader text scale %o',
    async (readerTextScale) => {
      const { token, userId } = await onboarded();
      const changed = { ...initial, readerTextScale };

      const response = await patch(token, { readerTextScale }).expect(200);

      expect(response.body).toEqual(changed);
      expect((await get(token).expect(200)).body).toEqual(changed);
      expect(await stored(userId)).toEqual({
        deliveryTime: '18:00:00',
        dailySeconds: 900,
      });
    },
  );

  it('changes nothing for an empty or missing body', async () => {
    const { token } = await onboarded();

    expect((await patch(token, {}).expect(200)).body).toEqual(initial);
    expect((await patch(token).expect(200)).body).toEqual(initial);
  });

  it("leaves another user's settings alone", async () => {
    const mine = await onboarded();
    const other = await onboarded();

    await patch(mine.token, {
      feedMinutes: 30,
      deliveryTime: '09:00',
    }).expect(200);

    expect((await get(other.token).expect(200)).body).toEqual(initial);
  });

  it.each([
    { feedMinutes: 10 },
    { feedMinutes: '15' },
    { feedMinutes: null },
    { deliveryTime: '24:00' },
    { deliveryTime: '12:01' },
    { deliveryTime: '7:00' },
    { deliveryTime: null },
    { feedMinutes: 30, deliveryTime: 'soon' },
    { feedMinutes: 30, extra: true },
    { readerTextScale: 1.5 },
    { readerTextScale: '1' },
    { readerTextScale: null },
    { feedMinutes: 30, readerTextScale: 0.9 },
  ])('rejects %o with 422 and writes nothing', async (body) => {
    const { token, userId } = await onboarded();

    const response = await patch(token, body).expect(422);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
    expect(await stored(userId)).toEqual({
      deliveryTime: '18:00:00',
      dailySeconds: 900,
    });
    expect((await get(token).expect(200)).body).toEqual(initial);
  });

  it('is 409 before onboarding is complete', async () => {
    const { accessToken } = await signIn();

    for (const call of [
      get(accessToken),
      patch(accessToken, { feedMinutes: 5 }),
    ]) {
      const response = await call.expect(409);
      expect(response.body).toMatchObject({ code: 'onboarding_incomplete' });
    }
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer()).get('/settings').expect(401);
    await request(app.getHttpServer())
      .patch('/settings')
      .send({ feedMinutes: 5 })
      .expect(401);
  });
});
