/** `pnpm seed:filters`: makes the database's filters match `seeds/filters.json`. */
import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { envSchema } from '../../config/env.js';
import * as schema from '../../db/schema/index.js';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';
import { EmbeddingService } from '../../embedding/embedding.service.js';
import { defaultSeedsDir } from '../../topics/seeds-dir.js';
import { readFilters } from './read-filters.js';
import { seedFilters } from './seed-filters.js';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');
// The one variable the command needs, so it runs without the app's others.
const url = envSchema.shape.DATABASE_URL.safeParse(process.env.DATABASE_URL);
if (!url.success) throw new Error('DATABASE_URL is missing or invalid');
const provider = envSchema.shape.EMBEDDING_PROVIDER.safeParse(
  process.env.EMBEDDING_PROVIDER,
);
if (!provider.success) {
  throw new Error('EMBEDDING_PROVIDER is missing or invalid');
}
const embedder = new EmbeddingService({
  get: () => provider.data,
} as unknown as ConfigService<Env, true>);

// Read first: a broken file fails before anything touches the database.
const filters = await readFilters(defaultSeedsDir);

const pool = new pg.Pool({
  connectionString: url.data,
  connectionTimeoutMillis: 5_000,
});
try {
  const { added, updated, deactivated, embedded } = await seedFilters(
    drizzle({ client: pool, schema }),
    filters,
    embedder,
  );
  console.log(
    `Filters: ${added} added, ${updated} updated, ${deactivated} deactivated, ${embedded} embedded`,
  );
} finally {
  await pool.end();
}
