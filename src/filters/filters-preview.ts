import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import {
  contentFilters,
  contentItems,
  contentItemTopics,
  sourceFeeds,
  sources,
  topics,
} from '../db/schema/index.js';

/** How many items are listed on each side of a filter's threshold. */
const PER_SIDE = 15;
const GENERAL_DAYS = 7;

type Print = (line: string) => void;

const itemLine = (score: number, source: string, title: string) =>
  `  ${score.toFixed(4)}  ${source}  "${title}"`;

/**
 * For each active filter, the `ready` items closest to it on both sides of its
 * threshold, the closest first.
 */
export async function previewFilters(db: Db, print: Print): Promise<void> {
  const filters = await db
    .select({
      id: contentFilters.id,
      key: contentFilters.key,
      threshold: contentFilters.threshold,
      embedded: sql<boolean>`${contentFilters.embedding} is not null`,
    })
    .from(contentFilters)
    .where(eq(contentFilters.isActive, true))
    .orderBy(asc(contentFilters.key));
  if (filters.length === 0) {
    print('No active filters: run `pnpm seed:filters`.');
  }

  for (const { id, key, threshold, embedded } of filters) {
    print(`${key} (threshold ${threshold})`);
    if (!embedded) {
      print('  no embedding: run `pnpm seed:filters`');
      continue;
    }
    // Compared in SQL as the feed builder does, so both split the same way.
    const similarity = sql<number>`1 - (${contentItems.embedding} <=> ${contentFilters.embedding})`;
    const closest = (side: SQL) =>
      db
        .select({
          score: similarity,
          source: sources.name,
          title: contentItems.title,
        })
        .from(contentItems)
        .innerJoin(sources, eq(sources.id, contentItems.sourceId))
        .innerJoin(contentFilters, eq(contentFilters.id, id))
        .where(
          and(
            eq(contentItems.status, 'ready'),
            sql`${contentItems.embedding} is not null`,
            side,
          ),
        )
        .orderBy(desc(similarity))
        .limit(PER_SIDE);
    for (const [label, side] of [
      ['at or above', sql`${similarity} >= ${contentFilters.threshold}`],
      ['below', sql`${similarity} < ${contentFilters.threshold}`],
    ] as const) {
      print(` ${label}:`);
      const items = await closest(side);
      if (items.length === 0) print('  (none)');
      for (const item of items) {
        print(itemLine(item.score, item.source, item.title));
      }
    }
  }
}

/**
 * The `ready` items of the general feeds from the last 7 days, each with its
 * best embedding link to a topic. A `*` marks a link that reaches `threshold`:
 * a user with the News drain who follows that topic still gets the item.
 */
export async function previewGeneral(
  db: Db,
  threshold: number,
  print: Print,
): Promise<void> {
  const links = db
    .select({
      itemId: contentItemTopics.contentItemId,
      topic: topics.name,
      score: contentItemTopics.score,
      passes: sql<boolean>`${gte(contentItemTopics.score, threshold)}`.as(
        'passes',
      ),
    })
    .from(contentItemTopics)
    .innerJoin(topics, eq(topics.id, contentItemTopics.topicId))
    .where(
      and(eq(contentItemTopics.method, 'embedding'), eq(topics.isActive, true)),
    )
    .as('links');
  const from = new Date(Date.now() - GENERAL_DAYS * 86_400_000);
  const items = await db
    .selectDistinctOn([contentItems.id], {
      source: sources.name,
      title: contentItems.title,
      topic: links.topic,
      score: links.score,
      passes: links.passes,
    })
    .from(contentItems)
    .innerJoin(sourceFeeds, eq(sourceFeeds.id, contentItems.sourceFeedId))
    .innerJoin(sources, eq(sources.id, contentItems.sourceId))
    .leftJoin(links, eq(links.itemId, contentItems.id))
    .where(
      and(
        eq(sourceFeeds.isGeneral, true),
        eq(contentItems.status, 'ready'),
        or(
          gte(contentItems.publishedAt, from),
          and(
            isNull(contentItems.publishedAt),
            gte(contentItems.firstSeenAt, from),
          ),
        ),
      ),
    )
    .orderBy(contentItems.id, desc(links.score));

  print(
    `General feeds, last ${GENERAL_DAYS} days: ${items.length} items (* at or above ${threshold})`,
  );
  // The best links first, the items without one last.
  items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  for (const { source, title, topic, score, passes } of items) {
    const link =
      score === null ? 'no topic link' : `${topic} ${score.toFixed(4)}`;
    print(`${passes ? '*' : ' '} ${link}  ${source}  "${title}"`);
  }
}
