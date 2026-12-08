import { and, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../../db/db.module.js';
import { topics } from '../../db/schema/index.js';
import type { CatalogEntry, CatalogTopic } from './parse-topics.js';

export interface SeedResult {
  added: number;
  updated: number;
  deactivated: number;
}

/**
 * Makes `topics` match the catalog, matching rows by slug. Writes only what
 * differs, and deactivates rather than deletes what the catalog dropped.
 */
export function seedTopics(
  db: Pick<Db, 'transaction'>,
  catalog: CatalogTopic[],
): Promise<SeedResult> {
  return db.transaction(async (tx) => {
    const result = { added: 0, updated: 0, deactivated: 0 };
    const rows = await tx.select().from(topics);
    const existing = new Map(rows.map((row) => [row.slug, row]));
    const slugs: string[] = [];

    const upsert = async (
      { slug, name }: CatalogEntry,
      parentId: string | null,
    ): Promise<string> => {
      slugs.push(slug);
      const row = existing.get(slug);
      if (!row) {
        const [inserted] = await tx
          .insert(topics)
          .values({ slug, name, parentId })
          .returning({ id: topics.id });
        result.added++;
        return inserted.id;
      }
      if (row.name !== name || row.parentId !== parentId || !row.isActive) {
        await tx
          .update(topics)
          .set({ name, parentId, isActive: true })
          .where(eq(topics.id, row.id));
        result.updated++;
      }
      return row.id;
    };

    for (const topic of catalog) {
      const parentId = await upsert(topic, null);
      for (const subtopic of topic.subtopics) {
        await upsert(subtopic, parentId);
      }
    }

    const dropped = await tx
      .update(topics)
      .set({ isActive: false })
      .where(and(eq(topics.isActive, true), notInArray(topics.slug, slugs)))
      .returning({ id: topics.id });
    result.deactivated = dropped.length;

    return result;
  });
}
