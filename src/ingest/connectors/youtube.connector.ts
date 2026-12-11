import { Logger } from '@nestjs/common';
import { ApiQuota } from './api-quota.js';
import {
  Connector,
  MAX_SUMMARY_LENGTH,
  type FeedRef,
  type FetchResult,
  type NormalizedItem,
} from './connector.js';
import { FetchHttpClient, HttpClient } from './http-client.js';
import { FeedFetchError } from './rss.connector.js';

export const YOUTUBE_PROVIDER = 'youtube';
export const SEARCH_COST = 100;
export const LIST_COST = 1;
export const MIN_DURATION_SEC = 60;
export const SEARCH_WINDOW_DAYS = 7;
const API = 'https://www.googleapis.com/youtube/v3';
const MAX_RESULTS = 50;

type Json = Record<string, unknown>;

/** Stops the fetch when the daily budget cannot pay for the next call. */
class QuotaSpent extends Error {}

const obj = (value: unknown): Json =>
  value && typeof value === 'object' ? (value as Json) : {};
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

/** `PT1H2M3S` (days allowed) to seconds; undefined when it is not ISO-8601. */
export function parseIsoDuration(raw: string | undefined): number | undefined {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    raw ?? '',
  );
  if (!match) return undefined;
  const [, d, h, m, s] = match.map((part) => Number(part ?? 0));
  return d * 86_400 + h * 3_600 + m * 60 + s;
}

function mapVideo(
  video: Json,
  fallbackLanguage?: string | null,
): NormalizedItem | undefined {
  const id = str(video.id);
  const snippet = obj(video.snippet);
  const title = str(snippet.title);
  const durationSec = parseIsoDuration(str(obj(video.contentDetails).duration));
  const broadcast = str(snippet.liveBroadcastContent);
  if (!id || !title || durationSec === undefined) return undefined;
  if (broadcast === 'live' || broadcast === 'upcoming') return undefined;
  if (
    video.liveStreamingDetails &&
    !obj(video.liveStreamingDetails).actualEndTime
  ) {
    return undefined;
  }
  if (durationSec < MIN_DURATION_SEC) return undefined;
  // The app's player could not show it.
  if (obj(video.status).embeddable === false) return undefined;

  const thumbs = obj(snippet.thumbnails);
  const thumb = ['maxres', 'high', 'medium', 'default']
    .map((key) => str(obj(thumbs[key]).url))
    .find(Boolean);
  const channelId = str(snippet.channelId);
  const published = str(snippet.publishedAt);
  const publishedAt = published ? new Date(published) : undefined;
  const channelTitle = str(snippet.channelTitle);
  return {
    externalId: id,
    url: `https://www.youtube.com/watch?v=${id}`,
    title,
    summary: Array.from(str(snippet.description) ?? '')
      .slice(0, MAX_SUMMARY_LENGTH)
      .join(''),
    imageUrl: thumb,
    author:
      channelId && channelTitle
        ? {
            externalId: channelId,
            name: channelTitle,
            url: `https://www.youtube.com/channel/${channelId}`,
          }
        : undefined,
    publishedAt:
      publishedAt && !Number.isNaN(publishedAt.getTime())
        ? publishedAt
        : undefined,
    format: 'watch',
    playerKind: 'viewer',
    durationSec,
    playback: { provider: 'youtube', videoId: id },
    categories: arr(snippet.tags).filter(
      (t): t is string => typeof t === 'string',
    ),
    language:
      str(snippet.defaultAudioLanguage) ??
      str(snippet.defaultLanguage) ??
      fallbackLanguage ??
      undefined,
  };
}

export class YoutubeConnector extends Connector {
  private readonly logger = new Logger(YoutubeConnector.name);

  constructor(
    private readonly quota: ApiQuota,
    private readonly apiKey: string | undefined,
    private readonly http: HttpClient = new FetchHttpClient(),
    private readonly clock: () => Date = () => new Date(),
  ) {
    super();
  }

  async fetch(feed: FeedRef): Promise<FetchResult> {
    if (!this.apiKey) {
      this.logger.warn(
        'YOUTUBE_API_KEY is not set: skipping the YouTube fetch',
      );
      return { status: 'ok', items: [] };
    }
    const [kind, ...rest] = feed.locator.split(':');
    const value = rest.join(':').trim();
    if ((kind !== 'channel' && kind !== 'search') || !value) {
      throw new FeedFetchError(
        'A YouTube locator is channel:<id> or search:<query>',
      );
    }
    try {
      // A search has already reserved the cost of its `videos.list`.
      const [ids, detailsCost] =
        kind === 'channel'
          ? [await this.uploads(value), LIST_COST]
          : [await this.search(value, feed.language), 0];
      return {
        status: 'ok',
        items: await this.details(ids, detailsCost, feed.language),
      };
    } catch (error) {
      if (!(error instanceof QuotaSpent)) throw error;
      this.logger.warn(
        `YouTube daily quota is spent: ending the fetch of ${feed.locator}`,
      );
      return { status: 'ok', items: [] };
    }
  }

  private async uploads(channelId: string): Promise<string[]> {
    // The uploads playlist id is the channel id with `UC` swapped for `UU`.
    if (!/^UC[\w-]+$/.test(channelId)) {
      throw new FeedFetchError('A YouTube channel id starts with UC');
    }
    const json = await this.call('playlistItems', LIST_COST, {
      part: 'contentDetails',
      playlistId: `UU${channelId.slice(2)}`,
      maxResults: String(MAX_RESULTS),
    });
    return arr(json.items).flatMap(
      (i) => str(obj(obj(i).contentDetails).videoId) ?? [],
    );
  }

  private async search(
    query: string,
    language: string | null | undefined,
  ): Promise<string[]> {
    const after = new Date(
      this.clock().getTime() - SEARCH_WINDOW_DAYS * 86_400_000,
    );
    const params: Record<string, string> = {
      part: 'snippet',
      type: 'video',
      q: query,
      publishedAfter: after.toISOString(),
      maxResults: String(MAX_RESULTS),
    };
    if (language) params.relevanceLanguage = language;
    // Both calls or neither: a search without its details is wasted units.
    const json = await this.call('search', SEARCH_COST + LIST_COST, params);
    return arr(json.items).flatMap((i) => str(obj(obj(i).id).videoId) ?? []);
  }

  private async details(
    ids: string[],
    cost: number,
    language: string | null | undefined,
  ): Promise<NormalizedItem[]> {
    if (ids.length === 0) return [];
    const json = await this.call('videos', cost, {
      part: 'snippet,contentDetails,liveStreamingDetails,status',
      id: ids.join(','),
      maxResults: String(MAX_RESULTS),
    });
    return arr(json.items).flatMap((v) => mapVideo(obj(v), language) ?? []);
  }

  /**
   * Reserves `cost` (0: already reserved) first, then calls; the key never
   * reaches an error.
   */
  private async call(
    endpoint: string,
    cost: number,
    params: Record<string, string>,
  ): Promise<Json> {
    if (cost > 0 && !(await this.quota.reserve(YOUTUBE_PROVIDER, cost))) {
      throw new QuotaSpent();
    }
    const url = new URL(`${API}/${endpoint}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    url.searchParams.set('key', this.apiKey ?? '');
    const response = await this.http.get(url.href, {
      headers: { accept: 'application/json', 'user-agent': 'MentyBot/1.0' },
      timeoutMs: 15_000,
      maxBytes: 5 * 1024 * 1024,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new FeedFetchError(
        `YouTube ${endpoint}.list answered ${response.status}`,
      );
    }
    try {
      return obj(JSON.parse(response.body));
    } catch {
      throw new FeedFetchError(`YouTube ${endpoint}.list sent invalid JSON`);
    }
  }
}
