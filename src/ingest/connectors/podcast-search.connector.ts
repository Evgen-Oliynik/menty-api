import {
  Connector,
  MAX_SUMMARY_LENGTH,
  type FeedRef,
  type FetchResult,
  type NormalizedItem,
} from './connector.js';
import { FetchHttpClient, HttpClient } from './http-client.js';
import {
  FETCH_TIMEOUT_MS,
  FeedFetchError,
  htmlToText,
  MAX_RESPONSE_BYTES,
} from './rss.connector.js';

const API = 'https://itunes.apple.com/search';
export const SEARCH_LIMIT = 50;
/** The storefront searched: the API needs one. */
const COUNTRY = 'US';

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
};

type Json = Record<string, unknown>;

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** One `podcastEpisode` result as a `listen` item; undefined without audio. */
export function mapEpisode(
  result: Json,
  fallbackLanguage?: string | null,
): NormalizedItem | undefined {
  const audioUrl = str(result.episodeUrl);
  const title = str(result.trackName);
  const trackId = num(result.trackId);
  if (!audioUrl || !title || trackId === undefined) return undefined;
  // Video episodes exist too; the listener plays audio only.
  if (str(result.episodeContentType) !== 'audio') return undefined;
  const extension = str(result.episodeFileExtension)?.toLowerCase() ?? '';
  const mime = MIME[extension] ?? 'audio/mpeg';
  if (!/^https?:\/\//.test(audioUrl)) return undefined;

  const millis = num(result.trackTimeMillis);
  const released = str(result.releaseDate);
  const publishedAt = released ? new Date(released) : undefined;
  const collectionId = num(result.collectionId);
  const collectionName = str(result.collectionName);
  const genres = Array.isArray(result.genres) ? result.genres : [];
  return {
    externalId: str(result.episodeGuid) ?? String(trackId),
    url: str(result.trackViewUrl) ?? audioUrl,
    title,
    summary: Array.from(htmlToText(str(result.description) ?? ''))
      .slice(0, MAX_SUMMARY_LENGTH)
      .join(''),
    imageUrl:
      str(result.artworkUrl600) ??
      str(result.artworkUrl160) ??
      str(result.artworkUrl60),
    author:
      collectionId !== undefined && collectionName
        ? {
            externalId: String(collectionId),
            name: collectionName,
            url: str(result.collectionViewUrl),
          }
        : undefined,
    publishedAt:
      publishedAt && !Number.isNaN(publishedAt.getTime())
        ? publishedAt
        : undefined,
    format: 'listen',
    playerKind: 'listener',
    durationSec: millis !== undefined ? Math.round(millis / 1000) : undefined,
    playback: { audioUrl, mime },
    categories: genres
      .map((genre) => str((genre as Json | null)?.name))
      .filter((name): name is string => name !== undefined),
    language: fallbackLanguage ?? undefined,
  };
}

/**
 * `podcast_search`: podcast episodes found by the iTunes Search API. The
 * locator is `search:<term>`. The API is keyless and rate-limited (about 20
 * calls a minute), which it answers with 403 or 429: the fetch then fails and
 * the feed backs off.
 */
export class PodcastSearchConnector extends Connector {
  constructor(private readonly http: HttpClient = new FetchHttpClient()) {
    super();
  }

  async fetch(feed: FeedRef): Promise<FetchResult> {
    const term = feed.locator.startsWith('search:')
      ? feed.locator.slice('search:'.length).trim()
      : '';
    if (!term) {
      throw new FeedFetchError('A podcast_search locator is search:<term>');
    }
    const url = new URL(API);
    url.search = new URLSearchParams({
      term,
      media: 'podcast',
      entity: 'podcastEpisode',
      limit: String(SEARCH_LIMIT),
      country: COUNTRY,
    }).toString();

    const response = await this.http.get(url.toString(), {
      headers: { accept: 'application/json' },
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_RESPONSE_BYTES,
    });
    if (response.status !== 200) {
      throw new FeedFetchError(`iTunes Search answered ${response.status}`);
    }
    let body: unknown;
    try {
      body = JSON.parse(response.body);
    } catch {
      throw new FeedFetchError('iTunes Search answered with invalid JSON');
    }
    const results = (body as Json | null)?.results;
    if (!Array.isArray(results)) {
      throw new FeedFetchError('iTunes Search answered without results');
    }
    const items = results.flatMap((result) => {
      if (!result || typeof result !== 'object') return [];
      const item = mapEpisode(result as Json, feed.language);
      return item ? [item] : [];
    });
    return { status: 'ok', items };
  }
}
