import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EmbeddingInputTooLongError } from './embedding.errors.js';
import { EmbeddingService } from './embedding.service.js';

function fake() {
  const config = { get: () => 'fake' } as unknown as ConfigService<Env, true>;
  return new EmbeddingService(config);
}

describe('EmbeddingService (fake provider)', () => {
  const service = fake();

  it('names the model it stores beside each vector', () => {
    expect(service.modelName).toBe('fake');
  });

  it('adds query: and passage: only in its own method', async () => {
    const [q] = await service.embedQuery(['hello']);
    const [p] = await service.embedPassages(['hello']);
    const [again] = await service.embedPassages(['query: hello']);
    expect(q).not.toEqual(p);
    // `passage: query: hello` is not `query: hello`: the prefix is always added.
    expect(again).not.toEqual(q);
    // Prefix + text is what is hashed, so the fake vectors expose the prefix.
    expect(await service.embedQuery(['hello'])).toEqual([q]);
  });

  it('is deterministic', async () => {
    expect(await service.embedPassages(['a', 'b'])).toEqual(
      await service.embedPassages(['a', 'b']),
    );
  });

  it('returns 384 numbers per text, one vector per text', async () => {
    const out = await service.embedQuery(['a', 'b', 'c']);
    expect(out).toHaveLength(3);
    for (const v of out) expect(v).toHaveLength(384);
  });

  it('returns unit vectors', async () => {
    const [v] = await service.embedQuery(['Привіт, світе']);
    expect(Math.hypot(...v)).toBeCloseTo(1, 10);
  });

  it('returns nothing for no texts', async () => {
    expect(await service.embedQuery([])).toEqual([]);
  });

  it('counts words', async () => {
    expect(await service.countTokens('  one two\nthree ')).toBe(3);
  });

  it('throws on a text over 512 tokens instead of truncating', async () => {
    const long = Array.from({ length: 600 }, (_, i) => `w${i}`).join(' ');
    await expect(service.embedPassages([long])).rejects.toBeInstanceOf(
      EmbeddingInputTooLongError,
    );
  });

  it('accepts exactly 512 tokens, the prefix included', async () => {
    // The prefix is one word for the fake counter.
    const ok = Array.from({ length: 510 }, (_, i) => `w${i}`).join(' ');
    await expect(service.embedPassages([ok])).resolves.toHaveLength(1);
    await expect(service.embedPassages([`${ok} x`])).resolves.toHaveLength(1);
    await expect(service.embedPassages([`${ok} x y`])).rejects.toBeInstanceOf(
      EmbeddingInputTooLongError,
    );
  });

  describe('fitToTokens', () => {
    it('returns a short text unchanged', async () => {
      expect(await service.fitToTokens('a  b', 5)).toBe('a  b');
    });

    it('cuts on a word boundary to at most max tokens', async () => {
      expect(await service.fitToTokens('one two three four', 2)).toBe(
        'one two',
      );
    });

    it('keeps original spacing between the words it keeps', async () => {
      expect(await service.fitToTokens('one  two\nthree', 2)).toBe('one  two');
    });

    it('cuts a single over-long first word on a character boundary', async () => {
      // Subword-like counter: one token per 4 characters.
      const subword = fake();
      vi.spyOn(subword, 'countTokens').mockImplementation((text: string) =>
        Promise.resolve(Math.ceil(text.length / 4)),
      );
      const url = `https://example.com/${'x'.repeat(5000)} and more`;
      const result = await subword.fitToTokens(url, 10);
      expect(result.length).toBeGreaterThan(0);
      expect(url.startsWith(result)).toBe(true);
      expect(result).not.toContain(' ');
      expect(await subword.countTokens(result)).toBeLessThanOrEqual(10);
      // The fake embedder counts words, so it accepts the result.
      await expect(service.embedPassages([result])).resolves.toHaveLength(1);
    });

    it('by default leaves room for the prefix, so the result embeds', async () => {
      const long = Array.from({ length: 700 }, (_, i) => `w${i}`).join(' ');
      const fitted = await service.fitToTokens(long);
      expect(await service.countTokens(fitted)).toBe(508);
      await expect(service.embedPassages([fitted])).resolves.toHaveLength(1);
    });
  });
});
