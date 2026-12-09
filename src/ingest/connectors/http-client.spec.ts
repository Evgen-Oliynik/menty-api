import { describe, expect, it } from 'vitest';
import { FetchHttpClient, publicLookup } from './http-client.js';
import { UnsafeUrlError } from './public-host.js';

function run(addresses: string[], all = true) {
  const lookup = publicLookup(() => Promise.resolve(addresses));
  return new Promise<{ error: unknown; result: unknown }>((resolve) => {
    (lookup as unknown as (...args: unknown[]) => void)(
      'example.test',
      { all },
      (error: unknown, result: unknown) => resolve({ error, result }),
    );
  });
}

describe('publicLookup', () => {
  it('allows a public address', async () => {
    const { error, result } = await run(['93.184.216.34']);
    expect(error).toBeNull();
    expect(result).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('answers a single address when `all` is not set', async () => {
    const { result } = await run(['2606:2800:220:1::1'], false);
    expect(result).toBe('2606:2800:220:1::1');
  });

  it('refuses a private IPv4', async () => {
    expect((await run(['10.0.0.5'])).error).toBeInstanceOf(UnsafeUrlError);
  });

  it('refuses ::1', async () => {
    expect((await run(['::1'])).error).toBeInstanceOf(UnsafeUrlError);
  });

  it('refuses a mix of public and private addresses', async () => {
    const { error } = await run(['93.184.216.34', '192.168.1.1']);
    expect(error).toBeInstanceOf(UnsafeUrlError);
  });
});

describe('FetchHttpClient', () => {
  it('refuses a literal private IP without a network', async () => {
    const request = { headers: {}, timeoutMs: 1000, maxBytes: 100 };
    const client = new FetchHttpClient(() => Promise.resolve([]));
    await expect(
      client.get('http://127.0.0.1/x', request),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(client.get('http://[::1]/x', request)).rejects.toBeInstanceOf(
      UnsafeUrlError,
    );
  });
});
