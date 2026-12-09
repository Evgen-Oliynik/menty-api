/** The ERD's content group: the shared pool of items, not per user. */
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  uniqueIndex,
  uuid,
  varchar,
  char,
  vector,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamptz, updatedAt } from './columns.js';
import { contentFormat } from './enums.js';
import { sourceFeeds, sources } from './sources.js';
import { topics } from './topics.js';

export const playerKind = pgEnum('player_kind', [
  'reader',
  'viewer',
  'listener',
  'external',
]);

export const contentStatus = pgEnum('content_status', [
  'pending',
  'ready',
  'rejected',
  'removed',
]);

export const extractionStatus = pgEnum('extraction_status', [
  'not_needed',
  'pending',
  'extracted',
  'failed',
  'not_allowed',
]);

export const topicLinkMethod = pgEnum('topic_link_method', [
  'source_tag',
  'feed_binding',
  'embedding',
  'llm',
]);

export const authors = pgTable(
  'authors',
  {
    id: primaryId(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    externalId: varchar('external_id', { length: 255 }).notNull(),
    name: varchar('name', { length: 200 }),
    handle: varchar('handle', { length: 100 }),
    url: text('url'),
    avatarUrl: text('avatar_url'),
  },
  (table) => [uniqueIndex().on(table.sourceId, table.externalId)],
);

export const contentItems = pgTable(
  'content_items',
  {
    id: primaryId(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    /** Through which feed the item was first found. */
    sourceFeedId: uuid('source_feed_id').references(() => sourceFeeds.id),
    authorId: uuid('author_id').references(() => authors.id),
    /** guid / videoId / episode id. */
    externalId: varchar('external_id', { length: 255 }),
    canonicalUrl: text('canonical_url').notNull(),
    /** SHA-256 of the normalised URL. */
    urlHash: char('url_hash', { length: 64 }).notNull().unique(),
    /** SHA-256 of the folded title, to catch one story under two URLs. */
    titleFingerprint: char('title_fingerprint', { length: 64 }),
    format: contentFormat('format').notNull(),
    playerKind: playerKind('player_kind').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    imageUrl: text('image_url'),
    language: varchar('language', { length: 8 }),
    publishedAt: timestamptz('published_at'),
    durationSec: integer('duration_sec'),
    readingTimeSec: integer('reading_time_sec'),
    playback: jsonb('playback'),
    status: contentStatus('status').notNull().default('pending'),
    extractionStatus: extractionStatus('extraction_status')
      .notNull()
      .default('not_needed'),
    /** Input: `passage: ` + title + summary, at most 512 tokens. */
    embedding: vector('embedding', { dimensions: 384 }),
    embeddingModel: varchar('embedding_model', { length: 64 }),
    qualityScore: real('quality_score'),
    firstSeenAt: timestamptz('first_seen_at').notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex().on(table.sourceId, table.externalId),
    index().on(table.status, table.publishedAt),
    index().on(table.titleFingerprint),
    // The HNSW index on `embedding` (vector_cosine_ops) is written by hand in the migration.
  ],
);

export const contentItemTopics = pgTable(
  'content_item_topics',
  {
    contentItemId: uuid('content_item_id')
      .notNull()
      .references(() => contentItems.id),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topics.id),
    score: real('score').notNull(),
    method: topicLinkMethod('method').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.contentItemId, table.topicId] }),
    index().on(table.topicId, table.score),
  ],
);

/** Large bodies live apart so `content_items` stays small. */
export const contentBodies = pgTable('content_bodies', {
  contentItemId: uuid('content_item_id')
    .primaryKey()
    .references(() => contentItems.id),
  /** Sanitised HTML for the Reader. */
  html: text('html'),
  /** Plain text for chunks and RAG. */
  text: text('text').notNull(),
  wordCount: integer('word_count'),
  /** `readability@x.y`, `transcript`, `show_notes`. */
  extractor: varchar('extractor', { length: 32 }),
  extractedAt: timestamptz('extracted_at').notNull().defaultNow(),
});
