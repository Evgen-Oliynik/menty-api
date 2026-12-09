import { Module } from '@nestjs/common';
import {
  ContentProcessService,
  PAGE_HTTP,
  defaultPageHttp,
} from './content-process.service.js';
import { ContentProcessWorker } from './content-process.worker.js';

@Module({
  providers: [
    { provide: PAGE_HTTP, useFactory: defaultPageHttp },
    ContentProcessService,
    ContentProcessWorker,
  ],
  exports: [ContentProcessService],
})
export class ContentModule {}
