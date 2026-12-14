/** The ERD's identity group: who the user is and how they are signed in. */
import {
  boolean,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  time,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId, timestamptz, updatedAt } from './columns.js';
import { contentFormat, phoneTimeEstimate, scrollCategory } from './enums.js';

export const devicePlatform = pgEnum('device_platform', ['ios', 'android']);

/** Q4. `not_sure` is no goal, so it is NULL rather than a value. */
export const wellbeingGoal = pgEnum('wellbeing_goal', [
  'sleep',
  'anxiety',
  'focus',
]);

export const users = pgTable('users', {
  id: primaryId(),
  displayName: varchar('display_name', { length: 80 }),
  avatarUrl: text('avatar_url'),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  locale: varchar('locale', { length: 16 }).notNull().default('en'),
  isAnonymous: boolean('is_anonymous').notNull().default(true),
  onboardingCompletedAt: timestamptz('onboarding_completed_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: timestamptz('deleted_at'),
});

export const devices = pgTable(
  'devices',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    platform: devicePlatform('platform').notNull(),
    pushToken: text('push_token').unique(),
    appVersion: varchar('app_version', { length: 32 }),
    osVersion: varchar('os_version', { length: 32 }),
    createdAt: createdAt(),
    lastSeenAt: timestamptz('last_seen_at'),
  },
  (table) => [index().on(table.userId)],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    refreshTokenHash: varchar('refresh_token_hash', { length: 128 })
      .notNull()
      .unique(),
    createdAt: createdAt(),
    expiresAt: timestamptz('expires_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
  },
  (table) => [index().on(table.userId)],
);

/**
 * The refresh token hashes a session has rotated away. Presenting one again
 * means the token was copied, except for a short retry of the latest one.
 */
export const authRotatedTokens = pgTable(
  'auth_rotated_tokens',
  {
    tokenHash: varchar('token_hash', { length: 128 }).primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => authSessions.id, { onDelete: 'cascade' }),
    rotatedAt: timestamptz('rotated_at').notNull().defaultNow(),
  },
  (table) => [index().on(table.sessionId)],
);

/** One row per user, created with the user. Times are in the user's zone. */
export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  feedMaxItems: smallint('feed_max_items').notNull().default(30),
  feedDeliveryTime: time('feed_delivery_time').notNull().default('18:00'),
  quietHoursStart: time('quiet_hours_start').default('23:00'),
  quietHoursEnd: time('quiet_hours_end').default('08:00'),
  readerTextScale: real('reader_text_scale').notNull().default(1),
  preferredFormats: contentFormat('preferred_formats').array(),
  drainCategories: scrollCategory('drain_categories').array(),
  phoneTimeEstimate: phoneTimeEstimate('phone_time_estimate'),
  wellbeingGoal: wellbeingGoal('wellbeing_goal'),
  updatedAt: updatedAt(),
});

export const onboardingAnswers = pgTable(
  'onboarding_answers',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    questionKey: varchar('question_key', { length: 48 }).notNull(),
    answer: jsonb('answer').notNull(),
    answeredAt: timestamptz('answered_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questionKey] })],
);
