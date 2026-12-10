import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse, TokenPair } from '../../src/auth/auth.dto.js';
import { localDate } from '../../src/common/time/local-date.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authors,
  contentInteractions,
  contentItems,
  contentItemTopics,
  feedItems,
  feeds,
  savedItems,
  sources,
  topics,
  userTopics,
} from '../../src/db/schema/index.js';
import { FeedBuilder } from '../../src/feed/feed-builder.js';
import type { FeedCard, FeedReadyResponse } from '../../src/feed/feed.dto.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

// UTC+5:30 all year, so 18:00 there is 12:30 UTC.
const ZONE = 'Asia/Kolkata';

describe('card actions', () => {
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
    await db
      .delete(contentInteractions)
      .where(inArray(contentInteractions.userId, userIds));
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(inArray(feeds.userId, userIds));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(savedItems).where(inArray(savedItems.userId, userIds));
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

  /** A user with `count` items in today's feed. */
  const withFeed = async (count = 2) => {
    const topic = await makeTopic();
    const source = await makeSource('a');
    for (let i = 0; i < count; i++) await makeItem(topic, source);
    const session = await signIn();
    await onboard(session, topic);
    await ready(session);
    return session;
  };

  const call = (
    session: TokenPair,
    method: 'put' | 'delete' | 'post',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](`/feed/today/${path}`)
      .auth(session.accessToken, { type: 'bearer' });

  const act = async (
    session: TokenPair,
    method: 'put' | 'delete',
    contentItemId: string,
    action: 'done' | 'hidden' | 'saved',
  ) => {
    const response = await call(
      session,
      method,
      `items/${contentItemId}/${action}`,
    ).expect(200);
    return response.body as FeedCard;
  };

  const seen = (session: TokenPair, contentItemIds: string[]) =>
    call(session, 'post', 'seen').send({ contentItemIds });

  const log = async (userId: string) =>
    (
      await db
        .select()
        .from(contentInteractions)
        .where(eq(contentInteractions.userId, userId))
        .orderBy(asc(contentInteractions.id))
    ).map(({ type, contentItemId, meta }) => ({ type, contentItemId, meta }));

  const itemsOf = (contentItemId: string) =>
    db
      .select()
      .from(feedItems)
      .where(eq(feedItems.contentItemId, contentItemId))
      .orderBy(asc(feedItems.id));

  it('marks unseen items seen, with one impression each', async () => {
    const session = await withFeed();
    const [first, second] = itemIds;

    await seen(session, [first, first]).expect(204);
    const [{ seenAt }] = await itemsOf(first);
    await seen(session, [first, second]).expect(204);

    expect(await itemsOf(first)).toMatchObject([{ state: 'seen', seenAt }]);
    expect(await itemsOf(second)).toMatchObject([{ state: 'seen' }]);
    expect(await log(session.user.id)).toEqual([
      { type: 'impression', contentItemId: first, meta: null },
      { type: 'impression', contentItemId: second, meta: null },
    ]);
  });

  it("skips ids that are not in today's feed", async () => {
    const session = await withFeed(1);
    const [id] = itemIds;
    const unknown = '01890000-0000-7000-8000-000000000000';

    await seen(session, [unknown]).expect(204);
    await seen(session, [id, unknown]).expect(204);

    expect(await itemsOf(id)).toMatchObject([{ state: 'seen' }]);
    expect(await log(session.user.id)).toEqual([
      { type: 'impression', contentItemId: id, meta: null },
    ]);
  });

  it('takes at most 30 ids at once', async () => {
    const session = await withFeed(1);

    const response = await seen(
      session,
      Array.from({ length: 31 }, () => itemIds[0]),
    ).expect(400);

    expect(response.body).toMatchObject({ code: 'validation_failed' });
  });

  it('marks done and undoes it', async () => {
    const session = await withFeed(1);
    const [id] = itemIds;

    expect(await act(session, 'put', id, 'done')).toMatchObject({
      contentItemId: id,
      state: 'done',
    });
    const [{ doneAt }] = await itemsOf(id);
    expect(doneAt).not.toBeNull();
    await act(session, 'put', id, 'done');
    expect(await itemsOf(id)).toMatchObject([{ doneAt }]);

    expect(await act(session, 'delete', id, 'done')).toMatchObject({
      state: 'seen',
    });
    expect(await itemsOf(id)).toMatchObject([{ doneAt: null }]);
    await act(session, 'delete', id, 'done');

    const done = { type: 'done', contentItemId: id };
    expect(await log(session.user.id)).toEqual([
      { ...done, meta: null },
      { ...done, meta: null },
      { ...done, meta: { undo: true } },
      { ...done, meta: { undo: true } },
    ]);
  });

  it('hides and undoes it, giving a done item back as done', async () => {
    const session = await withFeed();
    const [fresh, finished] = itemIds;
    await act(session, 'put', finished, 'done');

    for (const id of [fresh, finished]) {
      expect(await act(session, 'put', id, 'hidden')).toMatchObject({
        state: 'hidden',
      });
    }
    expect(await act(session, 'delete', fresh, 'hidden')).toMatchObject({
      state: 'seen',
    });
    expect(await act(session, 'delete', finished, 'hidden')).toMatchObject({
      state: 'done',
    });

    expect(await itemsOf(fresh)).toMatchObject([{ hiddenAt: null }]);
    expect((await log(session.user.id)).slice(-2)).toEqual([
      { type: 'hide', contentItemId: fresh, meta: { undo: true } },
      { type: 'hide', contentItemId: finished, meta: { undo: true } },
    ]);
  });

  it('saves and unsaves, once however often asked', async () => {
    const session = await withFeed(1);
    const [id] = itemIds;
    const saved = () =>
      db
        .select()
        .from(savedItems)
        .where(eq(savedItems.userId, session.user.id));

    await act(session, 'put', id, 'saved');
    expect(await act(session, 'put', id, 'saved')).toMatchObject({
      saved: true,
      state: 'unseen',
    });
    expect(await saved()).toHaveLength(1);

    await act(session, 'delete', id, 'saved');
    expect(await act(session, 'delete', id, 'saved')).toMatchObject({
      saved: false,
    });
    expect(await saved()).toEqual([]);
    expect((await log(session.user.id)).map((row) => row.type)).toEqual([
      'save',
      'save',
      'unsave',
      'unsave',
    ]);
  });

  it('logs opening the original', async () => {
    const session = await withFeed(1);
    const [id] = itemIds;

    await call(session, 'post', `items/${id}/open-original`).expect(204);

    expect(await log(session.user.id)).toEqual([
      { type: 'open_original', contentItemId: id, meta: null },
    ]);
  });

  it("is 404 for an item that is not in today's feed", async () => {
    const session = await withFeed(1);
    // Made after the build, so the feed lacks it.
    const outside = await makeItem(topicIds[0], sourceIds[0]);

    const calls = [
      call(session, 'post', `items/${outside}/open-original`),
      ...(['done', 'hidden', 'saved'] as const).flatMap((action) => [
        call(session, 'put', `items/${outside}/${action}`),
        call(session, 'delete', `items/${outside}/${action}`),
      ]),
    ];
    for (const pending of calls) {
      const response = await pending.expect(404);
      expect(response.body).toMatchObject({ code: 'not_found' });
    }

    expect(await log(session.user.id)).toEqual([]);
    expect(await itemsOf(itemIds[0])).toMatchObject([{ state: 'unseen' }]);
  });

  const rebuild = (userId: string) =>
    app
      .get(FeedBuilder)
      .build(
        userId,
        localDate({ timezone: ZONE }, new Date()),
        'topics_changed',
      );

  it('takes actions on seen and saved items after a rebuild', async () => {
    const session = await withFeed();
    const [looked, kept] = itemIds;
    await seen(session, [looked]).expect(204);
    await act(session, 'put', kept, 'saved');

    await rebuild(session.user.id);

    expect(await act(session, 'put', looked, 'done')).toMatchObject({
      state: 'done',
    });
    expect(await act(session, 'delete', kept, 'saved')).toMatchObject({
      saved: false,
      state: 'unseen',
    });
  });

  it('keeps working after a rebuild', async () => {
    const session = await withFeed();
    const [finished, hidden] = itemIds;
    await act(session, 'put', finished, 'done');
    await act(session, 'put', hidden, 'hidden');

    await rebuild(session.user.id);

    expect((await ready(session)).items).toMatchObject([
      { contentItemId: finished, state: 'done' },
      { contentItemId: hidden, state: 'hidden' },
    ]);
    expect(await act(session, 'delete', finished, 'done')).toMatchObject({
      state: 'seen',
    });
    expect(await act(session, 'delete', hidden, 'hidden')).toMatchObject({
      state: 'seen',
    });
    // The superseded version keeps what it had.
    expect(await itemsOf(finished)).toMatchObject([
      { state: 'done' },
      { state: 'seen' },
    ]);
  });

  it('is locked before onboarding', async () => {
    const session = await signIn();
    const id = '01890000-0000-7000-8000-000000000000';

    const calls = [
      seen(session, [id]),
      call(session, 'post', `items/${id}/open-original`),
      ...(['done', 'hidden', 'saved'] as const).flatMap((action) => [
        call(session, 'put', `items/${id}/${action}`),
        call(session, 'delete', `items/${id}/${action}`),
      ]),
    ];
    for (const pending of calls) {
      const response = await pending.expect(403);
      expect(response.body).toMatchObject({ code: 'onboarding_required' });
    }
  });
});
