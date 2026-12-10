import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import type { Env } from '../config/env.js';
import {
  contentBodies,
  contentItems,
  contentItemTopics,
  topics,
} from '../db/schema/index.js';
import { EmbeddingService } from '../embedding/embedding.service.js';
import {
  countWords,
  extractArticle,
  MIN_WORDS,
  readingTimeSec,
} from './extract.js';
import { fetchPage, isTransientFetchError } from './fetch-page.js';
import {
  FetchHttpClient,
  type HttpClient,
} from '../ingest/connectors/http-client.js';

/** Most topics an item is linked to by embedding. */
const MAX_EMBEDDING_LINKS = 3;

function isHttpUrl(raw: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

/** The HTTP client the page fetch uses; replaced in tests. */
export const PAGE_HTTP = Symbol('PAGE_HTTP');
export const defaultPageHttp = (): HttpClient => new FetchHttpClient();

@Injectable()
export class ContentProcessService {
  private readonly logger = new Logger(ContentProcessService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PAGE_HTTP) private readonly http: HttpClient,
    private readonly embedder: EmbeddingService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Extracts the item's article, embeds it, links its topics and leaves it
   * `ready` or `rejected`. Throws on a processing error, for the queue to retry;
   * a transient page fetch error is one, except on the `lastAttempt`, when the
   * item goes on with its excerpt.
   */
  async process(
    contentItemId: string,
    { lastAttempt = false }: { lastAttempt?: boolean } = {},
  ): Promise<void> {
    const [item] = await this.db
      .select()
      .from(contentItems)
      .where(eq(contentItems.id, contentItemId));
    if (!item) {
      this.logger.warn(`Item ${contentItemId} does not exist`);
      return;
    }
    if (item.status !== 'pending') return;
    if (item.title.trim() === '' || !isHttpUrl(item.canonicalUrl)) {
      await this.setStatus(item.id, 'rejected');
      return;
    }
    await this.extract(item, lastAttempt);
    await this.embedAndLink(item);
  }

  /** The item's last attempt failed: it is out of the feed, with the error logged. */
  async reject(contentItemId: string, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(
      `Processing of ${contentItemId} failed, rejected: ${message}`,
    );
    await this.setStatus(contentItemId, 'rejected');
  }

  private async setStatus(
    id: string,
    status: 'ready' | 'rejected',
  ): Promise<void> {
    await this.db
      .update(contentItems)
      .set({ status })
      .where(eq(contentItems.id, id));
  }

  private async embedAndLink(item: typeof contentItems.$inferSelect) {
    const text = await this.embedder.fitToTokens(
      `${item.title}. ${item.summary ?? ''}`,
      512,
    );
    const [vector] = await this.embedder.embedPassages([text]);
    const literal = `[${vector.join(',')}]`;
    const linked = await this.db.transaction(async (tx) => {
      await tx
        .update(contentItems)
        .set({ embedding: vector, embeddingModel: this.embedder.modelName })
        .where(eq(contentItems.id, item.id));
      const similarity = sql<number>`1 - (${topics.embedding} <=> ${literal}::vector)`;
      const matches = await tx
        .select({ id: topics.id, score: similarity })
        .from(topics)
        .where(
          and(
            eq(topics.isActive, true),
            sql`${topics.embedding} is not null`,
            sql`${similarity} >= ${this.config.get('TOPIC_LINK_THRESHOLD', { infer: true })}`,
          ),
        )
        .orderBy(sql`${similarity} desc`)
        .limit(MAX_EMBEDDING_LINKS);
      if (matches.length > 0) {
        await tx
          .insert(contentItemTopics)
          .values(
            matches.map((m) => ({
              contentItemId: item.id,
              topicId: m.id,
              score: m.score,
              method: 'embedding' as const,
            })),
          )
          .onConflictDoNothing();
      }
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(contentItemTopics)
        .where(eq(contentItemTopics.contentItemId, item.id));
      return count;
    });
    await this.setStatus(item.id, linked > 0 ? 'ready' : 'rejected');
  }

  private warnExtraction(id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Extraction of ${id} failed: ${message}`);
  }

  /** Extracts the item's article, or sizes the reading time of one that may not be fetched. */
  private async extract(
    item: typeof contentItems.$inferSelect,
    lastAttempt: boolean,
  ): Promise<void> {
    if (item.extractionStatus === 'not_allowed') {
      const words = countWords(item.summary ?? '');
      await this.db
        .update(contentItems)
        .set({
          readingTimeSec: words >= MIN_WORDS ? readingTimeSec(words) : null,
        })
        .where(eq(contentItems.id, item.id));
      return;
    }
    if (item.extractionStatus !== 'pending') return;

    let page: Awaited<ReturnType<typeof fetchPage>> | null = null;
    try {
      page = await fetchPage(item.canonicalUrl, this.http);
    } catch (error) {
      if (!lastAttempt && isTransientFetchError(error)) throw error;
      this.warnExtraction(item.id, error);
    }
    let extracted: ReturnType<typeof extractArticle> = null;
    try {
      if (page) extracted = extractArticle(page.html, page.url);
    } catch (error) {
      this.warnExtraction(item.id, error);
    }
    if (!extracted || extracted.wordCount < MIN_WORDS) {
      await this.db
        .update(contentItems)
        .set({ extractionStatus: 'failed' })
        .where(eq(contentItems.id, item.id));
      return;
    }
    const body = extracted;
    await this.db.transaction(async (tx) => {
      const values = {
        html: body.html,
        text: body.text,
        wordCount: body.wordCount,
        extractor: body.extractor,
        extractedAt: new Date(),
      };
      await tx
        .insert(contentBodies)
        .values({ contentItemId: item.id, ...values })
        .onConflictDoUpdate({
          target: contentBodies.contentItemId,
          set: values,
        });
      await tx
        .update(contentItems)
        .set({
          extractionStatus: 'extracted',
          readingTimeSec: readingTimeSec(body.wordCount),
          ...(item.imageUrl || !body.imageUrl
            ? {}
            : { imageUrl: body.imageUrl }),
        })
        .where(eq(contentItems.id, item.id));
    });
  }
}
