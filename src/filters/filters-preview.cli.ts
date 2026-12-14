/**
 * `pnpm filters:preview [--general]`: shows what each feed filter's threshold,
 * or the general-news one, lets through on the database's items. Reads only.
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { envSchema } from '../config/env.js';
import * as schema from '../db/schema/index.js';
import { previewFilters, previewGeneral } from './filters-preview.js';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
// Only what the command needs, so it runs without the app's other variables.
const env = envSchema
  .pick({ DATABASE_URL: true, GENERAL_NEWS_TOPIC_THRESHOLD: true })
  .parse(process.env);
const { values } = parseArgs({ options: { general: { type: 'boolean' } } });

const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});
try {
  const db = drizzle({ client: pool, schema });
  const print = (line: string) => console.log(line);
  if (values.general) {
    await previewGeneral(db, env.GENERAL_NEWS_TOPIC_THRESHOLD, print);
  } else {
    await previewFilters(db, print);
  }
} finally {
  await pool.end();
}
