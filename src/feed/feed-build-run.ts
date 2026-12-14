import type { ConfigService } from '@nestjs/config';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { localDate } from '../common/time/local-date.js';
import type { Env } from '../config/env.js';
import type { Db } from '../db/db.module.js';
import { contentItems, feedItems, users } from '../db/schema/index.js';
import { FeedBuilder } from './feed-builder.js';

export interface FeedBuildRunOptions {
  db: Db;
  config: ConfigService<Env, true>;
  userId: string;
  print: (line: string) => void;
}

/** Rebuilds the user's feed for today and prints its items in order. */
export async function runFeedBuild(
  options: FeedBuildRunOptions,
): Promise<void> {
  const { db, config, userId, print } = options;
  // Postgres would reject anything but a uuid with an error of its own.
  const [user] = z.uuid().safeParse(userId).success
    ? await db
        .select({
          timezone: users.timezone,
          completedAt: users.onboardingCompletedAt,
        })
        .from(users)
        .where(eq(users.id, userId))
    : [];
  if (!user) throw new Error(`No user has the id ${userId}`);
  // As the API's guard: there is no feed before onboarding.
  if (!user.completedAt) {
    throw new Error(`User ${userId} has not completed onboarding`);
  }

  const feed = await new FeedBuilder(db, config).build(
    userId,
    localDate(user, new Date()),
    'topics_changed',
  );
  const items = await db
    .select({
      position: feedItems.position,
      score: feedItems.score,
      state: feedItems.state,
      reason: feedItems.reason,
      title: contentItems.title,
    })
    .from(feedItems)
    .innerJoin(contentItems, eq(contentItems.id, feedItems.contentItemId))
    .where(eq(feedItems.feedId, feed.id))
    .orderBy(asc(feedItems.position));

  print(
    `Feed ${feed.localDate} version ${feed.version}: ${items.length} items (limit ${feed.itemLimit})`,
  );
  for (const item of items) {
    // A kept item has the score and reason of the build that first placed it.
    print(
      `${item.position + 1}. score=${item.score?.toFixed(3) ?? '-'} state=${item.state} "${item.title}" - ${item.reason}`,
    );
  }
}
