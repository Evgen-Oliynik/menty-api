import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { AccountsService } from './accounts.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { EmailCodeService } from './email/email-code.service.js';
import { EMAIL_SENDER } from './email/email-sender.js';
import {
  SMTP_OPTIONS,
  SmtpEmailSender,
  type SmtpOptions,
} from './email/smtp-email-sender.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import {
  APPLE_CLIENT_OPTIONS,
  AppleClient,
  type AppleClientOptions,
} from './providers/apple-client.js';
import {
  APPLE_JWKS_URL,
  APPLE_VERIFIER_OPTIONS,
  AppleTokenVerifier,
  type AppleVerifierOptions,
} from './providers/apple-token-verifier.js';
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
    AppleTokenVerifier,
    {
      provide: APPLE_VERIFIER_OPTIONS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): AppleVerifierOptions => ({
        jwksUrl: APPLE_JWKS_URL,
        bundleId: config.get('APPLE_BUNDLE_ID', { infer: true }),
      }),
    },
    AppleClient,
    {
      provide: APPLE_CLIENT_OPTIONS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): AppleClientOptions => ({
        bundleId: config.get('APPLE_BUNDLE_ID', { infer: true }),
        teamId: config.get('APPLE_TEAM_ID', { infer: true }),
        keyId: config.get('APPLE_KEY_ID', { infer: true }),
        privateKey: config.get('APPLE_PRIVATE_KEY', { infer: true }),
      }),
    },
    EmailCodeService,
    { provide: EMAIL_SENDER, useClass: SmtpEmailSender },
    {
      provide: SMTP_OPTIONS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): SmtpOptions => ({
        host: config.get('SMTP_HOST', { infer: true }),
        port: config.get('SMTP_PORT', { infer: true }),
        secure: config.get('SMTP_SECURE', { infer: true }),
        user: config.get('SMTP_USER', { infer: true }),
        pass: config.get('SMTP_PASS', { infer: true }),
        from: config.get('MAIL_FROM', { infer: true }),
      }),
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [AccountsService, AppleClient],
})
export class AuthModule {}
