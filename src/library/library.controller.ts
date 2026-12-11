import {
  Controller,
  Delete,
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
import { LibraryResponse } from './library.dto.js';
import { LibraryService } from './library.service.js';

/** The parts of Express's request that name the server the client called. */
interface CalledServer {
  protocol: string;
  host: string;
}

@Controller('library')
@UseGuards(OnboardingCompletedGuard)
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  @Get()
  @ApiOkResponse({ type: LibraryResponse })
  list(
    @CurrentAuth() auth: AuthContext,
    @Req() { protocol, host }: CalledServer,
  ): Promise<LibraryResponse> {
    return this.library.list(auth.userId, `${protocol}://${host}`);
  }

  @Put(':contentItemId')
  @HttpCode(204)
  @ApiNoContentResponse()
  save(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.library.save(auth.userId, id);
  }

  @Delete(':contentItemId')
  @HttpCode(204)
  @ApiNoContentResponse()
  unsave(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.library.unsave(auth.userId, id);
  }
}
