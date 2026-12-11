import { Module } from '@nestjs/common';
import { ContentModule } from '../content/content.module.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';

@Module({
  imports: [ContentModule],
  controllers: [UsageController],
  providers: [UsageService],
})
export class UsageModule {}
