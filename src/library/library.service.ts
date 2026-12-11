import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  authors,
  contentInteractions,
  contentItems,
  feedItems,
  feeds,
  savedItems,
  sources,
} from '../db/schema/index.js';
import { lockUserFeed } from '../feed/feed-builder.js';
import type { LibraryResponse } from './library.dto.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * What the user saved, whatever the day. Every save and unsave is logged, a
 * repeated one too.
 */
@Injectable()
export class LibraryService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** `baseUrl` is the server the source icons are served from. */
  async list(userId: string, baseUrl: string): Promise<LibraryResponse> {
    const rows = await this.db
      .select({
        item: contentItems,
        savedAt: savedItems.savedAt,
        source: {
          key: sources.key,
          name: sources.name,
          iconUrl: sources.iconUrl,
        },
        author: {
          id: authors.id,
          name: authors.name,
          handle: authors.handle,
          avatarUrl: authors.avatarUrl,
        },
      })
      .from(savedItems)
      .innerJoin(contentItems, eq(contentItems.id, savedItems.contentItemId))
      .innerJoin(sources, eq(sources.id, contentItems.sourceId))
      .leftJoin(authors, eq(authors.id, contentItems.authorId))
      .where(eq(savedItems.userId, userId))
      .orderBy(desc(savedItems.savedAt), desc(savedItems.id));

    return {
      items: rows.map(({ item, source, author, savedAt }) => ({
        contentItemId: item.id,
        format: item.format,
        playerKind: item.playerKind,
        title: item.title,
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
        lengthSec: item.readingTimeSec ?? item.durationSec,
        savedAt: savedAt.toISOString(),
      })),
    };
  }

  /** `404` for an item that was never in one of the user's feeds. */
  async save(userId: string, contentItemId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      // A rebuild keeps saved items, so it must not run beside this.
      await lockUserFeed(tx, userId);
      const feedItemId = await this.latestFeedItem(tx, userId, contentItemId);
      if (!feedItemId) throw new NotFoundException('Not in your feeds');
      await tx
        .insert(savedItems)
        .values({ userId, contentItemId })
        .onConflictDoNothing();
      await tx
        .insert(contentInteractions)
        .values({ userId, contentItemId, feedItemId, type: 'save' });
    });
  }

  /** Never `404`: an item that is not saved is what the caller asked for. */
  async unsave(userId: string, contentItemId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await lockUserFeed(tx, userId);
      const deleted = await tx
        .delete(savedItems)
        .where(
          and(
            eq(savedItems.userId, userId),
            eq(savedItems.contentItemId, contentItemId),
          ),
        )
        .returning({ id: savedItems.id });
      const feedItemId = await this.latestFeedItem(tx, userId, contentItemId);
      // Nothing of the user's to log, and the id may name no content at all.
      if (deleted.length === 0 && !feedItemId) return;
      await tx
        .insert(contentInteractions)
        .values({ userId, contentItemId, feedItemId, type: 'unsave' });
    });
  }

  /** The item's row in the newest of the user's feeds that has it. */
  private async latestFeedItem(
    tx: Tx,
    userId: string,
    contentItemId: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ id: feedItems.id })
      .from(feedItems)
      .innerJoin(feeds, eq(feeds.id, feedItems.feedId))
      .where(
        and(
          eq(feeds.userId, userId),
          eq(feedItems.contentItemId, contentItemId),
        ),
      )
      .orderBy(desc(feeds.localDate), desc(feeds.version))
      .limit(1);
    return row?.id;
  }
}
