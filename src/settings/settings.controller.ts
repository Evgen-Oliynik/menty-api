import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBody, ApiOkResponse } from '@nestjs/swagger';
import {
  CurrentAuth,
  type AuthContext,
} from '../auth/current-auth.decorator.js';
import { parseOr422 } from '../common/errors/unprocessable.js';
import { SettingsResponse, UpdateSettingsRequest } from './settings.dto.js';
import { SettingsService } from './settings.service.js';
import { updateSettingsSchema } from './update-settings.js';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOkResponse({ type: SettingsResponse })
  get(@CurrentAuth() auth: AuthContext): Promise<SettingsResponse> {
    return this.settings.get(auth.userId);
  }

  @Patch()
  @ApiBody({ type: UpdateSettingsRequest })
  @ApiOkResponse({ type: SettingsResponse })
  update(
    @CurrentAuth() auth: AuthContext,
    // `unknown` keeps the global pipe, and its 400, away: a bad value is 422.
    @Body() body: unknown,
  ): Promise<SettingsResponse> {
    // No body at all arrives as `undefined`.
    const changes = parseOr422(updateSettingsSchema, body ?? {});
    return this.settings.update(auth.userId, changes);
  }
}
