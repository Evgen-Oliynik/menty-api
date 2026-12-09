import {
  FETCH_TIMEOUT_MS,
  MAX_REDIRECTS,
  MAX_RESPONSE_BYTES,
} from '../ingest/connectors/rss.connector.js';
import {
  FetchHttpClient,
  type HttpClient,
} from '../ingest/connectors/http-client.js';
import {
  assertPublicUrl,
  resolveHost,
  type HostResolver,
} from '../ingest/connectors/public-host.js';

export class PageFetchError extends Error {}

/** Fetches an article page with the feed fetch's limits: public hosts only, every redirect hop checked, 15 s, 5 MB. */
export async function fetchPage(
  start: string,
  http: HttpClient = new FetchHttpClient(),
  resolver: HostResolver = resolveHost,
): Promise<{ html: string; url: string }> {
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current, resolver);
    const response = await http.get(url.href, {
      headers: {
        accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1',
        'user-agent': 'MentyBot/1.0',
      },
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_RESPONSE_BYTES,
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      if (!location) throw new PageFetchError('Redirect without a Location');
      current = new URL(location, url).href;
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new PageFetchError(`Page answered ${response.status}`);
    }
    const type = response.headers['content-type'];
    if (type && !/html|xml/i.test(type)) {
      throw new PageFetchError(`Not a web page: ${type}`);
    }
    return { html: response.body, url: url.href };
  }
  throw new PageFetchError(`More than ${MAX_REDIRECTS} redirects`);
}
