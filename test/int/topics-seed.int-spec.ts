import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { asc } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { topics, userTopics } from '../../src/db/schema/index.js';
import { readCatalog } from '../../src/topics/seed/read-catalog.js';
import { EmbeddingService } from '../../src/embedding/embedding.service.js';
import { seedTopics } from '../../src/topics/seed/seed-topics.js';
import { defaultSeedsDir, SEEDS_DIR } from '../../src/topics/seeds-dir.js';
import type { TopicResponse } from '../../src/topics/topics.dto.js';

type File = { topic: string; subtopics: string[] }[];

const initial: File = [
  { topic: 'Music', subtopics: ['Lo-fi', 'Jazz'] },
  { topic: 'Reading', subtopics: [] },
  { topic: 'Sport', subtopics: ['Yoga'] },
];

describe('topic catalog', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let seedsDir: string;
  let accessToken: string;
  let embedder: EmbeddingService;

  // The app reads a copy of `seeds/`, so a test can edit the file.
  beforeEach(async () => {
    seedsDir = await mkdtemp(join(tmpdir(), 'menty-seeds-'));
    await cp(
      join(defaultSeedsDir, 'topic-icons'),
      join(seedsDir, 'topic-icons'),
      { recursive: true },
    );
    await rm(join(seedsDir, 'topic-icons/reading.svg'));

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SEEDS_DIR)
      .useValue(seedsDir)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    embedder = app.get(EmbeddingService);
    await db.delete(userTopics);
    await db.delete(topics);

    const response = await request(app.getHttpServer())
      .post('/auth/anonymous')
      .send({
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '19.2',
        timezone: 'Europe/Kyiv',
        locale: 'en-US',
      })
      .expect(201);
    accessToken = (response.body as AuthResponse).accessToken;
  });

  afterEach(async () => {
    await app.close();
    await rm(seedsDir, { recursive: true });
  });

  const seed = async (file: File) => {
    await writeFile(join(seedsDir, 'topics.json'), JSON.stringify(file));
    const { added, updated, deactivated } = await seedAndEmbed();
    return { added, updated, deactivated };
  };

  const seedAndEmbed = async () =>
    seedTopics(db, await readCatalog(seedsDir), embedder);

  const allRows = () => db.select().from(topics).orderBy(asc(topics.slug));

  const getTopics = async (): Promise<TopicResponse[]> =>
    (
      await request(app.getHttpServer())
        .get('/topics')
        .set('Host', 'api.test:8080')
        .auth(accessToken, { type: 'bearer' })
        .expect(200)
    ).body as TopicResponse[];

  const slugsOf = (tree: TopicResponse[]) =>
    tree.map(({ slug, subtopics }) => [slug, subtopics.map((s) => s.slug)]);

  it('a second run changes nothing', async () => {
    expect(await seed(initial)).toEqual({
      added: 6,
      updated: 0,
      deactivated: 0,
    });
    const before = await allRows();

    expect(await seed(initial)).toEqual({
      added: 0,
      updated: 0,
      deactivated: 0,
    });
    expect(await allRows()).toEqual(before);
  });

  it('embeds on the first run and not on the second', async () => {
    const embedQuery = vi.spyOn(embedder, 'embedQuery');
    const file = [
      {
        topic: 'Music',
        description: 'Sounds.',
        subtopics: [{ name: 'Jazz', description: 'Swing.' }, 'Lo-fi'],
      },
    ];
    await writeFile(join(seedsDir, 'topics.json'), JSON.stringify(file));

    expect((await seedAndEmbed()).embedded).toBe(3);
    expect(embedQuery).toHaveBeenCalledTimes(1);
    expect(embedQuery).toHaveBeenCalledWith([
      'Music. Sounds.',
      'Jazz. Swing.',
      'Lo-fi',
    ]);
    const rows = await allRows();
    expect(rows.map((row) => row.embeddingModel)).toEqual([
      'fake',
      'fake',
      'fake',
    ]);
    expect(rows[0].embedding).toHaveLength(384);

    embedQuery.mockClear();
    expect((await seedAndEmbed()).embedded).toBe(0);
    expect(embedQuery).not.toHaveBeenCalled();

    // Only the topic whose text changed is embedded again.
    file[0].subtopics[0] = { name: 'Jazz', description: 'Bebop.' };
    await writeFile(join(seedsDir, 'topics.json'), JSON.stringify(file));
    expect((await seedAndEmbed()).embedded).toBe(1);

    // A row embedded by another model is embedded again.
    await db.update(topics).set({ embeddingModel: 'multilingual-e5-small@q8' });
    expect((await seedAndEmbed()).embedded).toBe(3);
  });

  it('deactivates what the file dropped, and brings it back', async () => {
    await seed(initial);
    const before = await allRows();
    const jazz = before.find((row) => row.slug === 'music-jazz')!;
    const session = await request(app.getHttpServer())
      .get('/me')
      .auth(accessToken, { type: 'bearer' })
      .expect(200);
    await db.insert(userTopics).values({
      userId: (session.body as { id: string }).id,
      topicId: jazz.id,
      origin: 'manual',
    });

    // Jazz goes, and Sport with its subtopic.
    expect(
      await seed([{ topic: 'Music', subtopics: ['Lo-fi'] }, initial[1]]),
    ).toEqual({ added: 0, updated: 0, deactivated: 3 });

    const after = await allRows();
    expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
    expect(after.filter((row) => !row.isActive).map((row) => row.slug)).toEqual(
      ['music-jazz', 'sport', 'sport-yoga'],
    );
    expect(await db.select().from(userTopics)).toHaveLength(1);
    expect(slugsOf(await getTopics())).toEqual([
      ['music', ['music-lo-fi']],
      ['reading', []],
    ]);

    expect(await seed(initial)).toEqual({
      added: 0,
      updated: 3,
      deactivated: 0,
    });
    expect(await allRows()).toEqual(before);
  });

  it('GET /topics is the tree, with icon URLs where a file exists', async () => {
    await seed(initial);
    const ids = new Map((await allRows()).map((row) => [row.slug, row.id]));
    const entry = (slug: string, name: string) => ({
      id: ids.get(slug),
      slug,
      name,
    });

    expect(await getTopics()).toEqual([
      {
        ...entry('music', 'Music'),
        iconUrl: 'http://api.test:8080/topic-icons/music.svg',
        subtopics: [entry('music-lo-fi', 'Lo-fi'), entry('music-jazz', 'Jazz')],
      },
      { ...entry('reading', 'Reading'), iconUrl: null, subtopics: [] },
      {
        ...entry('sport', 'Sport'),
        iconUrl: 'http://api.test:8080/topic-icons/sport.svg',
        subtopics: [entry('sport-yoga', 'Yoga')],
      },
    ]);
  });

  it('GET /topics follows the order and names of the file', async () => {
    await seed(initial);

    expect(
      await seed([
        initial[2],
        { topic: 'READING', subtopics: [] },
        { topic: 'Music', subtopics: ['Jazz', 'Lo-fi'] },
      ]),
    ).toEqual({ added: 0, updated: 1, deactivated: 0 });

    const tree = await getTopics();
    expect(slugsOf(tree)).toEqual([
      ['sport', ['sport-yoga']],
      ['reading', []],
      ['music', ['music-jazz', 'music-lo-fi']],
    ]);
    expect(tree[1].name).toBe('READING');
  });

  it('GET /topics needs an access token', async () => {
    await request(app.getHttpServer()).get('/topics').expect(401);
  });

  it('serves an icon to anyone', async () => {
    const response = await request(app.getHttpServer())
      .get('/topic-icons/music.svg')
      .buffer(true)
      .expect(200);

    expect(response.headers['content-type']).toBe('image/svg+xml');
    expect(response.headers['cache-control']).toBe('public, max-age=86400');
    expect(String(response.body)).toContain('fill="currentColor"');
  });

  it.each([
    'reading.svg',
    'unknown.svg',
    'Music.svg',
    'music',
    'music.png',
    `${'a'.repeat(300)}.svg`,
    '..%2Ftopics.json',
    '..%2Ftopic-icons%2Fmusic.svg',
    '%2E%2E%2Fsecret.svg',
    '../topics.json',
  ])('answers 404, uncached, for %o', async (file) => {
    // Something for a traversal to find.
    await writeFile(join(seedsDir, 'secret.svg'), '<svg/>');

    const response = await request(app.getHttpServer())
      .get(`/topic-icons/${file}`)
      .expect(404);

    expect(response.body).toMatchObject({ code: 'not_found' });
    expect(response.headers['cache-control']).toBeUndefined();
  });
});
