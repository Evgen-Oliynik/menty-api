import { and, eq, inArray } from 'drizzle-orm';
import type { ContentProcessService } from '../content/content-process.service.js';
import type { Db } from '../db/db.module.js';
import { contentItems, sourceFeeds, sources } from '../db/schema/index.js';
import { CONTENT_PROCESS_JOB } from '../jobs/job-names.js';
import { JobQueue } from '../jobs/job-queue.js';
import { type ConnectorMap, IngestFeedService } from './ingest-feed.service.js';

/** Keeps the ids of the items a fetch enqueues, for the run to process itself: nothing goes to a real queue. */
class CollectingQueue extends JobQueue {
  private ids: string[] = [];

  /** The ids collected since the last call. */
  take(): string[] {
    return this.ids.splice(0);
  }

  send(name: string, data: object): Promise<void> {
    if (name === CONTENT_PROCESS_JOB) {
      this.ids.push((data as { contentItemId: string }).contentItemId);
    }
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

/** Fetches every active feed once and processes each one's new items, one at a time. */
export async function runIngest(options: IngestRunOptions): Promise<void> {
  const { db, content, print } = options;
  const queue = new CollectingQueue();
  const service = new IngestFeedService(db, queue, options.connectors);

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
    const ids = queue.take();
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
