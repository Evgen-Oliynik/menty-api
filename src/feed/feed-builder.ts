import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { Env } from '../config/env.js';
import { DB, type Db } from '../db/db.module.js';
import {
  contentFilters,
  contentItems,
  contentItemTopics,
  feedItems,
  feeds,
  feedTrigger,
  onboardingAnswers,
  savedItems,
  sourceFeeds,
  sources,
  topics,
  userSettings,
  userSources,
  userTopics,
} from '../db/schema/index.js';
import { FILTER_KEYS } from '../filters/filter-keys.js';
import type { Answers } from '../onboarding/answers.js';
import {
  ALGORITHM_VERSION,
  rank,
  rankingConfig,
  reasons,
  type Candidate,
  type CandidateLink,
  type Profile,
} from './ranking/index.js';

export type FeedTrigger = (typeof feedTrigger.enumValues)[number];
export type Feed = typeof feeds.$inferSelect;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** The ranking's profile, plus the answers that keep items out of the feed. */
type BuilderProfile = Profile &
  Pick<typeof userSettings.$inferSelect, 'drainCategories' | 'wellbeingGoal'>;

const DAY_MS = 86_400_000;

/**
 * One writer of a user's feed items at a time, until `tx` ends. A build takes
 * it, and so must anything that changes an item's state, or a rebuild running
 * beside it would copy the old state.
 */
export const lockUserFeed = async (tx: Tx, userId: string): Promise<void> => {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`feed:${userId}`}, 0))`,
  );
};

@Injectable()
export class FeedBuilder {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Writes the next version of the user's feed for `localDate`. A rebuild
   * supersedes the previous version and keeps the items `keptItems` names.
   * With `onlyIfMissing` an active feed for the day is returned instead, so
   * concurrent callers get one feed.
   */
  build(
    userId: string,
    localDate: string,
    trigger: FeedTrigger,
    { onlyIfMissing = false }: { onlyIfMissing?: boolean } = {},
  ): Promise<Feed> {
    return this.db.transaction(async (tx) => {
      // One build per user at a time: the next one sees what this one wrote.
      await lockUserFeed(tx, userId);
      const now = new Date();
      const [previous] = await tx
        .select()
        .from(feeds)
        .where(and(eq(feeds.userId, userId), eq(feeds.localDate, localDate)))
        .orderBy(desc(feeds.version))
        .limit(1);
      if (onlyIfMissing && previous && previous.supersededAt === null) {
        return previous;
      }
      const kept = previous
        ? await this.keptItems(tx, userId, previous.id)
        : [];

      const profile = await this.profile(tx, userId, now);
      const candidates = await this.candidates(
        tx,
        userId,
        profile,
        kept.flatMap((k) => k.item.contentItemId ?? []),
        now,
      );
      // The format run looks at the last placed ones: those the user sees right
      // above the new ones, so the hidden ones go first.
      const placed = [
        ...kept.filter((k) => k.item.state === 'hidden'),
        ...kept.filter((k) => k.item.state !== 'hidden'),
      ].flatMap(({ sourceId, format }) =>
        sourceId && format ? [{ sourceId, format }] : [],
      );
      const ranked = rank(candidates, profile, rankingConfig, placed);
      const why = reasons(ranked, profile);

      if (previous) {
        await tx
          .update(feeds)
          .set({ supersededAt: now })
          .where(and(eq(feeds.id, previous.id), isNull(feeds.supersededAt)));
      }
      const [feed] = await tx
        .insert(feeds)
        .values({
          userId,
          localDate,
          version: (previous?.version ?? 0) + 1,
          trigger,
          status: 'ready',
          itemLimit: profile.itemLimit,
          topicsSnapshot: profile.followed.map((f) => f.topicId),
          algorithmVersion: ALGORITHM_VERSION,
          generatedAt: now,
        })
        .returning();

      const rows = [
        ...kept.map(({ item }) => item),
        ...ranked.map((r, i) => ({
          kind: 'content' as const,
          contentItemId: r.candidate.id,
          topicId: r.topicId,
          reason: why[i],
          score: r.score,
        })),
      ].map((row, position) => ({
        ...row,
        id: undefined,
        feedId: feed.id,
        position,
      }));
      if (rows.length > 0) await tx.insert(feedItems).values(rows);
      return feed;
    });
  }

  /**
   * FR-15 (amended): the previous version's items the user has seen, finished,
   * hidden or saved. The hidden ones come last; each group keeps its order.
   */
  private async keptItems(tx: Tx, userId: string, feedId: string) {
    const rows = await tx
      .select({
        item: getTableColumns(feedItems),
        sourceId: contentItems.sourceId,
        format: contentItems.format,
      })
      .from(feedItems)
      .leftJoin(contentItems, eq(contentItems.id, feedItems.contentItemId))
      .where(
        and(
          eq(feedItems.feedId, feedId),
          or(
            ne(feedItems.state, 'unseen'),
            inArray(
              feedItems.contentItemId,
              tx
                .select({ id: savedItems.contentItemId })
                .from(savedItems)
                .where(eq(savedItems.userId, userId)),
            ),
          ),
        ),
      )
      .orderBy(asc(feedItems.position));
    return [
      ...rows.filter((r) => r.item.state !== 'hidden'),
      ...rows.filter((r) => r.item.state === 'hidden'),
    ];
  }

  private async profile(
    tx: Tx,
    userId: string,
    now: Date,
  ): Promise<BuilderProfile> {
    const [settings] = await tx
      .select({
        itemLimit: userSettings.feedMaxItems,
        preferredFormats: userSettings.preferredFormats,
        drainCategories: userSettings.drainCategories,
        wellbeingGoal: userSettings.wellbeingGoal,
      })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    const followed = await tx
      .select({
        topicId: topics.id,
        parentId: topics.parentId,
        weight: userTopics.weight,
        embedding: topics.embedding,
      })
      .from(userTopics)
      .innerJoin(topics, eq(topics.id, userTopics.topicId))
      .where(and(eq(userTopics.userId, userId), eq(topics.isActive, true)))
      .orderBy(asc(topics.id));
    const [q5] = await tx
      .select({ answer: onboardingAnswers.answer })
      .from(onboardingAnswers)
      .where(
        and(
          eq(onboardingAnswers.userId, userId),
          eq(onboardingAnswers.questionKey, 'q5_hardest'),
        ),
      );
    return {
      now,
      ...settings,
      followed,
      // Only `saveAnswer` writes answers, after validating them.
      hardest: (q5?.answer as Answers['q5_hardest'])?.time ?? null,
    };
  }

  /**
   * The general-feed rule of the News drain: not from a general feed, unless
   * the item's embedding links it closely to a followed topic or a subtopic.
   */
  private notGeneralNews(tx: Tx, followedIds: string[]) {
    return or(
      // Also true for an item with no feed.
      notExists(
        tx
          .select({ one: sql`1` })
          .from(sourceFeeds)
          .where(
            and(
              eq(sourceFeeds.id, contentItems.sourceFeedId),
              eq(sourceFeeds.isGeneral, true),
            ),
          ),
      ),
      exists(
        tx
          .select({ one: sql`1` })
          .from(contentItemTopics)
          .innerJoin(topics, eq(topics.id, contentItemTopics.topicId))
          .where(
            and(
              eq(contentItemTopics.contentItemId, contentItems.id),
              eq(contentItemTopics.method, 'embedding'),
              gte(
                contentItemTopics.score,
                this.config.get('GENERAL_NEWS_TOPIC_THRESHOLD', {
                  infer: true,
                }),
              ),
              eq(topics.isActive, true),
              or(
                inArray(topics.id, followedIds),
                inArray(topics.parentId, followedIds),
              ),
            ),
          ),
      ),
    );
  }

  /**
   * Not at or above the threshold of an active filter in `keys`. A filter or an
   * item without an embedding gives a NULL similarity, so it hides nothing.
   */
  private notFiltered(tx: Tx, keys: string[]) {
    return notExists(
      tx
        .select({ one: sql`1` })
        .from(contentFilters)
        .where(
          and(
            inArray(contentFilters.key, keys),
            eq(contentFilters.isActive, true),
            sql`1 - (${contentItems.embedding} <=> ${contentFilters.embedding}) >= ${contentFilters.threshold}`,
          ),
        ),
    );
  }

  /** FR-20: what may enter the feed, with its links to the related topics. */
  private async candidates(
    tx: Tx,
    userId: string,
    { followed, drainCategories, wellbeingGoal }: BuilderProfile,
    keptIds: string[],
    now: Date,
  ): Promise<Candidate[]> {
    const ids = followed.map((f) => f.topicId);
    const parentIds = followed.flatMap((f) => f.parentId ?? []);
    // The followed topics, their subtopics and their parents.
    const related = await tx
      .select({ id: topics.id })
      .from(topics)
      .where(
        and(
          eq(topics.isActive, true),
          or(
            inArray(topics.id, ids),
            inArray(topics.parentId, ids),
            inArray(topics.id, parentIds),
          ),
        ),
      );
    const relatedIds = related.map((t) => t.id);

    const filterKeys = [
      ...(drainCategories?.includes('games') ? [FILTER_KEYS.games] : []),
      ...(wellbeingGoal === 'anxiety' ? [FILTER_KEYS.heavy] : []),
    ];

    const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);
    const { candidateWindowDays, excludeInteractedDays } = rankingConfig;
    const since = daysAgo(excludeInteractedDays);
    const inWindow = (['read', 'watch', 'listen'] as const).map((format) => {
      const from = daysAgo(candidateWindowDays[format]);
      return and(
        eq(contentItems.format, format),
        or(
          gte(contentItems.publishedAt, from),
          and(
            isNull(contentItems.publishedAt),
            gte(contentItems.firstSeenAt, from),
          ),
        ),
      );
    });

    const items = await tx
      .select({
        id: contentItems.id,
        sourceId: contentItems.sourceId,
        sourceName: sources.name,
        format: contentItems.format,
        publishedAt: contentItems.publishedAt,
        firstSeenAt: contentItems.firstSeenAt,
        durationSec: contentItems.durationSec,
        readingTimeSec: contentItems.readingTimeSec,
        embedding: contentItems.embedding,
      })
      .from(contentItems)
      .innerJoin(sources, eq(sources.id, contentItems.sourceId))
      .leftJoin(
        userSources,
        and(
          eq(userSources.sourceId, sources.id),
          eq(userSources.userId, userId),
        ),
      )
      .where(
        and(
          eq(contentItems.status, 'ready'),
          eq(sources.isActive, true),
          // The user's choice, or the source's default without one.
          sql`coalesce(${userSources.enabled}, ${sources.defaultEnabled})`,
          or(...inWindow),
          notInArray(contentItems.id, keptIds),
          drainCategories?.includes('news')
            ? this.notGeneralNews(tx, ids)
            : undefined,
          filterKeys.length > 0 ? this.notFiltered(tx, filterKeys) : undefined,
          exists(
            tx
              .select({ one: sql`1` })
              .from(contentItemTopics)
              .where(
                and(
                  eq(contentItemTopics.contentItemId, contentItems.id),
                  inArray(contentItemTopics.topicId, relatedIds),
                ),
              ),
          ),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(feedItems)
              .innerJoin(feeds, eq(feeds.id, feedItems.feedId))
              .where(
                and(
                  eq(feeds.userId, userId),
                  eq(feedItems.contentItemId, contentItems.id),
                  ne(feedItems.state, 'unseen'),
                  or(
                    gte(feedItems.seenAt, since),
                    gte(feedItems.doneAt, since),
                    gte(feedItems.hiddenAt, since),
                  ),
                ),
              ),
          ),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(savedItems)
              .where(
                and(
                  eq(savedItems.userId, userId),
                  eq(savedItems.contentItemId, contentItems.id),
                ),
              ),
          ),
        ),
      );
    if (items.length === 0) return [];

    const rows = await tx
      .select({
        itemId: contentItemTopics.contentItemId,
        topicId: contentItemTopics.topicId,
        parentId: topics.parentId,
        topicName: topics.name,
        score: contentItemTopics.score,
      })
      .from(contentItemTopics)
      .innerJoin(topics, eq(topics.id, contentItemTopics.topicId))
      .where(
        and(
          inArray(
            contentItemTopics.contentItemId,
            items.map((i) => i.id),
          ),
          inArray(contentItemTopics.topicId, relatedIds),
        ),
      );
    const links = new Map<string, CandidateLink[]>();
    for (const { itemId, ...link } of rows) {
      const list = links.get(itemId);
      if (list) list.push(link);
      else links.set(itemId, [link]);
    }
    return items.map((item) => ({ ...item, links: links.get(item.id) ?? [] }));
  }
}
