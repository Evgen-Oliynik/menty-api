import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  AnonymousSignInRequest,
  AuthResponse,
  GoogleSignInRequest,
  RefreshRequest,
  SignInResponse,
  TokenPair,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { CurrentAuth, type AuthContext } from './current-auth.decorator.js';
import { GoogleTokenVerifier } from './providers/google-token-verifier.js';
import { Public } from './public.decorator.js';

@UseGuards(ThrottlerGuard)
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleTokenVerifier,
  ) {}

  @Public()
  @Post('anonymous')
  @ApiCreatedResponse({ type: AuthResponse })
  anonymous(@Body() body: AnonymousSignInRequest): Promise<AuthResponse> {
    return this.auth.signInAnonymously(body);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TokenPair })
  refresh(@Body() body: RefreshRequest): Promise<TokenPair> {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SignInResponse })
  async signInWithGoogle(
    @CurrentAuth() auth: AuthContext,
    @Body() body: GoogleSignInRequest,
  ): Promise<SignInResponse> {
    // Verified before the transaction: it may have to fetch Google's keys.
    const identity = await this.google.verify(body.idToken);
    return this.auth.signInWithIdentity(auth, identity);
  }
}
