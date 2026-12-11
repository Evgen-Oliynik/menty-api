import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { OnboardingCompletedGuard } from '../feed/onboarding-completed.guard.js';
import { ContentResponse, ProgressRequest } from './content.dto.js';
import { ContentService } from './content.service.js';

/** The parts of Express's request that name the server the client called. */
interface CalledServer {
  protocol: string;
  host: string;
}

@Controller('content')
@UseGuards(OnboardingCompletedGuard)
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Get(':contentItemId')
  @ApiOkResponse({ type: ContentResponse })
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() { protocol, host }: CalledServer,
  ): Promise<ContentResponse> {
    return this.content.get(auth.userId, id, `${protocol}://${host}`);
  }

  @Put(':contentItemId/progress')
  @HttpCode(204)
  @ApiNoContentResponse()
  saveProgress(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Body() progress: ProgressRequest,
  ): Promise<void> {
    return this.content.saveProgress(auth.userId, id, progress);
  }
}
