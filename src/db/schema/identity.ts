/** The ERD's identity group: who the user is and how they are signed in. */
import {
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAt, primaryId, timestamptz } from './columns.js';

export const devicePlatform = pgEnum('device_platform', ['ios', 'android']);

export const users = pgTable('users', {
  id: primaryId(),
  displayName: varchar('display_name', { length: 80 }),
  avatarUrl: text('avatar_url'),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  locale: varchar('locale', { length: 16 }).notNull().default('en'),
  isAnonymous: boolean('is_anonymous').notNull().default(true),
  onboardingCompletedAt: timestamptz('onboarding_completed_at'),
  createdAt: createdAt(),
  updatedAt: timestamptz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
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
