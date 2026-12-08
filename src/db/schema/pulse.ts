/** The ERD's pulse group: usage, limits and Balance. */
import { integer, pgEnum, pgTable, unique, uuid } from 'drizzle-orm/pg-core';
import { primaryId, updatedAt } from './columns.js';
import { users } from './identity.js';

export const limitScope = pgEnum('limit_scope', [
  'feed',
  'read',
  'watch',
  'listen',
]);

export const usageLimits = pgTable(
  'usage_limits',
  {
    id: primaryId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    scope: limitScope('scope').notNull(),
    dailySeconds: integer('daily_seconds').notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [unique().on(table.userId, table.scope)],
);
