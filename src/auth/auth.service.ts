import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  authRotatedTokens,
  authSessions,
  devices,
  users,
} from '../db/schema/index.js';
import type {
  AnonymousSignInRequest,
  AuthResponse,
  TokenPair,
} from './auth.dto.js';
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

    return {
      accessToken: await this.signAccessToken(user.id, session.id),
      refreshToken,
      user: {
        id: user.id,
        isAnonymous: user.isAnonymous,
        onboardingCompleted: user.onboardingCompletedAt !== null,
      },
    };
  }

  /**
   * Swaps a refresh token for a new pair; the session stays the same. A token
   * that was already swapped revokes every session of its user.
   */
  async refresh(presented: string): Promise<TokenPair> {
    const presentedHash = hashRefreshToken(presented);
    const refreshToken = createRefreshToken();

    const session = await this.db.transaction(async (tx) => {
      // One conditional UPDATE: a concurrent refresh waits on the row, then
      // matches nothing.
      const [session] = await tx
        .update(authSessions)
        .set({
          refreshTokenHash: hashRefreshToken(refreshToken),
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        })
        .where(
          and(
            eq(authSessions.refreshTokenHash, presentedHash),
            isNull(authSessions.revokedAt),
            gt(authSessions.expiresAt, new Date()),
          ),
        )
        .returning({ id: authSessions.id, userId: authSessions.userId });
      if (session) {
        await tx
          .insert(authRotatedTokens)
          .values({ tokenHash: presentedHash, sessionId: session.id });
      }
      return session;
    });
    if (!session) return this.rejectRefresh(presentedHash);

    return {
      accessToken: await this.signAccessToken(session.userId, session.id),
      refreshToken,
    };
  }

  /** Why a token did not rotate; on reuse, signs its user out everywhere. */
  private async rejectRefresh(tokenHash: string): Promise<never> {
    const [rotated] = await this.db
      .select({ userId: authSessions.userId })
      .from(authRotatedTokens)
      .innerJoin(authSessions, eq(authSessions.id, authRotatedTokens.sessionId))
      .where(eq(authRotatedTokens.tokenHash, tokenHash));
    if (!rotated) {
      throw new UnauthorizedException({
        code: 'invalid_refresh_token',
        message: 'Invalid refresh token',
      });
    }

    await this.db
      .update(authSessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(authSessions.userId, rotated.userId),
          isNull(authSessions.revokedAt),
        ),
      );
    throw new UnauthorizedException({
      code: 'refresh_token_reused',
      message: 'Refresh token was already used',
    });
  }

  private signAccessToken(userId: string, sessionId: string): Promise<string> {
    const payload: AccessTokenPayload = { sub: userId, sid: sessionId };
    return this.jwt.signAsync(payload);
  }
}
