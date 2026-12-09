import { backoffMs, isDue, MAX_BACKOFF_MS, type DueFeed } from './due.js';

const feed = (extra: Partial<DueFeed> = {}): DueFeed => ({
  connector: 'rss',
  locator: 'https://f.example/rss',
  fetchIntervalMinutes: 60,
  consecutiveFailures: 0,
  lastFetchedAt: new Date('2026-06-01T10:00:00Z'),
  topicFollowers: null,
  ...extra,
});
const at = (iso: string) => new Date(iso);

describe('isDue', () => {
  it('is due when never fetched', () => {
    expect(
      isDue(feed({ lastFetchedAt: null }), at('2026-06-01T10:00:00Z')),
    ).toBe(true);
  });

  it('waits one interval', () => {
    expect(isDue(feed(), at('2026-06-01T10:59:00Z'))).toBe(false);
    expect(isDue(feed(), at('2026-06-01T11:00:00Z'))).toBe(true);
  });

  it('doubles the wait per failure', () => {
    const f = feed({ consecutiveFailures: 2 });
    expect(isDue(f, at('2026-06-01T13:59:00Z'))).toBe(false);
    expect(isDue(f, at('2026-06-01T14:00:00Z'))).toBe(true);
  });

  it('stops doubling after 5 failures', () => {
    expect(
      backoffMs(feed({ fetchIntervalMinutes: 1, consecutiveFailures: 5 })),
    ).toBe(32 * 60_000);
    expect(
      backoffMs(feed({ fetchIntervalMinutes: 1, consecutiveFailures: 40 })),
    ).toBe(32 * 60_000);
  });

  it('caps the wait at 24 hours', () => {
    const f = feed({ consecutiveFailures: 9 });
    expect(backoffMs(f)).toBe(MAX_BACKOFF_MS);
    expect(isDue(f, at('2026-06-02T09:59:00Z'))).toBe(false);
    expect(isDue(f, at('2026-06-02T10:00:00Z'))).toBe(true);
  });

  it('skips a feed whose topic has no followers', () => {
    const old = { lastFetchedAt: at('2026-01-01T00:00:00Z') };
    const now = at('2026-06-01T10:00:00Z');
    expect(isDue(feed({ ...old, topicFollowers: 0 }), now)).toBe(false);
    expect(isDue(feed({ ...old, topicFollowers: 2 }), now)).toBe(true);
    expect(isDue(feed({ ...old, topicFollowers: null }), now)).toBe(true);
  });

  describe('a search feed', () => {
    const search = (lastFetchedAt: Date | null) =>
      feed({
        connector: 'youtube_api',
        locator: 'search:rain sounds',
        fetchIntervalMinutes: 5,
        lastFetchedAt,
        topicFollowers: 1,
      });

    it('runs once per Pacific date', () => {
      // 06:30 UTC is 23:30 the day before in Los Angeles (UTC-7).
      const last = at('2026-06-02T06:30:00Z');
      expect(isDue(search(last), at('2026-06-02T06:59:00Z'))).toBe(false);
      expect(isDue(search(last), at('2026-06-02T07:00:00Z'))).toBe(true);
    });

    it('ignores the interval within a date', () => {
      const last = at('2026-06-02T15:00:00Z');
      expect(isDue(search(last), at('2026-06-02T20:00:00Z'))).toBe(false);
    });

    it('ignores failures within a date', () => {
      const f = {
        ...search(at('2026-06-02T15:00:00Z')),
        consecutiveFailures: 0,
      };
      expect(isDue(f, at('2026-06-03T15:00:00Z'))).toBe(true);
    });
  });

  it('treats a channel feed of YouTube by the interval', () => {
    const f = feed({
      connector: 'youtube_api',
      locator: 'channel:UC123',
      fetchIntervalMinutes: 60,
    });
    expect(isDue(f, at('2026-06-01T10:30:00Z'))).toBe(false);
    expect(isDue(f, at('2026-06-01T11:00:00Z'))).toBe(true);
  });
});
