import { Module } from '@nestjs/common';
import { FeedModule } from '../feed/feed.module.js';
import { defaultSeedsDir, SEEDS_DIR } from '../topics/seeds-dir.js';
import { SourceIconsController } from './source-icons.controller.js';
import { SourcesController } from './sources.controller.js';
import { SourcesService } from './sources.service.js';

@Module({
  imports: [FeedModule],
  controllers: [SourceIconsController, SourcesController],
  providers: [
    { provide: SEEDS_DIR, useValue: defaultSeedsDir },
    SourcesService,
  ],
})
export class SourcesModule {}
