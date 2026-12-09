import type { Db } from '../db/db.module.js';

/** The Drizzle transaction handed to the callback of `db.transaction`. */
export type JobTx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface SendOptions {
  /** With `startAfterSec`: sending the same key again while the job still waits moves its start time. */
  singletonKey?: string;
  /** Delay before the job may start, in seconds. */
  startAfterSec?: number;
  /** Enqueue inside this transaction: the job exists only if it commits. */
  tx?: JobTx;
}

export interface WorkOptions {
  concurrency: number;
}

export interface JobAttempt {
  /** True when the queue will not retry the job if this run throws. */
  lastAttempt: boolean;
}

/** The app's queue. Only `src/jobs/` knows what sits behind it. */
export abstract class JobQueue {
  abstract send(
    name: string,
    data: object,
    options?: SendOptions,
  ): Promise<void>;
  /** Runs the job `name` on a cron expression. */
  abstract schedule(name: string, cron: string): Promise<void>;
  /** Registers `handler`; a handler that throws fails the job. Does nothing when jobs are disabled. */
  abstract work<T extends object>(
    name: string,
    options: WorkOptions,
    handler: (data: T, attempt: JobAttempt) => Promise<void>,
  ): Promise<void>;
}
