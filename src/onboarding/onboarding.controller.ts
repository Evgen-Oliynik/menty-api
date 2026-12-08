import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBody,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiParam,
} from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { ANSWER_KEYS } from './answers.js';
import {
  OnboardingResponse,
  PlanResponse,
  saveAnswerBody,
} from './onboarding.dto.js';
import { OnboardingService } from './onboarding.service.js';

@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @ApiOkResponse({ type: OnboardingResponse })
  get(@CurrentAuth() auth: AuthContext): Promise<OnboardingResponse> {
    return this.onboarding.get(auth.userId);
  }

  @Put('answers/:key')
  @HttpCode(204)
  @ApiParam({ name: 'key', enum: ANSWER_KEYS })
  @ApiBody({ schema: saveAnswerBody })
  @ApiNoContentResponse()
  saveAnswer(
    @CurrentAuth() auth: AuthContext,
    @Param('key') key: string,
    // `unknown` keeps the global pipe, and its 400, away: a bad answer is 422.
    @Body() body: unknown,
  ): Promise<void> {
    return this.onboarding.saveAnswer(auth.userId, key, body);
  }

  @Post('complete')
  @HttpCode(200)
  @ApiOkResponse({ type: PlanResponse })
  complete(@CurrentAuth() auth: AuthContext): Promise<PlanResponse> {
    return this.onboarding.complete(auth.userId);
  }

  @Get('plan')
  @ApiOkResponse({ type: PlanResponse })
  plan(@CurrentAuth() auth: AuthContext): Promise<PlanResponse> {
    return this.onboarding.plan(auth.userId);
  }
}
