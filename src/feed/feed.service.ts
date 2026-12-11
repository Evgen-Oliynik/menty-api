/// <reference lib="esnext.temporal" />

import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { localDate } from '../common/time/local-date.js';
import { occurrenceOn } from '../common/time/next-occurrence.js';
import { DB, type Db } from '../db/db.module.js';
import {
  authors,
  contentItems,
  feedItems,
  feeds,
  playbackProgress,
  savedItems,
  sources,
  topics,
  users,
  userSettings,
  userTopics,
} from '../db/schema/index.js';
import { FeedBuilder } from './feed-builder.js';
import type { FeedCard, FeedTodayResponse } from './feed.dto.js';

/** FR-18: how long a first feed waits for the topics' backfills. */
const BACKFILL_WAIT_MS = 5 * 60_000;
const RETRY_AFTER_SEC = 5;

@Injectable()
export class FeedService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly builder: FeedBuilder,
  ) {}

  /**
   * Today's feed, built now if it is due and not built yet. `baseUrl` is the
   * server the client called, which the source icons are served from.
   */
  async today(userId: string, baseUrl: string): Promise<FeedTodayResponse> {
    const [user] = await this.db
      .select({
        timezone: users.timezone,
        completedAt: users.onboardingCompletedAt,
        deliveryTime: userSettings.feedDeliveryTime,
      })
      .from(users)
      .innerJoin(userSettings, eq(userSettings.userId, users.id))
      .where(eq(users.id, userId));
    const now = new Date();
    const today = localDate(user, now);
    // A `time` column reads back as `HH:MM:SS`.
    const deliveryTime = user.deliveryTime.slice(0, 5);

    let [feed] = await this.db
      .select({ id: feeds.id })
      .from(feeds)
      .where(
        and(
          eq(feeds.userId, userId),
          eq(feeds.localDate, today),
          isNull(feeds.supersededAt),
        ),
      );
    if (!feed) {
      // FR-17: a first feed is due at once, a later one at the delivery time.
      if (await this.hasHadFeed(userId)) {
        const dueAt = occurrenceOn(today, user.deliveryTime, user);
        if (now < dueAt) {
          return {
            status: 'waiting',
            localDate: today,
            deliveryTime,
            deliversAt: dueAt.toISOString(),
          };
        }
      } else if (
        // The guard let the request through, so onboarding is complete.
        now.getTime() - user.completedAt!.getTime() < BACKFILL_WAIT_MS &&
        (await this.isBackfilling(userId))
      ) {
        return { status: 'building', retryAfterSec: RETRY_AFTER_SEC };
      }
      feed = await this.builder.build(userId, today, 'scheduled', {
        onlyIfMissing: true,
      });
    }

    // Today's feed exists, so the next one comes tomorrow.
    const tomorrow = Temporal.PlainDate.from(today).add({ days: 1 }).toString();
    return {
      status: 'ready',
      localDate: today,
      deliveryTime,
      nextDeliversAt: occurrenceOn(
        tomorrow,
        user.deliveryTime,
        user,
      ).toISOString(),
      items: await this.cards(userId, feed.id, baseUrl),
    };
  }

  private async hasHadFeed(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: feeds.id })
      .from(feeds)
      .where(eq(feeds.userId, userId))
      .limit(1);
    return rows.length > 0;
  }

  private async isBackfilling(userId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: topics.id })
      .from(userTopics)
      .innerJoin(topics, eq(topics.id, userTopics.topicId))
      .where(
        and(
          eq(userTopics.userId, userId),
          eq(topics.isActive, true),
          eq(topics.ingestStatus, 'backfilling'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** The feed's cards in order, or only `contentItemId`'s. */
  async cards(
    userId: string,
    feedId: string,
    baseUrl: string,
    contentItemId?: string,
  ): Promise<FeedCard[]> {
    const rows = await this.db
      .select({
        item: contentItems,
        position: feedItems.position,
        reason: feedItems.reason,
        state: feedItems.state,
        source: {
          key: sources.key,
          name: sources.name,
          iconUrl: sources.iconUrl,
          allowsFullText: sources.allowsFullText,
        },
        author: {
          id: authors.id,
          name: authors.name,
          handle: authors.handle,
          avatarUrl: authors.avatarUrl,
        },
        topic: { slug: topics.slug, name: topics.name },
        savedId: savedItems.id,
        positionSec: playbackProgress.positionSec,
      })
      .from(feedItems)
      .innerJoin(contentItems, eq(contentItems.id, feedItems.contentItemId))
      .innerJoin(sources, eq(sources.id, contentItems.sourceId))
      .leftJoin(authors, eq(authors.id, contentItems.authorId))
      .leftJoin(topics, eq(topics.id, feedItems.topicId))
      .leftJoin(
        savedItems,
        and(
          eq(savedItems.userId, userId),
          eq(savedItems.contentItemId, contentItems.id),
        ),
      )
      .leftJoin(
        playbackProgress,
        and(
          eq(playbackProgress.userId, userId),
          eq(playbackProgress.contentItemId, contentItems.id),
        ),
      )
      .where(
        and(
          eq(feedItems.feedId, feedId),
          isNotNull(feedItems.contentItemId),
          contentItemId
            ? eq(feedItems.contentItemId, contentItemId)
            : undefined,
        ),
      )
      .orderBy(asc(feedItems.position));

    return rows.map(({ item, source, author, ...row }) => ({
      contentItemId: item.id,
      position: row.position,
      format: item.format,
      playerKind: item.playerKind,
      title: item.title,
      summary: item.summary,
      imageUrl: item.imageUrl,
      canonicalUrl: item.canonicalUrl,
      source: {
        key: source.key,
        name: source.name,
        iconUrl: source.iconUrl && new URL(source.iconUrl, baseUrl).href,
      },
      author: author && {
        name: author.name,
        handle: author.handle,
        avatarUrl: author.avatarUrl,
      },
      publishedAt: item.publishedAt?.toISOString() ?? null,
      lengthSec: item.readingTimeSec ?? item.durationSec,
      topic: row.topic,
      // The builder writes one for every content item.
      reason: row.reason!,
      state: row.state,
      saved: row.savedId !== null,
      // FR-9, also for a source that stopped allowing it after extraction.
      fullText: source.allowsFullText && item.extractionStatus === 'extracted',
      positionSec: row.positionSec ?? 0,
    }));
  }
}
