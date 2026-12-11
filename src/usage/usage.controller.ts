import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { OnboardingCompletedGuard } from '../feed/onboarding-completed.guard.js';
import { HeartbeatRequest, UsageTodayResponse } from './usage.dto.js';
import { UsageService } from './usage.service.js';

@Controller('usage')
@UseGuards(OnboardingCompletedGuard)
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Post('heartbeat')
  @HttpCode(200)
  @ApiOkResponse({ type: UsageTodayResponse })
  heartbeat(
    @CurrentAuth() auth: AuthContext,
    @Body() heartbeat: HeartbeatRequest,
  ): Promise<UsageTodayResponse> {
    return this.usage.heartbeat(auth.userId, heartbeat);
  }

  @Get('today')
  @ApiOkResponse({ type: UsageTodayResponse })
  today(@CurrentAuth() auth: AuthContext): Promise<UsageTodayResponse> {
    return this.usage.today(auth.userId);
  }
}
