import { sql } from 'drizzle-orm';
import { uuid } from 'drizzle-orm/pg-core';

/** The primary key of every table with a uuid id: UUIDv7 from the database. */
export const primaryId = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
