import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { pgTable, vector } from 'drizzle-orm/pg-core';
import { validateEnv } from '../../src/config/env.js';
import { DB, DbModule, type Db } from '../../src/db/db.module.js';

describe('integration database', () => {
  let app: TestingModule;
  let db: Db;

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
        DbModule,
      ],
    }).compile();
    db = app.get<Db>(DB);
  });

  // Runs the shutdown hook, which ends the pool.
  afterAll(() => app.close());

  it("is this run's own database", async () => {
    const { rows } = await db.execute<{ name: string }>(
      sql`SELECT current_database() AS name`,
    );
    expect(rows[0].name).toMatch(/^menty_test_[0-9a-f]+$/);
  });

  it('runs on Postgres 18 or newer', async () => {
    const { rows } = await db.execute<{ version: number }>(
      sql`SELECT current_setting('server_version_num')::int AS version`,
    );
    expect(rows[0].version).toBeGreaterThanOrEqual(180000);
  });

  it('has the vector extension from the first migration', async () => {
    const { rows } = await db.execute(
      sql`SELECT 1 FROM pg_extension WHERE extname = 'vector'`,
    );
    expect(rows).toHaveLength(1);
  });

  it('round-trips a vector(384) through a temporary table', async () => {
    const embeddings = pgTable('embeddings_tmp', {
      embedding: vector('embedding', { dimensions: 384 }).notNull(),
    });
    // Exact in float4, which is what pgvector stores.
    const embedding = Array.from({ length: 384 }, (_, i) => i / 8);

    // A temporary table lives in one session, so one connection throughout.
    const rows = await db.transaction(async (tx) => {
      await tx.execute(
        sql`CREATE TEMPORARY TABLE embeddings_tmp (embedding vector(384) NOT NULL) ON COMMIT DROP`,
      );
      await tx.insert(embeddings).values({ embedding });
      return tx.select().from(embeddings);
    });

    expect(rows).toEqual([{ embedding }]);
  });

  it('generates version-7 UUIDs with uuidv7()', async () => {
    const { rows } = await db.execute<{ version: number }>(
      sql`SELECT uuid_extract_version(uuidv7()) AS version`,
    );
    expect(rows[0].version).toBe(7);
  });
});
