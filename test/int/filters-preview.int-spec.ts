import { inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Db } from '../../src/db/db.module.js';
import * as schema from '../../src/db/schema/index.js';
import {
  previewFilters,
  previewGeneral,
} from '../../src/filters/filters-preview.js';

const {
  contentFilters,
  contentItems,
  contentItemTopics,
  sourceFeeds,
  sources,
  topics,
} = schema;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** A unit vector whose cosine similarity to `axis` is `similarity`. */
const near = (similarity: number) => {
  const vector = new Array<number>(384).fill(0);
  vector[0] = similarity;
  vector[383] = Math.sqrt(1 - similarity ** 2);
  return vector;
};
const axis = near(1);
/** A vector whose similarity to `axis` is exactly 0.5 in floats. */
const half = new Array<number>(384)
  .fill(0)
  .map((_, i) => Number(i === 0 || (i >= 2 && i < 5)));

describe('filters:preview', () => {
  let pool: pg.Pool;
  let db: Db;
  let tag: string;
  let count = 0;
  let sourceId: string;
  const itemIds: string[] = [];
  const topicIds: string[] = [];
  let lines: string[];

  const print = (line: string) => lines.push(line);

  beforeAll(() => {
    // As the command connects, without the app.
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    db = drizzle({ client: pool, schema });
  });

  beforeEach(async () => {
    lines = [];
    tag = Math.random().toString(36).slice(2, 10);
    await db.delete(contentFilters);
    [{ id: sourceId }] = await db
      .insert(sources)
      .values({ key: `p${tag}`, name: 'Src' })
      .returning({ id: sources.id });
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    await db
      .delete(contentItemTopics)
      .where(inArray(contentItemTopics.contentItemId, itemIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db
      .delete(sourceFeeds)
      .where(inArray(sourceFeeds.sourceId, [sourceId]));
    await db.delete(sources).where(inArray(sources.id, [sourceId]));
    await db.delete(topics).where(inArray(topics.id, topicIds));
    await db.delete(contentFilters);
    itemIds.length = 0;
    topicIds.length = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  const makeItem = async (
    name: string,
    extra: Partial<typeof contentItems.$inferInsert> = {},
  ) => {
    count++;
    const [{ id }] = await db
      .insert(contentItems)
      .values({
        sourceId,
        canonicalUrl: `https://example.com/${tag}/${count}`,
        urlHash: `${tag}-${count}-`.padEnd(64, '0'),
        format: 'read',
        playerKind: 'reader',
        title: `${name} ${tag}`,
        status: 'ready',
        publishedAt: daysAgo(1),
        ...extra,
      })
      .returning({ id: contentItems.id });
    itemIds.push(id);
    return id;
  };

  /** The headings and this test's items, whatever else the database holds. */
  const mine = () =>
    lines.filter((line) => !line.includes('"') || line.includes(tag));

  it('splits each active filter’s closest items at its threshold', async () => {
    await db.insert(contentFilters).values([
      { key: 'spiders', description: 'd', threshold: 0.5, embedding: axis },
      { key: 'bare', description: 'd', threshold: 0.5 },
      {
        key: 'off',
        description: 'd',
        threshold: 0.5,
        embedding: axis,
        isActive: false,
      },
    ]);
    await makeItem('just below', { embedding: near(0.49) });
    await makeItem('at', { embedding: half });
    await makeItem('above', { embedding: near(0.9) });
    await makeItem('far below', { embedding: near(0.1) });
    await makeItem('pending', { embedding: axis, status: 'pending' });
    await makeItem('no embedding');

    await previewFilters(db, print);

    expect(mine()).toEqual([
      'bare (threshold 0.5)',
      '  no embedding: run `pnpm seed:filters`',
      'spiders (threshold 0.5)',
      ' at or above:',
      `  0.9000  Src  "above ${tag}"`,
      `  0.5000  Src  "at ${tag}"`,
      ' below:',
      `  0.4900  Src  "just below ${tag}"`,
      `  0.1000  Src  "far below ${tag}"`,
    ]);
  });

  it('lists the 15 closest on each side', async () => {
    await db.insert(contentFilters).values({
      key: 'spiders',
      description: 'd',
      threshold: 0.5,
      embedding: axis,
    });
    for (let i = 0; i < 16; i++) {
      await makeItem(`above${i}`, { embedding: near(0.9 - i / 100) });
      await makeItem(`below${i}`, { embedding: near(0.4 - i / 100) });
    }

    await previewFilters(db, print);

    const listed = lines.filter((line) => line.includes('"'));
    expect(listed).toHaveLength(30);
    expect(listed[0]).toContain(`"above0 ${tag}"`);
    expect(listed[14]).toContain(`"above14 ${tag}"`);
    expect(listed[15]).toContain(`"below0 ${tag}"`);
    expect(listed[29]).toContain(`"below14 ${tag}"`);
  });

  it('lists the general feeds’ recent items with their best link', async () => {
    const [general, topical] = await db
      .insert(sourceFeeds)
      .values(
        [true, false].map((isGeneral) => ({
          sourceId,
          connector: 'rss' as const,
          locator: `https://example.com/${tag}/${String(isGeneral)}`,
          isGeneral,
        })),
      )
      .returning({ id: sourceFeeds.id });
    const made = await db
      .insert(topics)
      .values(
        ['Sleep', 'Space', 'Gone'].map((name) => ({
          slug: `${name}-${tag}`,
          name,
          isActive: name !== 'Gone',
        })),
      )
      .returning({ id: topics.id });
    topicIds.push(...made.map((t) => t.id));
    const [sleep, space, gone] = topicIds;
    const link = async (
      contentItemId: string,
      topicId: string,
      score: number,
      method: 'embedding' | 'feed_binding' = 'embedding',
    ) => {
      await db
        .insert(contentItemTopics)
        .values({ contentItemId, topicId, score, method });
    };
    const fromGeneral = { sourceFeedId: general.id };

    const below = await makeItem('below', fromGeneral);
    await link(below, sleep, 0.83);
    const at = await makeItem('at', fromGeneral);
    await link(at, sleep, 0.83);
    await link(at, space, 0.86);
    const unlinked = await makeItem('unlinked', fromGeneral);
    await link(unlinked, sleep, 1, 'feed_binding');
    await link(unlinked, gone, 0.99);
    await makeItem('old', { ...fromGeneral, publishedAt: daysAgo(8) });
    await makeItem('topical', { sourceFeedId: topical.id });
    await makeItem('no feed');

    await previewGeneral(db, 0.86, print);

    expect(lines[0]).toMatch(/^General feeds, last 7 days: \d+ items/);
    expect(lines.filter((line) => line.includes(tag))).toEqual([
      `* Space 0.8600  Src  "at ${tag}"`,
      `  Sleep 0.8300  Src  "below ${tag}"`,
      `  no topic link  Src  "unlinked ${tag}"`,
    ]);
  });
});
