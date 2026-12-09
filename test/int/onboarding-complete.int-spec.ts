import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  topics,
  usageLimits,
  users,
  userSettings,
  userTopics,
} from '../../src/db/schema/index.js';
import type { PlanResponse } from '../../src/onboarding/onboarding.dto.js';

describe('onboarding completion', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let session: AuthResponse;
  let userId: string;
  let music: string;
  let jazz: string;
  let nature: string;

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);

    // Own rows, with slugs no seed makes: the run's database is shared.
    const slug = () => `complete-${Math.random().toString(36).slice(2)}`;
    const parents = await db
      .insert(topics)
      .values([
        { slug: slug(), name: 'Music' },
        { slug: slug(), name: 'Nature' },
      ])
      .returning();
    [music, nature] = parents.map((topic) => topic.id);
    const [child] = await db
      .insert(topics)
      .values({ slug: slug(), name: 'Jazz', parentId: music })
      .returning();
    jazz = child.id;

    session = (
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
    userId = session.user.id;
  });

  afterEach(async () => {
    // Other specs read the whole catalog.
    const own = [jazz, music, nature];
    await db.delete(userTopics).where(inArray(userTopics.topicId, own));
    await db.delete(topics).where(eq(topics.id, jazz));
    await db.delete(topics).where(inArray(topics.id, own));
    await app.close();
  });

  const save = (key: string, answer: object) =>
    request(app.getHttpServer())
      .put(`/onboarding/answers/${key}`)
      .auth(session.accessToken, { type: 'bearer' })
      .send({ answer })
      .expect(204);

  const answerAll = async (overrides: Record<string, object> = {}) => {
    const answers = {
      q1_drains: { categories: ['social', 'news'] },
      q2_phone_hours: { hours: 5 },
      q3_topics: { topicIds: [jazz, nature, music] },
      q4_goal: { goal: 'focus' },
      q5_hardest: { time: 'late_night' },
      q6_minutes: { minutes: 30 },
      q6_format: { format: 'listen' },
      ...overrides,
    };
    for (const [key, answer] of Object.entries(answers)) {
      await save(key, answer);
    }
  };

  const complete = () =>
    request(app.getHttpServer())
      .post('/onboarding/complete')
      .auth(session.accessToken, { type: 'bearer' });

  const getPlan = () =>
    request(app.getHttpServer())
      .get('/onboarding/plan')
      .auth(session.accessToken, { type: 'bearer' });

  const settings = async () =>
    (
      await db
        .select()
        .from(userSettings)
        .where(eq(userSettings.userId, userId))
    )[0];

  const completedAt = async () =>
    (await db.select().from(users).where(eq(users.id, userId)))[0]
      .onboardingCompletedAt;

  const limits = async () =>
    Object.fromEntries(
      (
        await db
          .select()
          .from(usageLimits)
          .where(eq(usageLimits.userId, userId))
      ).map((row) => [row.scope, row.dailySeconds]),
    );

  const topicsOf = async () =>
    Object.fromEntries(
      (
        await db.select().from(userTopics).where(eq(userTopics.userId, userId))
      ).map((row) => [row.topicId, `${row.origin} ${row.weight}`]),
    );

  it('lists the missing keys and writes nothing', async () => {
    await save('q1_drains', { notSure: true });
    await save('q6_minutes', { minutes: 5 });

    const response = await complete().expect(422);

    expect(response.body).toMatchObject({
      code: 'onboarding_incomplete',
      details: {
        missing: [
          'q2_phone_hours',
          'q3_topics',
          'q4_goal',
          'q5_hardest',
          'q6_format',
        ],
      },
    });
    expect(await completedAt()).toBeNull();
    expect((await settings()).drainCategories).toBeNull();
    expect(await limits()).toEqual({});
  });

  it('has no plan before completion', async () => {
    await answerAll();

    const response = await getPlan().expect(409);

    expect(response.body).toMatchObject({ code: 'onboarding_incomplete' });
  });

  it('writes the mappings and returns the plan', async () => {
    await answerAll();

    const response = await complete().expect(200);

    const plan: PlanResponse = {
      hardest: 'late_night',
      goal: 'focus',
      feedMinutes: 30,
      deliveryTime: '23:00',
      topTopics: ['Nature', 'Music'],
      drains: ['social', 'news'],
      balanceStart: 60,
    };
    expect(response.body).toEqual(plan);
    expect((await getPlan().expect(200)).body).toEqual(plan);
    expect(await settings()).toMatchObject({
      drainCategories: ['social', 'news'],
      phoneTimeEstimate: 'h4_6',
      feedDeliveryTime: '23:00:00',
      preferredFormats: ['listen'],
    });
    expect(await limits()).toEqual({
      feed: 1800,
      read: 1200,
      watch: 1200,
      listen: 1800,
    });
    expect(await topicsOf()).toEqual({
      [jazz]: 'onboarding 1',
      [music]: 'onboarding 1',
      [nature]: 'onboarding 1',
    });
    expect(await completedAt()).toBeInstanceOf(Date);
  });

  it('writes empty values for answers that pick nothing', async () => {
    await answerAll({
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q3_topics: { notSure: true },
      q5_hardest: { time: 'not_sure' },
      q6_format: { format: 'do' },
    });

    const response = await complete().expect(200);

    expect(response.body).toMatchObject({
      deliveryTime: '18:00',
      topTopics: [],
      drains: [],
      balanceStart: 70,
    });
    expect(await settings()).toMatchObject({
      drainCategories: [],
      phoneTimeEstimate: 'not_sure',
      preferredFormats: [],
    });
    expect(await topicsOf()).toEqual({});
  });

  it('repeats without moving the completion time', async () => {
    await answerAll();
    const first = (await complete().expect(200)).body as PlanResponse;
    const stamp = await completedAt();
    // A default limit the user has changed since is not reset.
    await db
      .update(usageLimits)
      .set({ dailySeconds: 60 })
      .where(eq(usageLimits.userId, userId));

    expect((await complete().expect(200)).body).toEqual(first);

    expect(await completedAt()).toEqual(stamp);
    expect(await limits()).toEqual({
      feed: 1800,
      read: 60,
      watch: 60,
      listen: 60,
    });
    expect(Object.keys(await topicsOf())).toHaveLength(3);
  });

  it('applies changed answers and keeps manual topics', async () => {
    await db
      .insert(userTopics)
      .values({ userId, topicId: music, origin: 'manual', weight: 2 });
    await answerAll();
    await complete().expect(200);

    await save('q3_topics', { topicIds: [nature] });
    await save('q6_minutes', { minutes: 5 });
    const response = await complete().expect(200);

    expect(response.body).toMatchObject({
      feedMinutes: 5,
      topTopics: ['Nature'],
    });
    expect((await limits()).feed).toBe(300);
    expect(await topicsOf()).toEqual({
      [music]: 'manual 2',
      [nature]: 'onboarding 1',
    });
  });

  it('leaves out a topic deactivated after it was picked', async () => {
    await answerAll();
    await db
      .update(topics)
      .set({ isActive: false })
      .where(eq(topics.id, nature));

    const response = await complete().expect(200);

    expect(response.body).toMatchObject({ topTopics: ['Music', 'Jazz'] });
    expect(Object.keys(await topicsOf()).sort()).toEqual([music, jazz].sort());
  });

  it('counts followers and starts one backfill per new topic', async () => {
    const counts = async () =>
      Object.fromEntries(
        (
          await db
            .select()
            .from(topics)
            .where(inArray(topics.id, [music, jazz, nature]))
        ).map((row) => [row.id, [row.followersCount, row.ingestStatus]]),
      );
    const jobs = async () =>
      (
        await db.execute(
          sql`select data->>'topicId' as id from pgboss.job where name = 'ingest.backfill-topic' and singleton_key in (${music}, ${jazz}, ${nature})`,
        )
      ).rows.map((row) => row.id as string);
    await db
      .update(topics)
      .set({ ingestStatus: 'ready' })
      .where(eq(topics.id, nature));

    await answerAll();
    await complete().expect(200);
    expect(await counts()).toEqual({
      [music]: [1, 'backfilling'],
      [jazz]: [1, 'backfilling'],
      [nature]: [1, 'ready'],
    });
    expect((await jobs()).sort()).toEqual([music, jazz].sort());

    // Repeating adds no rows, no count and no job.
    await complete().expect(200);
    expect((await counts())[music]).toEqual([1, 'backfilling']);
    expect(await jobs()).toHaveLength(2);

    // Removing a topic lowers its count; the others stay.
    await save('q3_topics', { topicIds: [nature] });
    await complete().expect(200);
    expect(await counts()).toEqual({
      [music]: [0, 'backfilling'],
      [jazz]: [0, 'backfilling'],
      [nature]: [1, 'ready'],
    });
    expect(await jobs()).toHaveLength(2);
  });

  it('keeps followers_count exact when two users follow at once', async () => {
    const other = (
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
    const answers = {
      q1_drains: { notSure: true },
      q2_phone_hours: { hours: 5 },
      q3_topics: { topicIds: [nature] },
      q4_goal: { goal: 'focus' },
      q5_hardest: { time: 'late_night' },
      q6_minutes: { minutes: 30 },
      q6_format: { format: 'listen' },
    };
    const as = (who: AuthResponse) => ({
      save: (key: string, answer: object) =>
        request(app.getHttpServer())
          .put(`/onboarding/answers/${key}`)
          .auth(who.accessToken, { type: 'bearer' })
          .send({ answer })
          .expect(204),
      complete: () =>
        request(app.getHttpServer())
          .post('/onboarding/complete')
          .auth(who.accessToken, { type: 'bearer' })
          .expect(200),
    });
    const users2 = [as(session), as(other)];
    for (const u of users2) {
      for (const [key, answer] of Object.entries(answers)) {
        await u.save(key, answer);
      }
    }
    const followers = async () =>
      (await db.select().from(topics).where(eq(topics.id, nature)))[0]
        .followersCount;

    await Promise.all(users2.map((u) => u.complete()));
    expect(await followers()).toBe(2);

    await users2[0].save('q3_topics', { topicIds: [music] });
    await users2[0].complete();
    expect(await followers()).toBe(1);

    await db.delete(userTopics).where(eq(userTopics.userId, other.user.id));
  });

  it('takes two calls at once', async () => {
    await answerAll();

    await Promise.all([complete().expect(200), complete().expect(200)]);

    expect(Object.keys(await topicsOf())).toHaveLength(3);
  });
});
