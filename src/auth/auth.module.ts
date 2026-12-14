import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { AccountsService } from './accounts.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import {
  GOOGLE_JWKS_URL,
  GOOGLE_VERIFIER_OPTIONS,
  GoogleTokenVerifier,
  type GoogleVerifierOptions,
} from './providers/google-token-verifier.js';
import { ACCESS_TOKEN_TTL_SECONDS } from './tokens.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: {
          algorithm: 'HS256',
          expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
    // Applied by `AuthController` only.
    ThrottlerModule.forRoot({
      throttlers: [{ limit: 10, ttl: 60_000 }],
      // One budget per IP for all of `/auth/*`, not one per route.
      generateKey: (_context, ip, name) => `auth:${name}:${ip}`,
      errorMessage: 'Too many requests',
    }),
  ],
  controllers: [AuthController],
  providers: [
    AccountsService,
    AuthService,
    GoogleTokenVerifier,
    {
      provide: GOOGLE_VERIFIER_OPTIONS,
      inject: [ConfigService],
      useFactory: (
        config: ConfigService<Env, true>,
      ): GoogleVerifierOptions => ({
        jwksUrl: GOOGLE_JWKS_URL,
        clientId: config.get('GOOGLE_WEB_CLIENT_ID', { infer: true }),
      }),
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [AccountsService],
})
export class AuthModule {}
