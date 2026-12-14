import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, inArray, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db/db.module.js';
import {
  authIdentities,
  authProvider,
  contentInteractions,
  emailOtps,
  playbackProgress,
  savedItems,
  topics,
  usageSessions,
  users,
  userTopics,
} from '../db/schema/index.js';
import { lockUserFeed } from '../feed/feed-builder.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** A sign-in the caller has already verified. */
export interface Identity {
  provider: (typeof authProvider.enumValues)[number];
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  displayName?: string;
  providerRefreshToken?: string;
}

export interface SignInRequest {
  currentUserId: string;
  currentSessionId: string;
  identity: Identity;
}

export interface SignInResult {
  userId: string;
  /** The current user was merged into `userId` and no longer exists. */
  switched: boolean;
}

/** Attaches sign-ins to users, merges and deletes them. */
@Injectable()
export class AccountsService {
  async signIn(
    tx: Tx,
    { currentUserId, identity }: SignInRequest,
  ): Promise<SignInResult> {
    // One sign-in of a user at a time. `no key update` does not block the
    // inserts that reference the user, so it cannot deadlock a feed build.
    const [current] = await tx
      .select({
        isAnonymous: users.isAnonymous,
        displayName: users.displayName,
      })
      .from(users)
      .where(eq(users.id, currentUserId))
      .for('no key update');
    // An access token outlives the user it was issued to.
    if (!current) throw new UnauthorizedException();

    const { provider, providerUserId, email, emailVerified } = identity;
    const [existing] = await tx
      .select({ id: authIdentities.id, userId: authIdentities.userId })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.provider, provider),
          eq(authIdentities.providerUserId, providerUserId),
        ),
      );
    if (existing?.userId !== currentUserId && !current.isAnonymous) {
      throw new ConflictException({
        code: 'already_signed_in',
        message: 'Already signed in',
      });
    }

    if (existing) {
      await tx
        .update(authIdentities)
        .set({
          lastUsedAt: new Date(),
          // A sign-in without an email or a token keeps the stored one.
          ...(email !== null && { email, emailVerified }),
          providerRefreshToken: identity.providerRefreshToken,
        })
        .where(eq(authIdentities.id, existing.id));
      if (existing.userId === currentUserId) {
        return { userId: currentUserId, switched: false };
      }
      await this.merge(tx, currentUserId, existing.userId);
      return { userId: existing.userId, switched: true };
    }

    await tx.insert(authIdentities).values({
      userId: currentUserId,
      provider,
      providerUserId,
      email,
      emailVerified,
      providerRefreshToken: identity.providerRefreshToken,
      lastUsedAt: new Date(),
    });
    await tx
      .update(users)
      .set({
        isAnonymous: false,
        // `display_name` is a varchar(80).
        displayName:
          current.displayName ?? identity.displayName?.slice(0, 80) ?? null,
      })
      .where(eq(users.id, currentUserId));
    return { userId: currentUserId, switched: false };
  }

  /** Deletes the user and, by cascade, every row that belongs to them. */
  async deleteUser(tx: Tx, userId: string): Promise<void> {
    // Waits for a feed build of this user to end.
    await lockUserFeed(tx, userId);
    // Not left to the cascade: `followers_count` counts these rows.
    const followed = await tx
      .delete(userTopics)
      .where(eq(userTopics.userId, userId))
      .returning({ topicId: userTopics.topicId });
    if (followed.length > 0) {
      await tx
        .update(topics)
        .set({
          followersCount: sql`greatest(${topics.followersCount} - 1, 0)`,
        })
        .where(
          inArray(
            topics.id,
            followed.map((row) => row.topicId),
          ),
        );
    }
    // Sign-in codes are kept by address, not by user, so no cascade finds them.
    await tx.delete(emailOtps).where(
      inArray(
        emailOtps.email,
        tx
          .select({ email: authIdentities.providerUserId })
          .from(authIdentities)
          .where(
            and(
              eq(authIdentities.userId, userId),
              eq(authIdentities.provider, 'email'),
            ),
          ),
      ),
    );
    await tx.delete(users).where(eq(users.id, userId));
  }

  /**
   * Moves what an anonymous user did to the account, then deletes them. The
   * moved rows let go of the anonymous user's feed items and device, which are
   * deleted with them.
   */
  private async merge(tx: Tx, fromId: string, toId: string): Promise<void> {
    await lockUserFeed(tx, fromId);
    await lockUserFeed(tx, toId);

    const saved = alias(savedItems, 'account_saved');
    await tx
      .update(savedItems)
      .set({ userId: toId })
      .where(
        and(
          eq(savedItems.userId, fromId),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(saved)
              .where(
                and(
                  eq(saved.userId, toId),
                  or(
                    eq(saved.contentItemId, savedItems.contentItemId),
                    eq(saved.practiceId, savedItems.practiceId),
                  ),
                ),
              ),
          ),
        ),
      );

    const progress = alias(playbackProgress, 'account_progress');
    await tx
      .update(playbackProgress)
      .set({ userId: toId, updatedAt: sql`${playbackProgress.updatedAt}` })
      .where(
        and(
          eq(playbackProgress.userId, fromId),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(progress)
              .where(
                and(
                  eq(progress.userId, toId),
                  or(
                    eq(progress.contentItemId, playbackProgress.contentItemId),
                    eq(progress.practiceId, playbackProgress.practiceId),
                  ),
                ),
              ),
          ),
        ),
      );

    await tx
      .update(contentInteractions)
      .set({ userId: toId, feedItemId: null })
      .where(eq(contentInteractions.userId, fromId));

    await tx
      .update(usageSessions)
      .set({
        userId: toId,
        // The daily limit counts a session with a feed item or on the `feed`
        // surface, so one that loses its item keeps counting as the latter.
        surface: sql`case when ${usageSessions.feedItemId} is null then ${usageSessions.surface} else 'feed'::usage_surface end`,
        feedItemId: null,
        deviceId: null,
      })
      .where(eq(usageSessions.userId, fromId));

    await this.deleteUser(tx, fromId);
  }
}
