import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { FeedTodayResponse } from './feed.dto.js';
import { FeedService } from './feed.service.js';
import { OnboardingCompletedGuard } from './onboarding-completed.guard.js';

@Controller('feed')
@UseGuards(OnboardingCompletedGuard)
export class FeedController {
  constructor(private readonly feed: FeedService) {}

  @Get('today')
  @ApiOkResponse({ type: FeedTodayResponse })
  today(@CurrentAuth() auth: AuthContext): Promise<FeedTodayResponse> {
    return this.feed.today(auth.userId);
  }
}
