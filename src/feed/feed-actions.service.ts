import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { localDate } from '../common/time/local-date.js';
import { DB, type Db } from '../db/db.module.js';
import {
  contentInteractions,
  feedItems,
  feeds,
  savedItems,
  users,
} from '../db/schema/index.js';
import { lockUserFeed } from './feed-builder.js';
import type { FeedCard } from './feed.dto.js';
import { FeedService } from './feed.service.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type FeedItem = typeof feedItems.$inferSelect;
type ItemChange = Partial<typeof feedItems.$inferInsert>;
type Interaction = Pick<typeof contentInteractions.$inferInsert, 'type'> & {
  meta?: { undo: true };
};

/**
 * What the user does with a card of today's feed. An item is addressed by its
 * content item, so an action still finds it after a rebuild; one that is not in
 * today's active feed is `404`, except in `seen`. Every action is logged, a
 * repeated one too.
 */
@Injectable()
export class FeedActionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly feed: FeedService,
  ) {}

  /**
   * Unseen items become seen, one impression each; the others stay. Impressions
   * are best-effort, so an id that is not in today's feed is skipped.
   */
  async seen(userId: string, contentItemIds: string[]): Promise<void> {
    const ids = [...new Set(contentItemIds)];
    if (ids.length === 0) return;
    await this.db.transaction(async (tx) => {
      const items = await this.lockItems(tx, userId, ids);
      const unseen = items.filter((item) => item.state === 'unseen');
      if (unseen.length === 0) return;
      await tx
        .update(feedItems)
        .set({ state: 'seen', seenAt: new Date() })
        .where(
          inArray(
            feedItems.id,
            unseen.map((item) => item.id),
          ),
        );
      await tx.insert(contentInteractions).values(
        unseen.map((item) => ({
          userId,
          contentItemId: item.contentItemId!,
          feedItemId: item.id,
          type: 'impression' as const,
        })),
      );
    });
  }

  setDone(
    userId: string,
    contentItemId: string,
    done: boolean,
    baseUrl: string,
  ): Promise<FeedCard> {
    return this.act(userId, contentItemId, baseUrl, async (tx, item) => {
      const now = new Date();
      if (done) {
        await this.change(tx, item, {
          state: 'done',
          doneAt: item.doneAt ?? now,
          seenAt: item.seenAt ?? now,
          hiddenAt: null,
        });
        return { type: 'done' };
      }
      if (item.doneAt) {
        await this.change(tx, item, {
          state: item.state === 'done' ? 'seen' : item.state,
          doneAt: null,
        });
      }
      return { type: 'done', meta: { undo: true } };
    });
  }

  /** Hiding keeps `done_at`, so undoing it gives a done item back as done. */
  setHidden(
    userId: string,
    contentItemId: string,
    hidden: boolean,
    baseUrl: string,
  ): Promise<FeedCard> {
    return this.act(userId, contentItemId, baseUrl, async (tx, item) => {
      const now = new Date();
      if (hidden) {
        await this.change(tx, item, {
          state: 'hidden',
          hiddenAt: item.hiddenAt ?? now,
          seenAt: item.seenAt ?? now,
        });
        return { type: 'hide' };
      }
      if (item.state === 'hidden') {
        await this.change(tx, item, {
          state: item.doneAt ? 'done' : 'seen',
          hiddenAt: null,
        });
      }
      return { type: 'hide', meta: { undo: true } };
    });
  }

  setSaved(
    userId: string,
    contentItemId: string,
    saved: boolean,
    baseUrl: string,
  ): Promise<FeedCard> {
    return this.act(userId, contentItemId, baseUrl, async (tx) => {
      if (saved) {
        await tx
          .insert(savedItems)
          .values({ userId, contentItemId })
          .onConflictDoNothing();
        return { type: 'save' };
      }
      await tx
        .delete(savedItems)
        .where(
          and(
            eq(savedItems.userId, userId),
            eq(savedItems.contentItemId, contentItemId),
          ),
        );
      return { type: 'unsave' };
    });
  }

  async openOriginal(userId: string, contentItemId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx, userId, contentItemId);
      await tx.insert(contentInteractions).values({
        userId,
        contentItemId,
        feedItemId: item.id,
        type: 'open_original',
      });
    });
  }

  /** Applies `apply` to the item, logs what it returns, answers the card. */
  private async act(
    userId: string,
    contentItemId: string,
    baseUrl: string,
    apply: (tx: Tx, item: FeedItem) => Promise<Interaction>,
  ): Promise<FeedCard> {
    const feedId = await this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx, userId, contentItemId);
      const interaction = await apply(tx, item);
      await tx.insert(contentInteractions).values({
        userId,
        contentItemId,
        feedItemId: item.id,
        ...interaction,
      });
      return item.feedId;
    });
    const [card] = await this.feed.cards(
      userId,
      feedId,
      baseUrl,
      contentItemId,
    );
    return card;
  }

  /** The item of today's active feed with this content item, or `404`. */
  private async lockItem(
    tx: Tx,
    userId: string,
    contentItemId: string,
  ): Promise<FeedItem> {
    const [item] = await this.lockItems(tx, userId, [contentItemId]);
    if (!item) throw new NotFoundException("Not in today's feed");
    return item;
  }

  /**
   * The items of today's active feed with any of these content items. Locks the
   * user's feed until `tx` ends.
   */
  private async lockItems(
    tx: Tx,
    userId: string,
    contentItemIds: string[],
  ): Promise<FeedItem[]> {
    await lockUserFeed(tx, userId);
    const [user] = await tx
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, userId));
    const rows = await tx
      .select({ item: feedItems })
      .from(feedItems)
      .innerJoin(feeds, eq(feeds.id, feedItems.feedId))
      .where(
        and(
          eq(feeds.userId, userId),
          eq(feeds.localDate, localDate(user, new Date())),
          isNull(feeds.supersededAt),
          inArray(feedItems.contentItemId, contentItemIds),
        ),
      );
    return rows.map((row) => row.item);
  }

  private async change(
    tx: Tx,
    item: FeedItem,
    change: ItemChange,
  ): Promise<void> {
    await tx.update(feedItems).set(change).where(eq(feedItems.id, item.id));
  }
}
