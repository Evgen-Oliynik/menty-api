/** `pnpm seed:sources`: makes the database's sources match `seeds/sources.json`. */
import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { envSchema } from '../../config/env.js';
import * as schema from '../../db/schema/index.js';
import { defaultSeedsDir } from '../../topics/seeds-dir.js';
import { readSources } from './read-sources.js';
import { seedSources } from './seed-sources.js';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
// The one variable the command needs, so it runs without the app's others.
const url = envSchema.shape.DATABASE_URL.safeParse(process.env.DATABASE_URL);
if (!url.success) throw new Error('DATABASE_URL is missing or invalid');

// Read first: a broken file fails before anything touches the database.
const seed = await readSources(defaultSeedsDir);

const pool = new pg.Pool({
  connectionString: url.data,
  connectionTimeoutMillis: 5_000,
});
try {
  const r = await seedSources(
    drizzle({ client: pool, schema }),
    seed,
    defaultSeedsDir,
  );
  console.log(
    `Sources: ${r.sourcesAdded} added, ${r.sourcesUpdated} updated, ${r.sourcesDeactivated} deactivated. ` +
      `Feeds: ${r.feedsAdded} added, ${r.feedsUpdated} updated, ${r.feedsDeactivated} deactivated`,
  );
} finally {
  await pool.end();
}
