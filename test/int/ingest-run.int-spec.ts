import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import { ContentProcessService } from '../../src/content/content-process.service.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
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
} from '../../src/ingest/connectors/connector.js';
import { runIngest } from '../../src/ingest/ingest-run.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

/** Gives each feed two items of its own. */
class FakeConnector extends Connector {
  fetch(feed: FeedRef): Promise<FetchResult> {
    return Promise.resolve({
      status: 'ok',
      items: [1, 2].map((n) => ({
        externalId: `${feed.locator}#${n}`,
        url: `${feed.locator}/post-${n}`,
        title: `Story ${n} of ${feed.locator}`,
        summary: 'Summary',
        publishedAt: new Date('2026-06-01T10:00:00Z'),
        format: 'read' as const,
        playerKind: 'reader' as const,
        categories: [],
      })),
    });
  }
}

describe('ingest:run', () => {
  let app: INestApplication;
  let db: Db;
  let content: ContentProcessService;
  let tag: string;
  let topicId: string;
  let sourceId: string;
  let bound: string;
  let unbound: string;
  let lines: string[];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JobQueue)
      .useValue({
        send: () => Promise.reject(new Error('the run must not use the queue')),
        schedule: () => Promise.resolve(),
        work: () => Promise.resolve(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    content = app.get(ContentProcessService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    lines = [];
    tag = Math.random().toString(36).slice(2, 10);
    [{ id: topicId }] = await db
      .insert(topics)
      .values({ slug: `t-${tag}`, name: `T ${tag}` })
      .returning({ id: topics.id });
    [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `s${tag}`, name: 'S' })
      .returning({ id: sources.id });
    bound = `https://bound.example/${tag}`;
    unbound = `https://unbound.example/${tag}`;
    await db.insert(sourceFeeds).values([
      { sourceId, connector: 'rss', locator: bound, topicId },
      { sourceId, connector: 'rss', locator: unbound },
    ]);
  });

  // Other specs delete topics and feeds, so leave none of ours behind.
  afterEach(async () => {
    await db.delete(contentItemTopics);
    await db.delete(contentItems);
    await db.delete(ingestRuns);
    await db.delete(sourceFeeds);
    await db.delete(sources);
    await db.delete(topics).where(eq(topics.id, topicId));
  });

  const run = (
    options: {
      feed?: string;
      content?: Pick<ContentProcessService, 'process'>;
    } = {},
  ) =>
    runIngest({
      db,
      connectors: { rss: new FakeConnector() },
      content,
      print: (line) => lines.push(line),
      ...options,
    });
  const statuses = async () =>
    (await db.select({ status: contentItems.status }).from(contentItems))
      .map((item) => item.status)
      .sort();

  it('processes the new items and prints the counts per feed', async () => {
    await run();

    // Bound items are linked by their feed; no topic is close to the others.
    expect(await statuses()).toEqual([
      'ready',
      'ready',
      'rejected',
      'rejected',
    ]);
    expect(lines.sort()).toEqual([
      `rss ${bound}: items_seen=2 items_new=2 status=ok ready=2 rejected=0`,
      `rss ${unbound}: items_seen=2 items_new=2 status=ok ready=0 rejected=2`,
    ]);

    lines = [];
    await run({ feed: bound });
    expect(lines).toEqual([
      `rss ${bound}: items_seen=2 items_new=0 status=ok ready=0 rejected=0`,
    ]);
  });

  it('prints an item that fails and goes on to the next', async () => {
    let calls = 0;
    await run({
      feed: bound,
      content: {
        process: (id) =>
          ++calls === 1
            ? Promise.reject(new Error('boom'))
            : content.process(id),
      },
    });

    expect(await statuses()).toEqual(['pending', 'ready']);
    expect(lines).toEqual([
      expect.stringMatching(/^Processing of .+ failed: boom$/),
      `rss ${bound}: items_seen=2 items_new=2 status=ok ready=1 rejected=0`,
    ]);
  });

  it('processes on the next run an item that failed in the first', async () => {
    await run({
      feed: bound,
      content: { process: () => Promise.reject(new Error('boom')) },
    });
    expect(await statuses()).toEqual(['pending', 'pending']);

    lines = [];
    await run({ feed: bound });

    expect(await statuses()).toEqual(['ready', 'ready']);
    expect(lines).toEqual([
      `rss ${bound}: items_seen=2 items_new=0 status=ok ready=2 rejected=0`,
    ]);
  });
});
