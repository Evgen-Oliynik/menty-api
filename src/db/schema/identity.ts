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
  unique,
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

export const authProvider = pgEnum('auth_provider', [
  'apple',
  'google',
  'email',
]);

/** A way to sign in to a user: a provider and that provider's ID for them. */
export const authIdentities = pgTable(
  'auth_identities',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: authProvider('provider').notNull(),
    /** Apple's or Google's `sub`, or the normalised email. */
    providerUserId: varchar('provider_user_id', { length: 255 }).notNull(),
    email: varchar('email', { length: 320 }),
    emailVerified: boolean('email_verified').notNull().default(false),
    /** Apple's, used only to revoke it on delete. NULL for other providers. */
    providerRefreshToken: text('provider_refresh_token'),
    createdAt: createdAt(),
    lastUsedAt: timestamptz('last_used_at'),
  },
  (table) => [
    unique().on(table.provider, table.providerUserId),
    index().on(table.userId),
  ],
);

/** One row per sign-in code sent by email. Only the hash of a code is kept. */
export const emailOtps = pgTable(
  'email_otps',
  {
    id: primaryId(),
    email: varchar('email', { length: 320 }).notNull(),
    codeHash: varchar('code_hash', { length: 128 }).notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    /** Wrong tries. */
    attempts: smallint('attempts').notNull().default(0),
    consumedAt: timestamptz('consumed_at'),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.email, table.createdAt)],
);

export const devices = pgTable(
  'devices',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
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
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id').references(() => devices.id),
    refreshTokenHash: varchar('refresh_token_hash', { length: 128 })
      .notNull()
      .unique(),
    createdAt: createdAt(),
    lastUsedAt: timestamptz('last_used_at').notNull().defaultNow(),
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
    .references(() => users.id, { onDelete: 'cascade' }),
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
      .references(() => users.id, { onDelete: 'cascade' }),
    questionKey: varchar('question_key', { length: 48 }).notNull(),
    answer: jsonb('answer').notNull(),
    answeredAt: timestamptz('answered_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questionKey] })],
);
