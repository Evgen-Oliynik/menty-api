import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AppModule } from '../../src/app.module.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { JobQueue } from '../../src/jobs/job-queue.js';

const waitFor = async (check: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('job queue', () => {
  let app: INestApplication;
  let queue: JobQueue;
  let db: Db;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    queue = app.get(JobQueue);
    db = app.get<Db>(DB);
  });

  afterAll(async () => {
    await app.close();
  });

  const countJobs = async (name: string) => {
    const result = await db.execute<{ n: string }>(
      sql`SELECT count(*) AS n FROM pgboss.job WHERE name = ${name}`,
    );
    return Number(result.rows[0]?.n);
  };

  it('processes a sent job', async () => {
    const name = `test-process-${randomUUID()}`;
    const seen: object[] = [];
    await queue.work<{ n: number }>(name, { concurrency: 1 }, (data) => {
      seen.push(data);
      return Promise.resolve();
    });
    await queue.send(name, { n: 1 });
    await waitFor(() => seen.length === 1);
    expect(seen).toEqual([{ n: 1 }]);
  });

  it('enqueues in the transaction, and a rollback leaves no job', async () => {
    const name = `test-tx-${randomUUID()}`;
    await expect(
      db.transaction(async (tx) => {
        await queue.send(name, { n: 1 }, { tx });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await countJobs(name)).toBe(0);

    await db.transaction(async (tx) => {
      await queue.send(name, { n: 2 }, { tx });
    });
    expect(await countJobs(name)).toBe(1);
  });

  it('debounces: three sends of one key within the window give one run', async () => {
    const name = `test-debounce-${randomUUID()}`;
    const seen: object[] = [];
    await queue.work<{ n: number }>(name, { concurrency: 1 }, (data) => {
      seen.push(data);
      return Promise.resolve();
    });
    for (const n of [1, 2, 3]) {
      await queue.send(name, { n }, { singletonKey: 'k', startAfterSec: 2 });
    }
    expect(await countJobs(name)).toBe(1);
    await waitFor(() => seen.length >= 1);
    await pause(1_500);
    expect(seen).toHaveLength(1);
  }, 30_000);
});
