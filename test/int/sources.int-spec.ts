import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  feeds,
  sourceFeeds,
  sources,
  userSources,
} from '../../src/db/schema/index.js';
import { localDate } from '../../src/common/time/local-date.js';
import type {
  SourceResponse,
  SourcesResponse,
} from '../../src/sources/sources.dto.js';

describe('Sources', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let tag: string;
  const userIds: string[] = [];
  const sourceIds: string[] = [];

  // A new app per test, so each starts with an unused rate limit. The real
  // queue: jobs are off in tests, so what is sent waits in `pgboss.job`.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    tag = Math.random().toString(36).slice(2, 10);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(userSources).where(inArray(userSources.userId, userIds));
    await db
      .delete(sourceFeeds)
      .where(inArray(sourceFeeds.sourceId, sourceIds));
    await db.delete(sources).where(inArray(sources.id, sourceIds));
    for (const list of [userIds, sourceIds]) list.length = 0;
    await app.close();
  });

  const signIn = async () => {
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
    const session = response.body as AuthResponse;
    userIds.push(session.user.id);
    return session;
  };

  const onboarded = async () => {
    const session = await signIn();
    const answers = {
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q3_topics: { notSure: true },
      q4_goal: { goal: 'sleep' },
      q5_hardest: { time: 'evening' },
      q6_minutes: { minutes: 15 },
      q6_format: { format: 'read' },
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
    return session;
  };

  /** A source with one feed. */
  const makeSource = async (
    name: string,
    source: Partial<typeof sources.$inferInsert> = {},
    feedActive = true,
  ) => {
    const key = `${name.toLowerCase()}-${tag}`;
    const [{ id }] = await db
      .insert(sources)
      .values({ key, name, ...source })
      .returning({ id: sources.id });
    sourceIds.push(id);
    await db.insert(sourceFeeds).values({
      sourceId: id,
      connector: 'rss',
      locator: `https://example.com/${key}`,
      isActive: feedActive,
    });
    return key;
  };

  const todaysFeed = (userId: string) =>
    db.insert(feeds).values({
      userId,
      localDate: localDate({ timezone: 'Europe/Kyiv' }, new Date()),
      trigger: 'scheduled',
      itemLimit: 30,
    });

  const list = (session: AuthResponse) =>
    request(app.getHttpServer())
      .get('/sources')
      .auth(session.accessToken, { type: 'bearer' });

  /** This test's sources: other specs may leave theirs in the catalog. */
  const listed = async (session: AuthResponse) =>
    ((await list(session).expect(200)).body as SourcesResponse).sources.filter(
      (source) => source.key.endsWith(tag),
    );

  const put = (session: AuthResponse, key: string, enabled: boolean) =>
    request(app.getHttpServer())
      .put(`/sources/${key}`)
      .auth(session.accessToken, { type: 'bearer' })
      .send({ enabled });

  const rows = (userId: string) =>
    db.select().from(userSources).where(eq(userSources.userId, userId));

  const rebuildJobs = async (userId: string) =>
    (
      await db.execute(
        sql`select extract(epoch from start_after - now())::float as delay from pgboss.job where name = 'feed.rebuild' and singleton_key = ${`rebuild:${userId}`}`,
      )
    ).rows as { delay: number }[];

  const clearJobs = (userId: string) =>
    db.execute(
      sql`delete from pgboss.job where name = 'feed.rebuild' and singleton_key = ${`rebuild:${userId}`}`,
    );

  it('lists the active sources with an active feed, by name', async () => {
    const session = await onboarded();
    const b = await makeSource('Beta', { iconUrl: '/source-icons/b.svg' });
    const a = await makeSource('Alpha', { defaultEnabled: false });
    await makeSource('Gone', { isActive: false });
    await makeSource('Unfed', {}, false);

    expect(await listed(session)).toEqual([
      { key: a, name: 'Alpha', iconUrl: null, enabled: false },
      {
        key: b,
        name: 'Beta',
        iconUrl: expect.stringMatching(
          /^http:\/\/.+\/source-icons\/b\.svg$/,
        ) as string,
        enabled: true,
      },
    ]);
  });

  it('stores only a choice that differs from the default', async () => {
    const session = await onboarded();
    const on = await makeSource('On');
    const off = await makeSource('Off', { defaultEnabled: false });

    const response = await put(session, on, false).expect(200);
    expect(response.body as SourceResponse).toEqual({
      key: on,
      name: 'On',
      iconUrl: null,
      enabled: false,
    });
    await put(session, off, true).expect(200);
    expect((await rows(session.user.id)).map((r) => r.enabled).sort()).toEqual([
      false,
      true,
    ]);
    expect((await listed(session)).map((s) => s.enabled)).toEqual([
      true,
      false,
    ]);

    await put(session, on, true).expect(200);
    await put(session, off, false).expect(200);
    expect(await rows(session.user.id)).toEqual([]);
    expect((await listed(session)).map((s) => s.enabled)).toEqual([
      false,
      true,
    ]);
  });

  it('enqueues one delayed rebuild for the changes of a feed of today', async () => {
    const session = await onboarded();
    const userId = session.user.id;
    const a = await makeSource('A');
    const b = await makeSource('B');
    await clearJobs(userId);

    // No feed for today, nothing to rebuild.
    await put(session, a, false).expect(200);
    expect(await rebuildJobs(userId)).toEqual([]);

    await todaysFeed(userId);
    await put(session, b, false).expect(200);
    await put(session, a, true).expect(200);

    const jobs = await rebuildJobs(userId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].delay).toBeGreaterThan(80);
    expect(jobs[0].delay).toBeLessThanOrEqual(90);
  });

  it('enqueues nothing for a repeated value', async () => {
    const session = await onboarded();
    const userId = session.user.id;
    const key = await makeSource('A');
    await todaysFeed(userId);
    await clearJobs(userId);

    // The default, and then the stored choice.
    await put(session, key, true).expect(200);
    expect(await rebuildJobs(userId)).toEqual([]);
    await put(session, key, false).expect(200);
    await clearJobs(userId);
    await put(session, key, false).expect(200);
    expect(await rebuildJobs(userId)).toEqual([]);
  });

  it('answers 404 for an unknown or inactive key', async () => {
    const session = await onboarded();
    const gone = await makeSource('Gone', { isActive: false });

    for (const key of [gone, `none-${tag}`]) {
      const response = await put(session, key, false).expect(404);
      expect(response.body).toMatchObject({ code: 'not_found' });
    }
    expect(await rows(session.user.id)).toEqual([]);
  });

  it('is locked before onboarding', async () => {
    const session = await signIn();

    for (const pending of [list(session), put(session, 'any', false)]) {
      const response = await pending.expect(403);
      expect(response.body).toMatchObject({ code: 'onboarding_required' });
    }
  });
});
