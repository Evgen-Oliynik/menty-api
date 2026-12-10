import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { OnboardingCompletedGuard } from '../feed/onboarding-completed.guard.js';
import { ContentResponse } from './content.dto.js';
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
}
