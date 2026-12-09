import { quotaDate } from './connectors/api-quota.js';

const MINUTE_MS = 60_000;
/** The longest a feed waits between fetches, however many have failed. */
export const MAX_BACKOFF_MS = 24 * 60 * MINUTE_MS;

export interface DueFeed {
  connector: string;
  locator: string;
  fetchIntervalMinutes: number;
  consecutiveFailures: number;
  lastFetchedAt: Date | null;
  /** The bound topic's `followers_count`; null for a feed with no topic. */
  topicFollowers: number | null;
}

/** How long to wait after a fetch: the interval doubled per failure, 5 doublings at most. */
export function backoffMs(feed: DueFeed): number {
  const wait =
    feed.fetchIntervalMinutes *
    MINUTE_MS *
    2 ** Math.min(feed.consecutiveFailures, 5);
  return Math.min(wait, MAX_BACKOFF_MS);
}

/** True for a `search:` feed of the YouTube API. */
export const isSearchFeed = (feed: DueFeed): boolean =>
  feed.connector === 'youtube_api' && feed.locator.startsWith('search:');

/** Whether the tick should enqueue this (active) feed at `now`. */
export function isDue(feed: DueFeed, now: Date): boolean {
  if (feed.topicFollowers !== null && feed.topicFollowers <= 0) return false;
  if (!feed.lastFetchedAt) return true;
  if (isSearchFeed(feed)) {
    return quotaDate(feed.lastFetchedAt) !== quotaDate(now);
  }
  return now.getTime() >= feed.lastFetchedAt.getTime() + backoffMs(feed);
}
