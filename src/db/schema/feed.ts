/**
 * The ERD's feed group: each user's feed per day, what they did with it and
 * what they saved.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  smallint,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId, timestamptz, updatedAt } from './columns.js';
import { contentItems } from './content.js';
import { users } from './identity.js';
import { topics } from './topics.js';

export const feedTrigger = pgEnum('feed_trigger', [
  'scheduled',
  'topics_changed',
]);

export const feedStatus = pgEnum('feed_status', [
  'scheduled',
  'generating',
  'ready',
  'failed',
]);

export const feedItemKind = pgEnum('feed_item_kind', [
  'content',
  'practice',
  'poll',
]);

export const feedItemState = pgEnum('feed_item_state', [
  'unseen',
  'seen',
  'done',
  'hidden',
]);

export const feeds = pgTable(
  'feeds',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The user's calendar day this feed is for. */
    localDate: date('local_date', { mode: 'string' }).notNull(),
    version: smallint('version').notNull().default(1),
    trigger: feedTrigger('trigger').notNull(),
    status: feedStatus('status').notNull().default('scheduled'),
    itemLimit: smallint('item_limit').notNull(),
    topicsSnapshot: uuid('topics_snapshot').array(),
    algorithmVersion: varchar('algorithm_version', { length: 32 }),
    generatedAt: timestamptz('generated_at'),
    supersededAt: timestamptz('superseded_at'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex().on(table.userId, table.localDate, table.version),
    // One active feed per user and day.
    uniqueIndex('feeds_active_index')
      .on(table.userId, table.localDate)
      .where(sql`${table.supersededAt} is null`),
  ],
);

export const feedItems = pgTable(
  'feed_items',
  {
    id: primaryId(),
    feedId: uuid('feed_id')
      .notNull()
      .references(() => feeds.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    kind: feedItemKind('kind').notNull(),
    contentItemId: uuid('content_item_id').references(() => contentItems.id),
    /** No foreign key until the `practices` table exists. */
    practiceId: uuid('practice_id'),
    /** No foreign key until the `polls` table exists. */
    pollId: uuid('poll_id'),
    topicId: uuid('topic_id').references(() => topics.id),
    reason: text('reason'),
    score: real('score'),
    state: feedItemState('state').notNull().default('unseen'),
    seenAt: timestamptz('seen_at'),
    doneAt: timestamptz('done_at'),
    hiddenAt: timestamptz('hidden_at'),
  },
  (table) => [
    uniqueIndex().on(table.feedId, table.position),
    uniqueIndex().on(table.feedId, table.contentItemId),
    index().on(table.contentItemId),
    check(
      'feed_items_content_check',
      sql`${table.kind} <> 'content' or ${table.contentItemId} is not null`,
    ),
  ],
);

export const interactionType = pgEnum('interaction_type', [
  'impression',
  'open',
  'done',
  'save',
  'unsave',
  'hide',
  'open_original',
  'share',
]);

/** Append-only: the signal for ranking and, later, for the topic weights. */
export const contentInteractions = pgTable(
  'content_interactions',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedByDefaultAsIdentity(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contentItemId: uuid('content_item_id')
      .notNull()
      .references(() => contentItems.id),
    feedItemId: uuid('feed_item_id').references(() => feedItems.id, {
      onDelete: 'cascade',
    }),
    type: interactionType('type').notNull(),
    meta: jsonb('meta'),
    createdAt: createdAt(),
  },
  (table) => [
    index().on(table.userId, table.createdAt),
    index().on(table.contentItemId, table.type),
  ],
);

export const savedItems = pgTable(
  'saved_items',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contentItemId: uuid('content_item_id').references(() => contentItems.id),
    /** No foreign key until the `practices` table exists. */
    practiceId: uuid('practice_id'),
    savedAt: timestamptz('saved_at').notNull().defaultNow(),
  },
  (table) => [
    index().on(table.userId, table.savedAt),
    uniqueIndex('saved_items_content_index')
      .on(table.userId, table.contentItemId)
      .where(sql`${table.contentItemId} is not null`),
    uniqueIndex('saved_items_practice_index')
      .on(table.userId, table.practiceId)
      .where(sql`${table.practiceId} is not null`),
    check(
      'saved_items_one_target_check',
      sql`num_nonnulls(${table.contentItemId}, ${table.practiceId}) = 1`,
    ),
  ],
);

/** Where the user stopped in a video or podcast, to continue from there. */
export const playbackProgress = pgTable(
  'playback_progress',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contentItemId: uuid('content_item_id').references(() => contentItems.id),
    /** No foreign key until the `practices` table exists. */
    practiceId: uuid('practice_id'),
    positionSec: integer('position_sec').notNull().default(0),
    completedAt: timestamptz('completed_at'),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('playback_progress_content_index')
      .on(table.userId, table.contentItemId)
      .where(sql`${table.contentItemId} is not null`),
  ],
);
