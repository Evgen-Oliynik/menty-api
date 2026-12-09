/** What a connector hands to ingestion: one feed item, already normalised. */

export type ItemFormat = 'read' | 'watch' | 'listen';
export type PlayerKind = 'reader' | 'viewer' | 'listener';

export type NormalizedAuthor = {
  externalId: string;
  name: string;
  handle?: string;
  url?: string;
};

export type Playback =
  { audioUrl: string; mime: string } | { provider: 'youtube'; videoId: string };

export type NormalizedItem = {
  externalId: string;
  url: string;
  title: string;
  /** Plain text, at most `MAX_SUMMARY_LENGTH` characters. */
  summary: string;
  imageUrl?: string;
  author?: NormalizedAuthor;
  publishedAt?: Date;
  format: ItemFormat;
  playerKind: PlayerKind;
  durationSec?: number;
  playback?: Playback;
  categories: string[];
  language?: string;
};

export const MAX_SUMMARY_LENGTH = 1000;

/** The part of a `source_feeds` row a connector reads. */
export type FeedRef = { locator: string; language?: string | null };

/** The conditional-request state stored on the feed row. */
export type FetchState = {
  etag?: string | null;
  lastModified?: string | null;
};

export type FetchResult = {
  status: 'ok' | 'not_modified';
  items: NormalizedItem[];
  etag?: string;
  lastModified?: string;
};

export abstract class Connector {
  abstract fetch(feed: FeedRef, state: FetchState): Promise<FetchResult>;
}
