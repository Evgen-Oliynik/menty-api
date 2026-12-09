import { and, eq, notInArray } from 'drizzle-orm';
import type { Db } from '../../db/db.module.js';
import { topics } from '../../db/schema/index.js';
import type { EmbeddingService } from '../../embedding/embedding.service.js';
import type { CatalogEntry, CatalogTopic } from './parse-topics.js';

export interface SeedResult {
  added: number;
  updated: number;
  deactivated: number;
  /** Topics sent to the embedding model. */
  embedded: number;
}

export type TopicEmbedder = Pick<EmbeddingService, 'embedQuery' | 'modelName'>;

/** What a topic's embedding is made of. */
export const embeddingText = ({ name, description }: CatalogEntry): string =>
  description ? `${name}. ${description}` : name;

/**
 * Makes `topics` match the catalog, matching rows by slug. Writes only what
 * differs, and deactivates rather than deletes what the catalog dropped. A
 * topic is embedded only when its text changed or the embedding is of another
 * model than the embedder's.
 */
export function seedTopics(
  db: Pick<Db, 'transaction'>,
  catalog: CatalogTopic[],
  embedder: TopicEmbedder,
): Promise<SeedResult> {
  return db.transaction(async (tx) => {
    const result = { added: 0, updated: 0, deactivated: 0, embedded: 0 };
    const rows = await tx.select().from(topics);
    const existing = new Map(rows.map((row) => [row.slug, row]));

    const entries = catalog.flatMap((topic) => [
      { entry: topic, parentSlug: null },
      ...topic.subtopics.map((entry) => ({ entry, parentSlug: topic.slug })),
    ]);

    const stale = entries.filter(({ entry }) => {
      const row = existing.get(entry.slug);
      return (
        !row ||
        row.embedding === null ||
        row.embeddingModel !== embedder.modelName ||
        embeddingText(row) !== embeddingText(entry)
      );
    });
    const vectors = new Map<string, number[]>();
    if (stale.length > 0) {
      const embedded = await embedder.embedQuery(
        stale.map(({ entry }) => embeddingText(entry)),
      );
      stale.forEach(({ entry }, i) => vectors.set(entry.slug, embedded[i]));
      result.embedded = stale.length;
    }

    const ids = new Map<string, string>();
    for (const { entry, parentSlug } of entries) {
      const { slug, name, description } = entry;
      const parentId = parentSlug === null ? null : ids.get(parentSlug)!;
      const vector = vectors.get(slug);
      const embedding = vector
        ? { embedding: vector, embeddingModel: embedder.modelName }
        : {};
      const row = existing.get(slug);
      if (!row) {
        const [inserted] = await tx
          .insert(topics)
          .values({ slug, name, description, parentId, ...embedding })
          .returning({ id: topics.id });
        ids.set(slug, inserted.id);
        result.added++;
        continue;
      }
      ids.set(slug, row.id);
      if (
        vector ||
        row.name !== name ||
        row.description !== description ||
        row.parentId !== parentId ||
        !row.isActive
      ) {
        await tx
          .update(topics)
          .set({ name, description, parentId, isActive: true, ...embedding })
          .where(eq(topics.id, row.id));
        result.updated++;
      }
    }

    const dropped = await tx
      .update(topics)
      .set({ isActive: false })
      .where(
        and(
          eq(topics.isActive, true),
          notInArray(
            topics.slug,
            entries.map(({ entry }) => entry.slug),
          ),
        ),
      )
      .returning({ id: topics.id });
    result.deactivated = dropped.length;

    return result;
  });
}
