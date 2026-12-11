import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  contentItems,
  feedItems,
  feeds,
  savedItems,
  sources,
  usageSessions,
} from '../../src/db/schema/index.js';
import { JobQueue } from '../../src/jobs/job-queue.js';
import type { UsageTodayResponse } from '../../src/usage/usage.dto.js';

/** 01:30 on 11 December in `ZONE`, still the 10th in UTC. */
const NOW = new Date('2026-12-10T23:30:00.000Z');
const ZONE = 'Europe/Kyiv';
const TODAY = '2026-12-11';

const ago = (sec: number) => new Date(Date.now() - sec * 1000).toISOString();

describe('Usage', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let tag: string;
  const userIds: string[] = [];
  const sourceIds: string[] = [];
  const itemIds: string[] = [];

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // Completing onboarding queues work this spec has no use for.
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
    // Only the date: the app and the database client still need their timers.
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    vi.useRealTimers();
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(inArray(feeds.userId, userIds));
    await db
      .delete(usageSessions)
      .where(inArray(usageSessions.userId, userIds));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(savedItems).where(inArray(savedItems.userId, userIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(sources).where(inArray(sources.id, sourceIds));
    for (const list of [userIds, sourceIds, itemIds]) list.length = 0;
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

  const makeItem = async (format: 'read' | 'watch' | 'listen' = 'read') => {
    const n = itemIds.length;
    const [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `u${n}${tag}`, name: 'The Source' })
      .returning({ id: sources.id });
    sourceIds.push(sourceId);
    const [{ id }] = await db
      .insert(contentItems)
      .values({
        sourceId,
        canonicalUrl: `https://example.com/${tag}/${n}`,
        urlHash: `${tag}-${n}-`.padEnd(64, '0'),
        format,
        playerKind: 'external',
        title: `Item ${n}`,
        status: 'ready',
      })
      .returning({ id: contentItems.id });
    itemIds.push(id);
    return id;
  };

  const putInFeed = async (
    userId: string,
    contentItemId: string,
    extra: Partial<typeof feeds.$inferInsert> = {},
  ) => {
    const [{ id: feedId }] = await db
      .insert(feeds)
      .values({
        userId,
        localDate: TODAY,
        trigger: 'scheduled',
        itemLimit: 30,
        ...extra,
      })
      .returning({ id: feeds.id });
    const [{ id }] = await db
      .insert(feedItems)
      .values({ feedId, position: 0, kind: 'content', contentItemId })
      .returning({ id: feedItems.id });
    return id;
  };

  const save = (userId: string, contentItemId: string) =>
    db.insert(savedItems).values({ userId, contentItemId });

  const post = (session: AuthResponse, body: object) =>
    request(app.getHttpServer())
      .post('/usage/heartbeat')
      .auth(session.accessToken, { type: 'bearer' })
      .send(body);

  /** A feed-tab heartbeat of a session that began 10 minutes ago. */
  const heartbeat = (extra: object = {}) => ({
    clientSessionId: randomUUID(),
    surface: 'feed',
    startedAt: ago(600),
    activeSeconds: 30,
    ...extra,
  });

  const beat = async (session: AuthResponse, body: object) =>
    (await post(session, body).expect(200)).body as UsageTodayResponse;

  const today = (session: AuthResponse) =>
    request(app.getHttpServer())
      .get('/usage/today')
      .auth(session.accessToken, { type: 'bearer' });

  const used = async (session: AuthResponse) =>
    ((await today(session).expect(200)).body as UsageTodayResponse).feedLimit
      .usedSec;

  const stored = async (clientSessionId: string) => {
    const [row] = await db
      .select()
      .from(usageSessions)
      .where(eq(usageSessions.clientSessionId, clientSessionId));
    return row;
  };

  it('answers with the limit and the time used', async () => {
    const session = await onboarded();
    const empty = {
      localDate: TODAY,
      feedLimit: { limitSec: 900, usedSec: 0 },
    };
    expect((await today(session).expect(200)).body).toEqual(empty);

    expect(await beat(session, heartbeat())).toEqual({
      ...empty,
      feedLimit: { limitSec: 900, usedSec: 30 },
    });
    expect(await used(session)).toBe(30);
  });

  it('keeps the greatest running total, never adding it twice', async () => {
    const session = await onboarded();
    const body = heartbeat({ activeSeconds: 45 });

    await beat(session, body);
    await beat(session, body);
    expect(await used(session)).toBe(45);

    // Out of order, then the one that makes up for those lost offline.
    await beat(session, { ...body, activeSeconds: 15 });
    expect(await used(session)).toBe(45);
    await beat(session, { ...body, activeSeconds: 300 });
    expect(await used(session)).toBe(300);
    expect((await stored(body.clientSessionId)).endedAt).toBeNull();

    await beat(session, { ...body, activeSeconds: 310, ended: true });
    const { endedAt } = await stored(body.clientSessionId);
    expect(endedAt).toEqual(NOW);
    vi.setSystemTime(new Date(NOW.getTime() + 5000));
    await beat(session, { ...body, activeSeconds: 300 });
    expect(await stored(body.clientSessionId)).toMatchObject({
      activeSeconds: 310,
      endedAt,
    });
  });

  it('caps the total at the time since the start', async () => {
    const session = await onboarded();
    const body = heartbeat({ startedAt: ago(60), activeSeconds: 1e12 });

    await beat(session, body);
    expect(await used(session)).toBe(60);
    vi.setSystemTime(new Date(NOW.getTime() + 10_000));
    await beat(session, body);
    expect(await used(session)).toBe(70);
  });

  it('counts a start in the future as now', async () => {
    const session = await onboarded();
    // A phone whose clock runs five minutes ahead.
    const body = heartbeat({ startedAt: ago(-300), activeSeconds: 15 });

    await beat(session, body);
    expect(await stored(body.clientSessionId)).toMatchObject({
      startedAt: NOW,
      activeSeconds: 0,
    });
    vi.setSystemTime(new Date(NOW.getTime() + 15_000));
    await beat(session, { ...body, activeSeconds: 30 });
    expect(await used(session)).toBe(15);
  });

  it("dates a session by its start in the user's zone, for good", async () => {
    const session = await onboarded();
    // 23:45 on the 10th in Kyiv, before midnight; it is 01:30 now.
    const body = heartbeat({
      startedAt: '2026-12-10T23:45:00+02:00',
      activeSeconds: 60,
    });

    const answer = await beat(session, body);
    expect(answer.localDate).toBe(TODAY);
    expect(answer.feedLimit.usedSec).toBe(0);
    expect((await stored(body.clientSessionId)).localDate).toBe('2026-12-10');

    await beat(session, { ...body, startedAt: ago(60), activeSeconds: 90 });
    expect(await stored(body.clientSessionId)).toMatchObject({
      localDate: '2026-12-10',
      activeSeconds: 90,
    });
  });

  it('counts the feed and what was opened from it', async () => {
    const session = await onboarded();
    const article = await makeItem();
    const podcast = await makeItem('listen');
    await putInFeed(session.user.id, article, { supersededAt: NOW });
    const feedItemId = await putInFeed(session.user.id, article, {
      version: 2,
    });
    await save(session.user.id, podcast);

    const fromFeed = heartbeat({
      surface: 'reader',
      contentItemId: article,
      fromFeed: true,
      activeSeconds: 100,
    });
    const fromLibrary = heartbeat({
      surface: 'listener',
      contentItemId: podcast,
      fromFeed: false,
      activeSeconds: 200,
    });
    // Said to be from the feed, but no feed of the day has it.
    const notInFeed = heartbeat({
      surface: 'listener',
      contentItemId: podcast,
      fromFeed: true,
      activeSeconds: 400,
    });
    await beat(session, heartbeat({ activeSeconds: 10 }));
    for (const body of [fromFeed, fromLibrary, notInFeed]) {
      await beat(session, body);
    }

    expect(await used(session)).toBe(110);
    expect(await stored(fromFeed.clientSessionId)).toMatchObject({
      feedItemId,
      format: 'read',
      contentItemId: article,
      localDate: TODAY,
    });
    for (const body of [fromLibrary, notInFeed]) {
      expect(await stored(body.clientSessionId)).toMatchObject({
        feedItemId: null,
        format: 'listen',
      });
    }
  });

  it('refuses a content item that does not fit the surface', async () => {
    const session = await onboarded();
    const item = await makeItem();
    await save(session.user.id, item);

    for (const body of [
      heartbeat({ contentItemId: item }),
      heartbeat({ surface: 'reader' }),
      heartbeat({ surface: 'viewer' }),
      heartbeat({ surface: 'listener' }),
    ]) {
      await post(session, body).expect(422);
    }
  });

  it('refuses a start more than 24 hours old', async () => {
    const session = await onboarded();

    await post(session, heartbeat({ startedAt: ago(86_401) })).expect(422);
    await post(session, heartbeat({ startedAt: ago(86_400) })).expect(200);
  });

  it('refuses a malformed heartbeat', async () => {
    const session = await onboarded();

    for (const extra of [
      { clientSessionId: 'abc' },
      { surface: 'calm' },
      { startedAt: '2026-12-10T23:00:00' },
      { startedAt: undefined },
      { activeSeconds: -1 },
      { activeSeconds: 1.5 },
      { ended: 'yes' },
    ]) {
      await post(session, heartbeat(extra)).expect(400);
    }
  });

  it("is 404 for an item the user can't open", async () => {
    const session = await onboarded();
    const other = await onboarded();
    const item = await makeItem();
    await save(other.user.id, item);

    for (const contentItemId of [item, randomUUID()]) {
      const body = heartbeat({ surface: 'reader', contentItemId });
      await post(session, body).expect(404);
      expect(await stored(body.clientSessionId)).toBeUndefined();
    }
  });

  it("is 404 for another user's session, which stays as it was", async () => {
    const owner = await onboarded();
    const other = await onboarded();
    const body = heartbeat();
    await beat(owner, body);
    const before = await stored(body.clientSessionId);

    await post(other, { ...body, activeSeconds: 500, ended: true }).expect(404);

    expect(await stored(body.clientSessionId)).toEqual(before);
    expect(await used(other)).toBe(0);
  });

  it('is 403 until onboarding is complete', async () => {
    const session = await signIn();

    for (const response of [
      await post(session, heartbeat()).expect(403),
      await today(session).expect(403),
    ]) {
      expect(response.body).toMatchObject({ code: 'onboarding_required' });
    }
  });
});
