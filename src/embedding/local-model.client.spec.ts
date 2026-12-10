import { Worker } from 'node:worker_threads';
import { LocalModelClient } from './local-model.client.js';

// Stands in for the model worker: answers `countTokens` with the text's length,
// and misbehaves on request.
const STUB = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', ({ id, call }) => {
  if (call.text === 'crash') throw new Error('boom');
  if (call.text === 'exit') process.exit(3);
  if (call.text === 'hang') return;
  if (call.text === 'fail') return parentPort.postMessage({ id, error: new Error('no model') });
  parentPort.postMessage({ id, result: call.text.length });
});
`;

function client() {
  const spawn = vi.fn(() => new Worker(STUB, { eval: true }));
  return { spawn, model: new LocalModelClient(spawn) };
}

describe('LocalModelClient', () => {
  it('starts one worker, on the first call, and matches each reply', async () => {
    const { spawn, model } = client();
    expect(spawn).not.toHaveBeenCalled();
    await expect(
      Promise.all([model.countTokens('a'), model.countTokens('abc')]),
    ).resolves.toEqual([1, 3]);
    await expect(model.countTokens('ab')).resolves.toBe(2);
    expect(spawn).toHaveBeenCalledTimes(1);
    await model.terminate();
  });

  it('rejects only the call the worker answered with an error', async () => {
    const { spawn, model } = client();
    const failed = model.countTokens('fail');
    const ok = model.countTokens('ok');
    await expect(failed).rejects.toThrow('no model');
    await expect(ok).resolves.toBe(2);
    expect(spawn).toHaveBeenCalledTimes(1);
    await model.terminate();
  });

  it.each([
    ['crash', 'boom'],
    ['exit', 'exited with code 3'],
  ])(
    'on %s rejects the pending calls and starts a new worker next time',
    async (text, message) => {
      const { spawn, model } = client();
      const pending = [model.countTokens(text), model.countTokens('later')];
      await Promise.all(
        pending.map((call) => expect(call).rejects.toThrow(message)),
      );
      await expect(model.countTokens('four')).resolves.toBe(4);
      expect(spawn).toHaveBeenCalledTimes(2);
      await model.terminate();
    },
  );

  it('terminates the worker, rejecting what is still waiting', async () => {
    const { model } = client();
    const rejected = expect(model.countTokens('hang')).rejects.toThrow(
      'Embedding worker exited',
    );
    await model.terminate();
    await rejected;
  });

  it('has nothing to terminate before the first call', async () => {
    const { spawn, model } = client();
    await model.terminate();
    expect(spawn).not.toHaveBeenCalled();
  });
});
