/**
 * `pnpm feed:build --user <id>`: rebuilds one user's feed for today and prints
 * each item's score and reason, for tuning the ranking by hand.
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { type Env, envSchema } from '../config/env.js';
import * as schema from '../db/schema/index.js';
import { runFeedBuild } from './feed-build-run.js';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
// Only what the command needs, so it runs without the app's other variables.
const env = envSchema
  .pick({ DATABASE_URL: true, GENERAL_NEWS_TOPIC_THRESHOLD: true })
  .parse(process.env);
const config = {
  get: (key: keyof typeof env) => env[key],
} as unknown as ConfigService<Env, true>;
const { values } = parseArgs({ options: { user: { type: 'string' } } });
if (!values.user) throw new Error('Usage: pnpm feed:build --user <id>');

const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});
try {
  await runFeedBuild({
    db: drizzle({ client: pool, schema }),
    config,
    userId: values.user,
    print: (line) => console.log(line),
  });
} finally {
  await pool.end();
}
