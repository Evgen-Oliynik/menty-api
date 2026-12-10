import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiNoContentResponse,
  ApiOkResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { FeedActionsService } from './feed-actions.service.js';
import {
  FeedBuildingResponse,
  FeedCard,
  FeedReadyResponse,
  FeedWaitingResponse,
  SeenRequest,
  type FeedTodayResponse,
} from './feed.dto.js';
import { FeedService } from './feed.service.js';
import { OnboardingCompletedGuard } from './onboarding-completed.guard.js';

/** The parts of Express's request that name the server the client called. */
interface CalledServer {
  protocol: string;
  host: string;
}

const baseUrl = ({ protocol, host }: CalledServer) => `${protocol}://${host}`;

@Controller('feed')
@UseGuards(OnboardingCompletedGuard)
export class FeedController {
  constructor(
    private readonly feed: FeedService,
    private readonly actions: FeedActionsService,
  ) {}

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
    return this.feed.today(auth.userId, baseUrl(request));
  }

  @Post('today/seen')
  @HttpCode(204)
  @ApiNoContentResponse()
  seen(
    @CurrentAuth() auth: AuthContext,
    @Body() { contentItemIds }: SeenRequest,
  ): Promise<void> {
    return this.actions.seen(auth.userId, contentItemIds);
  }

  @Put('today/items/:contentItemId/done')
  @ApiOkResponse({ type: FeedCard })
  markDone(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() request: CalledServer,
  ): Promise<FeedCard> {
    return this.actions.setDone(auth.userId, id, true, baseUrl(request));
  }

  @Delete('today/items/:contentItemId/done')
  @ApiOkResponse({ type: FeedCard })
  unmarkDone(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() request: CalledServer,
  ): Promise<FeedCard> {
    return this.actions.setDone(auth.userId, id, false, baseUrl(request));
  }

  @Put('today/items/:contentItemId/hidden')
  @ApiOkResponse({ type: FeedCard })
  hide(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() request: CalledServer,
  ): Promise<FeedCard> {
    return this.actions.setHidden(auth.userId, id, true, baseUrl(request));
  }

  @Delete('today/items/:contentItemId/hidden')
  @ApiOkResponse({ type: FeedCard })
  unhide(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() request: CalledServer,
  ): Promise<FeedCard> {
    return this.actions.setHidden(auth.userId, id, false, baseUrl(request));
  }

  @Put('today/items/:contentItemId/saved')
  @ApiOkResponse({ type: FeedCard })
  save(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() request: CalledServer,
  ): Promise<FeedCard> {
    return this.actions.setSaved(auth.userId, id, true, baseUrl(request));
  }

  @Delete('today/items/:contentItemId/saved')
  @ApiOkResponse({ type: FeedCard })
  unsave(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
    @Req() request: CalledServer,
  ): Promise<FeedCard> {
    return this.actions.setSaved(auth.userId, id, false, baseUrl(request));
  }

  @Post('today/items/:contentItemId/open-original')
  @HttpCode(204)
  @ApiNoContentResponse()
  openOriginal(
    @CurrentAuth() auth: AuthContext,
    @Param('contentItemId', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.actions.openOriginal(auth.userId, id);
  }
}
