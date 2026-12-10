import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  contentItems,
  sourceFeeds,
  sources,
  topics,
} from '../db/schema/index.js';
import { BACKFILL_SETTLE_JOB, TOPIC_READY_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { IngestFeedService } from './ingest-feed.service.js';

const SETTLE_DELAY_SEC = 15;
/** How long after its fetches a topic waits for its items at most. */
const SETTLE_LIMIT_MS = 5 * 60_000;

@Injectable()
export class BackfillTopicService {
  private readonly logger = new Logger(BackfillTopicService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobQueue,
    private readonly feeds: IngestFeedService,
  ) {}

  /**
   * Fetches every active feed of the topic, then leaves it to `settle` (or marks it `failed` when every
   * feed failed). Anything thrown also marks it `failed`, so the tick retries it, and is rethrown to fail the job.
   */
  async run(topicId: string): Promise<void> {
    try {
      // A retry starts from `failed`: hold the topic so the tick leaves it alone.
      await this.db
        .update(topics)
        .set({ ingestStatus: 'backfilling' })
        .where(eq(topics.id, topicId));
      await this.backfill(topicId);
    } catch (error) {
      await this.db
        .update(topics)
        .set({ ingestStatus: 'failed' })
        .where(eq(topics.id, topicId));
      throw error;
    }
  }

  private async backfill(topicId: string): Promise<void> {
    const bound = await this.db
      .select({ id: sourceFeeds.id })
      .from(sourceFeeds)
      .innerJoin(sources, eq(sources.id, sourceFeeds.sourceId))
      .where(
        and(
          eq(sourceFeeds.topicId, topicId),
          eq(sourceFeeds.isActive, true),
          eq(sources.isActive, true),
        ),
      );

    let succeeded = 0;
    for (const feed of bound) {
      const result = await this.feeds.run(feed.id);
      if (result && result.status !== 'failed') succeeded += 1;
    }

    if (bound.length > 0 && succeeded === 0) {
      this.logger.warn(`Every feed of topic ${topicId} failed`);
      await this.db
        .update(topics)
        .set({ ingestStatus: 'failed' })
        .where(eq(topics.id, topicId));
      return;
    }
    await this.settleLater(topicId, new Date().toISOString());
  }

  /**
   * Marks a fetched topic `ready` and announces it once none of its items is `pending`, or the time
   * limit since `fetchedAt` has passed; otherwise looks again later. Anything thrown is rethrown; on the
   * `lastAttempt` it also marks the topic `failed`, so the tick retries it.
   */
  async settle(
    topicId: string,
    fetchedAt: string,
    { lastAttempt = false }: { lastAttempt?: boolean } = {},
  ): Promise<void> {
    try {
      await this.trySettle(topicId, fetchedAt);
    } catch (error) {
      if (lastAttempt) {
        this.logger.error(`Settling topic ${topicId} gave up`, error);
        await this.db
          .update(topics)
          .set({ ingestStatus: 'failed' })
          .where(
            and(eq(topics.id, topicId), eq(topics.ingestStatus, 'backfilling')),
          );
      }
      throw error;
    }
  }

  private async trySettle(topicId: string, fetchedAt: string): Promise<void> {
    if (Date.now() - Date.parse(fetchedAt) < SETTLE_LIMIT_MS) {
      const pending = await this.db
        .select({ id: contentItems.id })
        .from(contentItems)
        .innerJoin(sourceFeeds, eq(sourceFeeds.id, contentItems.sourceFeedId))
        .where(
          and(
            eq(sourceFeeds.topicId, topicId),
            eq(contentItems.status, 'pending'),
          ),
        )
        .limit(1);
      if (pending.length > 0) {
        await this.settleLater(topicId, fetchedAt);
        return;
      }
    }
    await this.db.transaction(async (tx) => {
      const settled = await tx
        .update(topics)
        .set({ ingestStatus: 'ready', backfilledAt: new Date() })
        .where(
          and(eq(topics.id, topicId), eq(topics.ingestStatus, 'backfilling')),
        )
        .returning({ id: topics.id });
      if (settled.length > 0) {
        await this.jobs.send(TOPIC_READY_JOB, { topicId }, { tx });
      }
    });
  }

  private async settleLater(topicId: string, fetchedAt: string): Promise<void> {
    await this.jobs.send(
      BACKFILL_SETTLE_JOB,
      { topicId, fetchedAt },
      { singletonKey: topicId, startAfterSec: SETTLE_DELAY_SEC },
    );
  }
}
