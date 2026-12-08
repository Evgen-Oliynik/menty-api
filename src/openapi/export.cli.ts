/** `pnpm openapi:export`: writes `openapi.json` at the repo root. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exportOpenApi } from './export.js';

await writeFile(
  join(import.meta.dirname, '../../openapi.json'),
  await exportOpenApi(),
);
