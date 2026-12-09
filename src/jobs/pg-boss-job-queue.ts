import {
  Inject,
  Injectable,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import { PgBoss, type ConnectionOptions } from 'pg-boss';
import type { Env } from '../config/env.js';
import {
  JobQueue,
  type JobTx,
  type SendOptions,
  type WorkOptions,
} from './job-queue.js';

/** Runs pg-boss's `$1` statements on the caller's Drizzle transaction. */
function inTransaction(tx: JobTx): NonNullable<ConnectionOptions['db']> {
  return {
    async executeSql(text, values = []) {
      const parts = text.split(/\$(\d+)/);
      // Even parts are SQL, odd ones the number of the parameter that follows.
      const query = sql.join(
        parts.map((part, i) =>
          i % 2 === 0
            ? sql.raw(part)
            : sql.param(values[Number(part) - 1] ?? null),
        ),
        sql.raw(''),
      );
      const result = await tx.execute(query);
      return { rows: result.rows };
    },
  };
}

@Injectable()
export class PgBossJobQueue
  extends JobQueue
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly boss: PgBoss;
  private readonly enabled: boolean;
  private readonly queues = new Set<string>();

  constructor(@Inject(ConfigService) config: ConfigService<Env, true>) {
    super();
    this.enabled = config.get('JOBS_ENABLED', { infer: true });
    this.boss = new PgBoss({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      // Without workers nothing fires the cron schedules either.
      schedule: this.enabled,
    });
    this.boss.on('error', (error) => {
      console.error('pg-boss', error);
    });
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss.stop({ graceful: true });
  }

  async send(
    name: string,
    data: object,
    { singletonKey, startAfterSec, tx }: SendOptions = {},
  ): Promise<void> {
    await this.ensureQueue(name);
    const db = tx ? inTransaction(tx) : undefined;
    if (singletonKey !== undefined && startAfterSec !== undefined) {
      // Moves the start time of the waiting job with this key, or adds one.
      await this.boss.upsert(name, data, {
        singletonKey,
        startAfter: startAfterSec,
        db,
      });
      return;
    }
    await this.boss.send(name, data, {
      singletonKey,
      startAfter: startAfterSec,
      db,
    });
  }

  async schedule(name: string, cron: string): Promise<void> {
    await this.ensureQueue(name);
    await this.boss.schedule(name, cron);
  }

  async work<T extends object>(
    name: string,
    { concurrency }: WorkOptions,
    handler: (data: T) => Promise<void>,
  ): Promise<void> {
    if (!this.enabled) return;
    await this.ensureQueue(name);
    await this.boss.work<T>(
      name,
      { localConcurrency: concurrency },
      async ([job]) => {
        await handler(job.data);
      },
    );
  }

  private async ensureQueue(name: string): Promise<void> {
    if (this.queues.has(name)) return;
    await this.boss.createQueue(name);
    this.queues.add(name);
  }
}
