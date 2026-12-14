import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import type { Env } from '../../src/config/env.js';
import { DB, type Db } from '../../src/db/db.module.js';
import {
  contentFilters,
  contentItems,
  contentItemTopics,
  feedItems,
  feeds,
  onboardingAnswers,
  savedItems,
  sourceFeeds,
  sources,
  topics,
  users,
  userSettings,
  userSources,
  userTopics,
} from '../../src/db/schema/index.js';
import { FILTER_KEYS } from '../../src/filters/filter-keys.js';
import { FeedBuilder } from '../../src/feed/feed-builder.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

const DATE = '2026-12-10';
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** A unit vector whose cosine similarity to `axis(i)` is `similarity`. */
const near = (i: number, similarity: number) => {
  const vector = new Array<number>(384).fill(0);
  vector[i] = similarity;
  vector[383] = Math.sqrt(1 - similarity ** 2);
  return vector;
};
const axis = (i: number) => near(i, 1);
/** A vector whose similarity to `axis(i)`, i < 2, is exactly 0.5 in floats. */
const half = (i: number) =>
  new Array<number>(384)
    .fill(0)
    .map((_, k) => Number(k === i || (k >= 2 && k < 5)));
/** The axes of the two filters' embeddings. */
const GAMES = 0;
const HEAVY = 1;

describe('FeedBuilder', () => {
  let app: INestApplication;
  let db: Db;
  let builder: FeedBuilder;
  let tag: string;
  let count = 0;
  const userIds: string[] = [];
  const topicIds: string[] = [];
  const sourceIds: string[] = [];
  const itemIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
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
    builder = app.get(FeedBuilder);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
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
    await db.delete(userSources).where(inArray(userSources.userId, userIds));
    await db.delete(userTopics).where(inArray(userTopics.userId, userIds));
    await db
      .delete(onboardingAnswers)
      .where(inArray(onboardingAnswers.userId, userIds));
    await db.delete(userSettings).where(inArray(userSettings.userId, userIds));
    await db.delete(users).where(inArray(users.id, userIds));
    await db
      .delete(contentItemTopics)
      .where(inArray(contentItemTopics.contentItemId, itemIds));
    await db.delete(contentItems).where(inArray(contentItems.id, itemIds));
    await db.delete(contentFilters);
    await db
      .delete(sourceFeeds)
      .where(inArray(sourceFeeds.sourceId, sourceIds));
    // Subtopics were made after their parents.
    for (const id of [...topicIds].reverse()) {
      await db.delete(topics).where(eq(topics.id, id));
    }
    await db.delete(sources).where(inArray(sources.id, sourceIds));
    for (const list of [userIds, topicIds, sourceIds, itemIds]) list.length = 0;
  });

  const makeTopic = async (name: string, parentId: string | null = null) => {
    const [{ id }] = await db
      .insert(topics)
      .values({ slug: `${name}-${tag}`, name, parentId })
      .returning({ id: topics.id });
    topicIds.push(id);
    return id;
  };

  const makeUser = async (followed: string[], feedMaxItems = 30) => {
    const [{ id }] = await db.insert(users).values({}).returning();
    userIds.push(id);
    await db.insert(userSettings).values({ userId: id, feedMaxItems });
    if (followed.length > 0) {
      await db.insert(userTopics).values(
        followed.map((topicId) => ({
          userId: id,
          topicId,
          origin: 'manual' as const,
        })),
      );
    }
    return id;
  };

  /** A ready article from its own source, linked to `topicId`. */
  const makeItem = async (
    topicId: string,
    extra: Partial<typeof contentItems.$inferInsert> = {},
    source: Partial<typeof sources.$inferInsert> = {},
  ) => {
    count++;
    let sourceId = extra.sourceId;
    if (!sourceId) {
      [{ id: sourceId }] = await db
        .insert(sources)
        .values({ key: `s${tag}${count}`, name: 'S', ...source })
        .returning({ id: sources.id });
      sourceIds.push(sourceId);
    }
    const [{ id }] = await db
      .insert(contentItems)
      .values({
        canonicalUrl: `https://example.com/${tag}/${count}`,
        urlHash: `${tag}-${count}-`.padEnd(64, '0'),
        format: 'read',
        playerKind: 'reader',
        title: 'T',
        status: 'ready',
        publishedAt: daysAgo(1),
        ...extra,
        sourceId,
      })
      .returning({ id: contentItems.id });
    itemIds.push(id);
    await db
      .insert(contentItemTopics)
      .values({ contentItemId: id, topicId, score: 1, method: 'feed_binding' });
    return id;
  };

  const itemsOf = (feedId: string) =>
    db
      .select()
      .from(feedItems)
      .where(eq(feedItems.feedId, feedId))
      .orderBy(asc(feedItems.position));

  const contentOf = async (feedId: string) =>
    (await itemsOf(feedId)).map((i) => i.contentItemId);

  const mark = (
    feedId: string,
    contentItemId: string,
    set: Partial<typeof feedItems.$inferInsert>,
  ) =>
    db
      .update(feedItems)
      .set(set)
      .where(
        and(
          eq(feedItems.feedId, feedId),
          eq(feedItems.contentItemId, contentItemId),
        ),
      );

  const activeFeeds = (userId: string) =>
    db
      .select()
      .from(feeds)
      .where(and(eq(feeds.userId, userId), isNull(feeds.supersededAt)));

  it('builds the first feed', async () => {
    const topic = await makeTopic('sleep');
    const userId = await makeUser([topic]);
    const newer = await makeItem(topic, { publishedAt: daysAgo(0.1) });
    const older = await makeItem(topic, { publishedAt: daysAgo(3) });

    const feed = await builder.build(userId, DATE, 'scheduled');

    expect(feed).toMatchObject({
      userId,
      localDate: DATE,
      version: 1,
      trigger: 'scheduled',
      status: 'ready',
      itemLimit: 30,
      topicsSnapshot: [topic],
      algorithmVersion: 'v2',
      supersededAt: null,
    });
    expect(feed.generatedAt).toBeInstanceOf(Date);
    const items = await itemsOf(feed.id);
    expect(items.map((i) => i.contentItemId)).toEqual([newer, older]);
    expect(items.map((i) => i.position)).toEqual([0, 1]);
    expect(items[0]).toMatchObject({
      kind: 'content',
      topicId: topic,
      reason: 'Because you follow sleep.',
      state: 'unseen',
    });
    expect(items[0].score).toBeGreaterThan(items[1].score!);
  });

  it('stops at the user’s item limit', async () => {
    const topic = await makeTopic('sleep');
    const userId = await makeUser([topic], 2);
    for (let i = 0; i < 4; i++) await makeItem(topic);

    const feed = await builder.build(userId, DATE, 'scheduled');

    expect(feed.itemLimit).toBe(2);
    expect(await itemsOf(feed.id)).toHaveLength(2);
  });

  it('takes only the FR-20 candidates', async () => {
    const parent = await makeTopic('health');
    const followed = await makeTopic('sleep', parent);
    const other = await makeTopic('tax');
    const wide = await makeTopic('nature');
    const child = await makeTopic('oceans', wide);
    const userId = await makeUser([followed, wide]);
    const someoneElse = await makeUser([followed]);

    const included = [
      await makeItem(followed),
      await makeItem(parent),
      await makeItem(child),
      await makeItem(followed, { format: 'watch', publishedAt: daysAgo(20) }),
      await makeItem(followed, {
        publishedAt: null,
        firstSeenAt: daysAgo(6),
      }),
    ];
    await makeItem(other);
    await makeItem(followed, { status: 'pending' });
    await makeItem(followed, {}, { isActive: false });
    await makeItem(followed, { publishedAt: daysAgo(8) });
    await makeItem(followed, { format: 'listen', publishedAt: daysAgo(31) });
    await makeItem(followed, { publishedAt: null, firstSeenAt: daysAgo(8) });

    const seen = await makeItem(followed);
    const done = await makeItem(followed);
    const hidden = await makeItem(followed);
    const seenLongAgo = await makeItem(followed);
    const saved = await makeItem(followed);
    const seenByOther = await makeItem(followed);
    included.push(seenLongAgo, seenByOther);

    const earlier = await builder.build(userId, '2026-12-01', 'scheduled');
    await mark(earlier.id, seen, { state: 'seen', seenAt: daysAgo(13) });
    await mark(earlier.id, done, { state: 'done', doneAt: daysAgo(2) });
    await mark(earlier.id, hidden, { state: 'hidden', hiddenAt: daysAgo(2) });
    await mark(earlier.id, seenLongAgo, {
      state: 'seen',
      seenAt: daysAgo(15),
    });
    const theirs = await builder.build(someoneElse, DATE, 'scheduled');
    await mark(theirs.id, seenByOther, { state: 'done', doneAt: daysAgo(1) });
    await db.insert(savedItems).values({ userId, contentItemId: saved });

    const feed = await builder.build(userId, DATE, 'scheduled');

    expect((await contentOf(feed.id)).sort()).toEqual([...included].sort());
  });

  it('keeps done and hidden items on a rebuild', async () => {
    const topic = await makeTopic('sleep');
    const userId = await makeUser([topic], 4);
    const ids: string[] = [];
    for (let i = 1; i <= 4; i++) {
      ids.push(await makeItem(topic, { publishedAt: daysAgo(i) }));
    }
    const [a, b, c, d] = ids;
    const first = await builder.build(userId, DATE, 'scheduled');
    expect(await contentOf(first.id)).toEqual([a, b, c, d]);
    const at = daysAgo(0.01);
    await mark(first.id, b, { state: 'hidden', hiddenAt: at });
    await mark(first.id, c, { state: 'done', seenAt: at, doneAt: at });
    await mark(first.id, d, { state: 'done', doneAt: at });
    const fresh = await makeItem(topic, { publishedAt: daysAgo(0.1) });
    await makeItem(topic, { publishedAt: daysAgo(5) });

    const second = await builder.build(userId, DATE, 'topics_changed');

    expect(second).toMatchObject({ version: 2, trigger: 'topics_changed' });
    const items = await itemsOf(second.id);
    // Done in their old order, then hidden, then the one slot left.
    expect(items.map((i) => [i.contentItemId, i.state])).toEqual([
      [c, 'done'],
      [d, 'done'],
      [b, 'hidden'],
      [fresh, 'unseen'],
    ]);
    expect(items[0]).toMatchObject({
      seenAt: at,
      doneAt: at,
      reason: 'Because you follow sleep.',
      topicId: topic,
    });
    expect(items[2].hiddenAt).toEqual(at);
    expect(await activeFeeds(userId)).toEqual([second]);
    const [old] = await db.select().from(feeds).where(eq(feeds.id, first.id));
    expect(old.supersededAt).not.toBeNull();
  });

  it('keeps seen and saved items on a rebuild', async () => {
    const topic = await makeTopic('sleep');
    const userId = await makeUser([topic], 5);
    const someoneElse = await makeUser([]);
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) {
      ids.push(await makeItem(topic, { publishedAt: daysAgo(i) }));
    }
    const [a, b, c, d, e] = ids;
    const first = await builder.build(userId, DATE, 'scheduled');
    const at = daysAgo(0.01);
    await mark(first.id, a, { state: 'hidden', hiddenAt: at });
    await mark(first.id, c, { state: 'seen', seenAt: at });
    await mark(first.id, d, { state: 'done', seenAt: at, doneAt: at });
    await db.insert(savedItems).values([
      { userId, contentItemId: e },
      // Someone else's save keeps nothing here.
      { userId: someoneElse, contentItemId: b },
    ]);
    const fresh = await makeItem(topic, { publishedAt: daysAgo(0.1) });

    const second = await builder.build(userId, DATE, 'topics_changed');

    const items = await itemsOf(second.id);
    expect(items.map((i) => [i.contentItemId, i.state])).toEqual([
      [c, 'seen'],
      [d, 'done'],
      [e, 'unseen'],
      [a, 'hidden'],
      [fresh, 'unseen'],
    ]);
    expect(items[0].seenAt).toEqual(at);
  });

  it('picks nothing from a disabled source, and keeps what it gave', async () => {
    const topic = await makeTopic('sleep');
    const userId = await makeUser([topic]);
    const someoneElse = await makeUser([topic]);
    const sourceOf = async (contentItemId: string) =>
      (
        await db
          .select({ sourceId: contentItems.sourceId })
          .from(contentItems)
          .where(eq(contentItems.id, contentItemId))
      )[0].sourceId;
    const choose = async (contentItemId: string, enabled: boolean) =>
      db
        .insert(userSources)
        .values({ userId, sourceId: await sourceOf(contentItemId), enabled });
    // A source each: one source gives a feed only a few items.
    const seen = await makeItem(topic);
    const done = await makeItem(topic);
    const hidden = await makeItem(topic);
    const saved = await makeItem(topic);
    const unseen = await makeItem(topic);
    const byDefault = await makeItem(topic, {}, { defaultEnabled: false });
    const turnedOn = await makeItem(topic, {}, { defaultEnabled: false });
    await choose(turnedOn, true);

    const before = await builder.build(userId, DATE, 'scheduled');
    expect(await contentOf(before.id)).not.toContain(byDefault);
    const at = daysAgo(0.01);
    await mark(before.id, seen, { state: 'seen', seenAt: at });
    await mark(before.id, done, { state: 'done', doneAt: at });
    await mark(before.id, hidden, { state: 'hidden', hiddenAt: at });
    await db.insert(savedItems).values({ userId, contentItemId: saved });
    for (const id of [seen, done, hidden, saved, unseen]) {
      await choose(id, false);
    }
    const fresh = await makeItem(topic, { sourceId: await sourceOf(unseen) });

    const after = await builder.build(userId, DATE, 'topics_changed');

    expect((await contentOf(after.id)).sort()).toEqual(
      [seen, done, hidden, saved, turnedOn].sort(),
    );
    // Another user's choices change nothing here.
    const theirs = await builder.build(someoneElse, DATE, 'scheduled');
    expect(await contentOf(theirs.id)).toEqual(
      expect.arrayContaining([unseen, fresh]),
    );
  });

  it('makes one active feed from two concurrent builds', async () => {
    const topic = await makeTopic('sleep');
    const userId = await makeUser([topic]);
    await makeItem(topic);

    const built = await Promise.all([
      builder.build(userId, DATE, 'scheduled'),
      builder.build(userId, DATE, 'scheduled'),
    ]);

    expect(built.map((f) => f.version).sort()).toEqual([1, 2]);
    const active = await activeFeeds(userId);
    expect(active.map((f) => f.version)).toEqual([2]);
    expect(await itemsOf(active[0].id)).toHaveLength(1);
  });

  it('builds a ready, empty feed from an empty pool', async () => {
    const userId = await makeUser([await makeTopic('sleep')]);

    const feed = await builder.build(userId, DATE, 'scheduled');

    expect(feed.status).toBe('ready');
    expect(await itemsOf(feed.id)).toEqual([]);
  });

  describe('the quiz answers', () => {
    let NEWS: number;
    beforeAll(() => {
      NEWS = app
        .get<ConfigService<Env, true>>(ConfigService)
        .get('GENERAL_NEWS_TOPIC_THRESHOLD', { infer: true });
    });

    const answer = (
      userId: string,
      set: Pick<
        Partial<typeof userSettings.$inferInsert>,
        'drainCategories' | 'wellbeingGoal'
      >,
    ) =>
      db.update(userSettings).set(set).where(eq(userSettings.userId, userId));

    const makeFilter = (
      key: string,
      i: number,
      extra: Partial<typeof contentFilters.$inferInsert> = {},
    ) =>
      db.insert(contentFilters).values({
        key,
        description: key,
        // Exact as a float4, so an item can sit just at it.
        threshold: 0.5,
        embedding: axis(i),
        ...extra,
      });

    const makeFilters = async () => {
      await makeFilter(FILTER_KEYS.games, GAMES);
      await makeFilter(FILTER_KEYS.heavy, HEAVY);
    };

    /** An item from a source's feed, general by default. */
    const makeFeedItem = async (topicId: string, isGeneral = true) => {
      const id = await makeItem(topicId);
      const [{ sourceId }] = await db
        .select({ sourceId: contentItems.sourceId })
        .from(contentItems)
        .where(eq(contentItems.id, id));
      const [{ id: sourceFeedId }] = await db
        .insert(sourceFeeds)
        .values({
          sourceId,
          connector: 'rss',
          locator: `https://example.com/${tag}/${count}.xml`,
          isGeneral,
        })
        .returning({ id: sourceFeeds.id });
      await db
        .update(contentItems)
        .set({ sourceFeedId })
        .where(eq(contentItems.id, id));
      return id;
    };

    /** Makes the item's link to `topicId` an embedding one, with this score. */
    const link = (contentItemId: string, topicId: string, score: number) =>
      db
        .insert(contentItemTopics)
        .values({ contentItemId, topicId, score, method: 'embedding' })
        .onConflictDoUpdate({
          target: [contentItemTopics.contentItemId, contentItemTopics.topicId],
          set: { score, method: 'embedding' },
        });

    const built = async (userId: string) =>
      (
        await contentOf((await builder.build(userId, DATE, 'scheduled')).id)
      ).sort();

    it('hides general-feed items with the News drain', async () => {
      const topic = await makeTopic('sleep');
      const userId = await makeUser([topic]);
      await answer(userId, { drainCategories: ['news'] });
      const general = await makeFeedItem(topic);
      const below = await makeFeedItem(topic);
      await link(below, topic, NEWS - 0.001);
      const at = await makeFeedItem(topic);
      await link(at, topic, NEWS);
      const topical = await makeFeedItem(topic, false);
      const noFeed = await makeItem(topic);

      expect(await built(userId)).toEqual([at, topical, noFeed].sort());
      expect(await built(userId)).not.toContain(general);
    });

    it('excepts a followed topic and its subtopic, not its parent', async () => {
      const parent = await makeTopic('health');
      const followed = await makeTopic('sleep', parent);
      const child = await makeTopic('naps', followed);
      const userId = await makeUser([followed]);
      await answer(userId, { drainCategories: ['news'] });
      const byFollowed = await makeFeedItem(followed);
      await link(byFollowed, followed, 0.9);
      const byChild = await makeFeedItem(followed);
      await link(byChild, child, 0.9);
      const byParent = await makeFeedItem(followed);
      await link(byParent, parent, 0.9);

      expect(await built(userId)).toEqual([byFollowed, byChild].sort());
    });

    it.each([
      ['the Games drain', { drainCategories: ['games' as const] }, GAMES],
      ['the anxiety goal', { wellbeingGoal: 'anxiety' as const }, HEAVY],
    ])('applies its filter for %s', async (_name, set, i) => {
      await makeFilters();
      const topic = await makeTopic('sleep');
      const userId = await makeUser([topic]);
      await answer(userId, set);
      const below = await makeItem(topic, { embedding: near(i, 0.499) });
      await makeItem(topic, { embedding: half(i) });
      const other = await makeItem(topic, { embedding: axis(1 - i) });
      const noEmbedding = await makeItem(topic);

      expect(await built(userId)).toEqual([below, other, noEmbedding].sort());
    });

    it.each([
      ['missing', null],
      ['inactive', { isActive: false }],
      ['not embedded', { embedding: null }],
    ])('hides nothing when the filter is %s', async (_name, filter) => {
      if (filter) await makeFilter(FILTER_KEYS.games, GAMES, filter);
      const topic = await makeTopic('sleep');
      const userId = await makeUser([topic]);
      await answer(userId, { drainCategories: ['games'] });
      const game = await makeItem(topic, { embedding: axis(GAMES) });

      expect(await built(userId)).toEqual([game]);
    });

    it('combines the rules', async () => {
      await makeFilters();
      const topic = await makeTopic('sleep');
      const userId = await makeUser([topic]);
      await answer(userId, {
        drainCategories: ['news', 'games'],
        wellbeingGoal: 'anxiety',
      });
      await makeFeedItem(topic);
      await makeItem(topic, { embedding: axis(GAMES) });
      await makeItem(topic, { embedding: axis(HEAVY) });
      // The news exception does not lift a filter.
      const linkedGame = await makeFeedItem(topic);
      await link(linkedGame, topic, 0.9);
      await db
        .update(contentItems)
        .set({ embedding: axis(GAMES) })
        .where(eq(contentItems.id, linkedGame));
      const calm = await makeItem(topic, { embedding: axis(2) });

      expect(await built(userId)).toEqual([calm]);
    });

    it.each([
      ['no answers', {}],
      [
        'other answers',
        {
          drainCategories: ['social' as const],
          wellbeingGoal: 'sleep' as const,
        },
      ],
    ])('hides nothing with %s', async (_name, set) => {
      await makeFilters();
      const topic = await makeTopic('sleep');
      const userId = await makeUser([topic]);
      if (Object.keys(set).length > 0) await answer(userId, set);
      const all = [
        await makeFeedItem(topic),
        await makeItem(topic, { embedding: axis(GAMES) }),
        await makeItem(topic, { embedding: axis(HEAVY) }),
      ];

      expect(await built(userId)).toEqual(all.sort());
    });

    it('keeps the items the user touched, though a rule now applies', async () => {
      await makeFilters();
      const topic = await makeTopic('sleep');
      const userId = await makeUser([topic]);
      const seen = await makeFeedItem(topic);
      const done = await makeItem(topic, { embedding: axis(GAMES) });
      const hidden = await makeItem(topic, { embedding: axis(HEAVY) });
      const saved = await makeItem(topic, { embedding: axis(GAMES) });
      const unseen = await makeItem(topic, { embedding: axis(HEAVY) });
      const first = await builder.build(userId, DATE, 'scheduled');
      const at = daysAgo(0.01);
      await mark(first.id, seen, { state: 'seen', seenAt: at });
      await mark(first.id, done, { state: 'done', doneAt: at });
      await mark(first.id, hidden, { state: 'hidden', hiddenAt: at });
      await db.insert(savedItems).values({ userId, contentItemId: saved });
      await answer(userId, {
        drainCategories: ['news', 'games'],
        wellbeingGoal: 'anxiety',
      });

      const second = await builder.build(userId, DATE, 'topics_changed');

      const kept = (await contentOf(second.id)).sort();
      expect(kept).toEqual([seen, done, hidden, saved].sort());
      expect(kept).not.toContain(unseen);
    });
  });
});
