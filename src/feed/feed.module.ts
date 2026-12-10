import { Module } from '@nestjs/common';
import { FeedBuilder } from './feed-builder.js';
import { FeedRebuildService } from './feed-rebuild.service.js';
import { FeedRebuildWorker } from './feed-rebuild.worker.js';
import { FeedController } from './feed.controller.js';
import { FeedService } from './feed.service.js';

@Module({
  controllers: [FeedController],
  providers: [FeedBuilder, FeedService, FeedRebuildService, FeedRebuildWorker],
  exports: [FeedBuilder, FeedRebuildService],
})
export class FeedModule {}
