/** The ERD's topics group: the curated catalog and who follows what. */
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId } from './columns.js';
import { users } from './identity.js';

export const userTopicOrigin = pgEnum('user_topic_origin', [
  'onboarding',
  'manual',
  'inferred',
]);

/** Written only by `pnpm seed:topics`. Rows are deactivated, never deleted. */
export const topics = pgTable(
  'topics',
  {
    id: primaryId(),
    slug: varchar('slug', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 80 }).notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => topics.id),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.parentId)],
);

export const userTopics = pgTable(
  'user_topics',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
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
