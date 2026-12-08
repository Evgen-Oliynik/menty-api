import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Env } from '../config/env.js';
import * as schema from './schema/index.js';

/** Injection token of the app's one Drizzle client: `@Inject(DB) db: Db`. */
export const DB = Symbol('DB');

export type Db = NodePgDatabase<typeof schema> & { $client: pg.Pool };

@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): Db => {
        const pool = new pg.Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          // Without it a query waits forever for a server that does not answer.
          connectionTimeoutMillis: 5_000,
        });
        // An idle connection the server drops would otherwise crash the process.
        pool.on('error', (error) => new Logger('DbModule').error(error));
        return drizzle({ client: pool, schema });
      },
    },
  ],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.$client.end();
  }
}
