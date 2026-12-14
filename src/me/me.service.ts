import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';
import { AccountsService } from '../auth/accounts.service.js';
import { AppleClient } from '../auth/providers/apple-client.js';
import { DB, type Db } from '../db/db.module.js';
import { authIdentities, users } from '../db/schema/index.js';
import type { MeResponse, UpdateMeRequest } from './me.dto.js';

@Injectable()
export class MeService {
  private readonly logger = new Logger(MeService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly accounts: AccountsService,
    private readonly apple: AppleClient,
  ) {}

  async get(userId: string): Promise<MeResponse> {
    // A user has at most one identity; an anonymous one has none.
    const [{ user, email }] = await this.db
      .select({ user: users, email: authIdentities.email })
      .from(users)
      .leftJoin(authIdentities, eq(authIdentities.userId, users.id))
      .where(eq(users.id, userId));
    // Field by field: the row holds columns the response must not carry.
    return {
      id: user.id,
      isAnonymous: user.isAnonymous,
      displayName: user.displayName,
      email,
      timezone: user.timezone,
      locale: user.locale,
      onboardingCompleted: user.onboardingCompletedAt !== null,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async update(
    userId: string,
    // No body at all arrives as `undefined`.
    { timezone, locale }: UpdateMeRequest = {},
  ): Promise<MeResponse> {
    // Drizzle leaves an `undefined` column as it is, but throws when every
    // column is.
    if (timezone !== undefined || locale !== undefined) {
      await this.db
        .update(users)
        .set({ timezone, locale })
        .where(eq(users.id, userId));
    }
    return this.get(userId);
  }

  /** Deletes the account and all its data at once. */
  async delete(userId: string): Promise<void> {
    await this.revokeApple(userId);
    await this.db.transaction((tx) => this.accounts.deleteUser(tx, userId));
  }

  /** Best effort, and outside the transaction: Apple must not stop a delete. */
  private async revokeApple(userId: string): Promise<void> {
    const [identity] = await this.db
      .select({ token: authIdentities.providerRefreshToken })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.userId, userId),
          eq(authIdentities.provider, 'apple'),
          isNotNull(authIdentities.providerRefreshToken),
        ),
      );
    if (!identity?.token) return;
    try {
      await this.apple.revoke(identity.token);
    } catch (error) {
      this.logger.warn(`Apple token not revoked: ${String(error)}`);
    }
  }
}
