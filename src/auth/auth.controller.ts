import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AnonymousSignInRequest, AuthResponse } from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { Public } from './public.decorator.js';

@Public()
@UseGuards(ThrottlerGuard)
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('anonymous')
  @ApiCreatedResponse({ type: AuthResponse })
  anonymous(@Body() body: AnonymousSignInRequest): Promise<AuthResponse> {
    return this.auth.signInAnonymously(body);
  }
}
