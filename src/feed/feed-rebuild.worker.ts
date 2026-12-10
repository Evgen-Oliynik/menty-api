import { Injectable, type OnModuleInit } from '@nestjs/common';
import { FEED_REBUILD_JOB, TOPIC_READY_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { FeedRebuildService } from './feed-rebuild.service.js';

/** Registers the handlers of `feed.rebuild` and `feed.topic-ready`. */
@Injectable()
export class FeedRebuildWorker implements OnModuleInit {
  constructor(
    private readonly jobs: JobQueue,
    private readonly service: FeedRebuildService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.work<{ userId: string }>(
      FEED_REBUILD_JOB,
      { concurrency: 2 },
      (data) => this.service.rebuild(data.userId),
    );
    await this.jobs.work<{ topicId: string }>(
      TOPIC_READY_JOB,
      { concurrency: 1 },
      (data) => this.service.topicReady(data.topicId),
    );
  }
}
