import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';

/** Delete account is one delete of the user, so every reference must cascade. */
describe('foreign keys to users', () => {
  const db = drizzle(process.env.DATABASE_URL!);

  afterAll(() => db.$client.end());

  it('all cascade on delete', async () => {
    const { rows } = await db.execute<{ name: string; action: string }>(
      sql`SELECT conrelid::regclass || '.' || conname AS name, confdeltype AS action
          FROM pg_constraint
          WHERE contype = 'f' AND confrelid = 'public.users'::regclass`,
    );

    expect(rows.length).toBeGreaterThan(0);
    // `c` is `on delete cascade`.
    expect(rows.filter((row) => row.action !== 'c')).toEqual([]);
  });
});
