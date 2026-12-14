import { and, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../../db/db.module.js';
import { contentFilters } from '../../db/schema/index.js';
import type { EmbeddingService } from '../../embedding/embedding.service.js';
import type { SeedFilter } from './parse-filters.js';

export interface SeedResult {
  added: number;
  updated: number;
  deactivated: number;
  /** Filters sent to the embedding model. */
  embedded: number;
}

export type FilterEmbedder = Pick<EmbeddingService, 'embedQuery' | 'modelName'>;

/**
 * Makes `content_filters` match the file, matching rows by key. Writes only
 * what differs, and deactivates rather than deletes what the file dropped. A
 * filter is embedded only when its description changed or the embedding is of
 * another model than the embedder's.
 */
export function seedFilters(
  db: Pick<Db, 'transaction'>,
  filters: SeedFilter[],
  embedder: FilterEmbedder,
): Promise<SeedResult> {
  return db.transaction(async (tx) => {
    const result = { added: 0, updated: 0, deactivated: 0, embedded: 0 };
    const rows = await tx.select().from(contentFilters);
    const existing = new Map(rows.map((row) => [row.key, row]));

    const stale = filters.filter(({ key, description }) => {
      const row = existing.get(key);
      return (
        !row ||
        row.embedding === null ||
        row.embeddingModel !== embedder.modelName ||
        row.description !== description
      );
    });
    const vectors = new Map<string, number[]>();
    if (stale.length > 0) {
      const embedded = await embedder.embedQuery(
        stale.map(({ description }) => description),
      );
      stale.forEach(({ key }, i) => vectors.set(key, embedded[i]));
      result.embedded = stale.length;
    }

    for (const { key, description, threshold } of filters) {
      const vector = vectors.get(key);
      const embedding = vector
        ? { embedding: vector, embeddingModel: embedder.modelName }
        : {};
      const row = existing.get(key);
      if (!row) {
        await tx
          .insert(contentFilters)
          .values({ key, description, threshold, ...embedding });
        result.added++;
      } else if (
        vector ||
        // The column is a `real`, so compare at its precision.
        Math.fround(row.threshold) !== Math.fround(threshold) ||
        !row.isActive
      ) {
        await tx
          .update(contentFilters)
          .set({ description, threshold, isActive: true, ...embedding })
          .where(eq(contentFilters.id, row.id));
        result.updated++;
      }
    }

    const dropped = await tx
      .update(contentFilters)
      .set({ isActive: false })
      .where(
        and(
          eq(contentFilters.isActive, true),
          notInArray(
            contentFilters.key,
            filters.map(({ key }) => key),
          ),
        ),
      )
      .returning({ id: contentFilters.id });
    result.deactivated = dropped.length;

    return result;
  });
}
