import { and, eq, inArray } from 'drizzle-orm';
import type { ContentProcessService } from '../content/content-process.service.js';
import type { Db } from '../db/db.module.js';
import { contentItems, sourceFeeds, sources } from '../db/schema/index.js';
import { JobQueue } from '../jobs/job-queue.js';
import { type ConnectorMap, IngestFeedService } from './ingest-feed.service.js';

/** Drops what a fetch enqueues: the run processes the pending items itself, nothing goes to a real queue. */
class NoopQueue extends JobQueue {
  send(): Promise<void> {
    return Promise.resolve();
  }
  schedule(): Promise<void> {
    return Promise.resolve();
  }
  work(): Promise<void> {
    return Promise.resolve();
  }
}

export interface IngestRunOptions {
  db: Db;
  connectors: ConnectorMap;
  content: Pick<ContentProcessService, 'process'>;
  /** Only the feed with this locator. */
  feed?: string;
  print: (line: string) => void;
}

/**
 * Fetches every active feed once and processes each one's pending items, one at
 * a time: the new ones and those an earlier run left behind.
 */
export async function runIngest(options: IngestRunOptions): Promise<void> {
  const { db, content, print } = options;
  const service = new IngestFeedService(
    db,
    new NoopQueue(),
    options.connectors,
  );

  const feeds = await db
    .select({
      id: sourceFeeds.id,
      connector: sourceFeeds.connector,
      locator: sourceFeeds.locator,
    })
    .from(sourceFeeds)
    .innerJoin(sources, eq(sources.id, sourceFeeds.sourceId))
    .where(and(eq(sourceFeeds.isActive, true), eq(sources.isActive, true)));
  const chosen = options.feed
    ? feeds.filter((feed) => feed.locator === options.feed)
    : feeds;
  if (options.feed && chosen.length === 0) {
    throw new Error(`No active feed has the locator ${options.feed}`);
  }

  for (const feed of chosen) {
    const result = await service.run(feed.id);
    const pending = await db
      .select({ id: contentItems.id })
      .from(contentItems)
      .where(
        and(
          eq(contentItems.sourceFeedId, feed.id),
          eq(contentItems.status, 'pending'),
        ),
      );
    const ids = pending.map((item) => item.id);
    for (const id of ids) {
      try {
        // The run is the item's only attempt: no job will retry it.
        await content.process(id, { lastAttempt: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        print(`Processing of ${id} failed: ${message}`);
      }
    }
    const processed = ids.length
      ? await db
          .select({ status: contentItems.status })
          .from(contentItems)
          .where(inArray(contentItems.id, ids))
      : [];
    const count = (status: 'ready' | 'rejected') =>
      processed.filter((item) => item.status === status).length;
    print(
      `${feed.connector} ${feed.locator}: items_seen=${result?.itemsSeen ?? 0} items_new=${result?.itemsNew ?? 0} status=${result?.status ?? 'missing'} ready=${count('ready')} rejected=${count('rejected')}${result?.error ? ` (${result.error})` : ''}`,
    );
  }
}
