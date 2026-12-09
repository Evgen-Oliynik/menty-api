import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  Connector,
  MAX_SUMMARY_LENGTH,
  type FeedRef,
  type FetchResult,
  type FetchState,
  type NormalizedAuthor,
  type NormalizedItem,
} from './connector.js';
import {
  FetchHttpClient,
  HttpClient,
  ResponseTooLargeError,
} from './http-client.js';
import {
  assertPublicUrl,
  resolveHost,
  type HostResolver,
} from './public-host.js';

export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

export class FeedFetchError extends Error {}

type Node = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

const asNode = (value: unknown): Node | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Node)
    : undefined;

const asArray = (value: unknown): unknown[] =>
  value === undefined || value === null
    ? []
    : Array.isArray(value)
      ? value
      : [value];

/** The text of a tag that may carry attributes (`{ '#text': … }`). */
function text(value: unknown): string | undefined {
  const first = asArray(value)[0];
  if (typeof first === 'string') return first.trim() || undefined;
  if (typeof first === 'number') return String(first);
  if (first && typeof first === 'object') {
    return text((first as Node)['#text']);
  }
  return undefined;
}

const attr = (value: unknown, name: string): string | undefined => {
  const first = asArray(value)[0];
  if (first && typeof first === 'object') {
    const found = (first as Node)[`@_${name}`];
    return typeof found === 'string' && found ? found : undefined;
  }
  return undefined;
};

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      if (entity[0] === '#') {
        const code =
          entity[1].toLowerCase() === 'x'
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[entity.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value: string): string {
  const chars = Array.from(value);
  return chars.length <= MAX_SUMMARY_LENGTH
    ? value
    : chars.slice(0, MAX_SUMMARY_LENGTH).join('');
}

/** `HH:MM:SS`, `MM:SS` or plain seconds. */
export function parseDuration(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parts = raw.trim().split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) {
    return undefined;
  }
  const seconds = parts.reduce((total, p) => total * 60 + Number(p), 0);
  return Math.round(seconds);
}

function parseDate(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function absolute(raw: string | undefined, base: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw, base);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function imageOf(item: Node, feedImage: string | undefined, base: string) {
  const media = asArray(item['media:content']).filter((c) => {
    const type = attr(c, 'type');
    const medium = attr(c, 'medium');
    return medium
      ? medium === 'image'
      : type
        ? type.startsWith('image/')
        : true;
  });
  return (
    absolute(attr(item['media:thumbnail'], 'url'), base) ??
    absolute(attr(media, 'url'), base) ??
    absolute(attr(item['itunes:image'], 'href'), base) ??
    feedImage
  );
}

function authorOf(item: Node, base: string): NormalizedAuthor | undefined {
  const atom = asArray(item.author)[0];
  let name: string | undefined;
  let url: string | undefined;
  if (atom && typeof atom === 'object' && 'name' in (atom as Node)) {
    name = text((atom as Node).name);
    url = absolute(text((atom as Node).uri), base);
  } else {
    // RSS `author` is `email (Name)`; fall back to the bare value.
    const raw = text(item.author);
    name =
      text(item['dc:creator']) ??
      text(item['itunes:author']) ??
      (raw ? (/\(([^)]+)\)/.exec(raw)?.[1] ?? raw) : undefined);
  }
  name ??= text(item['dc:creator']) ?? text(item['itunes:author']);
  if (!name) return undefined;
  return { externalId: name.toLowerCase(), name, url };
}

function categoriesOf(item: Node): string[] {
  const found = asArray(item.category)
    .map((c) => attr(c, 'term') ?? text(c))
    .filter((c): c is string => Boolean(c));
  return [...new Set(found)];
}

type Link = { href: string; rel?: string; type?: string };

function linksOf(item: Node): Link[] {
  return asArray(item.link).flatMap((l): Link[] => {
    if (typeof l === 'string') return l.trim() ? [{ href: l.trim() }] : [];
    const href = attr(l, 'href') ?? text(l);
    return href ? [{ href, rel: attr(l, 'rel'), type: attr(l, 'type') }] : [];
  });
}

function mapItem(
  item: Node,
  base: string,
  feedImage: string | undefined,
  feedLanguage: string | undefined,
): NormalizedItem | undefined {
  const links = linksOf(item);
  const page = links.find((l) => !l.rel || l.rel === 'alternate')?.href;
  const enclosures = [
    ...asArray(item.enclosure).map((e) => ({
      href: attr(e, 'url'),
      type: attr(e, 'type'),
    })),
    ...links
      .filter((l) => l.rel === 'enclosure')
      .map((l) => ({ href: l.href, type: l.type })),
  ];
  const audio = enclosures.find((e) => e.href && e.type?.startsWith('audio/'));
  const mime = audio?.type;
  const audioUrl = absolute(audio?.href, base);

  const url = absolute(page, base) ?? audioUrl;
  const title = htmlToText(text(item.title) ?? '');
  const externalId = text(item.guid) ?? text(item.id) ?? url;
  if (!url || !externalId || !title) return undefined;

  const description =
    text(item.description) ??
    text(item.summary) ??
    text(item['content:encoded']) ??
    text(item.content) ??
    text(item['itunes:summary']) ??
    '';
  const base_ = {
    externalId,
    url,
    title,
    summary: truncate(htmlToText(description)),
    imageUrl: imageOf(item, feedImage, base),
    author: authorOf(item, base),
    publishedAt: parseDate(
      text(item.pubDate) ??
        text(item.published) ??
        text(item.updated) ??
        text(item['dc:date']),
    ),
    categories: categoriesOf(item),
    language: text(item['dc:language']) ?? feedLanguage,
  };
  return mime && audioUrl
    ? {
        ...base_,
        format: 'listen',
        playerKind: 'listener',
        durationSec: parseDuration(text(item['itunes:duration'])),
        playback: { audioUrl, mime },
      }
    : { ...base_, format: 'read', playerKind: 'reader' };
}

export function parseFeed(
  body: string,
  base: string,
  fallbackLanguage?: string | null,
): NormalizedItem[] {
  if (XMLValidator.validate(body) !== true) {
    throw new FeedFetchError('The feed is not well-formed XML');
  }
  const doc = asNode(parser.parse(body)) ?? {};
  const rdf = asNode(doc['rdf:RDF']);
  const feed = asNode(asNode(doc.rss)?.channel) ?? rdf ?? asNode(doc.feed);
  if (!feed) {
    throw new FeedFetchError('The document is not an RSS or Atom feed');
  }
  const feedImage = absolute(
    text(asNode(feed.image)?.url) ??
      attr(feed['itunes:image'], 'href') ??
      text(feed.logo) ??
      text(feed.icon) ??
      text(asNode(rdf?.image)?.url),
    base,
  );
  const language =
    text(feed.language) ??
    (typeof feed['@_xml:lang'] === 'string' ? feed['@_xml:lang'] : undefined) ??
    fallbackLanguage ??
    undefined;
  const raw = asArray(feed.item ?? feed.entry ?? rdf?.item);
  return raw
    .filter((i): i is Node => typeof i === 'object' && i !== null)
    .flatMap((i) => mapItem(i, base, feedImage, language) ?? []);
}

export class RssConnector extends Connector {
  private readonly http: HttpClient;
  private readonly resolver: HostResolver;

  constructor(http?: HttpClient, resolver?: HostResolver) {
    super();
    this.http = http ?? new FetchHttpClient();
    this.resolver = resolver ?? resolveHost;
  }

  async fetch(feed: FeedRef, state: FetchState): Promise<FetchResult> {
    const headers: Record<string, string> = {
      accept:
        'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      'user-agent': 'MentyBot/1.0',
    };
    if (state.etag) headers['if-none-match'] = state.etag;
    if (state.lastModified) headers['if-modified-since'] = state.lastModified;

    let current = feed.locator;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = await assertPublicUrl(current, this.resolver);
      const response = await this.http.get(url.href, {
        headers,
        timeoutMs: FETCH_TIMEOUT_MS,
        maxBytes: MAX_RESPONSE_BYTES,
      });
      if (response.status === 304) {
        return { status: 'not_modified', items: [] };
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.location;
        if (!location) throw new FeedFetchError('Redirect without a Location');
        current = new URL(location, url).href;
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        throw new FeedFetchError(`Feed answered ${response.status}`);
      }
      if (Buffer.byteLength(response.body) > MAX_RESPONSE_BYTES) {
        throw new ResponseTooLargeError(MAX_RESPONSE_BYTES);
      }
      return {
        status: 'ok',
        items: parseFeed(response.body, url.href, feed.language),
        etag: response.headers.etag,
        lastModified: response.headers['last-modified'],
      };
    }
    throw new FeedFetchError(`More than ${MAX_REDIRECTS} redirects`);
  }
}
