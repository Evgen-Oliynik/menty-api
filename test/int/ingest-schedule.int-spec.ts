import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, like } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authors,
  contentItems,
  contentItemTopics,
  ingestRuns,
  sourceFeeds,
  sources,
  topics,
} from '../../src/db/schema/index.js';
import {
  Connector,
  type FetchResult,
} from '../../src/ingest/connectors/connector.js';
import { BackfillTopicService } from '../../src/ingest/backfill-topic.service.js';
import {
  CONNECTORS,
  IngestFeedService,
} from '../../src/ingest/ingest-feed.service.js';
import { IngestTickService } from '../../src/ingest/ingest-tick.service.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

class FakeConnector extends Connector {
  next: FetchResult | Error = { status: 'ok', items: [] };
  fetch(): Promise<FetchResult> {
    return this.next instanceof Error
      ? Promise.reject(this.next)
      : Promise.resolve(this.next);
  }
}

describe('ingest schedule and topic backfill', () => {
  let app: INestApplication;
  let db: Db;
  let tick: IngestTickService;
  let backfill: BackfillTopicService;
  const connector = new FakeConnector();
  const sent: { name: string; data: Record<string, unknown> }[] = [];
  let tag: string;
  let sourceId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONNECTORS)
      .useValue({ rss: connector })
      .overrideProvider(JobQueue)
      .useValue({
        send: (name: string, data: Record<string, unknown>) => {
          sent.push({ name, data });
          return Promise.resolve();
        },
        schedule: () => Promise.resolve(),
        work: () => Promise.resolve(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    tick = app.get(IngestTickService);
    backfill = app.get(BackfillTopicService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    sent.length = 0;
    connector.next = { status: 'ok', items: [] };
    tag = Math.random().toString(36).slice(2, 10);
    [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `s${tag}`.slice(0, 32), name: 'S' })
      .returning({ id: sources.id });
  });

  // Other specs delete topics and sources, so leave none of ours behind.
  afterEach(async () => {
    await db.delete(contentItemTopics);
    await db.delete(contentItems);
    await db.delete(authors);
    await db.delete(ingestRuns);
    await db.delete(sourceFeeds);
    await db.delete(sources).where(eq(sources.id, sourceId));
    await db.delete(topics).where(like(topics.slug, `t-${tag}-%`));
  });

  const makeTopic = async (followers: number) => {
    const [topic] = await db
      .insert(topics)
      .values({
        slug: `t-${tag}-${Math.random().toString(36).slice(2, 6)}`,
        name: 'T',
        followersCount: followers,
      })
      .returning();
    return topic.id;
  };
  let n = 0;
  const makeFeed = async (
    topicId: string | null,
    extra: Partial<typeof sourceFeeds.$inferInsert> = {},
  ) => {
    n += 1;
    const [feed] = await db
      .insert(sourceFeeds)
      .values({
        sourceId,
        connector: 'rss',
        locator: `https://f.example/${tag}/${n}`,
        topicId,
        ...extra,
      })
      .returning();
    return feed.id;
  };
  const fetched = () =>
    sent
      .filter((s) => s.name === 'ingest.fetch-feed')
      .map((s) => s.data.feedId);
  const topicRow = async (id: string) =>
    (await db.select().from(topics).where(eq(topics.id, id)))[0];

  describe('ingest.tick', () => {
    it('enqueues due feeds, skipping unfollowed topics and recent fetches', async () => {
      const followed = await makeTopic(1);
      const unfollowed = await makeTopic(0);
      const dueBound = await makeFeed(followed);
      const dueFree = await makeFeed(null);
      const idle = await makeFeed(unfollowed);
      const recent = await makeFeed(followed, { lastFetchedAt: new Date() });
      const inactive = await makeFeed(followed, { isActive: false });
      const backedOff = await makeFeed(followed, {
        lastFetchedAt: new Date(Date.now() - 90 * 60_000),
        consecutiveFailures: 2,
      });

      await tick.tick();

      const ids = fetched();
      expect(ids).toEqual(expect.arrayContaining([dueBound, dueFree]));
      expect(ids).not.toContain(idle);
      expect(ids).not.toContain(recent);
      expect(ids).not.toContain(inactive);
      expect(ids).not.toContain(backedOff);
    });

    it('retries a failed topic that has followers', async () => {
      const topicId = await makeTopic(2);
      const unfollowed = await makeTopic(0);
      await db
        .update(topics)
        .set({ ingestStatus: 'failed' })
        .where(eq(topics.id, topicId));
      await db
        .update(topics)
        .set({ ingestStatus: 'failed' })
        .where(eq(topics.id, unfollowed));

      await tick.tick();

      const retried = sent
        .filter((s) => s.name === 'ingest.backfill-topic')
        .map((s) => s.data.topicId);
      expect(retried).toContain(topicId);
      expect(retried).not.toContain(unfollowed);
      expect((await topicRow(topicId)).ingestStatus).toBe('backfilling');
    });
  });

  /** Runs the settle job the backfill left behind, as the worker would. */
  const settle = async (fetchedAt?: Date) => {
    const job = sent.findLast((s) => s.name === 'ingest.backfill-settle')!;
    sent.length = 0;
    await backfill.settle(
      job.data.topicId as string,
      fetchedAt?.toISOString() ?? (job.data.fetchedAt as string),
    );
  };
  const item = {
    externalId: 'guid-1',
    url: 'https://example.com/post-1',
    title: 'A story',
    summary: 'Summary',
    publishedAt: new Date(),
    format: 'read' as const,
    playerKind: 'reader' as const,
    categories: [],
  };

  describe('ingest.backfill-topic', () => {
    it('waits for the pending items, then is ready', async () => {
      const topicId = await makeTopic(1);
      const feedId = await makeFeed(topicId);
      connector.next = { status: 'ok', items: [item] };
      await backfill.run(topicId);

      await settle();

      expect((await topicRow(topicId)).ingestStatus).toBe('backfilling');
      expect(sent.map((s) => s.name)).toEqual(['ingest.backfill-settle']);

      await db
        .update(contentItems)
        .set({ status: 'ready' })
        .where(eq(contentItems.sourceFeedId, feedId));
      await settle();

      expect((await topicRow(topicId)).ingestStatus).toBe('ready');
      expect(sent).toEqual([{ name: 'feed.topic-ready', data: { topicId } }]);
    });

    it('is ready 5 minutes after the fetches, items pending or not', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      connector.next = { status: 'ok', items: [item] };
      await backfill.run(topicId);

      await settle(new Date(Date.now() - 5 * 60_000));

      expect((await topicRow(topicId)).ingestStatus).toBe('ready');
      expect(sent.map((s) => s.name)).toEqual(['feed.topic-ready']);
    });

    it('marks the topic ready and announces it', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      await backfill.run(topicId);
      expect((await topicRow(topicId)).ingestStatus).toBe('backfilling');
      await settle();

      const row = await topicRow(topicId);
      expect(row.ingestStatus).toBe('ready');
      expect(row.backfilledAt).not.toBeNull();
      expect(row.lastIngestedAt).not.toBeNull();
      expect(sent).toContainEqual({
        name: 'feed.topic-ready',
        data: { topicId },
      });
    });

    it('fails when the last settle attempt throws, and the next tick retries it', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      await backfill.run(topicId);
      const fetchedAt = new Date().toISOString();
      // Announcing the topic is what throws, so `ready` is rolled back.
      const send = vi.spyOn(app.get(JobQueue), 'send');

      send.mockRejectedValueOnce(new Error('queue down'));
      await expect(backfill.settle(topicId, fetchedAt)).rejects.toThrow(
        'queue down',
      );
      expect((await topicRow(topicId)).ingestStatus).toBe('backfilling');

      send.mockRejectedValueOnce(new Error('queue down'));
      await expect(
        backfill.settle(topicId, fetchedAt, { lastAttempt: true }),
      ).rejects.toThrow('queue down');
      send.mockRestore();
      expect((await topicRow(topicId)).ingestStatus).toBe('failed');

      await tick.tick();

      expect(sent).toContainEqual({
        name: 'ingest.backfill-topic',
        data: { topicId },
      });
    });

    it('is ready after the first look for a topic with no feeds', async () => {
      const topicId = await makeTopic(1);
      await backfill.run(topicId);
      await settle();
      expect((await topicRow(topicId)).ingestStatus).toBe('ready');
      expect(sent.map((s) => s.name)).toContain('feed.topic-ready');
    });

    it('fails when every feed failed, without announcing', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      await makeFeed(topicId);
      connector.next = new Error('boom');
      await backfill.run(topicId);

      const row = await topicRow(topicId);
      expect(row.ingestStatus).toBe('failed');
      expect(row.backfilledAt).toBeNull();
      expect(sent.map((s) => s.name)).not.toContain('ingest.backfill-settle');
      expect(sent.map((s) => s.name)).not.toContain('feed.topic-ready');
    });

    it('fails on an unexpected throw, and the next tick retries it', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      const run = vi
        .spyOn(app.get(IngestFeedService), 'run')
        .mockRejectedValueOnce(new Error('db down'));

      await expect(backfill.run(topicId)).rejects.toThrow('db down');
      run.mockRestore();
      expect((await topicRow(topicId)).ingestStatus).toBe('failed');

      await tick.tick();

      expect(sent).toContainEqual({
        name: 'ingest.backfill-topic',
        data: { topicId },
      });
    });

    it('holds the topic while a retry runs, so the tick skips it', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      await db
        .update(topics)
        .set({ ingestStatus: 'failed' })
        .where(eq(topics.id, topicId));
      // The tick fires while the retry is fetching.
      const run = vi
        .spyOn(app.get(IngestFeedService), 'run')
        .mockImplementationOnce(async () => {
          await tick.tick();
          return null;
        });

      await backfill.run(topicId);
      run.mockRestore();

      expect(sent).not.toContainEqual({
        name: 'ingest.backfill-topic',
        data: { topicId },
      });
    });

    it('is ready when at least one feed worked', async () => {
      const topicId = await makeTopic(1);
      await makeFeed(topicId);
      await makeFeed(topicId, { isActive: false });
      await backfill.run(topicId);
      await settle();
      expect((await topicRow(topicId)).ingestStatus).toBe('ready');
    });
  });
});
