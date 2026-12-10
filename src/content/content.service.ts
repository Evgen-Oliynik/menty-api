import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, exists, or } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  authors,
  contentBodies,
  contentItems,
  feedItems,
  feeds,
  savedItems,
  sources,
} from '../db/schema/index.js';
import type { ContentResponse } from './content.dto.js';
import { htmlToBlocks, type Block } from './html-to-blocks.js';

@Injectable()
export class ContentService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * An item as the Reader shows it, for one that is in any of the user's feeds
   * or saved; `404` otherwise. `baseUrl` is the server the client called, which
   * the source icons are served from.
   */
  async get(
    userId: string,
    contentItemId: string,
    baseUrl: string,
  ): Promise<ContentResponse> {
    const inFeed = this.db
      .select({ id: feedItems.id })
      .from(feedItems)
      .innerJoin(feeds, eq(feeds.id, feedItems.feedId))
      .where(
        and(
          eq(feeds.userId, userId),
          eq(feedItems.contentItemId, contentItems.id),
        ),
      );
    const saved = this.db
      .select({ id: savedItems.id })
      .from(savedItems)
      .where(
        and(
          eq(savedItems.userId, userId),
          eq(savedItems.contentItemId, contentItems.id),
        ),
      );
    const [row] = await this.db
      .select({
        item: contentItems,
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
        html: contentBodies.html,
      })
      .from(contentItems)
      .innerJoin(sources, eq(sources.id, contentItems.sourceId))
      .leftJoin(authors, eq(authors.id, contentItems.authorId))
      .leftJoin(contentBodies, eq(contentBodies.contentItemId, contentItems.id))
      .where(
        and(
          eq(contentItems.id, contentItemId),
          or(exists(inFeed), exists(saved)),
        ),
      );
    if (!row) throw new NotFoundException('Content not found');
    const { item, source, author, html } = row;

    // FR-9, also for a source that stopped allowing it after extraction.
    const body =
      source.allowsFullText && item.extractionStatus === 'extracted'
        ? html
        : null;
    const excerpt: Block = {
      type: 'paragraph',
      spans: item.summary ? [{ text: item.summary }] : [],
    };

    return {
      contentItemId: item.id,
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
      publishedAt: item.publishedAt?.toISOString() ?? null,
      lengthSec: item.readingTimeSec ?? item.durationSec,
      fullText: body !== null,
      blocks: body === null ? [excerpt] : htmlToBlocks(body),
    };
  }
}
