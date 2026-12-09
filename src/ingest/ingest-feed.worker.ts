import { Injectable, type OnModuleInit } from '@nestjs/common';
import { FETCH_FEED_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { IngestFeedService } from './ingest-feed.service.js';

/** Registers the handler of `ingest.fetch-feed`; send it with `singletonKey` = the feed id. */
@Injectable()
export class IngestFeedWorker implements OnModuleInit {
  constructor(
    private readonly jobs: JobQueue,
    private readonly service: IngestFeedService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.work<{ feedId: string }>(
      FETCH_FEED_JOB,
      { concurrency: 4 },
      async (data) => {
        await this.service.run(data.feedId);
      },
    );
  }
}
