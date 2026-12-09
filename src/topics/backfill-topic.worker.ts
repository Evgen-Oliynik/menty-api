import { Injectable, type OnModuleInit } from '@nestjs/common';
import { BACKFILL_TOPIC_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';

/** Registers the handler of `ingest.backfill-topic`; the real one arrives in US-feed-008. */
@Injectable()
export class BackfillTopicWorker implements OnModuleInit {
  constructor(private readonly jobs: JobQueue) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.work(BACKFILL_TOPIC_JOB, { concurrency: 1 }, () =>
      Promise.resolve(),
    );
  }
}
