/** The ERD's topics group: the curated catalog and who follows what. */
import {
  boolean,
  index,
  integer,
  text,
  vector,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId, timestamptz } from './columns.js';
import { users } from './identity.js';

export const userTopicOrigin = pgEnum('user_topic_origin', [
  'onboarding',
  'manual',
  'inferred',
]);

export const topicIngestStatus = pgEnum('topic_ingest_status', [
  'new',
  'backfilling',
  'ready',
  'failed',
]);

/** Written only by `pnpm seed:topics`. Rows are deactivated, never deleted. */
export const topics = pgTable(
  'topics',
  {
    id: primaryId(),
    slug: varchar('slug', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 80 }).notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => topics.id),
    /** Text for the embedding and for the chat prompt. */
    description: text('description'),
    embedding: vector('embedding', { dimensions: 384 }),
    embeddingModel: varchar('embedding_model', { length: 64 }),
    isActive: boolean('is_active').notNull().default(true),
    ingestStatus: topicIngestStatus('ingest_status').notNull().default('new'),
    backfilledAt: timestamptz('backfilled_at'),
    lastIngestedAt: timestamptz('last_ingested_at'),
    /** Denormalized count of `user_topics` rows. */
    followersCount: integer('followers_count').notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [
    index().on(table.parentId),
    index().on(table.ingestStatus, table.followersCount),
  ],
);

export const userTopics = pgTable(
  'user_topics',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topics.id),
    weight: real('weight').notNull().default(1),
    origin: userTopicOrigin('origin').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.topicId] }),
    index().on(table.topicId),
  ],
);
