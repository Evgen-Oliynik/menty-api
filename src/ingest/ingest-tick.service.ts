import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { sourceFeeds, sources, topics } from '../db/schema/index.js';
import { BACKFILL_TOPIC_JOB, FETCH_FEED_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { isDue } from './due.js';

@Injectable()
export class IngestTickService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobQueue,
  ) {}

  /** Enqueues every due feed, and the backfill of each followed topic whose last one failed. */
  async tick(now = new Date()): Promise<{ feeds: number; topics: number }> {
    const rows = await this.db
      .select({
        id: sourceFeeds.id,
        connector: sourceFeeds.connector,
        locator: sourceFeeds.locator,
        fetchIntervalMinutes: sourceFeeds.fetchIntervalMinutes,
        consecutiveFailures: sourceFeeds.consecutiveFailures,
        lastFetchedAt: sourceFeeds.lastFetchedAt,
        topicFollowers: topics.followersCount,
      })
      .from(sourceFeeds)
      .innerJoin(sources, eq(sources.id, sourceFeeds.sourceId))
      .leftJoin(topics, eq(topics.id, sourceFeeds.topicId))
      .where(and(eq(sourceFeeds.isActive, true), eq(sources.isActive, true)));
    const due = rows.filter((row) => isDue(row, now));
    for (const feed of due) {
      await this.jobs.send(
        FETCH_FEED_JOB,
        { feedId: feed.id },
        { singletonKey: feed.id },
      );
    }

    const failed = await this.db
      .select({ id: topics.id })
      .from(topics)
      .where(
        and(
          eq(topics.ingestStatus, 'failed'),
          gt(topics.followersCount, 0),
          eq(topics.isActive, true),
        ),
      );
    for (const topic of failed) {
      // `backfilling` keeps the next tick from queuing the topic twice.
      await this.db.transaction(async (tx) => {
        await tx
          .update(topics)
          .set({ ingestStatus: 'backfilling' })
          .where(eq(topics.id, topic.id));
        await this.jobs.send(
          BACKFILL_TOPIC_JOB,
          { topicId: topic.id },
          { singletonKey: topic.id, tx },
        );
      });
    }
    return { feeds: due.length, topics: failed.length };
  }
}
