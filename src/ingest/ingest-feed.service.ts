import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  authors,
  contentItems,
  contentItemTopics,
  ingestRuns,
  sourceFeeds,
  sources,
  topics,
} from '../db/schema/index.js';
import { CONTENT_PROCESS_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import type { Connector, NormalizedItem } from './connectors/connector.js';
import {
  normalizeUrl,
  titleFingerprint,
  TITLE_DEDUPE_WINDOW_MS,
  urlHash,
} from './dedupe.js';

/** The connector of each `source_connector` value the app can fetch. */
export const CONNECTORS = Symbol('CONNECTORS');
export type ConnectorMap = Partial<Record<string, Connector>>;

export interface FeedRunResult {
  status: 'ok' | 'not_modified' | 'failed';
  itemsSeen: number;
  itemsNew: number;
  error?: string;
}

type FeedRow = typeof sourceFeeds.$inferSelect;
type SourceRow = typeof sources.$inferSelect;

const trim = (text: string | undefined, max: number): string | null =>
  text ? text.slice(0, max) : null;

@Injectable()
export class IngestFeedService {
  private readonly logger = new Logger(IngestFeedService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobQueue,
    @Inject(CONNECTORS) private readonly connectors: ConnectorMap,
  ) {}

  /** Fetches one feed and stores its new items; a failed fetch is recorded, not thrown. Null when the feed does not exist. */
  async run(feedId: string): Promise<FeedRunResult | null> {
    const [row] = await this.db
      .select({ feed: sourceFeeds, source: sources })
      .from(sourceFeeds)
      .innerJoin(sources, eq(sources.id, sourceFeeds.sourceId))
      .where(eq(sourceFeeds.id, feedId));
    if (!row) {
      this.logger.warn(`Feed ${feedId} does not exist`);
      return null;
    }
    const { feed, source } = row;
    const [run] = await this.db
      .insert(ingestRuns)
      .values({ sourceFeedId: feed.id, startedAt: new Date() })
      .returning({ id: ingestRuns.id });

    let summary: FeedRunResult;
    try {
      const connector = this.connectors[feed.connector];
      if (!connector) {
        throw new Error(`No connector for "${feed.connector}"`);
      }
      const result = await connector.fetch(feed, {
        etag: feed.etag,
        lastModified: feed.lastModified,
      });
      let itemsNew = 0;
      if (result.status === 'ok') {
        for (const item of result.items) {
          if (await this.store(feed, source, item)) itemsNew += 1;
        }
      }
      const finishedAt = new Date();
      summary = {
        status: result.status,
        itemsSeen: result.items.length,
        itemsNew,
      };
      await this.db.transaction(async (tx) => {
        await tx
          .update(ingestRuns)
          .set({
            finishedAt,
            status: result.status,
            itemsSeen: result.items.length,
            itemsNew,
          })
          .where(eq(ingestRuns.id, run.id));
        await tx
          .update(sourceFeeds)
          .set({
            ...(result.status === 'ok'
              ? {
                  etag: result.etag ?? null,
                  lastModified: result.lastModified ?? null,
                }
              : {}),
            lastFetchedAt: finishedAt,
            lastStatus: result.status,
            consecutiveFailures: 0,
          })
          .where(eq(sourceFeeds.id, feed.id));
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Feed ${feed.id} failed: ${message}`);
      const finishedAt = new Date();
      summary = { status: 'failed', itemsSeen: 0, itemsNew: 0, error: message };
      await this.db.transaction(async (tx) => {
        await tx
          .update(ingestRuns)
          .set({ finishedAt, status: 'failed', error: message })
          .where(eq(ingestRuns.id, run.id));
        await tx
          .update(sourceFeeds)
          .set({
            lastFetchedAt: finishedAt,
            lastStatus: 'failed',
            consecutiveFailures: sql`${sourceFeeds.consecutiveFailures} + 1`,
          })
          .where(eq(sourceFeeds.id, feed.id));
      });
    }
    if (feed.topicId) {
      await this.db
        .update(topics)
        .set({ lastIngestedAt: new Date() })
        .where(eq(topics.id, feed.topicId));
    }
    return summary;
  }

  /** Stores the item unless it is a duplicate; true when it was inserted. */
  private async store(
    feed: FeedRow,
    source: SourceRow,
    item: NormalizedItem,
  ): Promise<boolean> {
    let canonicalUrl: string;
    try {
      canonicalUrl = normalizeUrl(item.url);
    } catch {
      this.logger.warn(`Skipping an item with a bad URL: ${item.url}`);
      return false;
    }
    const fingerprint = titleFingerprint(item.title);
    const publishedAt = item.publishedAt ?? new Date();

    if (fingerprint) {
      const low = new Date(publishedAt.getTime() - TITLE_DEDUPE_WINDOW_MS);
      const high = new Date(publishedAt.getTime() + TITLE_DEDUPE_WINDOW_MS);
      const stamp = sql`coalesce(${contentItems.publishedAt}, ${contentItems.firstSeenAt})`;
      const [twin] = await this.db
        .select({ id: contentItems.id })
        .from(contentItems)
        .where(
          and(
            eq(contentItems.titleFingerprint, fingerprint),
            isNotNull(stamp),
            gte(stamp, low),
            lte(stamp, high),
          ),
        )
        .limit(1);
      if (twin) return false;
    }

    return this.db.transaction(async (tx) => {
      let authorId: string | null = null;
      if (item.author) {
        const values = {
          sourceId: source.id,
          externalId: item.author.externalId.slice(0, 255),
          name: trim(item.author.name, 200),
          handle: trim(item.author.handle, 100),
          url: item.author.url ?? null,
        };
        const [author] = await tx
          .insert(authors)
          .values(values)
          .onConflictDoUpdate({
            target: [authors.sourceId, authors.externalId],
            set: { name: values.name, handle: values.handle, url: values.url },
          })
          .returning({ id: authors.id });
        authorId = author.id;
      }

      const [inserted] = await tx
        .insert(contentItems)
        .values({
          sourceId: source.id,
          sourceFeedId: feed.id,
          authorId,
          externalId: item.externalId.slice(0, 255),
          canonicalUrl,
          urlHash: urlHash(item.url),
          titleFingerprint: fingerprint,
          format: item.format,
          playerKind: item.playerKind,
          title: item.title,
          summary: item.summary || null,
          imageUrl: item.imageUrl ?? null,
          language: trim(item.language ?? feed.language ?? undefined, 8),
          publishedAt: item.publishedAt ?? null,
          durationSec: item.durationSec ?? null,
          playback: item.playback ?? null,
          status: 'pending',
          extractionStatus:
            item.format !== 'read'
              ? 'not_needed'
              : source.allowsFullText
                ? 'pending'
                : 'not_allowed',
        })
        .onConflictDoNothing()
        .returning({ id: contentItems.id });
      if (!inserted) return false;

      if (feed.topicId) {
        await tx.insert(contentItemTopics).values({
          contentItemId: inserted.id,
          topicId: feed.topicId,
          score: 1,
          method: 'feed_binding',
        });
      }
      await this.jobs.send(
        CONTENT_PROCESS_JOB,
        { contentItemId: inserted.id },
        { tx },
      );
      return true;
    });
  }
}
