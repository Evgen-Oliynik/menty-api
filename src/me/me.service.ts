import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { users } from '../db/schema/index.js';
import type { MeResponse, UpdateMeRequest } from './me.dto.js';

@Injectable()
export class MeService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async get(userId: string): Promise<MeResponse> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId));
    return toMe(user);
  }

  async update(
    userId: string,
    // No body at all arrives as `undefined`.
    { timezone, locale }: UpdateMeRequest = {},
  ): Promise<MeResponse> {
    // Drizzle leaves an `undefined` column as it is, but throws when every
    // column is.
    if (timezone === undefined && locale === undefined) return this.get(userId);
    const [user] = await this.db
      .update(users)
      .set({ timezone, locale })
      .where(eq(users.id, userId))
      .returning();
    return toMe(user);
  }
}

// Field by field: the row holds columns the response must not carry.
const toMe = (user: typeof users.$inferSelect): MeResponse => ({
  id: user.id,
  isAnonymous: user.isAnonymous,
  timezone: user.timezone,
  locale: user.locale,
  onboardingCompleted: user.onboardingCompletedAt !== null,
});
