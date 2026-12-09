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

export class FetchHttpClient extends HttpClient {
  async get(url: string, request: HttpRequest): Promise<HttpResponse> {
    const response = await fetch(url, {
      headers: request.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(request.timeoutMs),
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
      for await (const chunk of response.body) {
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
