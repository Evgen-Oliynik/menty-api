import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EMBEDDING_DIMENSIONS, EmbeddingService } from './embedding.service.js';

// Opt-in check of the real e5 model (`pnpm embed:smoke`). Starts no server.
const service = new EmbeddingService({
  get: () => 'local',
} as unknown as ConfigService<Env, true>);

const failures: string[] = [];

function checkVector(label: string, vector: number[] | undefined): void {
  if (vector?.length !== EMBEDDING_DIMENSIONS) {
    failures.push(
      `${label}: length ${vector?.length}, expected ${EMBEDDING_DIMENSIONS}`,
    );
    return;
  }
  const norm = Math.hypot(...vector);
  if (!(Math.abs(norm - 1) <= 1e-3)) {
    failures.push(`${label}: L2 norm ${norm}, expected 1 ± 1e-3`);
  }
}

const [query] = await service.embedQuery(['how do I sleep better?']);
const [passage] = await service.embedPassages([
  'Regular bedtimes and less caffeine improve sleep.',
]);
checkVector('query', query);
checkVector('passage', passage);

const tokens = await service.countTokens('hello world');
if (!Number.isInteger(tokens) || tokens <= 0) {
  failures.push(
    `countTokens('hello world'): ${tokens}, expected a positive integer`,
  );
}
if (service.modelName !== 'multilingual-e5-small@q8') {
  failures.push(`modelName: ${service.modelName}`);
}

await service.onApplicationShutdown();

if (failures.length > 0) {
  console.error(`embed:smoke FAILED\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `embed:smoke ok: ${service.modelName}, dim ${EMBEDDING_DIMENSIONS}, 'hello world' = ${tokens} tokens`,
);
