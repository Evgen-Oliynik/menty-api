/**
 * `pnpm ingest:run [--feed <locator>]`: fetches every active feed once, by
 * hand, and prints what each one found. Starts no HTTP server and no queue.
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { envSchema } from '../config/env.js';
import * as schema from '../db/schema/index.js';
import { sourceFeeds, sources } from '../db/schema/index.js';
import { DbApiQuota } from './connectors/api-quota.js';
import { RssConnector } from './connectors/rss.connector.js';
import { YoutubeConnector } from './connectors/youtube.connector.js';
import { IngestFeedService } from './ingest-feed.service.js';
import { JobQueue } from '../jobs/job-queue.js';

/** Takes the jobs the fetch enqueues; `content.process` has no consumer to run synchronously yet. */
class CountingQueue extends JobQueue {
  sent = 0;
  send(): Promise<void> {
    this.sent += 1;
    return Promise.resolve();
  }
  schedule(): Promise<void> {
    return Promise.resolve();
  }
  work(): Promise<void> {
    return Promise.resolve();
  }
}

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
const env = envSchema
  .pick({
    DATABASE_URL: true,
    YOUTUBE_API_KEY: true,
    YOUTUBE_DAILY_UNITS: true,
  })
  .safeParse(process.env);
if (!env.success) throw new Error('DATABASE_URL is missing or invalid');
const { values } = parseArgs({ options: { feed: { type: 'string' } } });

const pool = new pg.Pool({
  connectionString: env.data.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});
try {
  const db = drizzle({ client: pool, schema });
  const queue = new CountingQueue();
  const service = new IngestFeedService(db, queue, {
    rss: new RssConnector(),
    youtube_api: new YoutubeConnector(
      new DbApiQuota(db, env.data.YOUTUBE_DAILY_UNITS),
      env.data.YOUTUBE_API_KEY,
    ),
  });
  const feeds = await db
    .select({
      id: sourceFeeds.id,
      connector: sourceFeeds.connector,
      locator: sourceFeeds.locator,
    })
    .from(sourceFeeds)
    .innerJoin(sources, eq(sources.id, sourceFeeds.sourceId))
    .where(and(eq(sourceFeeds.isActive, true), eq(sources.isActive, true)));
  const chosen = values.feed
    ? feeds.filter((feed) => feed.locator === values.feed)
    : feeds;
  if (values.feed && chosen.length === 0) {
    throw new Error(`No active feed has the locator ${values.feed}`);
  }
  for (const feed of chosen) {
    const result = await service.run(feed.id);
    console.log(
      `${feed.connector} ${feed.locator}: items_seen=${result?.itemsSeen ?? 0} items_new=${result?.itemsNew ?? 0} status=${result?.status ?? 'missing'}${result?.error ? ` (${result.error})` : ''}`,
    );
  }
  console.log(`${queue.sent} new items queued for processing`);
} finally {
  await pool.end();
}
