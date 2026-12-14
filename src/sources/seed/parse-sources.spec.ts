import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultSeedsDir } from '../../topics/seeds-dir.js';
import { parseSources } from './parse-sources.js';

const file = (feeds: object[], extra: object = {}) =>
  JSON.stringify([{ key: 'bbc', name: 'BBC', feeds, ...extra }]);
const rss = { connector: 'rss', locator: 'https://example.com/rss.xml' };

describe('parseSources', () => {
  it('fills the defaults', () => {
    expect(parseSources(file([{ ...rss, topic: 'nature' }]))).toEqual([
      {
        key: 'bbc',
        name: 'BBC',
        homepage: null,
        allowsFullText: false,
        feeds: [
          {
            connector: 'rss',
            locator: 'https://example.com/rss.xml',
            topic: 'nature',
            language: null,
            fetchIntervalMinutes: 60,
            general: false,
          },
        ],
      },
    ]);
  });

  it('accepts the general flag', () => {
    const [source] = parseSources(file([{ ...rss, general: true }]));
    expect(source.feeds[0].general).toBe(true);
  });

  it.each(['true', 1, null])('rejects a general flag of %o', (general) => {
    expect(() => parseSources(file([{ ...rss, general }]))).toThrow(
      /Invalid sources file[\s\S]*general/,
    );
  });

  it('accepts both youtube_api locator forms', () => {
    const feeds = [
      { connector: 'youtube_api', locator: 'channel:UC4eYXhJI4-7wSWc8UNRwD4A' },
      { connector: 'youtube_api', locator: 'search:lo-fi beats' },
    ];
    expect(parseSources(file(feeds))[0].feeds).toHaveLength(2);
  });

  it.each(['UCabc', 'channel:', 'search:', 'channel:a b', 'search: x'])(
    'rejects the youtube_api locator %j, naming it',
    (locator) => {
      expect(() =>
        parseSources(file([{ connector: 'youtube_api', locator }])),
      ).toThrow(/Bad locator, bbc: youtube_api/);
    },
  );

  it('accepts a podcast_search term', () => {
    const feeds = [
      { connector: 'podcast_search', locator: 'search:deep space' },
    ];
    expect(parseSources(file(feeds))[0].feeds[0]).toMatchObject(feeds[0]);
  });

  it.each(['space', 'search:', 'search: x', 'channel:abc'])(
    'rejects the podcast_search locator %j, naming it',
    (locator) => {
      expect(() =>
        parseSources(file([{ connector: 'podcast_search', locator }])),
      ).toThrow(/Bad locator, bbc: podcast_search/);
    },
  );

  it('rejects an rss locator that is not a URL', () => {
    expect(() =>
      parseSources(file([{ connector: 'rss', locator: 'feed.xml' }])),
    ).toThrow(/Bad locator, bbc: rss feed.xml/);
  });

  it('rejects an unknown connector', () => {
    expect(() =>
      parseSources(file([{ connector: 'reddit_json', locator: 'x' }])),
    ).toThrow(/Invalid sources file/);
  });

  it('rejects a duplicate locator across sources, naming both', () => {
    const json = JSON.stringify([
      { key: 'a', name: 'A', feeds: [rss] },
      { key: 'b', name: 'B', feeds: [rss] },
    ]);
    expect(() => parseSources(json)).toThrow(/Duplicate locator, b: rss .*"a"/);
  });

  it('rejects a repeated key', () => {
    const json = JSON.stringify([
      { key: 'a', name: 'A', feeds: [] },
      { key: 'a', name: 'B', feeds: [] },
    ]);
    expect(() => parseSources(json)).toThrow(/Duplicate source key "a"/);
  });

  it('rejects a key that cannot name an icon file', () => {
    expect(() => parseSources(file([], { key: '../x' }))).toThrow(
      /Invalid sources file/,
    );
  });

  it('parses the real seed file', async () => {
    const sources = parseSources(
      await readFile(join(defaultSeedsDir, 'sources.json'), 'utf8'),
    );
    expect(sources.length).toBeGreaterThan(0);
    const general = sources.flatMap((source) =>
      source.feeds.filter((feed) => feed.general).map((feed) => feed.locator),
    );
    expect(general).toEqual([
      'https://feeds.bbci.co.uk/news/rss.xml',
      'https://www.theverge.com/rss/index.xml',
    ]);
  });
});
