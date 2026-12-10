import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import {
  FeedBuildingResponse,
  FeedReadyResponse,
  FeedWaitingResponse,
  type FeedTodayResponse,
} from './feed.dto.js';
import { FeedService } from './feed.service.js';
import { OnboardingCompletedGuard } from './onboarding-completed.guard.js';

/** The parts of Express's request that name the server the client called. */
interface CalledServer {
  protocol: string;
  host: string;
}

@Controller('feed')
@UseGuards(OnboardingCompletedGuard)
export class FeedController {
  constructor(private readonly feed: FeedService) {}

  @Get('today')
  @ApiExtraModels(FeedWaitingResponse, FeedBuildingResponse, FeedReadyResponse)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(FeedWaitingResponse) },
        { $ref: getSchemaPath(FeedBuildingResponse) },
        { $ref: getSchemaPath(FeedReadyResponse) },
      ],
      discriminator: {
        propertyName: 'status',
        mapping: {
          waiting: getSchemaPath(FeedWaitingResponse),
          building: getSchemaPath(FeedBuildingResponse),
          ready: getSchemaPath(FeedReadyResponse),
        },
      },
    },
  })
  today(
    @CurrentAuth() auth: AuthContext,
    @Req() request: CalledServer,
  ): Promise<FeedTodayResponse> {
    return this.feed.today(
      auth.userId,
      `${request.protocol}://${request.host}`,
    );
  }
}
