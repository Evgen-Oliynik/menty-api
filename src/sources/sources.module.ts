import { Module } from '@nestjs/common';
import { defaultSeedsDir, SEEDS_DIR } from '../topics/seeds-dir.js';
import { SourceIconsController } from './source-icons.controller.js';

@Module({
  controllers: [SourceIconsController],
  providers: [{ provide: SEEDS_DIR, useValue: defaultSeedsDir }],
})
export class SourcesModule {}
