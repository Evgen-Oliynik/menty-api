import { sql } from 'drizzle-orm';
import type { Db } from '../../db/db.module.js';
import { apiQuotaUsage } from '../../db/schema/index.js';

export const QUOTA_TIME_ZONE = 'America/Los_Angeles';

/** The calendar date (`YYYY-MM-DD`) it is in `America/Los_Angeles` at `now`. */
export function quotaDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: QUOTA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Spends from a provider's daily budget; false when `cost` no longer fits. */
export abstract class ApiQuota {
  abstract reserve(provider: string, cost: number): Promise<boolean>;
}

export class DbApiQuota extends ApiQuota {
  constructor(
    private readonly db: Db,
    private readonly dailyLimit: number,
    private readonly clock: () => Date = () => new Date(),
  ) {
    super();
  }

  /**
   * One statement, so concurrent callers cannot overspend: the insert makes
   * the day's row, the conditional update adds to it. No row comes back when
   * the cost does not fit.
   */
  async reserve(provider: string, cost: number): Promise<boolean> {
    if (cost > this.dailyLimit) return false;
    const rows = await this.db
      .insert(apiQuotaUsage)
      .values({
        provider,
        quotaDate: quotaDate(this.clock()),
        units: cost,
      })
      .onConflictDoUpdate({
        target: [apiQuotaUsage.provider, apiQuotaUsage.quotaDate],
        set: { units: sql`${apiQuotaUsage.units} + ${cost}` },
        setWhere: sql`${apiQuotaUsage.units} + ${cost} <= ${this.dailyLimit}`,
      })
      .returning({ units: apiQuotaUsage.units });
    return rows.length > 0;
  }
}
