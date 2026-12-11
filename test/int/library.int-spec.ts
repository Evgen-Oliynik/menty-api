import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authors,
  contentInteractions,
  contentItems,
  feedItems,
  feeds,
  savedItems,
  sources,
} from '../../src/db/schema/index.js';
import { JobQueue } from '../../src/jobs/job-queue.js';
import type { LibraryResponse } from '../../src/library/library.dto.js';

const UNKNOWN = '01890000-0000-7000-8000-000000000000';

describe('Library', () => {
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
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(inArray(feeds.userId, userIds));
    await db
      .delete(contentInteractions)
      .where(inArray(contentInteractions.userId, userIds));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(savedItems).where(inArray(savedItems.userId, userIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(authors).where(inArray(authors.sourceId, sourceIds));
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

  const makeItem = async (
    source: Partial<typeof sources.$inferInsert> = {},
    item: Partial<typeof contentItems.$inferInsert> = {},
  ) => {
    const n = itemIds.length;
    const [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `l${n}${tag}`, name: 'The Source', ...source })
      .returning({ id: sources.id });
    sourceIds.push(sourceId);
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
        ...item,
      })
      .returning({ id: contentItems.id });
    itemIds.push(id);
    return id;
  };

  /** A feed of a day long past, holding these items. */
  const pastFeed = async (userId: string, contentItemIds: string[]) => {
    const [{ id: feedId }] = await db
      .insert(feeds)
      .values({
        userId,
        localDate: '2026-01-15',
        trigger: 'scheduled',
        itemLimit: 30,
      })
      .returning({ id: feeds.id });
    await db.insert(feedItems).values(
      contentItemIds.map((contentItemId, position) => ({
        feedId,
        position,
        kind: 'content' as const,
        contentItemId,
      })),
    );
  };

  const call = (
    session: AuthResponse,
    method: 'put' | 'delete',
    contentItemId: string,
  ) =>
    request(app.getHttpServer())
      [method](`/library/${contentItemId}`)
      .auth(session.accessToken, { type: 'bearer' });

  const list = (session: AuthResponse) =>
    request(app.getHttpServer())
      .get('/library')
      .auth(session.accessToken, { type: 'bearer' });

  const items = async (session: AuthResponse) =>
    ((await list(session).expect(200)).body as LibraryResponse).items;

  const ids = async (session: AuthResponse) =>
    (await items(session)).map((item) => item.contentItemId);

  const log = async (userId: string) =>
    (
      await db
        .select()
        .from(contentInteractions)
        .where(eq(contentInteractions.userId, userId))
        .orderBy(asc(contentInteractions.id))
    ).map(({ type, contentItemId }) => ({ type, contentItemId }));

  it('lists what was saved from a past day, the newest save first', async () => {
    const session = await onboarded();
    const first = await makeItem(
      { iconUrl: '/source-icons/a.svg', isActive: false },
      {
        format: 'listen',
        playerKind: 'listener',
        imageUrl: 'https://example.com/a.jpg',
        durationSec: 720,
      },
    );
    const second = await makeItem();
    const [{ sourceId }] = await db
      .select({ sourceId: contentItems.sourceId })
      .from(contentItems)
      .where(eq(contentItems.id, first));
    const [{ id: authorId }] = await db
      .insert(authors)
      .values({ sourceId, externalId: tag, name: 'Ann', handle: '@ann' })
      .returning({ id: authors.id });
    await db
      .update(contentItems)
      .set({ authorId })
      .where(eq(contentItems.id, first));
    await pastFeed(session.user.id, [first, second]);

    await call(session, 'put', second).expect(204);
    await call(session, 'put', first).expect(204);

    const saved = await items(session);
    expect(saved.map((item) => item.contentItemId)).toEqual([first, second]);
    expect(saved[0]).toEqual({
      contentItemId: first,
      format: 'listen',
      playerKind: 'listener',
      title: 'Item 0',
      imageUrl: 'https://example.com/a.jpg',
      canonicalUrl: `https://example.com/${tag}/0`,
      source: {
        key: `l0${tag}`,
        name: 'The Source',
        iconUrl: expect.stringMatching(
          /^http:\/\/.+\/source-icons\/a\.svg$/,
        ) as string,
      },
      author: { name: 'Ann', handle: '@ann', avatarUrl: null },
      lengthSec: 720,
      savedAt: expect.any(String) as string,
    });
    expect(saved[1]).toMatchObject({ author: null, lengthSec: null });
  });

  it('saves and unsaves idempotently, and undoes an unsave', async () => {
    const session = await onboarded();
    const id = await makeItem();
    await pastFeed(session.user.id, [id]);

    await call(session, 'put', id).expect(204);
    const [{ savedAt }] = await items(session);
    await call(session, 'put', id).expect(204);
    expect(await items(session)).toMatchObject([{ savedAt }]);

    await call(session, 'delete', id).expect(204);
    await call(session, 'delete', id).expect(204);
    expect(await ids(session)).toEqual([]);

    await call(session, 'put', id).expect(204);
    expect(await ids(session)).toEqual([id]);

    expect(await log(session.user.id)).toEqual(
      ['save', 'save', 'unsave', 'unsave', 'save'].map((type) => ({
        type,
        contentItemId: id,
      })),
    );
  });

  it("keeps another user's items out", async () => {
    const owner = await onboarded();
    const other = await onboarded();
    const id = await makeItem();
    await pastFeed(owner.user.id, [id]);
    await call(owner, 'put', id).expect(204);

    expect(await ids(other)).toEqual([]);
    await call(other, 'put', id).expect(404);
    await call(other, 'delete', id).expect(204);

    expect(await ids(owner)).toEqual([id]);
    expect(await log(other.user.id)).toEqual([]);
  });

  it('saves only what was in a feed', async () => {
    const session = await onboarded();
    const outside = await makeItem();

    for (const id of [outside, UNKNOWN]) {
      const response = await call(session, 'put', id).expect(404);
      expect(response.body).toMatchObject({ code: 'not_found' });
      await call(session, 'delete', id).expect(204);
    }

    expect(await ids(session)).toEqual([]);
    expect(await log(session.user.id)).toEqual([]);
  });

  it('is locked before onboarding', async () => {
    const session = await signIn();

    for (const pending of [
      list(session),
      call(session, 'put', UNKNOWN),
      call(session, 'delete', UNKNOWN),
    ]) {
      const response = await pending.expect(403);
      expect(response.body).toMatchObject({ code: 'onboarding_required' });
    }
  });
});
