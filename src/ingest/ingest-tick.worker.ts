import { Injectable, type OnModuleInit } from '@nestjs/common';
import { INGEST_TICK_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { IngestTickService } from './ingest-tick.service.js';

/** Schedules `ingest.tick` every 5 minutes and registers its handler. */
@Injectable()
export class IngestTickWorker implements OnModuleInit {
  constructor(
    private readonly jobs: JobQueue,
    private readonly service: IngestTickService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.schedule(INGEST_TICK_JOB, '*/5 * * * *');
    await this.jobs.work(INGEST_TICK_JOB, { concurrency: 1 }, async () => {
      await this.service.tick();
    });
  }
}
