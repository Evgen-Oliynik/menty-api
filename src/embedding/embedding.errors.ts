/** A text is over the model's input limit. Shorten it with `fitToTokens`; nothing truncates silently. */
export class EmbeddingInputTooLongError extends Error {
  constructor(
    readonly tokens: number,
    readonly max: number,
  ) {
    super(
      `Text is ${tokens} tokens; the embedding model accepts at most ${max}`,
    );
    this.name = 'EmbeddingInputTooLongError';
  }
}
