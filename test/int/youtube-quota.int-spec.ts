import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { apiQuotaUsage } from '../../src/db/schema/index.js';
import {
  DbApiQuota,
  quotaDate,
} from '../../src/ingest/connectors/api-quota.js';

describe('api quota', () => {
  let app: INestApplication;
  let db: Db;
  let provider: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    provider = Math.floor(Math.random() * 1e9);
  });

  const name = () => `t${provider}`;
  const units = async (date: string) =>
    (
      await db
        .select()
        .from(apiQuotaUsage)
        .where(eq(apiQuotaUsage.provider, name()))
    ).find((r) => r.quotaDate === date)?.units;

  it('adds the cost to the day and refuses what no longer fits', async () => {
    const day = new Date('2026-12-09T20:00:00Z');
    const quota = new DbApiQuota(db, 150, () => day);
    expect(await quota.reserve(name(), 100)).toBe(true);
    expect(await quota.reserve(name(), 50)).toBe(true);
    expect(await quota.reserve(name(), 1)).toBe(false);
    expect(await units('2026-12-09')).toBe(150);
  });

  it('refuses a first cost above the limit without making a row', async () => {
    const quota = new DbApiQuota(
      db,
      50,
      () => new Date('2026-12-09T20:00:00Z'),
    );
    expect(await quota.reserve(name(), 100)).toBe(false);
    expect(await units('2026-12-09')).toBeUndefined();
  });

  it('never overspends under concurrent reservations', async () => {
    const quota = new DbApiQuota(
      db,
      10,
      () => new Date('2026-12-09T20:00:00Z'),
    );
    const results = await Promise.all(
      Array.from({ length: 25 }, () => quota.reserve(name(), 1)),
    );
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(await units('2026-12-09')).toBe(10);
  });

  it('starts a new day at midnight Pacific time', async () => {
    // 07:59Z is 23:59 on the 8th in Los Angeles (PST); 08:00Z is the 9th.
    let at = new Date('2026-12-09T07:59:00Z');
    const quota = new DbApiQuota(db, 100, () => at);
    expect(await quota.reserve(name(), 100)).toBe(true);
    expect(await quota.reserve(name(), 1)).toBe(false);
    at = new Date('2026-12-09T08:00:00Z');
    expect(await quota.reserve(name(), 100)).toBe(true);
    expect(await units('2026-12-08')).toBe(100);
    expect(await units('2026-12-09')).toBe(100);
  });
});

describe('quotaDate', () => {
  it('follows daylight saving time', () => {
    // PDT in July: midnight Pacific is 07:00Z.
    expect(quotaDate(new Date('2026-07-01T06:59:00Z'))).toBe('2026-06-30');
    expect(quotaDate(new Date('2026-07-01T07:00:00Z'))).toBe('2026-07-01');
  });
});
