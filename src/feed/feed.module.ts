import { Module } from '@nestjs/common';
import { FeedBuilder } from './feed-builder.js';
import { FeedController } from './feed.controller.js';
import { FeedService } from './feed.service.js';

@Module({
  controllers: [FeedController],
  providers: [FeedBuilder, FeedService],
  exports: [FeedBuilder],
})
export class FeedModule {}
