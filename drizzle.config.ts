import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

// Variables already set in the environment win over the file.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema',
  out: './drizzle',
  // `db:generate` reads no database, so only `db:migrate` needs the variable.
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
