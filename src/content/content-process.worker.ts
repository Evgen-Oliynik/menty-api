import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CONTENT_PROCESS_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { ContentProcessService } from './content-process.service.js';

/** Registers the handler of `content.process`; sent with `{ contentItemId }`. */
@Injectable()
export class ContentProcessWorker implements OnModuleInit {
  constructor(
    private readonly jobs: JobQueue,
    private readonly service: ContentProcessService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.work<{ contentItemId: string }>(
      CONTENT_PROCESS_JOB,
      { concurrency: 2 },
      async (data, { lastAttempt }) => {
        try {
          await this.service.process(data.contentItemId, { lastAttempt });
        } catch (error) {
          if (!lastAttempt) throw error;
          await this.service.reject(data.contentItemId, error);
        }
      },
    );
  }
}
