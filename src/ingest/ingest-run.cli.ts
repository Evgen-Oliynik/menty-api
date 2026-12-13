/**
 * `pnpm ingest:run [--feed <locator>]`: fetches every active feed once, by
 * hand, processes the new items and prints what each feed gave. Starts no HTTP
 * server and no queue.
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { type Env, envSchema } from '../config/env.js';
import {
  ContentProcessService,
  defaultPageHttp,
} from '../content/content-process.service.js';
import * as schema from '../db/schema/index.js';
import { EmbeddingService } from '../embedding/embedding.service.js';
import { DbApiQuota } from './connectors/api-quota.js';
import { PodcastSearchConnector } from './connectors/podcast-search.connector.js';
import { RssConnector } from './connectors/rss.connector.js';
import { YoutubeConnector } from './connectors/youtube.connector.js';
import { runIngest } from './ingest-run.js';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
// Only what the command needs, so it runs without the app's other variables.
const env = envSchema
  .pick({
    DATABASE_URL: true,
    EMBEDDING_PROVIDER: true,
    TOPIC_LINK_THRESHOLD: true,
    YOUTUBE_API_KEY: true,
    YOUTUBE_DAILY_UNITS: true,
  })
  .parse(process.env);
const config = {
  get: (key: keyof typeof env) => env[key],
} as unknown as ConfigService<Env, true>;
const { values } = parseArgs({ options: { feed: { type: 'string' } } });

const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});
try {
  const db = drizzle({ client: pool, schema });
  await runIngest({
    db,
    connectors: {
      rss: new RssConnector(),
      podcast_search: new PodcastSearchConnector(),
      youtube_api: new YoutubeConnector(
        new DbApiQuota(db, env.YOUTUBE_DAILY_UNITS),
        env.YOUTUBE_API_KEY,
      ),
    },
    content: new ContentProcessService(
      db,
      defaultPageHttp(),
      new EmbeddingService(config),
      config,
    ),
    feed: values.feed,
    print: (line) => console.log(line),
  });
} finally {
  await pool.end();
}
