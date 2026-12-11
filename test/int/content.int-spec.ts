import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import type { AuthResponse } from '../../src/auth/auth.dto.js';
import type { ContentResponse } from '../../src/content/content.dto.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  authors,
  contentBodies,
  contentItems,
  feedItems,
  feeds,
  playbackProgress,
  savedItems,
  sources,
} from '../../src/db/schema/index.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

const HTML =
  '<h2>Why sleep</h2><p>It <strong>matters</strong>.</p>' +
  '<ul><li>one</li></ul>';

const BLOCKS = [
  { type: 'heading', level: 2, spans: [{ text: 'Why sleep' }] },
  {
    type: 'paragraph',
    spans: [{ text: 'It ' }, { text: 'matters', bold: true }, { text: '.' }],
  },
  { type: 'list', ordered: false, items: [[{ text: 'one' }]] },
];

const excerpt = [{ type: 'paragraph', spans: [{ text: 'The summary' }] }];

describe('Reader content', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let tag: string;
  const userIds: string[] = [];
  const sourceIds: string[] = [];
  const itemIds: string[] = [];

  // A new app per test, so each starts with an unused rate limit.
  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // Completing onboarding queues work this spec has no use for.
      .overrideProvider(JobQueue)
      .useValue({
        send: () => Promise.resolve(),
        schedule: () => Promise.resolve(),
        work: () => Promise.resolve(),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
    tag = Math.random().toString(36).slice(2, 10);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    const mine = db
      .select({ id: feeds.id })
      .from(feeds)
      .where(inArray(feeds.userId, userIds));
    await db.delete(feedItems).where(inArray(feedItems.feedId, mine));
    await db.delete(feeds).where(inArray(feeds.userId, userIds));
    await db.delete(savedItems).where(inArray(savedItems.userId, userIds));
    await db
      .delete(playbackProgress)
      .where(inArray(playbackProgress.userId, userIds));
    await db
      .delete(contentBodies)
      .where(inArray(contentBodies.contentItemId, itemIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(authors).where(inArray(authors.sourceId, sourceIds));
    await db.delete(sources).where(inArray(sources.id, sourceIds));
    for (const list of [userIds, sourceIds, itemIds]) list.length = 0;
    await app.close();
  });

  const signIn = async () => {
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
    const session = response.body as AuthResponse;
    userIds.push(session.user.id);
    return session;
  };

  const onboarded = async () => {
    const session = await signIn();
    const answers = {
      q1_drains: { notSure: true },
      q2_phone_hours: { skipped: true },
      q3_topics: { notSure: true },
      q4_goal: { goal: 'sleep' },
      q5_hardest: { time: 'evening' },
      q6_minutes: { minutes: 15 },
      q6_format: { format: 'read' },
    };
    for (const [key, answer] of Object.entries(answers)) {
      await request(app.getHttpServer())
        .put(`/onboarding/answers/${key}`)
        .auth(session.accessToken, { type: 'bearer' })
        .send({ answer })
        .expect(204);
    }
    await request(app.getHttpServer())
      .post('/onboarding/complete')
      .auth(session.accessToken, { type: 'bearer' })
      .expect(200);
    return session;
  };

  const makeSource = async (allowsFullText = true) => {
    const [{ id }] = await db
      .insert(sources)
      .values({
        key: `r${sourceIds.length}${tag}`,
        name: 'The Source',
        iconUrl: '/source-icons/r.svg',
        allowsFullText,
      })
      .returning({ id: sources.id });
    sourceIds.push(id);
    return id;
  };

  /** An extracted article with a body, unless `extra` says otherwise. */
  const makeItem = async (
    sourceId: string,
    extra: Partial<typeof contentItems.$inferInsert> = {},
    html: string | null = HTML,
  ) => {
    const n = itemIds.length;
    const [{ id }] = await db
      .insert(contentItems)
      .values({
        sourceId,
        canonicalUrl: `https://example.com/${tag}/${n}`,
        urlHash: `${tag}-${n}-`.padEnd(64, '0'),
        format: 'read',
        playerKind: 'reader',
        title: `Item ${n}`,
        summary: 'The summary',
        status: 'ready',
        extractionStatus: 'extracted',
        ...extra,
      })
      .returning({ id: contentItems.id });
    itemIds.push(id);
    if (html !== null) {
      await db
        .insert(contentBodies)
        .values({ contentItemId: id, html, text: 'text' });
    }
    return id;
  };

  const putInFeed = async (
    userId: string,
    contentItemId: string,
    extra: Partial<typeof feeds.$inferInsert> = {},
  ) => {
    const [{ id }] = await db
      .insert(feeds)
      .values({
        userId,
        localDate: '2026-10-16',
        trigger: 'scheduled',
        itemLimit: 30,
        ...extra,
      })
      .returning({ id: feeds.id });
    await db
      .insert(feedItems)
      .values({ feedId: id, position: 0, kind: 'content', contentItemId });
  };

  const get = (session: AuthResponse, id: string) =>
    request(app.getHttpServer())
      .get(`/content/${id}`)
      .auth(session.accessToken, { type: 'bearer' });

  const read = async (session: AuthResponse, id: string) =>
    (await get(session, id).expect(200)).body as ContentResponse;

  it('returns the full text of an item in a feed as blocks', async () => {
    const session = await onboarded();
    const sourceId = await makeSource();
    const [{ id: authorId }] = await db
      .insert(authors)
      .values({ sourceId, externalId: tag, name: 'Ann' })
      .returning({ id: authors.id });
    const id = await makeItem(sourceId, {
      authorId,
      imageUrl: 'https://example.com/hero.jpg',
      publishedAt: new Date('2026-10-15T09:00:00Z'),
      readingTimeSec: 240,
    });
    await putInFeed(session.user.id, id);

    const body = await read(session, id);

    expect(body).toEqual({
      contentItemId: id,
      title: 'Item 0',
      imageUrl: 'https://example.com/hero.jpg',
      canonicalUrl: `https://example.com/${tag}/0`,
      source: {
        key: `r0${tag}`,
        name: 'The Source',
        iconUrl: expect.stringMatching(
          /^http:\/\/.+\/source-icons\/r\.svg$/,
        ) as string,
      },
      author: { name: 'Ann', handle: null, avatarUrl: null },
      publishedAt: '2026-10-15T09:00:00.000Z',
      lengthSec: 240,
      fullText: true,
      blocks: BLOCKS,
      format: 'read',
      playerKind: 'reader',
      playback: null,
      positionSec: 0,
    });
  });

  it('returns what a player needs for a video and a podcast', async () => {
    const session = await onboarded();
    const sourceId = await makeSource();
    const video = await makeItem(sourceId, {
      format: 'watch',
      playerKind: 'viewer',
      playback: { provider: 'youtube', videoId: 'abc123' },
    });
    const audio = (audioUrl: string) =>
      makeItem(sourceId, {
        format: 'listen',
        playerKind: 'listener',
        playback: { audioUrl, mime: 'audio/mpeg' },
      });
    const secure = await audio('https://cdn.example.com/a.mp3?u=http://x');
    const plain = await audio('http://cdn.example.com/b.mp3');
    for (const id of [video, secure, plain]) {
      await db
        .insert(savedItems)
        .values({ userId: session.user.id, contentItemId: id });
    }

    expect(await read(session, video)).toMatchObject({
      format: 'watch',
      playerKind: 'viewer',
      playback: { type: 'youtube', videoId: 'abc123' },
    });
    expect(await read(session, secure)).toMatchObject({
      format: 'listen',
      playerKind: 'listener',
      playback: {
        type: 'audio',
        audioUrl: 'https://cdn.example.com/a.mp3?u=http://x',
        mime: 'audio/mpeg',
      },
    });
    expect((await read(session, plain)).playback).toEqual({
      type: 'audio',
      audioUrl: 'https://cdn.example.com/b.mp3',
      mime: 'audio/mpeg',
    });
  });

  it('returns no playback for stored data of neither shape', async () => {
    const session = await onboarded();
    const sourceId = await makeSource();
    for (const playback of [
      { provider: 'youtube' },
      { provider: 'vimeo', videoId: 'abc' },
      { audioUrl: 'https://cdn.example.com/a.mp3' },
      { audioUrl: 'not a url', mime: 'audio/mpeg' },
      'abc',
    ]) {
      const id = await makeItem(sourceId, { playback });
      await db
        .insert(savedItems)
        .values({ userId: session.user.id, contentItemId: id });
      expect((await read(session, id)).playback).toBeNull();
    }
  });

  it('answers for a saved item and one of a superseded feed', async () => {
    const session = await onboarded();
    const sourceId = await makeSource();
    const saved = await makeItem(sourceId);
    const old = await makeItem(sourceId);
    await db
      .insert(savedItems)
      .values({ userId: session.user.id, contentItemId: saved });
    await putInFeed(session.user.id, old, { supersededAt: new Date() });

    expect((await read(session, saved)).blocks).toEqual(BLOCKS);
    expect((await read(session, old)).blocks).toEqual(BLOCKS);
  });

  it('returns the excerpt where there is no full text to show', async () => {
    const session = await onboarded();
    const sourceId = await makeSource();
    const ids = [
      await makeItem(sourceId, { extractionStatus: 'not_allowed' }, null),
      await makeItem(sourceId, { extractionStatus: 'failed' }),
      await makeItem(sourceId, {}, null),
      // The source stopped allowing it after extraction.
      await makeItem(await makeSource(false)),
    ];

    for (const id of ids) {
      await db
        .insert(savedItems)
        .values({ userId: session.user.id, contentItemId: id });
      expect(await read(session, id)).toMatchObject({
        fullText: false,
        blocks: excerpt,
      });
    }
  });

  it("is 404 for someone else's item and for an unknown one", async () => {
    const mine = await onboarded();
    const other = await onboarded();
    const sourceId = await makeSource();
    const inFeed = await makeItem(sourceId);
    const saved = await makeItem(sourceId);
    await putInFeed(other.user.id, inFeed);
    await db
      .insert(savedItems)
      .values({ userId: other.user.id, contentItemId: saved });

    await get(mine, inFeed).expect(404);
    await get(mine, saved).expect(404);
    await get(mine, '01890000-0000-7000-8000-000000000000').expect(404);
    await db.delete(savedItems).where(eq(savedItems.contentItemId, saved));
    await get(other, saved).expect(404);
  });

  const put = (session: AuthResponse, id: string, body?: object) =>
    request(app.getHttpServer())
      .put(`/content/${id}/progress`)
      .auth(session.accessToken, { type: 'bearer' })
      .send(body);

  const progressOf = (contentItemId: string) =>
    db
      .select()
      .from(playbackProgress)
      .where(eq(playbackProgress.contentItemId, contentItemId));

  const makeVideo = async () =>
    makeItem(await makeSource(), { format: 'watch', playerKind: 'viewer' });

  it('stores the position, one row per user, and returns it', async () => {
    const session = await onboarded();
    const other = await onboarded();
    const id = await makeVideo();
    await putInFeed(session.user.id, id);
    await db
      .insert(savedItems)
      .values({ userId: other.user.id, contentItemId: id });

    await put(session, id, { positionSec: 42 }).expect(204);
    expect((await read(session, id)).positionSec).toBe(42);
    expect((await read(other, id)).positionSec).toBe(0);

    await put(other, id, { positionSec: 7 }).expect(204);
    await put(session, id, { positionSec: 90, completed: false }).expect(204);

    expect((await read(session, id)).positionSec).toBe(90);
    expect((await read(other, id)).positionSec).toBe(7);
    const rows = await progressOf(id);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.completedAt)).toEqual([null, null]);
  });

  it('starts a completed item over and remembers it was completed', async () => {
    const session = await onboarded();
    const id = await makeVideo();
    await putInFeed(session.user.id, id);
    await put(session, id, { positionSec: 590 }).expect(204);

    await put(session, id, { positionSec: 600, completed: true }).expect(204);
    const [done] = await progressOf(id);
    expect(done.positionSec).toBe(0);
    expect(done.completedAt).toBeInstanceOf(Date);

    await put(session, id, { positionSec: 30 }).expect(204);
    const [again] = await progressOf(id);
    expect(again.positionSec).toBe(30);
    expect(again.completedAt).toEqual(done.completedAt);
  });

  it('refuses a position that is not a whole number from 0', async () => {
    const session = await onboarded();
    const id = await makeVideo();
    await putInFeed(session.user.id, id);

    for (const body of [
      undefined,
      {},
      { positionSec: -1 },
      { positionSec: 1.5 },
      { positionSec: '10' },
      { positionSec: 3_000_000_000 },
      { positionSec: 10, completed: 'yes' },
    ]) {
      await put(session, id, body).expect(400);
    }
    expect(await progressOf(id)).toEqual([]);
  });

  it('stores no progress for an item the user has no access to', async () => {
    const mine = await onboarded();
    const other = await onboarded();
    const id = await makeVideo();
    await putInFeed(other.user.id, id);

    await put(mine, id, { positionSec: 1 }).expect(404);
    await put(mine, '01890000-0000-7000-8000-000000000000', {
      positionSec: 1,
    }).expect(404);
    expect(await progressOf(id)).toEqual([]);
  });

  it('is 422 for an article', async () => {
    const session = await onboarded();
    const id = await makeItem(await makeSource());
    await putInFeed(session.user.id, id);

    await put(session, id, { positionSec: 1 }).expect(422);
    expect(await progressOf(id)).toEqual([]);
  });

  it('is 403 for progress until onboarding is complete', async () => {
    const session = await signIn();
    const id = await makeVideo();
    await putInFeed(session.user.id, id);

    const response = await put(session, id, { positionSec: 1 }).expect(403);

    expect(response.body).toMatchObject({ code: 'onboarding_required' });
  });

  it('is 403 until onboarding is complete', async () => {
    const session = await signIn();
    const id = await makeItem(await makeSource());
    await putInFeed(session.user.id, id);

    const response = await get(session, id).expect(403);

    expect(response.body).toMatchObject({ code: 'onboarding_required' });
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer())
      .get('/content/01890000-0000-7000-8000-000000000000')
      .expect(401);
  });
});
