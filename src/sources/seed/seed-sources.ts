import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/db.module.js';
import { sourceFeeds, sources, topics } from '../../db/schema/index.js';
import type { SeedSource } from './parse-sources.js';

export interface SeedSourcesResult {
  sourcesAdded: number;
  sourcesUpdated: number;
  sourcesDeactivated: number;
  feedsAdded: number;
  feedsUpdated: number;
  feedsDeactivated: number;
}

/** The path the API serves a source's icon at. */
export const iconPath = (key: string): string => `/source-icons/${key}.svg`;

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/**
 * Makes `sources` and `source_feeds` match the file: sources by `key`, feeds by
 * `(connector, locator)`. Writes only what differs and deactivates, never
 * deletes, what the file dropped. Throws, naming the feed, on an unknown topic
 * slug; nothing is written then.
 */
export function seedSources(
  db: Pick<Db, 'transaction'>,
  seed: SeedSource[],
  seedsDir: string,
): Promise<SeedSourcesResult> {
  return db.transaction(async (tx) => {
    const result: SeedSourcesResult = {
      sourcesAdded: 0,
      sourcesUpdated: 0,
      sourcesDeactivated: 0,
      feedsAdded: 0,
      feedsUpdated: 0,
      feedsDeactivated: 0,
    };

    const topicIds = new Map(
      (await tx.select({ id: topics.id, slug: topics.slug }).from(topics)).map(
        (row) => [row.slug, row.id],
      ),
    );
    for (const source of seed) {
      for (const feed of source.feeds) {
        if (feed.topic !== null && !topicIds.has(feed.topic)) {
          throw new Error(
            `Unknown topic "${feed.topic}", ${source.key}: ${feed.connector} ${feed.locator}`,
          );
        }
      }
    }

    const existingSources = new Map(
      (await tx.select().from(sources)).map((row) => [row.key, row]),
    );
    const existingFeeds = new Map(
      (await tx.select().from(sourceFeeds)).map((row) => [
        `${row.connector} ${row.locator}`,
        row,
      ]),
    );

    const keptFeedIds: string[] = [];
    for (const source of seed) {
      const iconUrl = (await exists(
        join(seedsDir, 'source-icons', `${source.key}.svg`),
      ))
        ? iconPath(source.key)
        : null;
      const values = {
        name: source.name,
        homepageUrl: source.homepage,
        allowsFullText: source.allowsFullText,
        iconUrl,
      };
      const row = existingSources.get(source.key);
      let sourceId: string;
      if (!row) {
        [{ id: sourceId }] = await tx
          .insert(sources)
          .values({ key: source.key, ...values })
          .returning({ id: sources.id });
        result.sourcesAdded++;
      } else {
        sourceId = row.id;
        if (
          row.name !== values.name ||
          row.homepageUrl !== values.homepageUrl ||
          row.allowsFullText !== values.allowsFullText ||
          row.iconUrl !== values.iconUrl ||
          !row.isActive
        ) {
          await tx
            .update(sources)
            .set({ ...values, isActive: true })
            .where(eq(sources.id, row.id));
          result.sourcesUpdated++;
        }
      }

      for (const feed of source.feeds) {
        const feedValues = {
          sourceId,
          topicId: feed.topic === null ? null : topicIds.get(feed.topic)!,
          language: feed.language,
          fetchIntervalMinutes: feed.fetchIntervalMinutes,
          isGeneral: feed.general,
        };
        const feedRow = existingFeeds.get(`${feed.connector} ${feed.locator}`);
        if (!feedRow) {
          const [inserted] = await tx
            .insert(sourceFeeds)
            .values({
              connector: feed.connector,
              locator: feed.locator,
              ...feedValues,
            })
            .returning({ id: sourceFeeds.id });
          keptFeedIds.push(inserted.id);
          result.feedsAdded++;
          continue;
        }
        keptFeedIds.push(feedRow.id);
        if (
          feedRow.sourceId !== feedValues.sourceId ||
          feedRow.topicId !== feedValues.topicId ||
          feedRow.language !== feedValues.language ||
          feedRow.fetchIntervalMinutes !== feedValues.fetchIntervalMinutes ||
          feedRow.isGeneral !== feedValues.isGeneral ||
          !feedRow.isActive
        ) {
          await tx
            .update(sourceFeeds)
            .set({ ...feedValues, isActive: true })
            .where(eq(sourceFeeds.id, feedRow.id));
          result.feedsUpdated++;
        }
      }
    }

    const droppedFeeds = await tx
      .update(sourceFeeds)
      .set({ isActive: false })
      .where(
        and(
          eq(sourceFeeds.isActive, true),
          keptFeedIds.length > 0
            ? notInArray(sourceFeeds.id, keptFeedIds)
            : sql`true`,
        ),
      )
      .returning({ id: sourceFeeds.id });
    result.feedsDeactivated = droppedFeeds.length;

    const keys = seed.map((source) => source.key);
    const droppedSources = await tx
      .update(sources)
      .set({ isActive: false })
      .where(
        and(
          eq(sources.isActive, true),
          keys.length > 0 ? notInArray(sources.key, keys) : sql`true`,
        ),
      )
      .returning({ id: sources.id });
    result.sourcesDeactivated = droppedSources.length;

    return result;
  });
}
