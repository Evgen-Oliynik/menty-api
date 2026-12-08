import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DB, type Db } from '../db/db.module.js';
import { authSessions, devices, users } from '../db/schema/index.js';
import type { AnonymousSignInRequest, AuthResponse } from './auth.dto.js';
import {
  createRefreshToken,
  hashRefreshToken,
  REFRESH_TOKEN_TTL_MS,
  type AccessTokenPayload,
} from './tokens.js';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
  ) {}

  /** A new anonymous user, its device and its first session, or none of them. */
  async signInAnonymously(
    request: AnonymousSignInRequest,
  ): Promise<AuthResponse> {
    const { platform, appVersion, osVersion, timezone, locale } = request;
    const refreshToken = createRefreshToken();

    const { user, session } = await this.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ timezone, locale, isAnonymous: true })
        .returning();
      const [device] = await tx
        .insert(devices)
        .values({ userId: user.id, platform, appVersion, osVersion })
        .returning({ id: devices.id });
      const [session] = await tx
        .insert(authSessions)
        .values({
          userId: user.id,
          deviceId: device.id,
          refreshTokenHash: hashRefreshToken(refreshToken),
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        })
        .returning({ id: authSessions.id });
      return { user, session };
    });

    const payload: AccessTokenPayload = { sub: user.id, sid: session.id };
    return {
      accessToken: await this.jwt.signAsync(payload),
      refreshToken,
      user: {
        id: user.id,
        isAnonymous: user.isAnonymous,
        onboardingCompleted: user.onboardingCompletedAt !== null,
      },
    };
  }
}
