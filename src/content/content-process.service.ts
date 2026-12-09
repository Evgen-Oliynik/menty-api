import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { contentBodies, contentItems } from '../db/schema/index.js';
import {
  countWords,
  extractArticle,
  MIN_WORDS,
  readingTimeSec,
} from './extract.js';
import { fetchPage } from './fetch-page.js';
import {
  FetchHttpClient,
  type HttpClient,
} from '../ingest/connectors/http-client.js';

/** The HTTP client the page fetch uses; replaced in tests. */
export const PAGE_HTTP = Symbol('PAGE_HTTP');
export const defaultPageHttp = (): HttpClient => new FetchHttpClient();

@Injectable()
export class ContentProcessService {
  private readonly logger = new Logger(ContentProcessService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PAGE_HTTP) private readonly http: HttpClient,
  ) {}

  /** Extracts the item's article, or sizes the reading time of one that may not be fetched. */
  async process(contentItemId: string): Promise<void> {
    const [item] = await this.db
      .select()
      .from(contentItems)
      .where(eq(contentItems.id, contentItemId));
    if (!item) {
      this.logger.warn(`Item ${contentItemId} does not exist`);
      return;
    }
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

    let extracted: ReturnType<typeof extractArticle> = null;
    try {
      const page = await fetchPage(item.canonicalUrl, this.http);
      extracted = extractArticle(page.html, page.url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Extraction of ${item.id} failed: ${message}`);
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
