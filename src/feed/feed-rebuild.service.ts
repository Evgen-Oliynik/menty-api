import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, isNull, lt } from 'drizzle-orm';
import { localDate } from '../common/time/local-date.js';
import { DB, type Db } from '../db/db.module.js';
import { feeds, topics, users, userTopics } from '../db/schema/index.js';
import { FEED_REBUILD_JOB } from '../jobs/job-names.js';
import { JobQueue, type JobTx } from '../jobs/job-queue.js';
import { FeedBuilder } from './feed-builder.js';

/** FR-19: today's feed is rebuilt this long after the last change. */
const REBUILD_DELAY_SEC = 90;
const DAY_MS = 86_400_000;

/** Rebuilds a feed that already exists for today; building a new day's feed is `GET /feed/today`'s job. */
@Injectable()
export class FeedRebuildService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobQueue,
    private readonly builder: FeedBuilder,
  ) {}

  /**
   * Call in the transaction that changed what the user's feed is built from.
   * True when a rebuild was enqueued.
   */
  async choicesChanged(tx: JobTx, userId: string): Promise<boolean> {
    if (!(await this.activeFeedDate(tx, userId))) return false;
    await this.enqueue(userId, tx);
    return true;
  }

  /** Rebuilds the followers' feeds of today that were built before the topic's backfill ended. */
  async topicReady(topicId: string): Promise<void> {
    const now = new Date();
    const rows = await this.db
      .select({
        userId: users.id,
        timezone: users.timezone,
        localDate: feeds.localDate,
      })
      .from(userTopics)
      .innerJoin(topics, eq(topics.id, userTopics.topicId))
      .innerJoin(users, eq(users.id, userTopics.userId))
      .innerJoin(
        feeds,
        and(
          eq(feeds.userId, userTopics.userId),
          isNull(feeds.supersededAt),
          lt(feeds.generatedAt, topics.backfilledAt),
        ),
      )
      .where(
        and(
          eq(userTopics.topicId, topicId),
          // No time zone's today is further back; past days stay active.
          gte(
            feeds.localDate,
            localDate({ timezone: 'UTC' }, new Date(now.getTime() - DAY_MS)),
          ),
        ),
      );
    for (const row of rows) {
      if (row.localDate === localDate(row, now)) {
        await this.enqueue(row.userId);
      }
    }
  }

  /** Does nothing when today has no feed, as after midnight, or no user. */
  async rebuild(userId: string): Promise<void> {
    const today = await this.activeFeedDate(this.db, userId);
    if (!today) return;
    try {
      await this.builder.build(userId, today, 'topics_changed');
    } catch (error) {
      // The user may have been deleted while the feed was being built.
      const [user] = await this.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId));
      if (user) throw error;
    }
  }

  /** Debounced: asking again while the job waits restarts the delay. */
  private enqueue(userId: string, tx?: JobTx): Promise<void> {
    return this.jobs.send(
      FEED_REBUILD_JOB,
      { userId },
      {
        singletonKey: `rebuild:${userId}`,
        startAfterSec: REBUILD_DELAY_SEC,
        tx,
      },
    );
  }

  /** The user's today, if it has an active feed. */
  private async activeFeedDate(
    db: Pick<Db, 'select'>,
    userId: string,
  ): Promise<string | undefined> {
    const [user] = await db
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) return undefined;
    const today = localDate(user, new Date());
    const [feed] = await db
      .select({ id: feeds.id })
      .from(feeds)
      .where(
        and(
          eq(feeds.userId, userId),
          eq(feeds.localDate, today),
          isNull(feeds.supersededAt),
        ),
      );
    return feed && today;
  }
}
