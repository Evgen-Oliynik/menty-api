import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HttpClient, type HttpResponse } from './http-client.js';
import {
  PodcastSearchConnector,
  SEARCH_LIMIT,
} from './podcast-search.connector.js';
import { FeedFetchError } from './rss.connector.js';

const fixture = readFileSync(
  new URL('../../../test/fixtures/itunes/episodes.json', import.meta.url),
  { encoding: 'utf8' },
);

class FakeHttp extends HttpClient {
  readonly urls: URL[] = [];
  constructor(
    private readonly status = 200,
    private readonly body = fixture,
  ) {
    super();
  }
  get(url: string): Promise<HttpResponse> {
    this.urls.push(new URL(url));
    return Promise.resolve({
      status: this.status,
      headers: {},
      body: this.body,
    });
  }
}

describe('PodcastSearchConnector', () => {
  it('searches episodes for the term', async () => {
    const http = new FakeHttp();
    await new PodcastSearchConnector(http).fetch({
      locator: 'search:deep space',
    });

    const [url] = http.urls;
    expect(url.origin + url.pathname).toBe('https://itunes.apple.com/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      term: 'deep space',
      media: 'podcast',
      entity: 'podcastEpisode',
      limit: String(SEARCH_LIMIT),
      country: 'US',
    });
  });

  it('maps audio episodes to listen items and skips the rest', async () => {
    const { status, items } = await new PodcastSearchConnector(
      new FakeHttp(),
    ).fetch({ locator: 'search:space', language: 'en' });

    expect(status).toBe('ok');
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      externalId: '545b0a0f-3856-4276-af17-495753c56949',
      url: 'https://podcasts.apple.com/us/podcast/black-holes/id1835369742?i=1000806343469',
      title: 'Black Holes to Mirror Life',
      summary: 'Why black holes & mirror life matter.',
      imageUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg',
      author: {
        externalId: '1835369742',
        name: 'Deep Dive: Space Mysteries',
        url: 'https://itunes.apple.com/us/podcast/deep-dive/id1835369742',
      },
      publishedAt: new Date('2026-12-08T09:00:00Z'),
      format: 'listen',
      playerKind: 'listener',
      durationSec: 3107,
      playback: {
        audioUrl:
          'https://anchor.fm/s/108666918/podcast/play/130441376/episode.m4a',
        mime: 'audio/mp4',
      },
      categories: ['Astronomy'],
      language: 'en',
    });
    expect(items[1]).toMatchObject({
      externalId: '1000700000001',
      url: 'https://cdn.example.com/ep.mp3',
      publishedAt: undefined,
      durationSec: undefined,
      author: undefined,
      playback: { mime: 'audio/mpeg' },
    });
  });

  it.each(['space', 'search:', 'search:   ', 'channel:abc'])(
    'rejects the locator %j',
    async (locator) => {
      await expect(
        new PodcastSearchConnector(new FakeHttp()).fetch({ locator }),
      ).rejects.toThrow(FeedFetchError);
    },
  );

  it.each([
    [403, fixture],
    [200, 'not json'],
    [200, '{"errorMessage":"x"}'],
  ])('fails on status %d with body %j', async (status, body) => {
    await expect(
      new PodcastSearchConnector(new FakeHttp(status, body)).fetch({
        locator: 'search:space',
      }),
    ).rejects.toThrow(FeedFetchError);
  });
});
