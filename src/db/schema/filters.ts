/** Hidden content filters, part of the ERD's feed group. */
import {
  boolean,
  pgTable,
  real,
  text,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId } from './columns.js';

/**
 * Hidden concepts that hide posts from the feed; nobody follows or sees them.
 * Written only by `pnpm seed:filters`. Rows are deactivated, never deleted.
 */
export const contentFilters = pgTable('content_filters', {
  id: primaryId(),
  key: varchar('key', { length: 32 }).notNull().unique(),
  /** The text of the embedding. */
  description: text('description').notNull(),
  /** A post at least this similar to the filter is hidden. */
  threshold: real('threshold').notNull(),
  embedding: vector('embedding', { dimensions: 384 }),
  embeddingModel: varchar('embedding_model', { length: 64 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});
