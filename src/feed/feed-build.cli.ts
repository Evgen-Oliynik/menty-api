/**
 * `pnpm feed:build --user <id>`: rebuilds one user's feed for today and prints
 * each item's score and reason, for tuning the ranking by hand.
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { envSchema } from '../config/env.js';
import * as schema from '../db/schema/index.js';
import { runFeedBuild } from './feed-build-run.js';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
// The one variable the command needs, so it runs without the app's others.
const url = envSchema.shape.DATABASE_URL.safeParse(process.env.DATABASE_URL);
if (!url.success) throw new Error('DATABASE_URL is missing or invalid');
const { values } = parseArgs({ options: { user: { type: 'string' } } });
if (!values.user) throw new Error('Usage: pnpm feed:build --user <id>');

const pool = new pg.Pool({
  connectionString: url.data,
  connectionTimeoutMillis: 5_000,
});
try {
  await runFeedBuild({
    db: drizzle({ client: pool, schema }),
    userId: values.user,
    print: (line) => console.log(line),
  });
} finally {
  await pool.end();
}
