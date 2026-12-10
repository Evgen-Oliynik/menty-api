/**
 * The local e5 model, run off the main thread (`LocalModelClient` starts it).
 * One request at a time, so replies come back in the order of the calls.
 */
import { parentPort } from 'node:worker_threads';
import type {
  LocalModelCall,
  LocalModelReply,
  LocalModelRequest,
} from './local-model.client.js';

const LOCAL_MODEL = 'Xenova/multilingual-e5-small';

// The slice of transformers.js used here.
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

let loading: Promise<LocalModel> | undefined;

/** Loads the model on first use, once. A failed load is retried next time. */
function model(): Promise<LocalModel> {
  loading ??= loadLocalModel().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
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

async function run(call: LocalModelCall): Promise<unknown> {
  const { tokenizer, extractor } = await model();
  if (call.method === 'countTokens') {
    return tokenizer(call.text).input_ids.size;
  }
  const output = await extractor(call.texts, {
    pooling: 'mean',
    normalize: true,
  });
  return output.tolist();
}

async function answer({ id, call }: LocalModelRequest): Promise<void> {
  let reply: LocalModelReply;
  try {
    reply = { id, result: await run(call) };
  } catch (error) {
    reply = {
      id,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
  parentPort?.postMessage(reply);
}

let queue = Promise.resolve();
parentPort?.on('message', (request: LocalModelRequest) => {
  queue = queue.then(() => answer(request));
});
