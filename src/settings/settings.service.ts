import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  onboardingAnswers,
  usageLimits,
  users,
  userSettings,
} from '../db/schema/index.js';
import type { Answers } from '../onboarding/answers.js';
import type { SettingsResponse } from './settings.dto.js';
import type { UpdateSettings } from './update-settings.js';

const feedLimit = (userId: string) =>
  and(eq(usageLimits.userId, userId), eq(usageLimits.scope, 'feed'));

@Injectable()
export class SettingsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async get(userId: string): Promise<SettingsResponse> {
    await this.assertOnboarded(userId);
    return this.read(userId);
  }

  async update(
    userId: string,
    { feedMinutes, deliveryTime, readerTextScale }: UpdateSettings,
  ): Promise<SettingsResponse> {
    await this.assertOnboarded(userId);
    // The tables in `OnboardingService.complete`'s order, so the two cannot
    // deadlock.
    await this.db.transaction(async (tx) => {
      // Drizzle skips an `undefined` column, but not a `set` of nothing else.
      if (deliveryTime !== undefined || readerTextScale !== undefined) {
        await tx
          .update(userSettings)
          .set({ feedDeliveryTime: deliveryTime, readerTextScale })
          .where(eq(userSettings.userId, userId));
      }
      if (feedMinutes !== undefined) {
        await tx
          .update(usageLimits)
          .set({ dailySeconds: feedMinutes * 60 })
          .where(feedLimit(userId));
      }
    });
    return this.read(userId);
  }

  /** Before completion there is no feed length and nothing to summarise. */
  private async assertOnboarded(userId: string): Promise<void> {
    const [user] = await this.db
      .select({ completedAt: users.onboardingCompletedAt })
      .from(users)
      .where(eq(users.id, userId));
    if (user.completedAt === null) {
      throw new ConflictException({
        code: 'onboarding_incomplete',
        message: 'Onboarding is not complete',
      });
    }
  }

  /** For an onboarded user only. */
  private async read(userId: string): Promise<SettingsResponse> {
    const [[settings], rows] = await Promise.all([
      this.db
        .select({
          deliveryTime: userSettings.feedDeliveryTime,
          dailySeconds: usageLimits.dailySeconds,
          readerTextScale: userSettings.readerTextScale,
        })
        .from(userSettings)
        .innerJoin(usageLimits, feedLimit(userId))
        .where(eq(userSettings.userId, userId)),
      this.db
        .select()
        .from(onboardingAnswers)
        .where(
          and(
            eq(onboardingAnswers.userId, userId),
            inArray(onboardingAnswers.questionKey, [
              'q4_goal',
              'q5_hardest',
              'q6_format',
            ]),
          ),
        ),
    ]);
    // Completion needed these answers, and none is ever removed.
    const answers = Object.fromEntries(
      rows.map((row) => [row.questionKey, row.answer]),
    ) as Required<Pick<Answers, 'q4_goal' | 'q5_hardest' | 'q6_format'>>;

    return {
      // Only completion and `update` write it, both from the offered lengths.
      feedMinutes: (settings.dailySeconds /
        60) as SettingsResponse['feedMinutes'],
      // A `time` column reads back as `HH:MM:SS`.
      deliveryTime: settings.deliveryTime.slice(0, 5),
      // Only the default and `update` write it, both offered sizes.
      readerTextScale:
        settings.readerTextScale as SettingsResponse['readerTextScale'],
      answersSummary: {
        goal: answers.q4_goal.goal,
        hardest: answers.q5_hardest.time,
        format: answers.q6_format.format,
      },
    };
  }
}
