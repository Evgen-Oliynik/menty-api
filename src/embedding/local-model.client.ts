import { Worker } from 'node:worker_threads';

export type LocalModelCall =
  | { method: 'countTokens'; text: string }
  | { method: 'embed'; texts: string[] };
export interface LocalModelRequest {
  id: number;
  call: LocalModelCall;
}
export type LocalModelReply =
  { id: number; result: unknown } | { id: number; error: Error };

interface Running {
  worker: Worker;
  pending: Map<
    number,
    { resolve(result: unknown): void; reject(error: Error): void }
  >;
}

function spawnModelWorker(): Worker {
  // The built file: the local provider runs from `dist/` only.
  return new Worker(new URL('./local-model.worker.js', import.meta.url));
}

/**
 * Talks to the one worker thread that holds the local model. The worker starts
 * on the first call, and again on the first call after it died. It keeps the
 * process alive only while a call is waiting, so CLIs exit on their own.
 */
export class LocalModelClient {
  private running?: Running;
  private nextId = 0;

  constructor(private readonly spawn: () => Worker = spawnModelWorker) {}

  countTokens(text: string): Promise<number> {
    return this.call({ method: 'countTokens', text }) as Promise<number>;
  }

  /** Texts as the model gets them: prefixed, and within its input limit. */
  embed(texts: string[]): Promise<number[][]> {
    return this.call({ method: 'embed', texts }) as Promise<number[][]>;
  }

  /** Calls still waiting reject. */
  async terminate(): Promise<void> {
    await this.running?.worker.terminate();
  }

  private call(call: LocalModelCall): Promise<unknown> {
    const { worker, pending } = (this.running ??= this.start());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.ref();
      worker.postMessage({ id, call } satisfies LocalModelRequest);
    });
  }

  private start(): Running {
    const running: Running = { worker: this.spawn(), pending: new Map() };
    const { worker, pending } = running;
    // A crash emits `error`, then `exit`; the second finds nothing to do.
    const fail = (error: Error): void => {
      if (this.running === running) this.running = undefined;
      for (const call of pending.values()) call.reject(error);
      pending.clear();
    };
    worker.on('message', (reply: LocalModelReply) => {
      const call = pending.get(reply.id);
      pending.delete(reply.id);
      if (pending.size === 0) worker.unref();
      if ('error' in reply) call?.reject(reply.error);
      else call?.resolve(reply.result);
    });
    worker.on('error', fail);
    worker.on('exit', (code) => {
      fail(new Error(`Embedding worker exited with code ${code}`));
    });
    return running;
  }
}
