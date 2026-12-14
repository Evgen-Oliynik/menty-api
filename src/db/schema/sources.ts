/** The ERD's sources group: who we gather from and through which feeds. */
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId, timestamptz, updatedAt } from './columns.js';
import { users } from './identity.js';
import { topics } from './topics.js';

export const sourceConnector = pgEnum('source_connector', [
  'rss',
  'youtube_api',
  'podcast_search',
  'reddit_json',
  'other',
]);

export const fetchStatus = pgEnum('fetch_status', [
  'ok',
  'not_modified',
  'failed',
]);

/** Written by `pnpm seed:sources`. Rows are deactivated, never deleted. */
export const sources = pgTable('sources', {
  id: primaryId(),
  key: varchar('key', { length: 32 }).notNull().unique(),
  name: varchar('name', { length: 80 }).notNull(),
  /** A path on this API (`/source-icons/<key>.svg`) when the seed has a file. */
  iconUrl: text('icon_url'),
  homepageUrl: text('homepage_url'),
  defaultEnabled: boolean('default_enabled').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  allowsFullText: boolean('allows_full_text').notNull().default(false),
  createdAt: createdAt(),
});

export const sourceFeeds = pgTable(
  'source_feeds',
  {
    id: primaryId(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    connector: sourceConnector('connector').notNull(),
    locator: text('locator').notNull(),
    topicId: uuid('topic_id').references(() => topics.id),
    language: varchar('language', { length: 8 }),
    fetchIntervalMinutes: integer('fetch_interval_minutes')
      .notNull()
      .default(60),
    isActive: boolean('is_active').notNull().default(true),
    /** A source's front page or all-news feed, not one of its topic feeds. */
    isGeneral: boolean('is_general').notNull().default(false),
    etag: text('etag'),
    lastModified: text('last_modified'),
    lastFetchedAt: timestamptz('last_fetched_at'),
    lastStatus: fetchStatus('last_status'),
    consecutiveFailures: smallint('consecutive_failures').notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex().on(table.connector, table.locator),
    index().on(table.sourceId),
    index().on(table.topicId),
  ],
);

/** Only where the user's choice differs from `sources.default_enabled`. */
export const userSources = pgTable(
  'user_sources',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    enabled: boolean('enabled').notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sourceId] })],
);

/** Units spent per provider per quota day (`America/Los_Angeles`). */
export const apiQuotaUsage = pgTable(
  'api_quota_usage',
  {
    provider: varchar('provider', { length: 32 }).notNull(),
    quotaDate: date('quota_date', { mode: 'string' }).notNull(),
    units: integer('units').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.provider, table.quotaDate] })],
);

/** One fetch of one feed: what it found and how it ended. */
export const ingestRuns = pgTable(
  'ingest_runs',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    sourceFeedId: uuid('source_feed_id')
      .notNull()
      .references(() => sourceFeeds.id),
    startedAt: timestamptz('started_at').notNull(),
    finishedAt: timestamptz('finished_at'),
    status: fetchStatus('status'),
    itemsSeen: integer('items_seen').notNull().default(0),
    itemsNew: integer('items_new').notNull().default(0),
    error: text('error'),
  },
  (table) => [index().on(table.sourceFeedId, table.startedAt)],
);
