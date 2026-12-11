import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiQuota } from './api-quota.js';
import { HttpClient, type HttpResponse } from './http-client.js';
import { FeedFetchError } from './rss.connector.js';
import { parseIsoDuration, YoutubeConnector } from './youtube.connector.js';

const fixture = (name: string) =>
  readFileSync(
    new URL(`../../../test/fixtures/youtube/${name}`, import.meta.url),
    { encoding: 'utf8' },
  );

class FakeHttp extends HttpClient {
  readonly urls: URL[] = [];
  constructor(private readonly status = 200) {
    super();
  }
  get(url: string): Promise<HttpResponse> {
    const parsed = new URL(url);
    this.urls.push(parsed);
    const file = parsed.pathname.endsWith('/playlistItems')
      ? 'playlist-items.json'
      : parsed.pathname.endsWith('/search')
        ? 'search.json'
        : 'videos.json';
    return Promise.resolve({
      status: this.status,
      headers: {},
      body: this.status === 200 ? fixture(file) : '{"error":{}}',
    });
  }
}

class FakeQuota extends ApiQuota {
  readonly costs: number[] = [];
  constructor(private budget = Infinity) {
    super();
  }
  reserve(provider: string, cost: number): Promise<boolean> {
    if (cost > this.budget) return Promise.resolve(false);
    this.budget -= cost;
    this.costs.push(cost);
    return Promise.resolve(true);
  }
}

const now = new Date('2026-12-09T12:00:00Z');
const connector = (quota: ApiQuota, http: HttpClient, key = 'k') =>
  new YoutubeConnector(quota, key, http, () => now);

afterEach(() => vi.restoreAllMocks());

describe('parseIsoDuration', () => {
  it.each([
    ['PT1H2M3S', 3723],
    ['PT59S', 59],
    ['PT1M', 60],
    ['P1DT1S', 86401],
    ['P0D', 0],
  ])('%s is %d s', (raw, seconds) => {
    expect(parseIsoDuration(raw)).toBe(seconds);
  });

  it.each(['', 'abc', '1:02'])('rejects %o', (raw) => {
    expect(parseIsoDuration(raw)).toBeUndefined();
  });
});

describe('YoutubeConnector', () => {
  it('reads a channel through its uploads playlist, then videos.list', async () => {
    const http = new FakeHttp();
    const quota = new FakeQuota();
    const result = await connector(quota, http).fetch({
      locator: 'channel:UCabc123',
    });

    expect(http.urls.map((u) => u.pathname)).toEqual([
      '/youtube/v3/playlistItems',
      '/youtube/v3/videos',
    ]);
    expect(http.urls[0].searchParams.get('playlistId')).toBe('UUabc123');
    expect(http.urls[1].searchParams.get('id')).toBe(
      'vid-long,vid-short,vid-live,vid-upcoming',
    );
    expect(quota.costs).toEqual([1, 1]);
    expect(result.status).toBe('ok');
    expect(result.items.map((i) => i.externalId)).toEqual([
      'vid-long',
      'vid-exact',
    ]);
    expect(result.items[0]).toEqual({
      externalId: 'vid-long',
      url: 'https://www.youtube.com/watch?v=vid-long',
      title: 'How tides work',
      summary: 'A walk through the tides.',
      imageUrl: 'https://i.ytimg.com/vi/vid-long/hqdefault.jpg',
      author: {
        externalId: 'UCabc123',
        name: 'Science Hour',
        url: 'https://www.youtube.com/channel/UCabc123',
      },
      publishedAt: new Date('2026-12-01T10:00:00Z'),
      format: 'watch',
      playerKind: 'viewer',
      durationSec: 3723,
      playback: { provider: 'youtube', videoId: 'vid-long' },
      categories: ['tides', 'ocean'],
      language: 'en',
    });
  });

  it('keeps a video of exactly 60 s and skips Shorts, live and upcoming', async () => {
    const result = await connector(new FakeQuota(), new FakeHttp()).fetch({
      locator: 'channel:UCabc123',
    });
    const ids = result.items.map((i) => i.externalId);
    expect(ids).toContain('vid-exact');
    for (const skipped of ['vid-short', 'vid-live', 'vid-upcoming']) {
      expect(ids).not.toContain(skipped);
    }
  });

  it('asks for the status and skips a video that cannot be embedded', async () => {
    const http = new FakeHttp();
    const result = await connector(new FakeQuota(), http).fetch({
      locator: 'channel:UCabc123',
    });

    expect(http.urls[1].searchParams.get('part')?.split(',')).toContain(
      'status',
    );
    expect(result.items.map((i) => i.externalId)).not.toContain('vid-no-embed');
  });

  it('searches the last 7 days in the feed language, then videos.list', async () => {
    const http = new FakeHttp();
    const quota = new FakeQuota();
    const result = await connector(quota, http).fetch({
      locator: 'search:deep sea: life',
      language: 'uk',
    });

    const search = http.urls[0];
    expect(search.pathname).toBe('/youtube/v3/search');
    expect(search.searchParams.get('q')).toBe('deep sea: life');
    expect(search.searchParams.get('type')).toBe('video');
    expect(search.searchParams.get('relevanceLanguage')).toBe('uk');
    expect(search.searchParams.get('publishedAfter')).toBe(
      '2026-12-02T12:00:00.000Z',
    );
    expect(http.urls[1].searchParams.get('id')).toBe('vid-long,vid-short');
    expect(quota.costs).toEqual([101]);
    expect(result.items.length).toBeGreaterThan(0);
  });

  it('omits relevanceLanguage when the feed has no language', async () => {
    const http = new FakeHttp();
    await connector(new FakeQuota(), http).fetch({ locator: 'search:x' });
    expect(http.urls[0].searchParams.has('relevanceLanguage')).toBe(false);
  });

  it('ends ok with no items and a warning when the search is not affordable', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const http = new FakeHttp();
    const result = await connector(new FakeQuota(50), http).fetch({
      locator: 'search:x',
    });
    expect(result).toEqual({ status: 'ok', items: [] });
    expect(http.urls).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('spends nothing on a search when only 100 units are left', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const http = new FakeHttp();
    const quota = new FakeQuota(100);
    const result = await connector(quota, http).fetch({ locator: 'search:x' });
    expect(result).toEqual({ status: 'ok', items: [] });
    expect(http.urls).toEqual([]);
    expect(quota.costs).toEqual([]);
  });

  it('ends ok with a warning when videos.list is refused', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const http = new FakeHttp();
    const result = await connector(new FakeQuota(1), http).fetch({
      locator: 'channel:UCabc123',
    });
    expect(result).toEqual({ status: 'ok', items: [] });
    expect(http.urls).toHaveLength(1);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('makes no request without a key, and warns', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const http = new FakeHttp();
    const quota = new FakeQuota();
    const result = await connector(quota, http, '').fetch({
      locator: 'channel:UCabc123',
    });
    expect(result).toEqual({ status: 'ok', items: [] });
    expect(http.urls).toEqual([]);
    expect(quota.costs).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('fails on a bad locator or channel id', async () => {
    const c = connector(new FakeQuota(), new FakeHttp());
    await expect(c.fetch({ locator: 'user:x' })).rejects.toThrow(
      FeedFetchError,
    );
    await expect(c.fetch({ locator: 'channel:abc' })).rejects.toThrow(
      FeedFetchError,
    );
  });

  it('fails on an HTTP error without leaking the key', async () => {
    const error = await connector(
      new FakeQuota(),
      new FakeHttp(500),
      'secret-key',
    )
      .fetch({ locator: 'channel:UCabc123' })
      .catch((e: Error) => e);
    expect(error).toBeInstanceOf(FeedFetchError);
    expect((error as Error).message).toContain('500');
    expect((error as Error).message).not.toContain('secret-key');
  });
});
