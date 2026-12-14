import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  ingestRuns,
  sourceFeeds,
  sources,
  topics,
} from '../../src/db/schema/index.js';
import { parseSources } from '../../src/sources/seed/parse-sources.js';
import { seedSources } from '../../src/sources/seed/seed-sources.js';
import { defaultSeedsDir, SEEDS_DIR } from '../../src/topics/seeds-dir.js';

const feed = (locator: string, extra: object = {}) => ({
  connector: 'rss',
  locator,
  topic: 'nature',
  ...extra,
});
const bbc = {
  key: 'bbc',
  name: 'BBC',
  homepage: 'https://www.bbc.com',
  feeds: [feed('https://a.example/rss'), feed('https://b.example/rss')],
};
const npr = { key: 'npr', name: 'NPR', feeds: [feed('https://c.example/rss')] };

describe('sources seed', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let seedsDir: string;

  const run = (file: object[]) =>
    seedSources(db, parseSources(JSON.stringify(file)), seedsDir);

  beforeEach(async () => {
    seedsDir = await mkdtemp(join(tmpdir(), 'menty-seeds-'));
    await cp(
      join(defaultSeedsDir, 'source-icons'),
      join(seedsDir, 'source-icons'),
      { recursive: true },
    );
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SEEDS_DIR)
      .useValue(seedsDir)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    await db.delete(ingestRuns);
    await db.delete(sourceFeeds);
    await db.delete(sources);
    await db
      .insert(topics)
      .values({ slug: 'nature', name: 'Nature' })
      .onConflictDoNothing();
  });

  afterEach(() => app.close());

  it('inserts, and a second run changes nothing', async () => {
    const first = await run([bbc, npr]);
    expect(first).toMatchObject({ sourcesAdded: 2, feedsAdded: 3 });
    const before = await db.select().from(sourceFeeds);

    const second = await run([bbc, npr]);
    expect(second).toEqual({
      sourcesAdded: 0,
      sourcesUpdated: 0,
      sourcesDeactivated: 0,
      feedsAdded: 0,
      feedsUpdated: 0,
      feedsDeactivated: 0,
    });
    expect(await db.select().from(sourceFeeds)).toEqual(before);
  });

  it('sets icon_url only for a source with an icon file', async () => {
    await run([bbc, { key: 'nofile', name: 'No icon', feeds: [] }]);
    const rows = await db.select().from(sources);
    const icon = (key: string) => rows.find((r) => r.key === key)?.iconUrl;
    expect(icon('bbc')).toBe('/source-icons/bbc.svg');
    expect(icon('nofile')).toBeNull();
  });

  it('deactivates a dropped feed and a dropped source, and reactivates them', async () => {
    await run([bbc, npr]);
    const result = await run([{ ...bbc, feeds: [bbc.feeds[0]] }]);
    expect(result).toMatchObject({
      sourcesDeactivated: 1,
      feedsDeactivated: 2,
    });
    const active = async (table: typeof sources | typeof sourceFeeds) =>
      (await db.select().from(table)).filter((r) => r.isActive).length;
    expect(await active(sources)).toBe(1);
    expect(await active(sourceFeeds)).toBe(1);

    await run([bbc, npr]);
    expect(await active(sources)).toBe(2);
    expect(await active(sourceFeeds)).toBe(3);
  });

  it('keeps one row for a feed when its details change', async () => {
    await run([bbc]);
    await run([
      { ...bbc, feeds: [feed('https://a.example/rss', { language: 'en' })] },
    ]);
    const [row] = await db
      .select()
      .from(sourceFeeds)
      .where(eq(sourceFeeds.locator, 'https://a.example/rss'));
    expect(row.language).toBe('en');
    expect(await db.select().from(sourceFeeds)).toHaveLength(2);
  });

  it('writes the general flag, and changes it on a re-seed', async () => {
    const url = 'https://a.example/rss';
    const flag = async () => {
      const [row] = await db
        .select()
        .from(sourceFeeds)
        .where(eq(sourceFeeds.locator, url));
      return row.isGeneral;
    };
    const withFlag = (general: boolean) => [
      { ...bbc, feeds: [feed(url, { general })] },
    ];

    await run(withFlag(true));
    expect(await flag()).toBe(true);

    expect(await run(withFlag(false))).toMatchObject({ feedsUpdated: 1 });
    expect(await flag()).toBe(false);

    expect(await run(withFlag(true))).toMatchObject({ feedsUpdated: 1 });
    expect(await flag()).toBe(true);
  });

  it('names the feed with an unknown topic and writes nothing', async () => {
    await expect(
      run([
        { ...npr, feeds: [feed('https://c.example/rss', { topic: 'nope' })] },
      ]),
    ).rejects.toThrow(
      /Unknown topic "nope", npr: rss https:\/\/c\.example\/rss/,
    );
    expect(await db.select().from(sources)).toHaveLength(0);
  });

  describe('GET /source-icons/<key>.svg', () => {
    it('serves the file, cacheable', async () => {
      await writeFile(join(seedsDir, 'source-icons/x.svg'), '<svg/>');
      const res = await request(app.getHttpServer())
        .get('/source-icons/x.svg')
        .expect(200);
      expect(res.headers['content-type']).toMatch(/image\/svg\+xml/);
      expect(res.headers['cache-control']).toBe('public, max-age=86400');
    });

    it('is 404, not cacheable, for a missing file or a bad name', async () => {
      for (const path of [
        '/source-icons/missing.svg',
        '/source-icons/bbc',
        '/source-icons/..%2Fsources.json.svg',
      ]) {
        const res = await request(app.getHttpServer()).get(path).expect(404);
        expect(res.headers['cache-control']).toBeUndefined();
      }
    });
  });
});
