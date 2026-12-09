import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EmbeddingInputTooLongError } from './embedding.errors.js';

export const EMBEDDING_DIMENSIONS = 384;
/** The model's input limit, prefix included. */
export const MAX_EMBEDDING_TOKENS = 512;
/** Room `fitToTokens` leaves by default for the prefix and the special tokens. */
const PREFIX_ROOM = 4;
export const QUERY_PREFIX = 'query: ';
export const PASSAGE_PREFIX = 'passage: ';

const LOCAL_MODEL = 'Xenova/multilingual-e5-small';

/** Stored beside every vector, in `embedding_model`. */
export type EmbeddingModelName = 'multilingual-e5-small@q8' | 'fake';

// The slice of transformers.js this service uses.
interface Tokenizer {
  (text: string): { input_ids: { size: number } };
}
type Extractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;
interface LocalModel {
  tokenizer: Tokenizer;
  extractor: Extractor;
}

/**
 * Turns text into `vector(384)` embeddings. The only place that adds the e5
 * prefixes (`query: `, `passage: `).
 */
@Injectable()
export class EmbeddingService {
  private local?: Promise<LocalModel>;

  constructor(private readonly config: ConfigService<Env, true>) {}

  get modelName(): EmbeddingModelName {
    return this.provider === 'fake' ? 'fake' : 'multilingual-e5-small@q8';
  }

  private get provider(): Env['EMBEDDING_PROVIDER'] {
    return this.config.get('EMBEDDING_PROVIDER', { infer: true });
  }

  /** Questions and topics. */
  embedQuery(texts: string[]): Promise<number[][]> {
    return this.embed(texts, QUERY_PREFIX);
  }

  /** Items and chunks. */
  embedPassages(texts: string[]): Promise<number[][]> {
    return this.embed(texts, PASSAGE_PREFIX);
  }

  /** Tokens in `text`, by the model's tokenizer (words, for the fake provider). */
  async countTokens(text: string): Promise<number> {
    if (this.provider === 'fake') return words(text).length;
    const { tokenizer } = await this.model();
    return tokenizer(text).input_ids.size;
  }

  /**
   * `text` cut on a word boundary to at most `max` tokens. For callers that
   * embed free text; the embed methods themselves never truncate. The default
   * leaves room for the e5 prefix, so the result always embeds.
   */
  async fitToTokens(
    text: string,
    max: number = MAX_EMBEDDING_TOKENS - PREFIX_ROOM,
  ): Promise<string> {
    if ((await this.countTokens(text)) <= max) return text;
    const parts = text.trim().split(/(\s+)/); // words and their separators
    const wordCount = (parts.length + 1) / 2;
    // Binary search for the most words that still fit.
    let lo = 0;
    let hi = wordCount - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const candidate = parts.slice(0, mid * 2 - 1).join('');
      if ((await this.countTokens(candidate)) <= max) lo = mid;
      else hi = mid - 1;
    }
    const kept = parts.slice(0, Math.max(lo, 1) * 2 - 1).join('');
    if (lo > 0 || (await this.countTokens(kept)) <= max) return kept;
    return this.cutCharacters(kept, max);
  }

  /** The longest prefix of one over-long word that fits, cut on a character boundary. */
  private async cutCharacters(word: string, max: number): Promise<string> {
    const chars = Array.from(word); // code points, so no surrogate pair is split
    let lo = 0;
    let hi = chars.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if ((await this.countTokens(chars.slice(0, mid).join(''))) <= max) {
        lo = mid;
      } else hi = mid - 1;
    }
    return chars.slice(0, lo).join('');
  }

  private async embed(texts: string[], prefix: string): Promise<number[][]> {
    if (texts.length === 0) return [];
    const prefixed = texts.map((text) => prefix + text);
    for (const text of prefixed) {
      const tokens = await this.countTokens(text);
      if (tokens > MAX_EMBEDDING_TOKENS) {
        throw new EmbeddingInputTooLongError(tokens, MAX_EMBEDDING_TOKENS);
      }
    }
    if (this.provider === 'fake') return prefixed.map(fakeVector);
    const { extractor } = await this.model();
    const output = await extractor(prefixed, {
      pooling: 'mean',
      normalize: true,
    });
    return output.tolist();
  }

  /** Loads the model on first use, once. A failed load is retried next time. */
  private model(): Promise<LocalModel> {
    this.local ??= loadLocalModel().catch((error: unknown) => {
      this.local = undefined;
      throw error;
    });
    return this.local;
  }
}

async function loadLocalModel(): Promise<LocalModel> {
  const { AutoTokenizer, pipeline } = await import('@huggingface/transformers');
  const [tokenizer, extractor] = await Promise.all([
    AutoTokenizer.from_pretrained(LOCAL_MODEL),
    pipeline('feature-extraction', LOCAL_MODEL, { dtype: 'q8' }),
  ]);
  return {
    tokenizer: tokenizer as unknown as Tokenizer,
    extractor: extractor as unknown as Extractor,
  };
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** A unit vector derived from a SHA-256 hash of `text`: same text, same vector. */
function fakeVector(text: string): number[] {
  const raw: number[] = [];
  for (let block = 0; raw.length < EMBEDDING_DIMENSIONS; block++) {
    const hash = createHash('sha256').update(`${block}:${text}`).digest();
    for (const byte of hash) raw.push(byte - 127.5);
  }
  raw.length = EMBEDDING_DIMENSIONS;
  const norm = Math.hypot(...raw);
  return raw.map((x) => x / norm);
}
