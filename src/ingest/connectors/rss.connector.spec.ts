import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HttpClient,
  ResponseTooLargeError,
  type HttpRequest,
  type HttpResponse,
} from './http-client.js';
import { isPrivateIp, UnsafeUrlError } from './public-host.js';
import {
  FeedFetchError,
  MAX_RESPONSE_BYTES,
  parseDuration,
  RssConnector,
} from './rss.connector.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../test/fixtures/rss/${name}`, import.meta.url), {
    encoding: 'utf8',
  });

class FakeHttp extends HttpClient {
  readonly calls: { url: string; request: HttpRequest }[] = [];
  constructor(private readonly respond: (url: string) => HttpResponse) {
    super();
  }
  get(url: string, request: HttpRequest): Promise<HttpResponse> {
    this.calls.push({ url, request });
    return Promise.resolve(this.respond(url));
  }
}

const ok = (body: string, headers: Record<string, string> = {}) => ({
  status: 200,
  headers,
  body,
});

const publicResolver = () => Promise.resolve(['93.184.216.34']);

function connector(respond: (url: string) => HttpResponse) {
  const http = new FakeHttp(respond);
  return { http, rss: new RssConnector(http, publicResolver) };
}

const feed = { locator: 'https://feed.example.com/rss' };

describe('RssConnector mapping', () => {
  it('maps an RSS 2.0 blog to read items', async () => {
    const { rss } = connector(() =>
      ok(fixture('blog.rss.xml'), {
        etag: '"v1"',
        'last-modified': 'Mon, 07 Dec 2026 10:00:00 GMT',
      }),
    );
    const result = await rss.fetch(feed, {});
    expect(result.status).toBe('ok');
    expect(result.etag).toBe('"v1"');
    expect(result.lastModified).toBe('Mon, 07 Dec 2026 10:00:00 GMT');
    const [first, second, third] = result.items;
    expect(result.items).toHaveLength(3);
    expect(first).toMatchObject({
      externalId: 'post-1',
      url: 'https://blog.example.com/sleep',
      title: 'Why sleep & focus matter',
      summary: 'Sleep is important & underrated.',
      format: 'read',
      playerKind: 'reader',
      categories: ['Health', 'Focus'],
      language: 'en-us',
      author: { name: 'Ada Writer', externalId: 'ada writer' },
      // media:thumbnail wins over media:content
      imageUrl: 'https://blog.example.com/img/sleep-thumb.jpg',
    });
    expect(first.publishedAt?.toISOString()).toBe('2026-12-07T09:30:00.000Z');
    expect(first.playback).toBeUndefined();
    // relative link resolved, guid falls back to the url, media:content used
    expect(second).toMatchObject({
      externalId: 'https://feed.example.com/second',
      imageUrl: 'https://blog.example.com/img/second.jpg',
    });
    // feed image is the last resort
    expect(third.imageUrl).toBe('https://blog.example.com/logo.png');
  });

  it('maps an Atom feed', async () => {
    const { rss } = connector(() => ok(fixture('news.atom.xml')));
    const { items } = await rss.fetch(feed, {});
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalId: 'tag:news.example.org,2026:1',
      url: 'https://news.example.org/klima',
      title: 'Klima & Wandel',
      summary: 'Ein kurzer Text.',
      format: 'read',
      playerKind: 'reader',
      language: 'de',
      categories: ['climate'],
      imageUrl: 'https://news.example.org/logo.png',
      author: {
        name: 'Greta Autor',
        url: 'https://news.example.org/people/greta',
      },
    });
    expect(items[0].publishedAt?.toISOString()).toBe(
      '2026-12-04T08:00:00.000Z',
    );
  });

  it('maps audio enclosures to listen items', async () => {
    const { rss } = connector(() => ok(fixture('show.podcast.xml')));
    const { items } = await rss.fetch(feed, {});
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({
      format: 'listen',
      playerKind: 'listener',
      playback: {
        audioUrl: 'https://cdn.example.net/ep1.mp3',
        mime: 'audio/mpeg',
      },
      durationSec: 3723,
      imageUrl: 'https://show.example.net/ep1.jpg',
      author: { name: 'Host Person' },
    });
    // no link: the audio url stands in for the page
    expect(items[1]).toMatchObject({
      url: 'https://cdn.example.net/ep2.m4a',
      durationSec: 2730,
      imageUrl: 'https://show.example.net/cover.jpg',
    });
    expect(items[2].durationSec).toBe(1800);
    // a non-audio enclosure stays a read item
    expect(items[3]).toMatchObject({ format: 'read', playerKind: 'reader' });
    expect(items[3].playback).toBeUndefined();
  });

  it('truncates the summary to 1000 characters', async () => {
    const body = `<rss><channel><item><title>T</title><link>https://a.example.com/x</link><description>${'a'.repeat(3000)}</description></item></channel></rss>`;
    const { rss } = connector(() => ok(body));
    const { items } = await rss.fetch(feed, {});
    expect(items[0].summary).toHaveLength(1000);
  });

  it('rejects a malformed feed', async () => {
    const { rss } = connector(() => ok(fixture('malformed.rss.xml')));
    await expect(rss.fetch(feed, {})).rejects.toBeInstanceOf(FeedFetchError);
  });

  it('rejects a document that is not a feed', async () => {
    const { rss } = connector(() => ok('<html><body>hi</body></html>'));
    await expect(rss.fetch(feed, {})).rejects.toBeInstanceOf(FeedFetchError);
  });
});

describe('parseDuration', () => {
  it.each([
    ['01:02:03', 3723],
    ['45:30', 2730],
    ['1800', 1800],
    ['00:00:09', 9],
    ['abc', undefined],
    ['1:2:3:4', undefined],
    [undefined, undefined],
  ])('%s -> %s', (raw, expected) => {
    expect(parseDuration(raw)).toBe(expected);
  });
});

describe('RssConnector requests', () => {
  it('sends the stored validators and the limits', async () => {
    const { rss, http } = connector(() => ok(fixture('blog.rss.xml')));
    await rss.fetch(feed, {
      etag: '"abc"',
      lastModified: 'Sun, 06 Dec 2026 00:00:00 GMT',
    });
    const { request } = http.calls[0];
    expect(request.headers['if-none-match']).toBe('"abc"');
    expect(request.headers['if-modified-since']).toBe(
      'Sun, 06 Dec 2026 00:00:00 GMT',
    );
    expect(request.timeoutMs).toBe(15_000);
    expect(request.maxBytes).toBe(5 * 1024 * 1024);
  });

  it('sends no validators on a first fetch', async () => {
    const { rss, http } = connector(() => ok(fixture('blog.rss.xml')));
    await rss.fetch(feed, { etag: null, lastModified: null });
    expect(http.calls[0].request.headers).not.toHaveProperty('if-none-match');
    expect(http.calls[0].request.headers).not.toHaveProperty(
      'if-modified-since',
    );
  });

  it('maps 304 to not_modified', async () => {
    const { rss } = connector(() => ({ status: 304, headers: {}, body: '' }));
    expect(await rss.fetch(feed, { etag: '"abc"' })).toEqual({
      status: 'not_modified',
      items: [],
    });
  });

  it('fails on an error status', async () => {
    const { rss } = connector(() => ({ status: 503, headers: {}, body: '' }));
    await expect(rss.fetch(feed, {})).rejects.toBeInstanceOf(FeedFetchError);
  });

  it('refuses a response over 5 MB', async () => {
    const { rss } = connector(() => ok('x'.repeat(MAX_RESPONSE_BYTES + 1)));
    await expect(rss.fetch(feed, {})).rejects.toBeInstanceOf(
      ResponseTooLargeError,
    );
  });

  it('follows redirects, up to 5', async () => {
    const hops = (n: number) =>
      connector((url) => {
        const step = Number(new URL(url).searchParams.get('n') ?? 0);
        return step < n
          ? {
              status: 301,
              headers: { location: `/rss?n=${step + 1}` },
              body: '',
            }
          : ok(fixture('blog.rss.xml'));
      }).rss.fetch(feed, {});
    expect((await hops(5)).status).toBe('ok');
    await expect(hops(6)).rejects.toBeInstanceOf(FeedFetchError);
  });
});

describe('RssConnector public-host rule', () => {
  it.each([
    'http://127.0.0.1/rss',
    'http://10.0.0.5/rss',
    'http://192.168.1.1/rss',
    'http://172.16.0.1/rss',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/rss',
    'http://[::ffff:127.0.0.1]/rss',
    'http://[fd00::1]/rss',
    'ftp://feed.example.com/rss',
    'file:///etc/passwd',
  ])('refuses %s without fetching', async (locator) => {
    const { rss, http } = connector(() => ok(fixture('blog.rss.xml')));
    await expect(rss.fetch({ locator }, {})).rejects.toBeInstanceOf(
      UnsafeUrlError,
    );
    expect(http.calls).toHaveLength(0);
  });

  it('refuses a host that resolves to a private address', async () => {
    const http = new FakeHttp(() => ok(fixture('blog.rss.xml')));
    const rss = new RssConnector(http, () => Promise.resolve(['10.1.2.3']));
    await expect(rss.fetch(feed, {})).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(http.calls).toHaveLength(0);
  });

  it('refuses a redirect to a private address', async () => {
    const { rss, http } = connector(() => ({
      status: 302,
      headers: { location: 'http://127.0.0.1/admin' },
      body: '',
    }));
    await expect(rss.fetch(feed, {})).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(http.calls).toHaveLength(1);
  });

  it('classifies addresses', () => {
    expect(isPrivateIp('93.184.216.34')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false);
    expect(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
    expect(isPrivateIp('100.64.0.1')).toBe(true);
    expect(isPrivateIp('0.0.0.0')).toBe(true);
  });
});
