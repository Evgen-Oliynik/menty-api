import { Module } from '@nestjs/common';
import { defaultSeedsDir, SEEDS_DIR } from './seeds-dir.js';
import { BackfillTopicWorker } from './backfill-topic.worker.js';
import { TopicIconsController } from './topic-icons.controller.js';
import { TopicsController } from './topics.controller.js';
import { TopicsService } from './topics.service.js';

@Module({
  controllers: [TopicsController, TopicIconsController],
  providers: [
    TopicsService,
    BackfillTopicWorker,
    { provide: SEEDS_DIR, useValue: defaultSeedsDir },
  ],
})
export class TopicsModule {}
