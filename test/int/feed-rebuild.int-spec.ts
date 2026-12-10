import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  feedItems,
  feeds,
  topics,
  userTopics,
} from '../../src/db/schema/index.js';
import { FEED_REBUILD_JOB, TOPIC_READY_JOB } from '../../src/jobs/job-names.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (check: () => Promise<boolean>, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await pause(100);
  }
};

describe('feed rebuild', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let queue: JobQueue;
  let tag: string;
  const userIds: string[] = [];
  const topicIds: string[] = [];

  // A new app per test, so each starts with an unused rate limit. The queue is
  // the real one, workers included.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    queue = app.get(JobQueue);
    tag = Math.random().toString(36).slice(2, 10);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    for (const userId of userIds) {
      await db.execute(
        sql`DELETE FROM pgboss.job WHERE singleton_key = ${`rebuild:${userId}`}`,
      );
    }
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(inArray(feeds.userId, userIds));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(userTopics).where(inArray(userTopics.userId, userIds));
    await db.delete(topics).where(inArray(topics.id, topicIds));
    for (const list of [userIds, topicIds]) list.length = 0;
    await app.close();
  });

  const signIn = async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/anonymous')
      .send({
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '19.2',
        timezone: 'Asia/Kolkata',
        locale: 'en-US',
      })
      .expect(201);
    const session = response.body as AuthResponse;
    userIds.push(session.user.id);
    return session;
  };

  // `ready`, so completion starts no backfill.
  const makeTopic = async () => {
    const [{ id }] = await db
      .insert(topics)
      .values({
        slug: `rebuild-${tag}-${topicIds.length}`,
        name: 'Sleep',
        ingestStatus: 'ready',
      })
      .returning({ id: topics.id });
    topicIds.push(id);
    return id;
  };

  const answer = (session: AuthResponse, key: string, value: object) =>
    request(app.getHttpServer())
      .put(`/onboarding/answers/${key}`)
      .auth(session.accessToken, { type: 'bearer' })
      .send({ answer: value })
      .expect(204);

  const complete = (session: AuthResponse) =>
    request(app.getHttpServer())
      .post('/onboarding/complete')
      .auth(session.accessToken, { type: 'bearer' })
      .expect(200);

  const follow = async (session: AuthResponse, ids: string[]) => {
    await answer(session, 'q3_topics', { topicIds: ids });
    await complete(session);
  };

  /** A user who follows `topicId` and has today's feed. */
  const userWithFeed = async (topicId: string) => {
    const session = await signIn();
    const rest = {
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q4_goal: { goal: 'not_sure' },
      q5_hardest: { time: 'not_sure' },
      q6_minutes: { minutes: 15 },
      q6_format: { format: 'read' },
    };
    for (const [key, value] of Object.entries(rest)) {
      await answer(session, key, value);
    }
    await follow(session, [topicId]);
    await request(app.getHttpServer())
      .get('/feed/today')
      .auth(session.accessToken, { type: 'bearer' })
      .expect(200);
    return session;
  };

  const rebuildJobs = async (userId: string) => {
    const result = await db.execute<{ state: string; delay: string }>(
      sql`SELECT state, extract(epoch FROM start_after - now()) AS delay
          FROM pgboss.job
          WHERE name = ${FEED_REBUILD_JOB}
            AND singleton_key = ${`rebuild:${userId}`}`,
    );
    return result.rows;
  };

  const feedsOf = (userId: string) =>
    db
      .select()
      .from(feeds)
      .where(eq(feeds.userId, userId))
      .orderBy(asc(feeds.version));

  /** Ends the 90 s delay and waits for the worker. */
  const runRebuild = async (userId: string) => {
    await db.execute(
      sql`UPDATE pgboss.job SET start_after = now()
          WHERE singleton_key = ${`rebuild:${userId}`}`,
    );
    await waitFor(async () =>
      (await rebuildJobs(userId)).every((job) => job.state === 'completed'),
    );
  };

  it('gives one new version for three topic changes', async () => {
    const [first, second, third] = [
      await makeTopic(),
      await makeTopic(),
      await makeTopic(),
    ];
    const session = await userWithFeed(first);
    const userId = session.user.id;

    await follow(session, [second]);
    await follow(session, [third]);
    await follow(session, [second, third]);

    const jobs = await rebuildJobs(userId);
    expect(jobs).toHaveLength(1);
    expect(Number(jobs[0].delay)).toBeGreaterThan(80);
    expect(Number(jobs[0].delay)).toBeLessThanOrEqual(90);

    await runRebuild(userId);

    const versions = await feedsOf(userId);
    expect(versions).toMatchObject([
      { version: 1, trigger: 'scheduled' },
      { version: 2, trigger: 'topics_changed', supersededAt: null },
    ]);
    expect(versions[1].topicsSnapshot?.sort()).toEqual([second, third].sort());
  }, 30_000);

  it('does not rebuild when the topics did not change', async () => {
    const topic = await makeTopic();
    const session = await userWithFeed(topic);

    await follow(session, [topic]);

    expect(await rebuildJobs(session.user.id)).toEqual([]);
  });

  it('rebuilds a feed built before the backfill ended', async () => {
    const topic = await makeTopic();
    const early = await userWithFeed(topic);
    await db
      .update(topics)
      .set({ backfilledAt: new Date() })
      .where(eq(topics.id, topic));
    const late = await userWithFeed(topic);

    await queue.send(TOPIC_READY_JOB, { topicId: topic });
    await waitFor(async () => (await rebuildJobs(early.user.id)).length > 0);
    expect(await rebuildJobs(late.user.id)).toEqual([]);

    await runRebuild(early.user.id);

    expect(await feedsOf(early.user.id)).toMatchObject([
      { version: 1 },
      { version: 2, trigger: 'topics_changed' },
    ]);
  }, 30_000);
});
