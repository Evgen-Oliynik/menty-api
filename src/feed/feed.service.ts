import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { localDate } from '../common/time/local-date.js';
import { nextOccurrence } from '../common/time/next-occurrence.js';
import { DB, type Db } from '../db/db.module.js';
import { users, userSettings } from '../db/schema/index.js';
import type { FeedTodayResponse } from './feed.dto.js';

@Injectable()
export class FeedService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** No feed is built yet (phase 2), so it only says when one is due. */
  async today(userId: string): Promise<FeedTodayResponse> {
    const [user] = await this.db
      .select({
        timezone: users.timezone,
        deliveryTime: userSettings.feedDeliveryTime,
      })
      .from(users)
      .innerJoin(userSettings, eq(userSettings.userId, users.id))
      .where(eq(users.id, userId));
    const now = new Date();

    return {
      status: 'waiting',
      localDate: localDate(user, now),
      // A `time` column reads back as `HH:MM:SS`.
      deliveryTime: user.deliveryTime.slice(0, 5),
      deliversAt: nextOccurrence(user.deliveryTime, user, now).toISOString(),
    };
  }
}
