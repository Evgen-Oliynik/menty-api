import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import {
  ContentProcessService,
  PAGE_HTTP,
} from '../../src/content/content-process.service.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  contentBodies,
  contentItems,
  contentItemTopics,
  sources,
  topics,
} from '../../src/db/schema/index.js';
import { EmbeddingService } from '../../src/embedding/embedding.service.js';
import type { HttpResponse } from '../../src/ingest/connectors/http-client.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

/** `a` with `weight` of `b` mixed in, as a unit vector: its cosine to `a` falls as `weight` grows. */
function blend(a: number[], b: number[], weight: number): number[] {
  const mixed = a.map((x, i) => x + weight * b[i]);
  const norm = Math.hypot(...mixed);
  return mixed.map((x) => x / norm);
}

describe('content.process', () => {
  let app: INestApplication;
  let db: Db;
  let service: ContentProcessService;
  let embedder: EmbeddingService;
  let sourceId: string;
  let tag: string;
  let count = 0;
  /** What the next page fetch does. */
  let page: () => Promise<HttpResponse>;

  const answer = (status: number, body = '') => {
    page = () =>
      Promise.resolve({
        status,
        headers: { 'content-type': 'text/html' },
        body,
      });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JobQueue)
      .useValue({
        send: () => Promise.resolve(),
        schedule: () => Promise.resolve(),
        work: () => Promise.resolve(),
      })
      .overrideProvider(PAGE_HTTP)
      .useValue({ get: () => page() })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    service = app.get(ContentProcessService);
    embedder = app.get(EmbeddingService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    tag = Math.random().toString(36).slice(2, 10);
    [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `s${tag}`, name: 'S' })
      .returning({ id: sources.id });
  });

  // Other specs delete topics and sources, so leave none of ours behind.
  afterEach(async () => {
    await db.delete(contentItemTopics);
    await db.delete(contentBodies);
    await db.delete(contentItems);
    await db.delete(topics);
    await db.delete(sources).where(eq(sources.id, sourceId));
  });

  const makeItem = async (
    title: string,
    summary: string,
    extra: Partial<typeof contentItems.$inferInsert> = {},
  ) => {
    count++;
    const [item] = await db
      .insert(contentItems)
      .values({
        sourceId,
        canonicalUrl: `https://example.com/${tag}/${count}`,
        urlHash: `${tag}${count}`.padEnd(64, '0'),
        format: 'read',
        playerKind: 'reader',
        title,
        summary,
        ...extra,
      })
      .returning();
    return item;
  };

  const makeTopic = async (name: string, embedding: number[] | null) => {
    const [topic] = await db
      .insert(topics)
      .values({ slug: `${name}-${tag}`, name, embedding })
      .returning();
    return topic;
  };

  const itemVector = async (title: string, summary: string) =>
    (await embedder.embedPassages([`${title}. ${summary}`]))[0];

  const reload = async (id: string) => {
    const [item] = await db
      .select()
      .from(contentItems)
      .where(eq(contentItems.id, id));
    const links = await db
      .select()
      .from(contentItemTopics)
      .where(eq(contentItemTopics.contentItemId, id));
    return { item, links };
  };

  it('embeds the item and links the similar topic, ending ready', async () => {
    const item = await makeItem('Deep sea fish', 'Glowing animals below');
    const similar = await makeTopic(
      'oceans',
      await itemVector('Deep sea fish', 'Glowing animals below'),
    );
    await makeTopic('unrelated', await itemVector('Tax law', 'Filing rules'));
    await makeTopic('no-embedding', null);

    await service.process(item.id);

    const { item: done, links } = await reload(item.id);
    expect(done.status).toBe('ready');
    expect(done.embeddingModel).toBe('fake');
    expect(done.embedding).toHaveLength(384);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      topicId: similar.id,
      method: 'embedding',
    });
    expect(links[0].score).toBeCloseTo(1, 4);
  });

  it('rejects an item no topic is close to', async () => {
    const item = await makeItem('Deep sea fish', 'Glowing animals below');
    await makeTopic('unrelated', await itemVector('Tax law', 'Filing rules'));

    await service.process(item.id);

    const { item: done, links } = await reload(item.id);
    expect(done.status).toBe('rejected');
    expect(done.embedding).toHaveLength(384);
    expect(links).toEqual([]);
  });

  it('rejects an item with no title or a URL that is not http(s)', async () => {
    const untitled = await makeItem('  ', 'Summary');
    const badUrl = await makeItem('Title', 'Summary', {
      canonicalUrl: 'ftp://example.com/file',
    });
    await makeTopic('any', await itemVector('Title', 'Summary'));

    await service.process(untitled.id);
    await service.process(badUrl.id);

    expect((await reload(untitled.id)).item.status).toBe('rejected');
    expect((await reload(badUrl.id)).item.status).toBe('rejected');
  });

  it('links at most 3 topics, the closest first', async () => {
    const item = await makeItem('Deep sea fish', 'Glowing animals below');
    const base = await itemVector('Deep sea fish', 'Glowing animals below');
    const other = await itemVector('Tax law', 'Filing rules');
    const exact = await makeTopic('exact', base);
    const near = await makeTopic('near', blend(base, other, 0.1));
    const nearer = await makeTopic('nearer', blend(base, other, 0.2));
    const farthest = await makeTopic('farthest', blend(base, other, 0.3));

    await service.process(item.id);

    const { item: done, links } = await reload(item.id);
    expect(done.status).toBe('ready');
    const ids = links.sort((a, b) => b.score - a.score).map((l) => l.topicId);
    expect(ids).toEqual([exact.id, near.id, nearer.id]);
    expect(ids).not.toContain(farthest.id);
  });

  it('keeps a feed_binding link and counts it toward ready', async () => {
    const item = await makeItem('Deep sea fish', 'Glowing animals below');
    const bound = await makeTopic('bound', await itemVector('Tax law', 'x'));
    await db.insert(contentItemTopics).values({
      contentItemId: item.id,
      topicId: bound.id,
      score: 1,
      method: 'feed_binding',
    });

    await service.process(item.id);

    const { item: done, links } = await reload(item.id);
    expect(done.status).toBe('ready');
    expect(links).toEqual([
      expect.objectContaining({ topicId: bound.id, method: 'feed_binding' }),
    ]);
  });

  // A public IP literal: the address check passes without a DNS lookup.
  const makePageItem = async () => {
    const item = await makeItem('Deep sea fish', 'Glowing animals below', {
      canonicalUrl: `http://93.184.215.14/${tag}`,
      extractionStatus: 'pending',
    });
    await makeTopic(
      'oceans',
      await itemVector('Deep sea fish', 'Glowing animals below'),
    );
    return item;
  };

  it('rethrows a 503 and leaves the item to be retried', async () => {
    const item = await makePageItem();
    answer(503);

    await expect(service.process(item.id)).rejects.toThrow('503');

    const { item: after } = await reload(item.id);
    expect(after.status).toBe('pending');
    expect(after.extractionStatus).toBe('pending');
  });

  it('fails extraction on a 404 and goes on with the excerpt', async () => {
    const item = await makePageItem();
    answer(404);

    await service.process(item.id);

    const { item: done } = await reload(item.id);
    expect(done.extractionStatus).toBe('failed');
    expect(done.status).toBe('ready');
  });

  it('on the last attempt, a timeout fails extraction and the item is ready', async () => {
    const item = await makePageItem();
    page = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));

    await expect(service.process(item.id)).rejects.toThrow('timed out');
    await service.process(item.id, { lastAttempt: true });

    const { item: done } = await reload(item.id);
    expect(done.extractionStatus).toBe('failed');
    expect(done.status).toBe('ready');
  });

  it('fails extraction of a short article without a retry', async () => {
    const item = await makePageItem();
    answer(
      200,
      '<html><body><article><p>Too short.</p></article></body></html>',
    );

    await service.process(item.id);

    const { item: done } = await reload(item.id);
    expect(done.extractionStatus).toBe('failed');
    expect(done.status).toBe('ready');
  });

  it('rejects the item and logs the error when told the last attempt failed', async () => {
    const item = await makeItem('Deep sea fish', 'Glowing animals below');

    await service.reject(item.id, new Error('boom'));

    expect((await reload(item.id)).item.status).toBe('rejected');
  });
});
