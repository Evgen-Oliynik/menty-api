import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  authIdentities,
  authRotatedTokens,
  authSessions,
  devices,
  users,
  userSettings,
} from '../db/schema/index.js';
import { AccountsService, type Identity } from './accounts.service.js';
import type {
  AnonymousSignInRequest,
  AuthResponse,
  AuthSessionResponse,
  SignInResponse,
  TokenPair,
} from './auth.dto.js';
import type { AuthContext } from './current-auth.decorator.js';
import {
  createRefreshToken,
  hashRefreshToken,
  REFRESH_RETRY_WINDOW_SECONDS,
  REFRESH_TOKEN_TTL_MS,
  type AccessTokenPayload,
} from './tokens.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
    private readonly accounts: AccountsService,
  ) {}

  /** A new anonymous user, its settings, device and session, or none of them. */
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
      await tx.insert(userSettings).values({ userId: user.id });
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
        displayName: user.displayName,
        email: null,
      },
    };
  }

  /**
   * Signs the current user in with a verified identity and answers with a new
   * token pair: of the current session, or of a new one when the user was
   * merged into an existing account.
   */
  async signInWithIdentity(
    { userId, sessionId }: AuthContext,
    identity: Identity,
  ): Promise<SignInResponse> {
    const refreshToken = createRefreshToken();
    const nextHash = hashRefreshToken(refreshToken);

    const result = await this.db.transaction(async (tx) => {
      // Read before the sign-in: a merge deletes both rows with the user. The
      // lock holds off a refresh of this session until the new token is in.
      const [current] = await tx
        .select({ hash: authSessions.refreshTokenHash })
        .from(authSessions)
        .where(
          and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)),
        )
        .for('update');
      if (!current) throw new UnauthorizedException();
      const [device] = await tx
        .select({
          platform: devices.platform,
          pushToken: devices.pushToken,
          appVersion: devices.appVersion,
          osVersion: devices.osVersion,
        })
        .from(authSessions)
        .innerJoin(devices, eq(devices.id, authSessions.deviceId))
        .where(eq(authSessions.id, sessionId));

      const { userId: accountId, switched } = await this.accounts.signIn(tx, {
        currentUserId: userId,
        currentSessionId: sessionId,
        identity,
      });

      let session: string;
      if (switched) {
        session = await this.openSession(tx, accountId, device, nextHash);
      } else {
        const rotated = await this.rotate(tx, current.hash, nextHash);
        if (!rotated) throw new UnauthorizedException();
        session = rotated.id;
      }

      const [user] = await tx
        .select({
          isAnonymous: users.isAnonymous,
          onboardingCompletedAt: users.onboardingCompletedAt,
          displayName: users.displayName,
          email: authIdentities.email,
        })
        .from(users)
        .innerJoin(authIdentities, eq(authIdentities.userId, users.id))
        .where(eq(users.id, accountId));
      return { accountId, session, switched, user };
    });

    const { accountId, session, switched, user } = result;
    return {
      accessToken: await this.signAccessToken(accountId, session),
      refreshToken,
      user: {
        id: accountId,
        isAnonymous: user.isAnonymous,
        onboardingCompleted: user.onboardingCompletedAt !== null,
        displayName: user.displayName,
        email: user.email,
      },
      switched,
    };
  }

  async signOut({ sessionId }: AuthContext): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)),
      );
  }

  /** The user's live sessions, the last used first. */
  async listSessions({
    userId,
    sessionId,
  }: AuthContext): Promise<AuthSessionResponse[]> {
    const sessions = await this.db
      .select({
        id: authSessions.id,
        platform: devices.platform,
        osVersion: devices.osVersion,
        appVersion: devices.appVersion,
        lastUsedAt: authSessions.lastUsedAt,
      })
      .from(authSessions)
      // A session without a device still signs its holder in, so it is listed.
      .leftJoin(devices, eq(devices.id, authSessions.deviceId))
      .where(
        and(
          eq(authSessions.userId, userId),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(authSessions.lastUsedAt));
    return sessions.map((session) => ({
      ...session,
      lastUsedAt: session.lastUsedAt.toISOString(),
      current: session.id === sessionId,
    }));
  }

  /** Signs another of the user's devices out; repeating it changes nothing. */
  async revokeSession(
    { userId, sessionId }: AuthContext,
    id: string,
  ): Promise<void> {
    if (id.toLowerCase() === sessionId) {
      throw new BadRequestException({
        code: 'use_sign_out',
        message: 'Sign out to end the current session',
      });
    }
    const [revoked] = await this.db
      .update(authSessions)
      .set({ revokedAt: sql`coalesce(${authSessions.revokedAt}, now())` })
      .where(and(eq(authSessions.id, id), eq(authSessions.userId, userId)))
      .returning({ id: authSessions.id });
    if (!revoked) throw new NotFoundException('Session not found');
  }

  /** A device, when the phone had one, and a session on it for the user. */
  private async openSession(
    tx: Tx,
    userId: string,
    device: Omit<typeof devices.$inferInsert, 'userId'> | undefined,
    refreshTokenHash: string,
  ): Promise<string> {
    let deviceId: string | null = null;
    if (device) {
      const [copy] = await tx
        .insert(devices)
        .values({ ...device, userId })
        .returning({ id: devices.id });
      deviceId = copy.id;
    }
    const [session] = await tx
      .insert(authSessions)
      .values({
        userId,
        deviceId,
        refreshTokenHash,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      })
      .returning({ id: authSessions.id });
    return session.id;
  }

  /**
   * Swaps a refresh token for a new pair; the session stays the same. A token
   * that was already swapped revokes every session of its user, unless this is
   * a retry (see `rotateOnRetry`).
   */
  async refresh(presented: string): Promise<TokenPair> {
    const presentedHash = hashRefreshToken(presented);
    const refreshToken = createRefreshToken();
    const nextHash = hashRefreshToken(refreshToken);

    const session = await this.db.transaction(
      async (tx) =>
        (await this.rotate(tx, presentedHash, nextHash)) ??
        (await this.rotateOnRetry(tx, presentedHash, nextHash)),
    );
    if (!session) return this.rejectRefresh(presentedHash);

    return {
      accessToken: await this.signAccessToken(session.userId, session.id),
      refreshToken,
    };
  }

  /** Replaces the current token of a live session, if `currentHash` is one. */
  private async rotate(tx: Tx, currentHash: string, nextHash: string) {
    // One conditional UPDATE: a concurrent refresh waits on the row, then
    // matches nothing.
    const [session] = await tx
      .update(authSessions)
      .set({
        refreshTokenHash: nextHash,
        lastUsedAt: new Date(),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      })
      .where(
        and(
          eq(authSessions.refreshTokenHash, currentHash),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, new Date()),
        ),
      )
      .returning({ id: authSessions.id, userId: authSessions.userId });
    if (session) {
      // Not the column's now(), which is when the transaction began: one that
      // waited for the row would date its token before the one it follows.
      await tx.insert(authRotatedTokens).values({
        tokenHash: currentHash,
        sessionId: session.id,
        rotatedAt: sql`clock_timestamp()`,
      });
    }
    return session;
  }

  /**
   * A retry presents the token its session rotated away last, within the retry
   * window. It rotates the session again, so the same token cannot retry twice.
   */
  private async rotateOnRetry(tx: Tx, presentedHash: string, nextHash: string) {
    // Locks the session, so that of two retries the second sees the first.
    const [session] = await tx
      .select({
        id: authSessions.id,
        currentHash: authSessions.refreshTokenHash,
      })
      .from(authRotatedTokens)
      .innerJoin(authSessions, eq(authSessions.id, authRotatedTokens.sessionId))
      .where(eq(authRotatedTokens.tokenHash, presentedHash))
      .for('update', { of: authSessions });
    if (!session) return undefined;

    const [latest] = await tx
      .select({
        tokenHash: authRotatedTokens.tokenHash,
        inWindow: sql<boolean>`${authRotatedTokens.rotatedAt} > clock_timestamp() - make_interval(secs => ${REFRESH_RETRY_WINDOW_SECONDS})`,
      })
      .from(authRotatedTokens)
      .where(eq(authRotatedTokens.sessionId, session.id))
      .orderBy(desc(authRotatedTokens.rotatedAt))
      .limit(1);
    if (latest.tokenHash !== presentedHash || !latest.inWindow)
      return undefined;

    return this.rotate(tx, session.currentHash, nextHash);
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
