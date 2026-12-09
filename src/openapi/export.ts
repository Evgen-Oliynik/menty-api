import { NestFactory } from '@nestjs/core';
import { createDocument } from './document.js';

/**
 * The OpenAPI document as the text of `openapi.json`: sorted keys, so equal
 * APIs give equal bytes. Needs no server and no database.
 */
export async function exportOpenApi(): Promise<string> {
  // Importing AppModule validates the environment. Nothing here connects or
  // listens, so any valid value does where none is set.
  process.env.NODE_ENV ??= 'production';
  process.env.PORT ??= '3000';
  process.env.DATABASE_URL ??= 'postgres://unused@127.0.0.1:1/unused';
  process.env.JWT_SECRET ??= 'unused'.repeat(6);
  process.env.JOBS_ENABLED ??= 'false';
  process.env.EMBEDDING_PROVIDER ??= 'fake';
  const { AppModule } = await import('../app.module.js');

  // Preview mode reads the modules' metadata and instantiates no provider.
  const app = await NestFactory.create(AppModule, {
    preview: true,
    abortOnError: false,
    logger: false,
  });
  return `${JSON.stringify(sortKeys(createDocument(app)), null, 2)}\n`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, child]) => [key, sortKeys(child)]),
  );
}
