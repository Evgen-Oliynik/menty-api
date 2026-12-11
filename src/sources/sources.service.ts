import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, exists, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { sourceFeeds, sources, userSources } from '../db/schema/index.js';
import { lockUserFeed } from '../feed/feed-builder.js';
import { FeedRebuildService } from '../feed/feed-rebuild.service.js';
import type { SourceResponse, SourcesResponse } from './sources.dto.js';

/** Which sources the user's feed picks from. */
@Injectable()
export class SourcesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly rebuilds: FeedRebuildService,
  ) {}

  /** `baseUrl` is the server the source icons are served from. */
  async list(userId: string, baseUrl: string): Promise<SourcesResponse> {
    const rows = await this.db
      .select({
        key: sources.key,
        name: sources.name,
        iconUrl: sources.iconUrl,
        defaultEnabled: sources.defaultEnabled,
        choice: userSources.enabled,
      })
      .from(sources)
      .leftJoin(
        userSources,
        and(
          eq(userSources.sourceId, sources.id),
          eq(userSources.userId, userId),
        ),
      )
      .where(
        and(
          eq(sources.isActive, true),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(sourceFeeds)
              .where(
                and(
                  eq(sourceFeeds.sourceId, sources.id),
                  eq(sourceFeeds.isActive, true),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(sources.name), asc(sources.key));

    return {
      sources: rows.map(({ defaultEnabled, choice, ...source }) =>
        toResponse(source, choice ?? defaultEnabled, baseUrl),
      ),
    };
  }

  /** `404` for an unknown or inactive key. */
  async update(
    userId: string,
    key: string,
    enabled: boolean,
    baseUrl: string,
  ): Promise<SourceResponse> {
    const source = await this.db.transaction(async (tx) => {
      // A build running beside this would miss the change, and its feed would
      // not exist yet to be rebuilt.
      await lockUserFeed(tx, userId);
      const [source] = await tx
        .select()
        .from(sources)
        .where(and(eq(sources.key, key), eq(sources.isActive, true)));
      if (!source) throw new NotFoundException('No such source');

      const own = and(
        eq(userSources.userId, userId),
        eq(userSources.sourceId, source.id),
      );
      const [row] = await tx.select().from(userSources).where(own);
      if (enabled === source.defaultEnabled) {
        await tx.delete(userSources).where(own);
      } else {
        await tx
          .insert(userSources)
          .values({ userId, sourceId: source.id, enabled })
          .onConflictDoUpdate({
            target: [userSources.userId, userSources.sourceId],
            set: { enabled, updatedAt: new Date() },
          });
      }
      if (enabled !== (row?.enabled ?? source.defaultEnabled)) {
        await this.rebuilds.choicesChanged(tx, userId);
      }
      return source;
    });
    return toResponse(source, enabled, baseUrl);
  }
}

const toResponse = (
  { key, name, iconUrl }: { key: string; name: string; iconUrl: string | null },
  enabled: boolean,
  baseUrl: string,
): SourceResponse => ({
  key,
  name,
  iconUrl: iconUrl && new URL(iconUrl, baseUrl).href,
  enabled,
});
