import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  AnonymousSignInRequest,
  AppleSignInRequest,
  AuthResponse,
  AuthSessionResponse,
  EmailStartRequest,
  EmailVerifyRequest,
  GoogleSignInRequest,
  RefreshRequest,
  SignInResponse,
  TokenPair,
} from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { CurrentAuth, type AuthContext } from './current-auth.decorator.js';
import { EmailCodeService } from './email/email-code.service.js';
import { AppleClient } from './providers/apple-client.js';
import { AppleTokenVerifier } from './providers/apple-token-verifier.js';
import { GoogleTokenVerifier } from './providers/google-token-verifier.js';
import { Public } from './public.decorator.js';

@UseGuards(ThrottlerGuard)
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleTokenVerifier,
    private readonly apple: AppleTokenVerifier,
    private readonly appleClient: AppleClient,
    private readonly emailCodes: EmailCodeService,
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

  @Post('apple')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SignInResponse })
  async signInWithApple(
    @CurrentAuth() auth: AuthContext,
    @Body() body: AppleSignInRequest,
  ): Promise<SignInResponse> {
    const identity = await this.apple.verify(body.identityToken);
    const { givenName, familyName } = body.fullName ?? {};
    const displayName = [givenName, familyName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' ');
    // A failure only costs the revoke on delete, so the sign-in goes on.
    const providerRefreshToken = await this.appleClient
      .exchangeCode(body.authorizationCode)
      .catch((error: unknown) => {
        this.logger.warn(
          `Apple code exchange failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        return undefined;
      });
    return this.auth.signInWithIdentity(auth, {
      ...identity,
      displayName: displayName || undefined,
      providerRefreshToken,
    });
  }

  @Post('email/start')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  startEmailSignIn(@Body() { email }: EmailStartRequest): Promise<void> {
    return this.emailCodes.send(email);
  }

  @Post('email/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SignInResponse })
  async signInWithEmail(
    @CurrentAuth() auth: AuthContext,
    @Body() { email, code }: EmailVerifyRequest,
  ): Promise<SignInResponse> {
    await this.emailCodes.consume(email, code);
    return this.auth.signInWithIdentity(auth, {
      provider: 'email',
      providerUserId: email,
      email,
      emailVerified: true,
    });
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  signOut(@CurrentAuth() auth: AuthContext): Promise<void> {
    return this.auth.signOut(auth);
  }

  @Get('sessions')
  @ApiOkResponse({ type: [AuthSessionResponse] })
  sessions(@CurrentAuth() auth: AuthContext): Promise<AuthSessionResponse[]> {
    return this.auth.listSessions(auth);
  }

  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  revokeSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.auth.revokeSession(auth, id);
  }
}
