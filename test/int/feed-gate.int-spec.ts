import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import type { FeedTodayResponse } from '../../src/feed/feed.dto.js';

describe('feed gate', () => {
  let app: INestApplication<Server>;

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  const signIn = async (timezone: string) =>
    (
      await request(app.getHttpServer())
        .post('/auth/anonymous')
        .send({
          platform: 'ios',
          appVersion: '1.0.0',
          osVersion: '19.2',
          timezone,
          locale: 'en-US',
        })
        .expect(201)
    ).body as AuthResponse;

  const feed = (session: AuthResponse) =>
    request(app.getHttpServer())
      .get('/feed/today')
      .auth(session.accessToken, { type: 'bearer' });

  const save = (session: AuthResponse, key: string, answer: object) =>
    request(app.getHttpServer())
      .put(`/onboarding/answers/${key}`)
      .auth(session.accessToken, { type: 'bearer' })
      .send({ answer })
      .expect(204);

  const answerAll = async (session: AuthResponse) => {
    const answers = {
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q3_topics: { notSure: true },
      q4_goal: { goal: 'focus' },
      // Delivers at 18:00.
      q5_hardest: { time: 'not_sure' },
      q6_minutes: { minutes: 15 },
      q6_format: { format: 'read' },
    };
    for (const [key, answer] of Object.entries(answers)) {
      await save(session, key, answer);
    }
  };

  const complete = (session: AuthResponse) =>
    request(app.getHttpServer())
      .post('/onboarding/complete')
      .auth(session.accessToken, { type: 'bearer' })
      .expect(200);

  /** Only `Date` is faked: the server and the database keep their timers. */
  const setNow = (now: string) =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });

  it('needs an access token', async () => {
    await request(app.getHttpServer()).get('/feed/today').expect(401);
  });

  it('is locked until onboarding is complete, answers or not', async () => {
    const session = await signIn('Europe/Kyiv');
    const before = await feed(session).expect(403);
    expect(before.body).toMatchObject({ code: 'onboarding_required' });

    await answerAll(session);
    const answered = await feed(session).expect(403);
    expect(answered.body).toMatchObject({ code: 'onboarding_required' });

    await complete(session);
    await feed(session).expect(200);
  });

  it('stays locked for a user when another completes', async () => {
    const done = await signIn('UTC');
    const other = await signIn('UTC');
    await answerAll(done);
    await complete(done);

    await feed(other).expect(403);
  });

  // Asia/Kolkata is UTC+5:30, so 18:00 there is 12:30 UTC.
  it.each([
    ['before', '2026-12-09T12:00:00Z', '2026-12-09', '2026-12-09'],
    ['after', '2026-12-09T13:00:00Z', '2026-12-09', '2026-12-10'],
    // Already the 10th in Kolkata, still the 9th in UTC.
    ['past midnight', '2026-12-09T20:00:00Z', '2026-12-10', '2026-12-10'],
  ])(
    'says when the feed is due, %s the delivery time',
    async (_, now, localDate, deliveryDate) => {
      setNow(now);
      const session = await signIn('Asia/Kolkata');
      await answerAll(session);
      await complete(session);

      const response = await feed(session).expect(200);

      const expected: FeedTodayResponse = {
        status: 'waiting',
        localDate,
        deliveryTime: '18:00',
        deliversAt: `${deliveryDate}T12:30:00.000Z`,
      };
      expect(response.body).toEqual(expected);
    },
  );
});
