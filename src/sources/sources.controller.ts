import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { OnboardingCompletedGuard } from '../feed/onboarding-completed.guard.js';
import {
  SourceResponse,
  SourcesResponse,
  UpdateSourceRequest,
} from './sources.dto.js';
import { SourcesService } from './sources.service.js';

/** The parts of Express's request that name the server the client called. */
interface CalledServer {
  protocol: string;
  host: string;
}

@Controller('sources')
@UseGuards(OnboardingCompletedGuard)
export class SourcesController {
  constructor(private readonly sources: SourcesService) {}

  @Get()
  @ApiOkResponse({ type: SourcesResponse })
  list(
    @CurrentAuth() auth: AuthContext,
    @Req() { protocol, host }: CalledServer,
  ): Promise<SourcesResponse> {
    return this.sources.list(auth.userId, `${protocol}://${host}`);
  }

  @Put(':key')
  @ApiOkResponse({ type: SourceResponse })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('key') key: string,
    @Body() { enabled }: UpdateSourceRequest,
    @Req() { protocol, host }: CalledServer,
  ): Promise<SourceResponse> {
    return this.sources.update(
      auth.userId,
      key,
      enabled,
      `${protocol}://${host}`,
    );
  }
}
