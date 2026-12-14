import { ConfigService } from '@nestjs/config';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { localDate } from '../../src/common/time/local-date.js';
import type { Env } from '../../src/config/env.js';
import type { Db } from '../../src/db/db.module.js';
import * as schema from '../../src/db/schema/index.js';
import { runFeedBuild } from '../../src/feed/feed-build-run.js';

const {
  contentItems,
  contentItemTopics,
  feedItems,
  feeds,
  sources,
  topics,
  users,
  userSettings,
  userTopics,
} = schema;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

describe('feed:build', () => {
  let pool: pg.Pool;
  let db: Db;
  const tag = Math.random().toString(36).slice(2, 10);
  let userId: string;
  let topicId: string;
  let sourceId: string;
  const itemIds: string[] = [];
  let lines: string[];

  // No drain in these tests, so no threshold is read.
  const config = new ConfigService<Env, true>();
  const run = (id: string) =>
    runFeedBuild({
      db,
      config,
      userId: id,
      print: (line) => lines.push(line),
    });

  beforeAll(async () => {
    // As the command connects, without the app.
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    db = drizzle({ client: pool, schema });
    [{ id: topicId }] = await db
      .insert(topics)
      .values({ slug: `cli-${tag}`, name: 'Sleep' })
      .returning({ id: topics.id });
    [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `cli${tag}`, name: 'S' })
      .returning({ id: sources.id });
    [{ id: userId }] = await db
      .insert(users)
      .values({ onboardingCompletedAt: new Date() })
      .returning({ id: users.id });
    await db.insert(userSettings).values({ userId, feedMaxItems: 5 });
    await db
      .insert(userTopics)
      .values({ userId, topicId, origin: 'manual' as const });
    for (const [title, days] of [
      ['Older', 3],
      ['Newer', 0.1],
    ] as const) {
      const [{ id }] = await db
        .insert(contentItems)
        .values({
          sourceId,
          canonicalUrl: `https://example.com/${tag}/${title}`,
          urlHash: `${tag}-${title}-`.padEnd(64, '0'),
          format: 'read',
          playerKind: 'reader',
          title,
          status: 'ready',
          publishedAt: daysAgo(days),
        })
        .returning({ id: contentItems.id });
      itemIds.push(id);
      await db.insert(contentItemTopics).values({
        contentItemId: id,
        topicId,
        score: 1,
        method: 'feed_binding',
      });
    }
  });

  beforeEach(() => {
    lines = [];
  });

  // The int specs share one database, so leave nothing behind.
  afterAll(async () => {
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(eq(feeds.userId, userId));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(eq(feeds.userId, userId));
    await db.delete(userTopics).where(eq(userTopics.userId, userId));
    await db.delete(userSettings).where(eq(userSettings.userId, userId));
    await db.delete(users).where(eq(users.id, userId));
    await db
      .delete(contentItemTopics)
      .where(inArray(contentItemTopics.contentItemId, itemIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(topics).where(eq(topics.id, topicId));
    await db.delete(sources).where(eq(sources.id, sourceId));
    await pool.end();
  });

  it('builds today’s feed and prints its items with score and reason', async () => {
    await run(userId);

    const today = localDate({ timezone: 'UTC' }, new Date());
    expect(lines).toEqual([
      `Feed ${today} version 1: 2 items (limit 5)`,
      expect.stringMatching(
        /^1\. score=\d\.\d{3} state=unseen "Newer" - Because you follow Sleep\.$/,
      ),
      expect.stringMatching(
        /^2\. score=\d\.\d{3} state=unseen "Older" - Because you follow Sleep\.$/,
      ),
    ]);

    lines = [];
    await run(userId);
    expect(lines[0]).toBe(`Feed ${today} version 2: 2 items (limit 5)`);
  });

  it('refuses a user it cannot build for', async () => {
    const missing = '00000000-0000-7000-8000-000000000000';
    await expect(run(missing)).rejects.toThrow(`No user has the id ${missing}`);

    await expect(run('nope')).rejects.toThrow('No user has the id nope');

    const [{ id }] = await db
      .insert(users)
      .values({})
      .returning({ id: users.id });
    await expect(run(id)).rejects.toThrow('has not completed onboarding');
    await db.delete(users).where(eq(users.id, id));
    expect(lines).toEqual([]);
  });
});
