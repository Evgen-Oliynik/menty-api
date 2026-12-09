/**
 * Vitest `globalSetup`: a fresh, migrated database for this run, dropped by the
 * returned teardown. It runs apart from the tests, so it imports no project
 * sources.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export default async function setup(): Promise<() => Promise<void>> {
  // The first value wins: the shell, then `.env`, then the safe local values of
  // `.env.example`, so a `.env` that predates a variable still runs the tests.
  for (const file of ['.env', '.env.example']) {
    const path = join(import.meta.dirname, '../..', file);
    if (existsSync(path)) process.loadEnvFile(path);
  }

  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
  if (!adminUrl) throw new Error('TEST_DATABASE_ADMIN_URL is not set');

  const name = `menty_test_${randomBytes(6).toString('hex')}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;

  await asAdmin(adminUrl, `CREATE DATABASE ${name}`);
  const drop = () =>
    asAdmin(adminUrl, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

  const client = new pg.Client({ connectionString: url.href });
  try {
    await client.connect();
    await migrate(drizzle({ client }), {
      migrationsFolder: join(import.meta.dirname, '../../drizzle'),
    });
    await client.end();
  } catch (error) {
    // No teardown is returned when the setup throws.
    await client.end();
    await drop();
    throw error;
  }

  process.env.DATABASE_URL = url.href;
  // No model download in tests, whatever `.env` says.
  process.env.EMBEDDING_PROVIDER = 'fake';
  return drop;
}

async function asAdmin(adminUrl: string, statement: string): Promise<void> {
  const client = new pg.Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 5_000,
  });
  try {
    await client.connect();
  } catch (error) {
    // The server answered and refused (password, database): say what it said.
    if (error instanceof pg.DatabaseError) throw error;
    // `host` only: the URL carries the password.
    throw new Error(
      `Postgres is not reachable at ${new URL(adminUrl).host}; run \`docker compose up -d db\``,
      { cause: error },
    );
  }
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
