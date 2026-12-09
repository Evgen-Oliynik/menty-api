import { isIP, type LookupFunction } from 'node:net';
import { Agent, fetch } from 'undici';
import {
  isPrivateIp,
  resolveHost,
  UnsafeUrlError,
  type HostResolver,
} from './public-host.js';

export type HttpRequest = {
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
};

export type HttpResponse = {
  status: number;
  /** Header names in lower case. */
  headers: Record<string, string>;
  body: string;
};

export class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Response is larger than ${maxBytes} bytes`);
  }
}

/**
 * One GET, without following redirects: the caller walks them so it can check
 * every hop. A real client must enforce `timeoutMs` and `maxBytes`.
 */
export abstract class HttpClient {
  abstract get(url: string, request: HttpRequest): Promise<HttpResponse>;
}

/**
 * A `connect.lookup` that resolves the host and refuses the connection when
 * any answer is not public. The check and the connect use the same answer, so
 * DNS rebinding cannot swap in a private address in between.
 */
export function publicLookup(
  resolver: HostResolver = resolveHost,
): LookupFunction {
  return (hostname, options, callback) => {
    resolver(hostname).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some(isPrivateIp)) {
          callback(new UnsafeUrlError(`Not a public host: ${hostname}`), '', 4);
          return;
        }
        const family = (address: string) => (isIP(address) === 6 ? 6 : 4);
        if (options.all) {
          (
            callback as unknown as (
              err: null,
              all: { address: string; family: number }[],
            ) => void
          )(
            null,
            addresses.map((address) => ({ address, family: family(address) })),
          );
          return;
        }
        callback(null, addresses[0], family(addresses[0]));
      },
      (error: unknown) => callback(error as NodeJS.ErrnoException, '', 4),
    );
  };
}

export class FetchHttpClient extends HttpClient {
  private readonly dispatcher: Agent;

  constructor(resolver: HostResolver = resolveHost) {
    super();
    this.dispatcher = new Agent({
      connect: { lookup: publicLookup(resolver) },
    });
  }

  async get(url: string, request: HttpRequest): Promise<HttpResponse> {
    // A literal IP never reaches `lookup`, so it is checked here.
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && isPrivateIp(host)) {
      throw new UnsafeUrlError(`Not a public host: ${host}`);
    }
    const response = await fetch(url, {
      dispatcher: this.dispatcher,
      headers: request.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(request.timeoutMs),
    }).catch((error: unknown) => {
      // undici wraps a refused lookup in "fetch failed"; surface the refusal.
      if (error instanceof Error && error.cause instanceof UnsafeUrlError) {
        throw error.cause;
      }
      throw error;
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    const declared = Number(headers['content-length']);
    if (declared > request.maxBytes) {
      await response.body?.cancel();
      throw new ResponseTooLargeError(request.maxBytes);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body) {
      for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > request.maxBytes) {
          await response.body.cancel();
          throw new ResponseTooLargeError(request.maxBytes);
        }
        chunks.push(chunk);
      }
    }
    return {
      status: response.status,
      headers,
      body: Buffer.concat(chunks).toString('utf8'),
    };
  }
}
