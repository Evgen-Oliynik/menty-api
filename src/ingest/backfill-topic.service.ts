import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { sourceFeeds, sources, topics } from '../db/schema/index.js';
import { TOPIC_READY_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { IngestFeedService } from './ingest-feed.service.js';

@Injectable()
export class BackfillTopicService {
  private readonly logger = new Logger(BackfillTopicService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobQueue,
    private readonly feeds: IngestFeedService,
  ) {}

  /**
   * Fetches every active feed of the topic, then marks it `ready` (or `failed` when every feed failed).
   * Anything thrown also marks it `failed`, so the tick retries it, and is rethrown to fail the job.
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

    const failed = bound.length > 0 && succeeded === 0;
    if (failed) {
      this.logger.warn(`Every feed of topic ${topicId} failed`);
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(topics)
        .set(
          failed
            ? { ingestStatus: 'failed' }
            : { ingestStatus: 'ready', backfilledAt: new Date() },
        )
        .where(eq(topics.id, topicId));
      if (!failed) {
        await this.jobs.send(TOPIC_READY_JOB, { topicId }, { tx });
      }
    });
  }
}
