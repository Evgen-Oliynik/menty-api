import { Injectable, type OnModuleInit } from '@nestjs/common';
import { BACKFILL_TOPIC_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { BackfillTopicService } from './backfill-topic.service.js';

/** Registers the handler of `ingest.backfill-topic`; send it with `singletonKey` = the topic id. */
@Injectable()
export class BackfillTopicWorker implements OnModuleInit {
  constructor(
    private readonly jobs: JobQueue,
    private readonly service: BackfillTopicService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.work<{ topicId: string }>(
      BACKFILL_TOPIC_JOB,
      { concurrency: 1 },
      (data) => this.service.run(data.topicId),
    );
  }
}
