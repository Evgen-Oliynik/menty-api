import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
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
  type FeedRef,
  type FetchResult,
  type FetchState,
  type NormalizedItem,
} from '../../src/ingest/connectors/connector.js';
import {
  CONNECTORS,
  IngestFeedService,
} from '../../src/ingest/ingest-feed.service.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

class FakeConnector extends Connector {
  next: FetchResult | Error = { status: 'ok', items: [] };
  states: FetchState[] = [];

  fetch(_feed: FeedRef, state: FetchState): Promise<FetchResult> {
    this.states.push(state);
    return this.next instanceof Error
      ? Promise.reject(this.next)
      : Promise.resolve(this.next);
  }
}

const item = (n: number, extra: Partial<NormalizedItem> = {}) => ({
  externalId: `guid-${n}`,
  url: `https://Example.com/post-${n}/?utm_source=x#frag`,
  title: `Story number ${n}`,
  summary: 'Summary',
  author: { externalId: 'a1', name: 'Ann' },
  publishedAt: new Date('2026-06-01T10:00:00Z'),
  format: 'read' as const,
  playerKind: 'reader' as const,
  categories: [],
  ...extra,
});

describe('ingest.fetch-feed', () => {
  let app: INestApplication;
  let db: Db;
  let service: IngestFeedService;
  let connector: FakeConnector;
  const sent: { name: string; data: object }[] = [];
  let tag: string;
  let topicId: string;

  beforeAll(async () => {
    connector = new FakeConnector();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONNECTORS)
      .useValue({ rss: connector })
      .overrideProvider(JobQueue)
      .useValue({
        send: (name: string, data: object) => {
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
    service = app.get(IngestFeedService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    sent.length = 0;
    connector.next = { status: 'ok', items: [] };
    connector.states = [];
    tag = Math.random().toString(36).slice(2, 10);
    [{ id: topicId }] = await db
      .insert(topics)
      .values({ slug: `t-${tag}`, name: `T ${tag}` })
      .returning({ id: topics.id });
  });

  // Other specs delete topics and feeds, so leave none of ours behind.
  afterEach(async () => {
    await db.delete(contentItemTopics);
    await db.delete(contentItems);
    await db.delete(authors);
    await db.delete(ingestRuns);
    await db.delete(sourceFeeds);
    await db.delete(sources);
    await db.delete(topics).where(eq(topics.id, topicId));
  });

  const makeFeed = async (
    options: { allowsFullText?: boolean; topic?: boolean } = {},
  ) => {
    const [source] = await db
      .insert(sources)
      .values({
        key: `s${tag}`.slice(0, 32),
        name: 'S',
        allowsFullText: options.allowsFullText ?? false,
      })
      .returning();
    const [feed] = await db
      .insert(sourceFeeds)
      .values({
        sourceId: source.id,
        connector: 'rss',
        locator: `https://f.example/${tag}`,
        topicId: options.topic === false ? null : topicId,
      })
      .returning();
    return { source, feed };
  };

  const feedRow = async (id: string) =>
    (await db.select().from(sourceFeeds).where(eq(sourceFeeds.id, id)))[0];
  const runs = (id: string) =>
    db.select().from(ingestRuns).where(eq(ingestRuns.sourceFeedId, id));
  const items = (id: string) =>
    db.select().from(contentItems).where(eq(contentItems.sourceFeedId, id));

  it('stores new items once, with author, topic binding and a process job', async () => {
    const { feed } = await makeFeed();
    connector.next = {
      status: 'ok',
      items: [item(1), item(2)],
      etag: 'e1',
      lastModified: 'lm1',
    };
    await service.run(feed.id);

    const stored = await items(feed.id);
    expect(stored).toHaveLength(2);
    const first = stored.find((i) => i.externalId === 'guid-1')!;
    expect(first.canonicalUrl).toBe('https://example.com/post-1');
    expect(first.urlHash).toHaveLength(64);
    expect(first.status).toBe('pending');
    expect(first.extractionStatus).toBe('not_allowed');
    expect(first.authorId).not.toBeNull();
    const links = await db
      .select()
      .from(contentItemTopics)
      .where(eq(contentItemTopics.contentItemId, first.id));
    expect(links).toEqual([
      {
        contentItemId: first.id,
        topicId,
        score: 1,
        method: 'feed_binding',
      },
    ]);
    expect(sent.filter((s) => s.name === 'content.process')).toHaveLength(2);
    const [run] = await runs(feed.id);
    expect(run).toMatchObject({ status: 'ok', itemsSeen: 2, itemsNew: 2 });
    expect(await feedRow(feed.id)).toMatchObject({
      etag: 'e1',
      lastModified: 'lm1',
      lastStatus: 'ok',
      consecutiveFailures: 0,
    });
    expect((await feedRow(feed.id)).lastFetchedAt).not.toBeNull();
  });

  it('sets extraction status by format and source permission', async () => {
    const { feed } = await makeFeed({ allowsFullText: true, topic: false });
    connector.next = {
      status: 'ok',
      items: [
        item(1),
        item(2, { format: 'watch', playerKind: 'viewer' }),
        item(3, { format: 'listen', playerKind: 'listener' }),
      ],
    };
    await service.run(feed.id);
    const stored = await items(feed.id);
    const byId = (guid: string) => stored.find((i) => i.externalId === guid)!;
    expect(byId('guid-1').extractionStatus).toBe('pending');
    expect(byId('guid-2').extractionStatus).toBe('not_needed');
    expect(byId('guid-3').extractionStatus).toBe('not_needed');
    const links = await db
      .select()
      .from(contentItemTopics)
      .where(eq(contentItemTopics.contentItemId, byId('guid-1').id));
    expect(links).toHaveLength(0);
  });

  it('inserts nothing on a re-run and upserts the author once', async () => {
    const { feed, source } = await makeFeed();
    connector.next = { status: 'ok', items: [item(1), item(2)] };
    await service.run(feed.id);
    sent.length = 0;
    await service.run(feed.id);

    expect(await items(feed.id)).toHaveLength(2);
    expect(sent).toHaveLength(0);
    const [, second] = (await runs(feed.id)).sort((a, b) => a.id - b.id);
    expect(second).toMatchObject({ itemsSeen: 2, itemsNew: 0 });
    expect(
      await db.select().from(authors).where(eq(authors.sourceId, source.id)),
    ).toHaveLength(1);
  });

  it('drops a duplicate title from another source within 3 days, not after', async () => {
    const a = await makeFeed();
    connector.next = { status: 'ok', items: [item(1)] };
    await service.run(a.feed.id);

    tag = `${tag}b`;
    const b = await makeFeed();
    connector.next = {
      status: 'ok',
      items: [
        item(9, {
          title: 'STORY number 1!',
          publishedAt: new Date('2026-06-03T10:00:00Z'),
        }),
        item(8, {
          title: 'Story number 1',
          publishedAt: new Date('2026-06-10T10:00:00Z'),
        }),
      ],
    };
    await service.run(b.feed.id);

    const stored = await items(b.feed.id);
    expect(stored.map((i) => i.externalId)).toEqual(['guid-8']);
    const [run] = await runs(b.feed.id);
    expect(run).toMatchObject({ itemsSeen: 2, itemsNew: 1 });
  });

  it('records not_modified and keeps the stored validators', async () => {
    const { feed } = await makeFeed();
    connector.next = { status: 'ok', items: [item(1)], etag: 'e1' };
    await service.run(feed.id);
    connector.next = { status: 'not_modified', items: [] };
    await service.run(feed.id);

    expect(connector.states[1]).toMatchObject({ etag: 'e1' });
    expect(await feedRow(feed.id)).toMatchObject({
      etag: 'e1',
      lastStatus: 'not_modified',
      consecutiveFailures: 0,
    });
    const [, second] = (await runs(feed.id)).sort((a, b) => a.id - b.id);
    expect(second).toMatchObject({
      status: 'not_modified',
      itemsSeen: 0,
      itemsNew: 0,
    });
  });

  it('records a failure, counts it, and a success resets the count', async () => {
    const { feed } = await makeFeed();
    connector.next = new Error('HTTP 503');
    await service.run(feed.id);
    await service.run(feed.id);

    expect(await feedRow(feed.id)).toMatchObject({
      lastStatus: 'failed',
      consecutiveFailures: 2,
    });
    const failed = await runs(feed.id);
    expect(failed.every((r) => r.status === 'failed')).toBe(true);
    expect(failed[0].error).toBe('HTTP 503');
    expect(failed[0].finishedAt).not.toBeNull();

    connector.next = { status: 'ok', items: [item(1)] };
    await service.run(feed.id);
    expect(await feedRow(feed.id)).toMatchObject({
      lastStatus: 'ok',
      consecutiveFailures: 0,
    });
  });
});
