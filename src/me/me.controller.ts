import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { MeResponse, UpdateMeRequest } from './me.dto.js';
import { MeService } from './me.service.js';

@Controller('me')
export class MeController {
  constructor(private readonly me: MeService) {}

  @Get()
  @ApiOkResponse({ type: MeResponse })
  get(@CurrentAuth() auth: AuthContext): Promise<MeResponse> {
    return this.me.get(auth.userId);
  }

  @Patch()
  @ApiOkResponse({ type: MeResponse })
  update(
    @CurrentAuth() auth: AuthContext,
    @Body() body: UpdateMeRequest,
  ): Promise<MeResponse> {
    return this.me.update(auth.userId, body);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  delete(@CurrentAuth() auth: AuthContext): Promise<void> {
    return this.me.delete(auth.userId);
  }
}
