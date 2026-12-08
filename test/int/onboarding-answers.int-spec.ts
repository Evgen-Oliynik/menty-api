import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { onboardingAnswers, topics, users } from '../../src/db/schema/index.js';
import type { OnboardingResponse } from '../../src/onboarding/onboarding.dto.js';

describe('onboarding answers', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let activeTopic: string;
  let inactiveTopic: string;

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);

    // Own rows, with slugs no seed makes: the run's database is shared.
    const slug = () => `answers-${Math.random().toString(36).slice(2)}`;
    const [active, inactive] = await db
      .insert(topics)
      .values([
        { slug: slug(), name: 'Active' },
        { slug: slug(), name: 'Inactive', isActive: false },
      ])
      .returning();
    activeTopic = active.id;
    inactiveTopic = inactive.id;
  });

  afterEach(async () => {
    // Other specs read the whole catalog.
    await db.delete(topics).where(eq(topics.id, activeTopic));
    await db.delete(topics).where(eq(topics.id, inactiveTopic));
    await app.close();
  });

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

  const put = (accessToken: string, key: string, body: object) =>
    request(app.getHttpServer())
      .put(`/onboarding/answers/${key}`)
      .auth(accessToken, { type: 'bearer' })
      .send(body);

  const save = (accessToken: string, key: string, answer: object) =>
    put(accessToken, key, { answer }).expect(204);

  const state = async (accessToken: string): Promise<OnboardingResponse> =>
    (
      await request(app.getHttpServer())
        .get('/onboarding')
        .auth(accessToken, { type: 'bearer' })
        .expect(200)
    ).body as OnboardingResponse;

  const rowsOf = ({ user }: AuthResponse) =>
    db
      .select()
      .from(onboardingAnswers)
      .where(eq(onboardingAnswers.userId, user.id));

  it.each([
    ['q1_drains', { categories: ['news', 'social', 'work_chats', 'games'] }],
    ['q1_drains', { notSure: true }],
    ['q2_phone_hours', { hours: 0 }],
    ['q2_phone_hours', { hours: 12 }],
    ['q2_phone_hours', { skipped: true }],
    ['q3_topics', { notSure: true }],
    ['q4_goal', { goal: 'sleep' }],
    ['q4_goal', { goal: 'anxiety' }],
    ['q4_goal', { goal: 'focus' }],
    ['q4_goal', { goal: 'not_sure' }],
    ['q5_hardest', { time: 'morning' }],
    ['q5_hardest', { time: 'daytime' }],
    ['q5_hardest', { time: 'evening' }],
    ['q5_hardest', { time: 'late_night' }],
    ['q5_hardest', { time: 'not_sure' }],
    ['q6_minutes', { minutes: 5 }],
    ['q6_minutes', { minutes: 15 }],
    ['q6_minutes', { minutes: 30 }],
    ['q6_format', { format: 'read' }],
    ['q6_format', { format: 'listen' }],
    ['q6_format', { format: 'watch' }],
    ['q6_format', { format: 'do' }],
    ['q6_format', { format: 'not_sure' }],
  ])('%s saves %o', async (key, answer) => {
    const session = await signIn();

    await save(session.accessToken, key, answer);

    expect((await state(session.accessToken)).answers).toEqual({
      [key]: answer,
    });
  });

  it('q3_topics saves active topics', async () => {
    const session = await signIn();

    await save(session.accessToken, 'q3_topics', { topicIds: [activeTopic] });

    expect((await state(session.accessToken)).answers).toEqual({
      q3_topics: { topicIds: [activeTopic] },
    });
  });

  it('q3_topics rejects an inactive or unknown topic', async () => {
    const session = await signIn();
    const unknown = '0197a1b2-0000-7000-8000-000000000001';

    for (const id of [inactiveTopic, unknown]) {
      const response = await put(session.accessToken, 'q3_topics', {
        answer: { topicIds: [activeTopic, id] },
      }).expect(422);
      expect(response.body).toMatchObject({ code: 'validation_failed' });
    }
    expect(await rowsOf(session)).toEqual([]);
  });

  it.each([
    ['q7_other', { answer: { notSure: true } }],
    ['q1_drains', {}],
    ['q1_drains', { notSure: true }],
    ['q1_drains', { answer: { notSure: true }, extra: 1 }],
    ['q1_drains', { answer: { categories: [] } }],
    ['q1_drains', { answer: { categories: ['tv'] } }],
    ['q2_phone_hours', { answer: { hours: 13 } }],
    ['q2_phone_hours', { answer: { hours: 1.5 } }],
    ['q2_phone_hours', { answer: { skipped: false } }],
    ['q3_topics', { answer: { topicIds: [] } }],
    ['q3_topics', { answer: { topicIds: ['music'] } }],
    ['q4_goal', { answer: { goal: 'money' } }],
    ['q5_hardest', { answer: { time: 'noon' } }],
    ['q6_minutes', { answer: { minutes: 10 } }],
    ['q6_format', { answer: { format: 'sing' } }],
  ])('%s rejects %o and stores nothing', async (key, body) => {
    const session = await signIn();

    const response = await put(session.accessToken, key, body).expect(422);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
    expect(await rowsOf(session)).toEqual([]);
  });

  it('a second save replaces the one row, of the caller only', async () => {
    const other = await signIn();
    const session = await signIn();
    await save(other.accessToken, 'q4_goal', { goal: 'sleep' });
    await save(session.accessToken, 'q4_goal', { goal: 'sleep' });
    const [first] = await rowsOf(session);

    await save(session.accessToken, 'q4_goal', { goal: 'focus' });

    const rows = await rowsOf(session);
    expect(rows).toHaveLength(1);
    expect(rows[0].answer).toEqual({ goal: 'focus' });
    expect(rows[0].answeredAt.getTime()).toBeGreaterThan(
      first.answeredAt.getTime(),
    );
    expect((await state(other.accessToken)).answers).toEqual({
      q4_goal: { goal: 'sleep' },
    });
  });

  it('nextKey follows the answers, stage by stage', async () => {
    const { accessToken } = await signIn();
    expect(await state(accessToken)).toEqual({
      answers: {},
      nextKey: 'q1_drains',
      completed: false,
    });

    const stages = [
      ['q1_drains', { notSure: true }, 'q2_phone_hours'],
      ['q2_phone_hours', { skipped: true }, 'q3_topics'],
      ['q3_topics', { notSure: true }, 'q4_goal'],
      ['q4_goal', { goal: 'sleep' }, 'q5_hardest'],
      ['q5_hardest', { time: 'evening' }, 'q6'],
      // Either half of Q6 may come first.
      ['q6_format', { format: 'listen' }, 'q6'],
      ['q6_minutes', { minutes: 15 }, null],
    ] as const;
    for (const [key, answer, next] of stages) {
      await save(accessToken, key, answer);
      expect((await state(accessToken)).nextKey).toBe(next);
    }
  });

  it('nextKey stays q6 while q6_format is missing', async () => {
    const { accessToken } = await signIn();
    await save(accessToken, 'q1_drains', { notSure: true });
    await save(accessToken, 'q2_phone_hours', { skipped: true });
    await save(accessToken, 'q3_topics', { notSure: true });
    await save(accessToken, 'q4_goal', { goal: 'sleep' });
    await save(accessToken, 'q5_hardest', { time: 'evening' });

    await save(accessToken, 'q6_minutes', { minutes: 30 });

    expect((await state(accessToken)).nextKey).toBe('q6');
  });

  it('answers stay editable after completion', async () => {
    const session = await signIn();
    await save(session.accessToken, 'q4_goal', { goal: 'sleep' });
    await db
      .update(users)
      .set({ onboardingCompletedAt: new Date() })
      .where(eq(users.id, session.user.id));

    await save(session.accessToken, 'q4_goal', { goal: 'anxiety' });

    expect(await state(session.accessToken)).toMatchObject({
      answers: { q4_goal: { goal: 'anxiety' } },
      completed: true,
    });
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer()).get('/onboarding').expect(401);
    await request(app.getHttpServer())
      .put('/onboarding/answers/q4_goal')
      .send({ answer: { goal: 'sleep' } })
      .expect(401);
  });
});
