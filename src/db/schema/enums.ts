/**
 * Enums more than one ERD group uses. Kept apart from the group files, which
 * would otherwise import each other in a cycle.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

export const contentFormat = pgEnum('content_format', [
  'read',
  'watch',
  'listen',
]);

export const scrollCategory = pgEnum('scroll_category', [
  'news',
  'social',
  'work_chats',
  'games',
]);

export const phoneTimeEstimate = pgEnum('phone_time_estimate', [
  'under_2h',
  'h2_4',
  'h4_6',
  'h6_plus',
  'not_sure',
]);
