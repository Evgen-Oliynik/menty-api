import { z } from 'zod';

export interface SeedFeed {
  connector: 'rss' | 'youtube_api' | 'podcast_search';
  locator: string;
  /** A topic slug, or `null` for a feed that is not about one topic. */
  topic: string | null;
  language: string | null;
  fetchIntervalMinutes: number;
  /** A source's front page or all-news feed, not one of its topic feeds. */
  general: boolean;
}

export interface SeedSource {
  key: string;
  name: string;
  homepage: string | null;
  allowsFullText: boolean;
  feeds: SeedFeed[];
}

// The lengths of `sources.key`, `sources.name` and `source_feeds.language`.
const MAX_KEY = 32;
const MAX_NAME = 80;
const MAX_LANGUAGE = 8;

const httpUrl = z.url({ protocol: /^https?$/ });

const feedSchema = z.strictObject({
  connector: z.enum(['rss', 'youtube_api', 'podcast_search']),
  locator: z.string().trim().min(1),
  topic: z.string().min(1).optional(),
  language: z.string().min(1).max(MAX_LANGUAGE).optional(),
  fetchIntervalMinutes: z.number().int().min(1).default(60),
  general: z.boolean().default(false),
});

const fileSchema = z.array(
  z.strictObject({
    key: z
      .string()
      .min(1)
      .max(MAX_KEY)
      .regex(/^[a-z0-9-]+$/, 'lowercase letters, digits and dashes'),
    name: z.string().trim().min(1).max(MAX_NAME),
    homepage: httpUrl.optional(),
    allowsFullText: z.boolean().default(false),
    feeds: z.array(feedSchema),
  }),
);

/** Why a locator is wrong for its connector, or `null` when it is fine. */
function locatorProblem(connector: string, locator: string): string | null {
  if (connector === 'rss') {
    return httpUrl.safeParse(locator).success
      ? null
      : 'an rss locator is an http(s) URL';
  }
  if (connector === 'podcast_search') {
    return /^search:\S/.test(locator)
      ? null
      : 'a podcast_search locator is `search:<term>`';
  }
  return /^(channel|search):\S/.test(locator) &&
    (locator.startsWith('search:') || /^channel:[\w-]+$/.test(locator))
    ? null
    : 'a youtube_api locator is `channel:<channelId>` or `search:<query>`';
}

/**
 * The text of `sources.json`, in file order. Throws, naming the entry, on a
 * wrong shape, a malformed locator, a repeated key and a repeated
 * `(connector, locator)`. Whether a topic slug exists is the seeding's check.
 */
export function parseSources(json: string): SeedSource[] {
  const parsed = fileSchema.safeParse(JSON.parse(json));
  if (!parsed.success) {
    throw new Error(`Invalid sources file:\n${z.prettifyError(parsed.error)}`);
  }

  const keys = new Set<string>();
  const locators = new Map<string, string>();
  return parsed.data.map((source) => {
    if (keys.has(source.key)) {
      throw new Error(`Duplicate source key "${source.key}"`);
    }
    keys.add(source.key);

    const feeds = source.feeds.map((feed): SeedFeed => {
      const label = `${source.key}: ${feed.connector} ${feed.locator}`;
      const problem = locatorProblem(feed.connector, feed.locator);
      if (problem) throw new Error(`Bad locator, ${label}: ${problem}`);
      const id = `${feed.connector} ${feed.locator}`;
      const other = locators.get(id);
      if (other !== undefined) {
        throw new Error(`Duplicate locator, ${label} (also in "${other}")`);
      }
      locators.set(id, source.key);
      return {
        connector: feed.connector,
        locator: feed.locator,
        topic: feed.topic ?? null,
        language: feed.language ?? null,
        fetchIntervalMinutes: feed.fetchIntervalMinutes,
        general: feed.general,
      };
    });
    return {
      key: source.key,
      name: source.name,
      homepage: source.homepage ?? null,
      allowsFullText: source.allowsFullText,
      feeds,
    };
  });
}
