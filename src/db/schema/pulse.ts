/** The ERD's pulse group: usage, limits and Balance. */
import {
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamptz, updatedAt } from './columns.js';
import { contentItems } from './content.js';
import { contentFormat } from './enums.js';
import { feedItems } from './feed.js';
import { devices, users } from './identity.js';

export const usageSurface = pgEnum('usage_surface', [
  'feed',
  'reader',
  'viewer',
  'listener',
  'calm',
  'talk',
]);

export const limitScope = pgEnum('limit_scope', [
  'feed',
  'read',
  'watch',
  'listen',
]);

/** One continuous visit to a surface; its heartbeats update the same row. */
export const usageSessions = pgTable(
  'usage_sessions',
  {
    id: primaryId(),
    clientSessionId: uuid('client_session_id').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id').references(() => devices.id),
    surface: usageSurface('surface').notNull(),
    format: contentFormat('format'),
    contentItemId: uuid('content_item_id').references(() => contentItems.id),
    /** No foreign key until the `practices` table exists. */
    practiceId: uuid('practice_id'),
    feedItemId: uuid('feed_item_id').references(() => feedItems.id),
    /** The user's calendar day the session started on. */
    localDate: date('local_date', { mode: 'string' }).notNull(),
    startedAt: timestamptz('started_at').notNull(),
    lastHeartbeatAt: timestamptz('last_heartbeat_at').notNull(),
    endedAt: timestamptz('ended_at'),
    activeSeconds: integer('active_seconds').notNull().default(0),
  },
  (table) => [index().on(table.userId, table.localDate)],
);

export const usageLimits = pgTable(
  'usage_limits',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scope: limitScope('scope').notNull(),
    dailySeconds: integer('daily_seconds').notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [unique().on(table.userId, table.scope)],
);
