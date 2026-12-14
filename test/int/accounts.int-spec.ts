import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import {
  AccountsService,
  type Identity,
} from '../../src/auth/accounts.service.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authIdentities,
  authRotatedTokens,
  authSessions,
  contentInteractions,
  contentItems,
  feedItems,
  feeds,
  onboardingAnswers,
  playbackProgress,
  savedItems,
  sources,
  topics,
  usageLimits,
  usageSessions,
  users,
  userSources,
  userTopics,
} from '../../src/db/schema/index.js';
import { FeedRebuildService } from '../../src/feed/feed-rebuild.service.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

describe('accounts', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let accounts: AccountsService;
  let tag: string;
  const userIds: string[] = [];
  const itemIds: string[] = [];
  const sourceIds: string[] = [];
  const topicIds: string[] = [];

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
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
    accounts = app.get(AccountsService, { strict: false });
    tag = Math.random().toString(36).slice(2, 10);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    for (const id of userIds) {
      await db.transaction((tx) => accounts.deleteUser(tx, id));
    }
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(sources).where(inArray(sources.id, sourceIds));
    await db.delete(topics).where(inArray(topics.id, topicIds));
    for (const list of [userIds, itemIds, sourceIds, topicIds]) list.length = 0;
    await app.close();
  });

  /** A new anonymous user with its session and device. */
  const anonymous = async () => {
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
    const { user, refreshToken } = response.body as AuthResponse;
    userIds.push(user.id);
    const [session] = await db
      .select({ id: authSessions.id, deviceId: authSessions.deviceId })
      .from(authSessions)
      .where(eq(authSessions.userId, user.id));
    return {
      userId: user.id,
      sessionId: session.id,
      deviceId: session.deviceId,
      refreshToken,
    };
  };

  const google = (more: Partial<Identity> = {}): Identity => ({
    provider: 'google',
    providerUserId: `google-${tag}`,
    email: `${tag}@example.com`,
    emailVerified: true,
    ...more,
  });

  const signIn = (
    { userId, sessionId }: { userId: string; sessionId: string },
    identity: Identity,
  ) =>
    db.transaction((tx) =>
      accounts.signIn(tx, {
        currentUserId: userId,
        currentSessionId: sessionId,
        identity,
      }),
    );

  const userRow = async (id: string) =>
    (await db.select().from(users).where(eq(users.id, id)))[0];

  const identitiesOf = (userId: string) =>
    db.select().from(authIdentities).where(eq(authIdentities.userId, userId));

  const makeItems = async (count: number) => {
    const [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `a${tag}`, name: 'The Source' })
      .returning({ id: sources.id });
    sourceIds.push(sourceId);
    const rows = await db
      .insert(contentItems)
      .values(
        Array.from({ length: count }, (_, n) => ({
          sourceId,
          canonicalUrl: `https://example.com/${tag}/${n}`,
          urlHash: `${tag}-${n}-`.padEnd(64, '0'),
          format: 'read' as const,
          playerKind: 'reader' as const,
          title: `Item ${n}`,
          status: 'ready' as const,
        })),
      )
      .returning({ id: contentItems.id });
    const ids = rows.map((row) => row.id);
    itemIds.push(...ids);
    return { sourceId, ids };
  };

  /** Today's feed of the user with one item; returns the feed item's id. */
  const makeFeed = async (userId: string, contentItemId: string) => {
    const [{ id: feedId }] = await db
      .insert(feeds)
      .values({
        userId,
        localDate: '2026-01-01',
        trigger: 'scheduled',
        status: 'ready',
        itemLimit: 30,
      })
      .returning({ id: feeds.id });
    const [{ id }] = await db
      .insert(feedItems)
      .values({ feedId, position: 0, kind: 'content', contentItemId })
      .returning({ id: feedItems.id });
    return id;
  };

  const usage = (
    userId: string,
    more: Partial<typeof usageSessions.$inferInsert>,
  ) => ({
    clientSessionId: randomUUID(),
    userId,
    surface: 'feed' as const,
    localDate: '2026-01-01',
    startedAt: new Date(),
    lastHeartbeatAt: new Date(),
    activeSeconds: 60,
    ...more,
  });

  it('links a new identity to the anonymous user', async () => {
    const me = await anonymous();

    await expect(signIn(me, google({ displayName: 'Ada' }))).resolves.toEqual({
      userId: me.userId,
      switched: false,
    });

    expect(await userRow(me.userId)).toMatchObject({
      isAnonymous: false,
      displayName: 'Ada',
    });
    expect(await identitiesOf(me.userId)).toMatchObject([
      {
        provider: 'google',
        providerUserId: `google-${tag}`,
        email: `${tag}@example.com`,
        emailVerified: true,
      },
    ]);
  });

  it('changes nothing but the last use when the identity signs in again', async () => {
    const me = await anonymous();
    await signIn(me, google({ displayName: 'Ada' }));
    const [before] = await identitiesOf(me.userId);

    await expect(
      signIn(me, google({ email: `new-${tag}@example.com` })),
    ).resolves.toEqual({ userId: me.userId, switched: false });

    const after = await identitiesOf(me.userId);
    expect(after).toMatchObject([
      { id: before.id, email: `new-${tag}@example.com` },
    ]);
    expect(after[0].lastUsedAt!.getTime()).toBeGreaterThan(
      before.lastUsedAt!.getTime(),
    );
    expect((await userRow(me.userId)).displayName).toBe('Ada');
  });

  it('refuses another identity for a signed-in user', async () => {
    const me = await anonymous();
    await signIn(me, google());
    const other = await anonymous();
    await signIn(other, google({ providerUserId: `other-${tag}` }));

    for (const providerUserId of [`new-${tag}`, `other-${tag}`]) {
      await expect(
        signIn(me, google({ providerUserId })),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'already_signed_in' },
      });
    }
    expect(await identitiesOf(me.userId)).toHaveLength(1);
    expect(await userRow(other.userId)).toBeDefined();
  });

  it('merges the anonymous user into the account that has the identity', async () => {
    const {
      ids: [shared, fresh],
    } = await makeItems(2);
    const account = await anonymous();
    await signIn(account, google());
    const answer = {
      userId: account.userId,
      questionKey: 'q4_goal',
      answer: { goal: 'sleep' },
    };
    await db.insert(onboardingAnswers).values(answer);
    await db
      .insert(savedItems)
      .values({ userId: account.userId, contentItemId: shared });
    await db.insert(playbackProgress).values({
      userId: account.userId,
      contentItemId: shared,
      positionSec: 10,
    });

    const anon = await anonymous();
    const feedItemId = await makeFeed(anon.userId, fresh);
    await db
      .insert(onboardingAnswers)
      .values({ ...answer, userId: anon.userId, answer: { goal: 'focus' } });
    await db.insert(savedItems).values(
      [shared, fresh].map((contentItemId) => ({
        userId: anon.userId,
        contentItemId,
      })),
    );
    await db.insert(playbackProgress).values(
      [shared, fresh].map((contentItemId) => ({
        userId: anon.userId,
        contentItemId,
        positionSec: 99,
      })),
    );
    await db.insert(contentInteractions).values([
      { userId: anon.userId, contentItemId: fresh, feedItemId, type: 'done' },
      { userId: anon.userId, contentItemId: shared, type: 'hide' },
    ]);
    await db.insert(usageSessions).values([
      usage(anon.userId, { deviceId: anon.deviceId }),
      usage(anon.userId, {
        surface: 'reader',
        contentItemId: fresh,
        feedItemId,
      }),
      usage(anon.userId, { surface: 'reader', contentItemId: shared }),
    ]);

    await expect(signIn(anon, google())).resolves.toEqual({
      userId: account.userId,
      switched: true,
    });

    expect(await userRow(anon.userId)).toBeUndefined();
    const saved = await db
      .select()
      .from(savedItems)
      .where(eq(savedItems.userId, account.userId));
    expect(saved.map((row) => row.contentItemId).sort()).toEqual(
      [shared, fresh].sort(),
    );
    const progress = await db
      .select()
      .from(playbackProgress)
      .where(eq(playbackProgress.userId, account.userId));
    expect(
      Object.fromEntries(
        progress.map((row) => [row.contentItemId, row.positionSec]),
      ),
    ).toEqual({ [shared]: 10, [fresh]: 99 });
    const interactions = await db
      .select()
      .from(contentInteractions)
      .where(eq(contentInteractions.userId, account.userId))
      .orderBy(asc(contentInteractions.id));
    expect(interactions).toMatchObject([
      { type: 'done', feedItemId: null },
      { type: 'hide', feedItemId: null },
    ]);
    const sessions = await db
      .select()
      .from(usageSessions)
      .where(eq(usageSessions.userId, account.userId));
    // The one opened from the feed still counts towards the daily limit.
    expect(sessions.map((row) => row.surface).sort()).toEqual([
      'feed',
      'feed',
      'reader',
    ]);
    expect(
      await db
        .select()
        .from(onboardingAnswers)
        .where(eq(onboardingAnswers.userId, account.userId)),
    ).toMatchObject([{ answer: { goal: 'sleep' } }]);
    expect(
      await db.select().from(feeds).where(eq(feeds.userId, account.userId)),
    ).toEqual([]);
  });

  it('deletes a user with rows in every user table', async () => {
    const {
      sourceId,
      ids: [item],
    } = await makeItems(1);
    const [{ id: topicId }] = await db
      .insert(topics)
      .values({ slug: `accounts-${tag}`, name: 'Sleep', followersCount: 1 })
      .returning({ id: topics.id });
    topicIds.push(topicId);
    const me = await anonymous();
    const { userId, deviceId } = me;
    await signIn(me, google());
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: me.refreshToken })
      .expect(200);
    const feedItemId = await makeFeed(userId, item);
    await db
      .insert(onboardingAnswers)
      .values({ userId, questionKey: 'q4_goal', answer: { goal: 'sleep' } });
    await db
      .insert(userTopics)
      .values({ userId, topicId, origin: 'onboarding' });
    await db.insert(userSources).values({ userId, sourceId, enabled: false });
    await db
      .insert(contentInteractions)
      .values({ userId, contentItemId: item, feedItemId, type: 'open' });
    await db.insert(savedItems).values({ userId, contentItemId: item });
    await db.insert(playbackProgress).values({ userId, contentItemId: item });
    await db
      .insert(usageSessions)
      .values(usage(userId, { deviceId, feedItemId }));
    await db
      .insert(usageLimits)
      .values({ userId, scope: 'feed', dailySeconds: 900 });

    // Read from the catalog, so a new user table must be filled here too.
    const { rows: references } = await db.execute<{
      table: string;
      column: string;
    }>(
      sql`SELECT c.conrelid::regclass::text AS table, a.attname AS column
          FROM pg_constraint c
          JOIN pg_attribute a
            ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          WHERE c.contype = 'f' AND c.confrelid = 'public.users'::regclass`,
    );
    const tablesWithRows = async () => {
      const found: string[] = [];
      for (const { table, column } of references) {
        const { rowCount } = await db.execute(
          sql`SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${userId} LIMIT 1`,
        );
        if (rowCount) found.push(table);
      }
      return found;
    };
    expect(await tablesWithRows()).toEqual(references.map((r) => r.table));

    await db.transaction((tx) => accounts.deleteUser(tx, userId));

    expect(await userRow(userId)).toBeUndefined();
    expect(await tablesWithRows()).toEqual([]);
    expect(
      await db
        .select()
        .from(authRotatedTokens)
        .where(eq(authRotatedTokens.sessionId, me.sessionId)),
    ).toEqual([]);
    expect(
      await db.select().from(feedItems).where(eq(feedItems.id, feedItemId)),
    ).toEqual([]);
    const [topic] = await db
      .select()
      .from(topics)
      .where(eq(topics.id, topicId));
    expect(topic.followersCount).toBe(0);
  });

  it('lets a feed build job of a deleted user finish', async () => {
    const me = await anonymous();
    await db.transaction((tx) => accounts.deleteUser(tx, me.userId));

    await expect(
      app.get(FeedRebuildService, { strict: false }).rebuild(me.userId),
    ).resolves.toBeUndefined();
  });
});
