import { Module } from '@nestjs/common';
import {
  ContentProcessService,
  PAGE_HTTP,
  defaultPageHttp,
} from './content-process.service.js';
import { ContentProcessWorker } from './content-process.worker.js';
import { ContentController } from './content.controller.js';
import { ContentService } from './content.service.js';

@Module({
  controllers: [ContentController],
  providers: [
    ContentService,
    { provide: PAGE_HTTP, useFactory: defaultPageHttp },
    ContentProcessService,
    ContentProcessWorker,
  ],
  exports: [ContentProcessService, ContentService],
})
export class ContentModule {}
