import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNotNull, or, sql, sum } from 'drizzle-orm';
import { invalidInput } from '../common/errors/unprocessable.js';
import { localDate } from '../common/time/local-date.js';
import { ContentService } from '../content/content.service.js';
import { DB, type Db } from '../db/db.module.js';
import {
  feedItems,
  feeds,
  usageLimits,
  usageSessions,
  users,
} from '../db/schema/index.js';
import type { HeartbeatRequest, UsageTodayResponse } from './usage.dto.js';

const DAY_SEC = 24 * 60 * 60;

@Injectable()
export class UsageService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly content: ContentService,
  ) {}

  /**
   * Stores a session's running total. The greatest one sent is kept, so a
   * repeated or late heartbeat adds no time. Everything else about the session
   * is fixed by its first heartbeat.
   */
  async heartbeat(
    userId: string,
    heartbeat: HeartbeatRequest,
  ): Promise<UsageTodayResponse> {
    const { clientSessionId, surface, contentItemId, fromFeed } = heartbeat;
    if ((surface === 'feed') !== (contentItemId === undefined)) {
      throw invalidInput({
        contentItemId: [
          surface === 'feed'
            ? 'the feed surface takes no content item'
            : `the ${surface} surface needs a content item`,
        ],
      });
    }
    const now = new Date();
    const sentStart = Date.parse(heartbeat.startedAt);
    // Written so that an unreadable date (`NaN`) is refused too.
    if (!(now.getTime() - sentStart <= DAY_SEC * 1000)) {
      throw invalidInput({
        startedAt: ['must be a time within the last 24 hours'],
      });
    }
    const startedAt = new Date(Math.min(sentStart, now.getTime()));
    // No session is longer than this, and it keeps the number in an `integer`.
    const sent = Math.min(heartbeat.activeSeconds, DAY_SEC);
    const endedAt = heartbeat.ended ? now : null;

    const day = localDate(await this.user(userId), startedAt);
    const format = contentItemId
      ? await this.content.accessibleFormat(userId, contentItemId)
      : null;
    const feedItemId =
      fromFeed && contentItemId
        ? await this.feedItemOf(userId, day, contentItemId)
        : null;

    // The cap runs from the stored start: a start in the future was stored as
    // the time its first heartbeat came.
    const elapsed = sql`floor(extract(epoch from (${now.toISOString()}::timestamptz - ${usageSessions.startedAt})))`;
    const [stored] = await this.db
      .insert(usageSessions)
      .values({
        clientSessionId,
        userId,
        surface,
        format,
        contentItemId,
        feedItemId,
        localDate: day,
        startedAt,
        lastHeartbeatAt: now,
        endedAt,
        activeSeconds: Math.min(
          sent,
          Math.floor((now.getTime() - startedAt.getTime()) / 1000),
        ),
      })
      .onConflictDoUpdate({
        target: usageSessions.clientSessionId,
        set: {
          activeSeconds: sql`greatest(${usageSessions.activeSeconds}, least(${sent}::integer, ${elapsed}))`,
          lastHeartbeatAt: now,
          endedAt: sql`coalesce(${usageSessions.endedAt}, excluded.ended_at)`,
        },
        setWhere: eq(usageSessions.userId, userId),
      })
      .returning({ id: usageSessions.id });
    // The id is taken by another user's session.
    if (!stored) throw new NotFoundException('Session not found');

    return this.today(userId);
  }

  /** The feed limit and how much of it today has used. */
  async today(userId: string): Promise<UsageTodayResponse> {
    const day = localDate(await this.user(userId), new Date());
    const [[limit], [used]] = await Promise.all([
      this.db
        .select({ sec: usageLimits.dailySeconds })
        .from(usageLimits)
        .where(
          and(eq(usageLimits.userId, userId), eq(usageLimits.scope, 'feed')),
        ),
      this.db
        .select({ sec: sum(usageSessions.activeSeconds).mapWith(Number) })
        .from(usageSessions)
        .where(
          and(
            eq(usageSessions.userId, userId),
            eq(usageSessions.localDate, day),
            or(
              eq(usageSessions.surface, 'feed'),
              isNotNull(usageSessions.feedItemId),
            ),
          ),
        ),
    ]);
    // The guard let the request through, so onboarding wrote the limit.
    return {
      localDate: day,
      feedLimit: { limitSec: limit.sec, usedSec: used.sec ?? 0 },
    };
  }

  private async user(userId: string): Promise<{ timezone: string }> {
    const [user] = await this.db
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, userId));
    return user;
  }

  /** The item in the newest version of that day's feed that has it. */
  private async feedItemOf(
    userId: string,
    day: string,
    contentItemId: string,
  ): Promise<string | null> {
    const [item] = await this.db
      .select({ id: feedItems.id })
      .from(feedItems)
      .innerJoin(feeds, eq(feeds.id, feedItems.feedId))
      .where(
        and(
          eq(feeds.userId, userId),
          eq(feeds.localDate, day),
          eq(feedItems.contentItemId, contentItemId),
        ),
      )
      .orderBy(desc(feeds.version))
      .limit(1);
    return item?.id ?? null;
  }
}
