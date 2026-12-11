import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse, TokenPair } from '../../src/auth/auth.dto.js';
import { localDate } from '../../src/common/time/local-date.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authors,
  contentItems,
  contentItemTopics,
  feedItems,
  feeds,
  playbackProgress,
  savedItems,
  sources,
  topics,
  users,
  userTopics,
} from '../../src/db/schema/index.js';
import type { FeedReadyResponse } from '../../src/feed/feed.dto.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

const DAY_MS = 86_400_000;
// UTC+5:30 all year, so 18:00 there is 12:30 UTC.
const ZONE = 'Asia/Kolkata';

describe('GET /feed/today', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let tag: string;
  const userIds: string[] = [];
  const topicIds: string[] = [];
  const sourceIds: string[] = [];
  const itemIds: string[] = [];

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // No backfill runs: a test decides how long a topic stays `backfilling`.
      .overrideProvider(JobQueue)
      .useValue({
        send: () => Promise.resolve(),
        schedule: () => Promise.resolve(),
        work: () => Promise.resolve(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    tag = Math.random().toString(36).slice(2, 10);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    vi.useRealTimers();
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(inArray(feeds.userId, userIds));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(savedItems).where(inArray(savedItems.userId, userIds));
    await db
      .delete(playbackProgress)
      .where(inArray(playbackProgress.userId, userIds));
    await db.delete(userTopics).where(inArray(userTopics.userId, userIds));
    await db
      .delete(contentItemTopics)
      .where(inArray(contentItemTopics.contentItemId, itemIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(authors).where(inArray(authors.sourceId, sourceIds));
    await db.delete(sources).where(inArray(sources.id, sourceIds));
    await db.delete(topics).where(inArray(topics.id, topicIds));
    for (const list of [userIds, topicIds, sourceIds, itemIds]) list.length = 0;
    await app.close();
  });

  const signIn = async () => {
    const response = await request(app.getHttpServer())
      .post('/auth/anonymous')
      .send({
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '19.2',
        timezone: ZONE,
        locale: 'en-US',
      })
      .expect(201);
    const session = response.body as AuthResponse;
    userIds.push(session.user.id);
    return session;
  };

  const feed = (session: TokenPair) =>
    request(app.getHttpServer())
      .get('/feed/today')
      .auth(session.accessToken, { type: 'bearer' });

  const ready = async (session: TokenPair) => {
    const response = await feed(session).expect(200);
    expect(response.body).toMatchObject({ status: 'ready' });
    return response.body as FeedReadyResponse;
  };

  const makeTopic = async (ingestStatus: 'new' | 'ready' = 'ready') => {
    const [{ id }] = await db
      .insert(topics)
      .values({ slug: `today-${tag}`, name: 'Sleep', ingestStatus })
      .returning({ id: topics.id });
    topicIds.push(id);
    return id;
  };

  /** Answers every question, following `topicId`, and completes onboarding. */
  const onboard = async (session: AuthResponse, topicId: string) => {
    const answers = {
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q3_topics: { topicIds: [topicId] },
      q4_goal: { goal: 'not_sure' },
      // Delivers at 18:00.
      q5_hardest: { time: 'not_sure' },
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
  };

  const makeSource = async (
    key: string,
    extra: Partial<typeof sources.$inferInsert> = {},
  ) => {
    const [{ id }] = await db
      .insert(sources)
      .values({ key: `${key}${tag}`, name: key, ...extra })
      .returning({ id: sources.id });
    sourceIds.push(id);
    return id;
  };

  const makeItem = async (
    topicId: string,
    sourceId: string,
    extra: Partial<typeof contentItems.$inferInsert> = {},
  ) => {
    const n = itemIds.length;
    const [{ id }] = await db
      .insert(contentItems)
      .values({
        sourceId,
        canonicalUrl: `https://example.com/${tag}/${n}`,
        urlHash: `${tag}-${n}-`.padEnd(64, '0'),
        format: 'read',
        playerKind: 'reader',
        title: `Item ${n}`,
        status: 'ready',
        publishedAt: new Date(Date.now() - 3_600_000),
        ...extra,
      })
      .returning({ id: contentItems.id });
    itemIds.push(id);
    await db
      .insert(contentItemTopics)
      .values({ contentItemId: id, topicId, score: 1, method: 'feed_binding' });
    return id;
  };

  const feedsOf = (userId: string) =>
    db.select().from(feeds).where(eq(feeds.userId, userId));

  it('is locked before onboarding', async () => {
    const session = await signIn();

    const response = await feed(session).expect(403);

    expect(response.body).toMatchObject({ code: 'onboarding_required' });
  });

  it('builds the first feed right after completion, whatever the time', async () => {
    const topic = await makeTopic();
    await makeItem(topic, await makeSource('a'));
    const session = await signIn();
    await onboard(session, topic);

    const body = await ready(session);

    expect(body.localDate).toBe(localDate({ timezone: ZONE }, new Date()));
    expect(body.deliveryTime).toBe('18:00');
    const tomorrow = localDate(
      { timezone: ZONE },
      new Date(Date.now() + DAY_MS),
    );
    expect(body.nextDeliversAt).toBe(`${tomorrow}T12:30:00.000Z`);
    expect(body.items.map((i) => i.contentItemId)).toEqual(itemIds);
    expect(await feedsOf(session.user.id)).toMatchObject([
      { version: 1, trigger: 'scheduled' },
    ]);
  });

  it('builds one feed for two requests at once', async () => {
    const topic = await makeTopic();
    const session = await signIn();
    await onboard(session, topic);

    await Promise.all([ready(session), ready(session)]);

    expect(await feedsOf(session.user.id)).toHaveLength(1);
  });

  it('is building while a topic backfills, for 5 minutes at most', async () => {
    // Completion turns a `new` topic into `backfilling`.
    const topic = await makeTopic('new');
    const session = await signIn();
    await onboard(session, topic);

    const response = await feed(session).expect(200);
    expect(response.body).toEqual({ status: 'building', retryAfterSec: 5 });
    expect(await feedsOf(session.user.id)).toEqual([]);

    const completedAgo = (ms: number) =>
      db
        .update(users)
        .set({ onboardingCompletedAt: new Date(Date.now() - ms) })
        .where(eq(users.id, session.user.id));

    await completedAgo(4 * 60_000);
    expect((await feed(session).expect(200)).body).toMatchObject({
      status: 'building',
    });

    await completedAgo(5 * 60_000 + 1000);
    expect((await ready(session)).items).toEqual([]);
  });

  it('waits for the delivery time on a later day, then builds', async () => {
    const topic = await makeTopic();
    const session = await signIn();
    await onboard(session, topic);
    await ready(session);

    const day = (offset: number) =>
      localDate({ timezone: ZONE }, new Date(Date.now() + offset * DAY_MS));
    const later = day(2);
    const next = day(3);
    // Only `Date` is faked: the server and the database keep their timers.
    // 17:50 in Kolkata. The two times are within the access token's life.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date(`${later}T12:20:00Z`),
    });
    // The access token has expired by then.
    const refreshed = (
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(200)
    ).body as TokenPair;

    const waiting = await feed(refreshed).expect(200);
    expect(waiting.body).toEqual({
      status: 'waiting',
      localDate: later,
      deliveryTime: '18:00',
      deliversAt: `${later}T12:30:00.000Z`,
    });
    expect(await feedsOf(session.user.id)).toHaveLength(1);

    vi.setSystemTime(new Date(`${later}T12:30:00Z`));
    const body = await ready(refreshed);

    expect(body).toMatchObject({
      localDate: later,
      nextDeliversAt: `${next}T12:30:00.000Z`,
    });
    expect(await feedsOf(session.user.id)).toHaveLength(2);
  });

  it('describes each card, hidden and saved ones included', async () => {
    const topic = await makeTopic();
    const blog = await makeSource('blog', {
      iconUrl: '/source-icons/blog.svg',
      allowsFullText: true,
    });
    const tube = await makeSource('tube');
    const [{ id: authorId }] = await db
      .insert(authors)
      .values({
        sourceId: blog,
        externalId: 'ann',
        name: 'Ann',
        handle: '@ann',
        avatarUrl: 'https://example.com/ann.png',
      })
      .returning({ id: authors.id });
    const publishedAt = new Date(Date.now() - 3_600_000);
    const article = await makeItem(topic, blog, {
      authorId,
      publishedAt,
      title: 'An article',
      summary: 'Short.',
      imageUrl: 'https://example.com/a.png',
      readingTimeSec: 300,
      extractionStatus: 'extracted',
    });
    const video = await makeItem(topic, tube, {
      format: 'watch',
      playerKind: 'viewer',
      durationSec: 600,
      publishedAt: new Date(Date.now() - 2 * DAY_MS),
    });
    const session = await signIn();
    await onboard(session, topic);

    const first = await ready(session);

    expect(first.items).toEqual([
      {
        contentItemId: article,
        position: 0,
        format: 'read',
        playerKind: 'reader',
        title: 'An article',
        summary: 'Short.',
        imageUrl: 'https://example.com/a.png',
        canonicalUrl: `https://example.com/${tag}/0`,
        source: {
          key: `blog${tag}`,
          name: 'blog',
          iconUrl: expect.stringMatching(
            /^http:\/\/[^/]+\/source-icons\/blog\.svg$/,
          ) as string,
        },
        author: {
          name: 'Ann',
          handle: '@ann',
          avatarUrl: 'https://example.com/ann.png',
        },
        publishedAt: publishedAt.toISOString(),
        lengthSec: 300,
        topic: { slug: `today-${tag}`, name: 'Sleep' },
        reason: 'Because you follow Sleep.',
        state: 'unseen',
        saved: false,
        fullText: true,
        positionSec: 0,
      },
      expect.objectContaining({
        contentItemId: video,
        position: 1,
        format: 'watch',
        playerKind: 'viewer',
        summary: null,
        imageUrl: null,
        source: { key: `tube${tag}`, name: 'tube', iconUrl: null },
        author: null,
        lengthSec: 600,
        fullText: false,
      }),
    ]);

    await db
      .update(feedItems)
      .set({ state: 'hidden', hiddenAt: new Date() })
      .where(eq(feedItems.contentItemId, article));
    await db
      .insert(savedItems)
      .values({ userId: session.user.id, contentItemId: article });
    await db.insert(playbackProgress).values({
      userId: session.user.id,
      contentItemId: video,
      positionSec: 125,
    });

    const again = await ready(session);

    expect(again.items).toHaveLength(2);
    expect(again.items[0]).toMatchObject({ state: 'hidden', saved: true });
    expect(again.items.map((i) => i.positionSec)).toEqual([0, 125]);
  });
});
