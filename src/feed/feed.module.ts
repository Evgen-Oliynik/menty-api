import { Module } from '@nestjs/common';
import { FeedActionsService } from './feed-actions.service.js';
import { FeedBuilder } from './feed-builder.js';
import { FeedRebuildService } from './feed-rebuild.service.js';
import { FeedRebuildWorker } from './feed-rebuild.worker.js';
import { FeedController } from './feed.controller.js';
import { FeedService } from './feed.service.js';

@Module({
  controllers: [FeedController],
  providers: [
    FeedBuilder,
    FeedService,
    FeedActionsService,
    FeedRebuildService,
    FeedRebuildWorker,
  ],
  exports: [FeedBuilder, FeedRebuildService],
})
export class FeedModule {}
