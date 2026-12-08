import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { topics } from '../db/schema/index.js';
import { MAX_SLUG } from './seed/parse-topics.js';
import { readCatalog } from './seed/read-catalog.js';
import { SEEDS_DIR } from './seeds-dir.js';
import type { TopicResponse } from './topics.dto.js';

// No dot and no slash, so a slug can never leave the icons folder.
const SLUG = new RegExp(`^[a-z0-9-]{1,${MAX_SLUG}}$`);

@Injectable()
export class TopicsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(SEEDS_DIR) private readonly seedsDir: string,
  ) {}

  /** The active catalog as a tree. `iconBaseUrl` ends before `/<slug>.svg`. */
  async list(iconBaseUrl: string): Promise<TopicResponse[]> {
    const [rows, catalog, icons] = await Promise.all([
      this.db.select().from(topics).where(eq(topics.isActive, true)),
      readCatalog(this.seedsDir),
      this.iconSlugs(),
    ]);

    // The table keeps no order: it is the file's, read anew so that a re-seed
    // needs no restart.
    const order = new Map(
      catalog
        .flatMap((topic) => [topic, ...topic.subtopics])
        .map(({ slug }, index) => [slug, index]),
    );
    // A row the file no longer has (not yet re-seeded) goes last.
    const position = (slug: string) => order.get(slug) ?? order.size;
    rows.sort((a, b) => position(a.slug) - position(b.slug));

    return rows
      .filter((row) => row.parentId === null)
      .map(({ id, slug, name }) => ({
        id,
        slug,
        name,
        iconUrl: icons.has(slug) ? `${iconBaseUrl}/${slug}.svg` : null,
        subtopics: rows
          .filter((row) => row.parentId === id)
          .map((row) => ({ id: row.id, slug: row.slug, name: row.name })),
      }));
  }

  /** The SVG of a topic, or `null` for a bad slug or no file. */
  async icon(slug: string): Promise<Buffer | null> {
    if (!SLUG.test(slug)) return null;
    try {
      return await readFile(join(this.seedsDir, 'topic-icons', `${slug}.svg`));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  private async iconSlugs(): Promise<Set<string>> {
    try {
      const files = await readdir(join(this.seedsDir, 'topic-icons'));
      return new Set(
        files
          .filter((file) => file.endsWith('.svg'))
          .map((file) => file.slice(0, -'.svg'.length)),
      );
    } catch (error) {
      // No icon at all, so no folder, is allowed.
      if (isMissing(error)) return new Set();
      throw error;
    }
  }
}

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === 'ENOENT';
